import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from '@tursodatabase/database';
import { adaptTursoDatabase, bestQuizAttempt, createProjectRepository } from '../dist/index.js';

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'zhiyu-quiz-'));
  const file = join(dir, 'study.db');
  let time = 1000;
  const now = () => ++time;
  let db = adaptTursoDatabase(await connect(file));
  const repo = createProjectRepository(db, { now });
  await repo.migrate();
  const { id: project } = await repo.createProject({ title: '学习项目' });
  const chapter = await repo.chapter(project, '第一章');
  return {
    project, chapter, repo,
    async reopen() {
      await db.close?.();
      db = adaptTursoDatabase(await connect(file));
      return createProjectRepository(db, { now });
    },
    async close() {
      await db.close?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('测验任务点创建空测验，题目严格校验，全部作答后按全对计分并完成任务点', async () => {
  const { project, chapter, repo, close } = await fixture();
  try {
    const { quizId, taskPointId } = await repo.createQuizTask(project, chapter, '章节测验');
    const view = await repo.workspace(project);
    assert.equal(view.quizzes.find(q => q.id === quizId)?.questions.length, 0);
    assert.equal(view.tasks.find(t => t.id === taskPointId)?.task_type, 'quiz');
    await assert.rejects(repo.submitQuiz(project, quizId, {}));

    const input = {
      type: 'multiple' as const, prompt: '哪些是偶数？',
      options: ['2', '3', '4'], answer: [0, 2], explanation: '能被 2 整除。',
    };
    for (const invalid of [
      { answer: [0] }, { answer: [0, 0] }, { answer: [0, 3] },
      { type: 'single' as const }, { type: 'boolean' as const },
      { prompt: ' ' }, { explanation: '' }, { options: ['2', '', '4'] },
    ]) await assert.rejects(repo.saveQuizQuestion(project, quizId, { ...input, ...invalid }));

    const multi = await repo.saveQuizQuestion(project, quizId, input);
    const single = await repo.saveQuizQuestion(project, quizId, {
      ...input, type: 'single', prompt: '哪项是奇数？', answer: [1],
    });
    const bool = await repo.saveQuizQuestion(project, quizId, {
      type: 'boolean', prompt: '0 是偶数', options: ['正确', '错误'], answer: [0], explanation: '0 = 2 × 0。',
    });
    await assert.rejects(repo.submitQuiz(project, quizId, { [multi.id]: [0] }), /全部作答/);
    assert.equal((await repo.workspace(project)).quizzes[0].attemptCount, 0);
    const graded = await repo.submitQuiz(project, quizId, { [multi.id]: [0], [single.id]: [1], [bool.id]: [0] });
    assert.equal(graded.score, 2);
    assert.equal(graded.total, 3);
    assert.deepEqual(graded.results.map(r => r.correct), [false, true, true]);
    assert.equal((await repo.workspace(project)).tasks.find(t => t.id === taskPointId)?.completed_at, graded.submittedAt);
  } finally {
    await close();
  }
});

test('历史保留首个最高分与最近记录，编辑题目后仍保留原始判分', async () => {
  const { project, chapter, repo, reopen, close } = await fixture();
  try {
    const { quizId, taskPointId } = await repo.createQuizTask(project, chapter, '历史测验');
    const question = await repo.saveQuizQuestion(project, quizId, {
      type: 'multiple', prompt: '哪些是偶数？', options: ['2', '3', '4'], answer: [0, 2], explanation: '能被 2 整除。',
    });
    const best = await repo.submitQuiz(project, quizId, { [question.id]: [2, 0] });
    assert.equal(best.score, 1);
    for (let i = 0; i < 21; i++) {
      await repo.submitQuiz(project, quizId, { [question.id]: [0] });
    }
    await repo.saveQuizQuestion(project, quizId, { ...question, prompt: '更新后的题干' });
    const reopened = await reopen();
    const view = await reopened.workspace(project);
    const quiz = view.quizzes[0];
    assert.equal(quiz.attemptCount, 22);
    assert.equal(quiz.attempts.length, 20);
    assert.equal(quiz.attempts[0].number, 22);
    assert.equal(quiz.attempts[0].score, 0);
    assert.equal(quiz.attempts[18].number, 4);
    assert.equal(quiz.attempts[19].id, best.id);
    assert.equal(bestQuizAttempt(quiz.attempts)?.score, 1);
    assert.equal(quiz.questions[0].prompt, '更新后的题干');
    assert.equal(quiz.attempts[0].results[0].question.prompt, '哪些是偶数？');
    assert.equal(view.tasks.find(t => t.id === taskPointId)?.completed_at, best.submittedAt);
  } finally {
    await close();
  }
});

test('从历史错题转卡时保留作答时的内容，按正反面去重且只允许项目内牌组', async () => {
  const { project, chapter, repo, close } = await fixture();
  try {
    const { quizId } = await repo.createQuizTask(project, chapter, '章节测验');
    const input = {
      type: 'single' as const, prompt: '哪项是偶数？', options: ['1', '2'], answer: [1], explanation: '2 是偶数。',
    };
    const first = await repo.saveQuizQuestion(project, quizId, input);
    const second = await repo.saveQuizQuestion(project, quizId, input);
    const attempt = await repo.submitQuiz(project, quizId, { [first.id]: [0], [second.id]: [0] });
    await repo.deleteQuizQuestion(project, quizId, first.id);
    await repo.saveQuizQuestion(project, quizId, { ...second, explanation: '后续编辑。' });
    const { deckId } = await repo.saveDeckTask(project, { chapter, title: '错题复习' });
    const other = (await repo.createProject({ title: '其他项目' })).id;
    const otherChapter = await repo.chapter(other, '其他章节');
    const otherDeck = await repo.saveDeckTask(other, { chapter: otherChapter, title: '其他牌组' });
    await assert.rejects(repo.quizWrongToDeck(project, quizId, attempt.id, otherDeck.deckId));
    assert.deepEqual(await repo.quizWrongToDeck(project, quizId, attempt.id, deckId), { added: 1, skipped: 1 });
    assert.deepEqual(await repo.quizWrongToDeck(project, quizId, attempt.id, deckId), { added: 0, skipped: 2 });
    const view = await repo.workspace(project);
    assert.deepEqual(view.cards.map(c => [c.deckId, c.front, c.back]), [
      [deckId, '哪项是偶数？', '正确答案：B. 2\n解析：2 是偶数。'],
    ]);
    assert.equal(view.quizzes[0].questions.length, 1);
  } finally {
    await close();
  }
});

test('移除测验任务点、父章节或项目时级联清理题目与作答记录', async () => {
  const { project, chapter, repo, close } = await fixture();
  try {
    const child = await repo.chapter(project, '子章节', chapter);
    async function makeQuiz(title: string) {
      const quiz = await repo.createQuizTask(project, child, title);
      const q = await repo.saveQuizQuestion(project, quiz.quizId, {
        type: 'boolean', prompt: '0 是偶数', options: ['正确', '错误'], answer: [0], explanation: '0 = 2 × 0。',
      });
      await repo.submitQuiz(project, quiz.quizId, { [q.id]: [0] });
      return quiz;
    }
    const taskQuiz = await makeQuiz('任务点测验');
    await makeQuiz('子章节测验');
    await repo.removeNode(project, taskQuiz.taskPointId);
    let { counts } = await repo.getProjectDeletionSummary(project);
    assert.deepEqual([counts.quizzes, counts.questions, counts.attempts], [1, 1, 1]);
    await repo.removeNode(project, chapter);
    ({ counts } = await repo.getProjectDeletionSummary(project));
    assert.deepEqual([counts.quizzes, counts.questions, counts.attempts], [0, 0, 0]);
    const otherChapter = await repo.chapter(project, '待删除章节');
    const { quizId } = await repo.createQuizTask(project, otherChapter, '待删除测验');
    const question = await repo.saveQuizQuestion(project, quizId, {
      type: 'boolean', prompt: '1 是偶数', options: ['正确', '错误'], answer: [1], explanation: '1 是奇数。',
    });
    await repo.submitQuiz(project, quizId, { [question.id]: [1] });
    ({ counts } = await repo.deleteProject(project));
    assert.deepEqual([counts.quizzes, counts.questions, counts.attempts], [1, 1, 1]);
    ({ counts } = await repo.getStorageSummary());
    assert.deepEqual([counts.quizzes, counts.questions, counts.attempts], [0, 0, 0]);
  } finally {
    await close();
  }
});
