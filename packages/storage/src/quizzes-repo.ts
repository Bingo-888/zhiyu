import { insertCardRow } from './decks-repo.js';
import { emptyCardSchedule } from './decks.js';
import { qaSignature } from './project-anki.js';
import { generateId, StorageError } from './project.js';
import { bestQuizAttempt, gradeQuiz, normalizeQuizQuestion, type Quiz, type QuizAttempt, type QuizQuestion, type QuizQuestionInput } from './quizzes.js';
import type { SqlDatabase, SqlQueryExecutor } from './types.js';

type QuizRow = { id: string; task_point_id: string; title: string; attempt_count: number };
type QuestionRow = {
  id: string;
  quiz_id: string;
  question_type: QuizQuestion['type'];
  prompt: string;
  options_json: string;
  answer_json: string;
  explanation: string;
};
type AttemptRow = {
  id: string;
  quiz_id: string;
  submitted_at: number;
  score: number;
  total_questions: number;
  answers_json: string;
};

const MAX_QUIZ_ATTEMPTS = 20;

function rowToQuestion(row: QuestionRow): QuizQuestion {
  return {
    id: row.id, type: row.question_type, prompt: row.prompt,
    options: JSON.parse(row.options_json), answer: JSON.parse(row.answer_json), explanation: row.explanation,
  };
}

function rowToAttempt(row: AttemptRow): QuizAttempt {
  const snapshot: Pick<QuizAttempt, 'number' | 'results'> = JSON.parse(row.answers_json);
  return {
    id: row.id, submittedAt: Number(row.submitted_at), score: Number(row.score), total: Number(row.total_questions),
    number: snapshot.number, results: snapshot.results,
  };
}

async function trimAttempts(tx: SqlQueryExecutor, project: string, quizId: string) {
  const rows = await tx.all<AttemptRow>('SELECT * FROM quiz_submissions WHERE project_id=? AND quiz_id=?', [project, quizId]);
  const attempts = rows.map(rowToAttempt).sort((a, b) => b.number - a.number);
  // Keep the latest 20, replacing the oldest of them only when the best would be lost.
  const best = bestQuizAttempt(attempts);
  const retained = attempts.slice(0, MAX_QUIZ_ATTEMPTS);
  if (best && !retained.includes(best)) retained[MAX_QUIZ_ATTEMPTS - 1] = best;
  for (const attempt of attempts) {
    if (!retained.includes(attempt)) await tx.run(
      'DELETE FROM quiz_submissions WHERE project_id=? AND quiz_id=? AND id=?', [project, quizId, attempt.id],
    );
  }
}

export async function readQuizzes(tx: SqlQueryExecutor, project: string): Promise<Quiz[]> {
  const quizzes = await tx.all<QuizRow>('SELECT * FROM quizzes WHERE project_id=? ORDER BY created_at, id', [project]);
  if (!quizzes.length) return [];
  const questions = await tx.all<QuestionRow>(
    'SELECT * FROM quiz_questions WHERE project_id=? ORDER BY sort_order, id', [project],
  );
  const attempts = await tx.all<AttemptRow>('SELECT * FROM quiz_submissions WHERE project_id=?', [project]);
  return quizzes.map(row => ({
    id: row.id, taskPointId: row.task_point_id, title: row.title, attemptCount: Number(row.attempt_count),
    questions: questions.filter(q => q.quiz_id === row.id).map(rowToQuestion),
    attempts: attempts.filter(a => a.quiz_id === row.id).map(rowToAttempt).sort((a, b) => b.number - a.number),
  }));
}

export async function deleteQuizzesForTasks(tx: SqlQueryExecutor, project: string, quizzes: readonly Quiz[], taskIds: readonly string[]) {
  const tasks = new Set(taskIds);
  for (const quiz of quizzes) {
    if (!tasks.has(quiz.taskPointId)) continue;
    await tx.run('DELETE FROM quiz_submissions WHERE project_id=? AND quiz_id=?', [project, quiz.id]);
    await tx.run('DELETE FROM quiz_questions WHERE project_id=? AND quiz_id=?', [project, quiz.id]);
    await tx.run('DELETE FROM quizzes WHERE project_id=? AND id=?', [project, quiz.id]);
  }
}

async function requireQuiz(tx: SqlQueryExecutor, project: string, quizId: string) {
  const quiz = await tx.get<QuizRow>('SELECT * FROM quizzes WHERE project_id=? AND id=?', [project, quizId]);
  if (!quiz) throw new StorageError('QUIZ_NOT_FOUND', '找不到指定的测验');
  return quiz;
}

async function nextTaskOrder(tx: SqlQueryExecutor, project: string, chapter: string) {
  if (!(await tx.get('SELECT id FROM chapters WHERE project_id=? AND id=?', [project, chapter]))) {
    throw new StorageError('CHAPTER_NOT_FOUND', '请选择项目内的章节');
  }
  const row = await tx.get<{ last_order: number }>(
    'SELECT COALESCE(MAX(sort_order), 0) AS last_order FROM task_points WHERE project_id=? AND chapter_id=?',
    [project, chapter],
  );
  return Number(row?.last_order ?? 0) + 1;
}

