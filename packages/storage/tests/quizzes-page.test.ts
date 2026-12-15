import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildProjectQuizzes,
  createProjectRepository,
  quizResultSummary,
} from '../dist/index.js';

async function fixture() {
  const db = adaptTursoDatabase(await connect(':memory:'));
  let now = 1_800_000_000_000;
  const repo = createProjectRepository(db, { now: () => now });
  await repo.migrate();
  const project = await repo.createProject({ title: '测验验收' });
  const chapter = await repo.chapter(project.id, '第一章');
  const child = await repo.chapter(project.id, '第一节', chapter);
  return {
    db,
    project,
    chapter,
    child,
    repo,
    tick() {
      now += 1_000;
      return now;
    },
  };
}

test('测验列表按章节与题型派生摘要、作文次数、最高与最近成绩', async () => {
  const { db, project, child, repo, tick } = await fixture();
  try {
    const created = await repo.createQuizTask(project.id, child, '概念检查');
    const single = await repo.saveQuizQuestion(project.id, created.quizId, {
      type: 'single',
      prompt: '哪项是偶数？',
      options: ['1', '2'],
      answer: [1],
      explanation: '2 能被 2 整除。',
    });
    const multiple = await repo.saveQuizQuestion(project.id, created.quizId, {
      type: 'multiple',
      prompt: '哪些是偶数？',
      options: ['2', '3', '4'],
      answer: [0, 2],
      explanation: '2 和 4 都能被 2 整除。',
    });

    tick();
    const best = await repo.submitQuiz(project.id, created.quizId, {
      [single.id]: [1],
      [multiple.id]: [0, 2],
    });
    tick();
    const latest = await repo.submitQuiz(project.id, created.quizId, {
      [single.id]: [0],
      [multiple.id]: [0, 2],
    });

    const model = buildProjectQuizzes(await repo.workspace(project.id));
    const quiz = model.quizzes.find((item) => item.id === created.quizId);
    assert.ok(quiz);
    assert.equal(quiz.title, '概念检查');
    assert.equal(quiz.chapterLabel, '第一章 / 第一节');
    assert.equal(quiz.questionCount, 2);
    assert.equal(quiz.typeSummary, '单选 1 · 多选 1');
    assert.equal(quiz.statusLabel, '已完成');
    assert.equal(quiz.primaryAction, 'retry');
    assert.equal(quiz.primaryLabel, '重新作答');
    assert.deepEqual(
      {
        number: quiz.best?.number,
        score: quiz.best?.score,
        percent: quiz.best?.percent,
        wrongCount: quiz.best?.wrongCount,
      },
      { number: 1, score: 2, percent: 100, wrongCount: 0 },
    );
    assert.deepEqual(
      {
        number: quiz.latest?.number,
        score: quiz.latest?.score,
        percent: quiz.latest?.percent,
        wrongCount: quiz.latest?.wrongCount,
      },
      { number: 2, score: 1, percent: 50, wrongCount: 1 },
    );
    assert.equal(quiz.attemptCount, 2);
    assert.equal(quiz.history[0]?.number, latest.number);
    assert.equal(quiz.history[0]?.isLatest, true);
    assert.equal(quiz.history[0]?.isBest, false);
    assert.equal(quiz.history[1]?.number, best.number);
    assert.equal(quiz.history[1]?.isBest, true);
    assert.equal(quiz.history[1]?.isLatest, false);
  } finally {
    await db.close?.();
  }
});

test('空测验突出添加题目，提交结果沿用真实次数与最高/最近规则', async () => {
  const { db, project, chapter, repo, tick } = await fixture();
  try {
    const created = await repo.createQuizTask(project.id, chapter, '待补充测验');
    let model = buildProjectQuizzes(await repo.workspace(project.id));
    let quiz = model.quizzes.find((item) => item.id === created.quizId);
    assert.equal(quiz?.primaryAction, 'addQuestion');
    assert.equal(quiz?.primaryLabel, '添加题目');
    assert.equal(quiz?.statusLabel, '待添加题目');
    assert.equal(quiz?.typeSummary, '暂无题型');

    const question = await repo.saveQuizQuestion(project.id, created.quizId, {
      type: 'boolean',
      prompt: '0 是偶数',
      options: ['正确', '错误'],
      answer: [0],
      explanation: '0 = 2 × 0。',
    });
    tick();
    const result = await repo.submitQuiz(project.id, created.quizId, { [question.id]: [0] });
    model = buildProjectQuizzes(await repo.workspace(project.id));
    quiz = model.quizzes.find((item) => item.id === created.quizId);
    assert.ok(quiz);
    assert.equal(quiz.primaryAction, 'retry');
    assert.equal(quiz.primaryLabel, '重新作答');
    assert.equal(quiz.best?.isAlsoBestAndLatest, true);

    const reveal = quizResultSummary(quiz.quiz, result);
    assert.deepEqual(
      {
        attemptNumber: reveal.attemptNumber,
        score: reveal.score,
        total: reveal.total,
        percent: reveal.percent,
        correctCount: reveal.correctCount,
        wrongCount: reveal.wrongCount,
        bestLabel: reveal.bestLabel,
        recentLabel: reveal.recentLabel,
        status: reveal.status,
      },
      {
        attemptNumber: 1,
        score: 1,
        total: 1,
        percent: 100,
        correctCount: 1,
        wrongCount: 0,
        bestLabel: '1 / 1（100%）',
        recentLabel: '1 / 1（100%）',
        status: '全部答对',
      },
    );
  } finally {
    await db.close?.();
  }
});