function quizTitle(title: string) {
  const text = typeof title === 'string' ? title.trim() : '';
  if (!text) throw new StorageError('INVALID_QUIZ_TITLE', '测验名称不能为空');
  return text;
}

export function quizOperations(db: SqlDatabase, now: () => number) {
  return {
    createQuizTask(project: string, chapter: string, title: string) {
      return db.transaction(async tx => {
        const name = quizTitle(title);
        const order = await nextTaskOrder(tx, project, chapter);
        const taskPointId = generateId();
        const quizId = generateId();
        const time = now();
        await tx.run(
          "INSERT INTO task_points (id,project_id,chapter_id,title,task_type,sort_order,created_at,updated_at) VALUES (?,?,?,?,'quiz',?,?,?)",
          [taskPointId, project, chapter, name, order, time, time],
        );
        await tx.run(
          'INSERT INTO quizzes (id,project_id,task_point_id,title,created_at,updated_at) VALUES (?,?,?,?,?,?)',
          [quizId, project, taskPointId, name, time, time],
        );
        return { quizId, taskPointId };
      });
    },

    updateQuizTask(project: string, quizId: string, title: string, chapterId?: string) {
      return db.transaction(async tx => {
        const quiz = await requireQuiz(tx, project, quizId);
        const name = quizTitle(title);
        const task = await tx.get<{ chapter_id: string; sort_order: number }>(
          "SELECT chapter_id, sort_order FROM task_points WHERE project_id=? AND id=? AND task_type='quiz'",
          [project, quiz.task_point_id],
        );
        if (!task) throw new StorageError('TASK_POINT_NOT_FOUND', '找不到测验任务点');
        const chapter = chapterId ?? task.chapter_id;
        const order = chapter === task.chapter_id ? task.sort_order : await nextTaskOrder(tx, project, chapter);
        const time = now();
        await tx.run('UPDATE task_points SET chapter_id=?,title=?,sort_order=?,updated_at=? WHERE project_id=? AND id=?',
          [chapter, name, order, time, project, quiz.task_point_id]);
        await tx.run('UPDATE quizzes SET title=?,updated_at=? WHERE project_id=? AND id=?', [name, time, project, quizId]);
      });
    },

    saveQuizQuestion(project: string, quizId: string, input: QuizQuestionInput) {
      return db.transaction(async tx => {
        await requireQuiz(tx, project, quizId);
        const question = normalizeQuizQuestion(input, input?.id ?? generateId());
        const time = now();
        const values = [question.type, question.prompt, JSON.stringify(question.options), JSON.stringify(question.answer), question.explanation];
        if (input.id !== undefined) {
          const updated = await tx.run(
            'UPDATE quiz_questions SET question_type=?,prompt=?,options_json=?,answer_json=?,explanation=?,updated_at=? WHERE project_id=? AND quiz_id=? AND id=?',
            [...values, time, project, quizId, question.id],
          );
          if (!updated.changes) throw new StorageError('QUESTION_NOT_FOUND', '找不到指定的题目');
        } else {
          const row = await tx.get<{ count: number; last_order: number }>(
            'SELECT COUNT(*) AS count, COALESCE(MAX(sort_order), 0) AS last_order FROM quiz_questions WHERE project_id=? AND quiz_id=?',
            [project, quizId],
          );
          if (Number(row?.count) >= 50) throw new StorageError('QUIZ_FULL', '每个测验最多 50 道题');
          await tx.run(
            `INSERT INTO quiz_questions (id,project_id,quiz_id,sort_order,question_type,prompt,options_json,answer_json,explanation,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            [question.id, project, quizId, Number(row?.last_order ?? 0) + 1, ...values, time, time],
          );
        }
        return question;
      });
    },

    createManyQuestions(
      project: string,
      input: { taskPointId: string; questions: readonly QuizQuestionInput[] },
    ) {
      return db.transaction(async tx => {
        const task = await tx.get<{ task_type: string }>(
          'SELECT task_type FROM task_points WHERE project_id=? AND id=?', [project, input.taskPointId],
        );
        if (!task) throw new StorageError('TASK_POINT_NOT_FOUND', '找不到指定的任务点');
        if (task.task_type !== 'quiz') {
          throw new StorageError('INVALID_TASK_POINT_TYPE', '只有测验任务点可以生成题目');
        }
        const quiz = await tx.get<QuizRow>(
          'SELECT * FROM quizzes WHERE project_id=? AND task_point_id=?', [project, input.taskPointId],
        );
        if (!quiz) throw new StorageError('QUIZ_NOT_FOUND', '找不到任务点对应的测验');
        if (!Array.isArray(input.questions) || input.questions.length === 0) {
          throw new StorageError('INVALID_QUESTIONS', '没有可新增的题目');
        }
        // 整批先校验再写入：任一题不合规时事务回滚，不留下半批题目。
        const questions = input.questions.map((raw) => normalizeQuizQuestion(raw, generateId()));
        const row = await tx.get<{ count: number; last_order: number }>(
          'SELECT COUNT(*) AS count, COALESCE(MAX(sort_order), 0) AS last_order FROM quiz_questions WHERE project_id=? AND quiz_id=?',
          [project, quiz.id],
        );
        if (Number(row?.count) + questions.length > 50) {
          throw new StorageError('QUIZ_FULL', '每个测验最多 50 道题');
        }
        const time = now();
        let order = Number(row?.last_order ?? 0);
        for (const question of questions) {
          order += 1;
          await tx.run(
            `INSERT INTO quiz_questions (id,project_id,quiz_id,sort_order,question_type,prompt,options_json,answer_json,explanation,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            [question.id, project, quiz.id, order, question.type, question.prompt,
              JSON.stringify(question.options), JSON.stringify(question.answer), question.explanation, time, time],
          );
        }
        await tx.run('UPDATE quizzes SET updated_at=? WHERE project_id=? AND id=?', [time, project, quiz.id]);
        return {
          quiz: { id: quiz.id, taskPointId: quiz.task_point_id, title: quiz.title },
          questions,
        };
      });
    },

    deleteQuizQuestion(project: string, quizId: string, questionId: string) {
      return db.transaction(async tx => {
        await requireQuiz(tx, project, quizId);
        const deleted = await tx.run('DELETE FROM quiz_questions WHERE project_id=? AND quiz_id=? AND id=?',
          [project, quizId, questionId]);
        if (!deleted.changes) throw new StorageError('QUESTION_NOT_FOUND', '找不到指定的题目');
      });
    },

    submitQuiz(project: string, quizId: string, answers: Record<string, number[]>): Promise<QuizAttempt> {
      return db.transaction(async tx => {
        const quiz = await requireQuiz(tx, project, quizId);
        const questions = await tx.all<QuestionRow>(
          'SELECT * FROM quiz_questions WHERE project_id=? AND quiz_id=? ORDER BY sort_order, id', [project, quizId],
        );
        const grade = gradeQuiz(questions.map(rowToQuestion), answers);
        const number = Number(quiz.attempt_count) + 1;
        const submittedAt = now();
        const id = generateId();
        await tx.run(
          'INSERT INTO quiz_submissions (id,project_id,quiz_id,submitted_at,score,total_questions,answers_json) VALUES (?,?,?,?,?,?,?)',
          [id, project, quizId, submittedAt, grade.score, grade.total, JSON.stringify({ number, results: grade.results })],
        );
        await tx.run('UPDATE quizzes SET attempt_count=?,updated_at=? WHERE project_id=? AND id=?',
          [number, submittedAt, project, quizId]);
        if (number > MAX_QUIZ_ATTEMPTS) await trimAttempts(tx, project, quizId);
        if (number === 1) await tx.run(
          "UPDATE task_points SET completed=1,completed_at=?,updated_at=? WHERE project_id=? AND id=? AND task_type='quiz' AND completed=0",
          [submittedAt, submittedAt, project, quiz.task_point_id],
        );
        return { id, number, submittedAt, ...grade };
      });
    },

    quizWrongToDeck(project: string, quizId: string, attemptId: string, deckId: string) {
      return db.transaction(async tx => {
        await requireQuiz(tx, project, quizId);
        if (!(await tx.get('SELECT id FROM decks WHERE project_id=? AND id=?', [project, deckId]))) {
          throw new StorageError('DECK_NOT_FOUND', '请选择项目内的牌组');
        }
        const row = await tx.get<AttemptRow>(
          'SELECT * FROM quiz_submissions WHERE project_id=? AND quiz_id=? AND id=?', [project, quizId, attemptId],
        );
        if (!row) throw new StorageError('ATTEMPT_NOT_FOUND', '找不到指定的作答记录');
        const existing = await tx.all<{ front: string; back: string }>(
          'SELECT front, back FROM cards WHERE project_id=? AND deck_id=?', [project, deckId],
        );
        const seen = new Set(existing.map(qaSignature));
        const time = now();
        let added = 0;
        let skipped = 0;
        for (const { question, correct } of rowToAttempt(row).results) {
          if (correct) continue;
          const answer = question.answer.map(i => question.type === 'boolean'
            ? question.options[i] : `${String.fromCharCode(65 + i)}. ${question.options[i]}`).join('、');
          const front = question.prompt;
          const back = `正确答案：${answer}\n解析：${question.explanation}`;
          const signature = qaSignature({ front, back });
          if (seen.has(signature)) {
            skipped++;
            continue;
          }
          seen.add(signature);
          await insertCardRow(tx, {
            id: generateId(), projectId: project, deckId, front, back,
            suspended: false, schedule: emptyCardSchedule(time), reviews: [], createdAt: time, updatedAt: time,
          });
          added++;
        }
        if (added) await tx.run('UPDATE decks SET updated_at=? WHERE project_id=? AND id=?', [time, project, deckId]);
        return { added, skipped };
      });
    },
  };
}
