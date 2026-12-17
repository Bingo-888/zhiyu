import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildProjectOutline,
  createProjectRepository,
  outlineDeletionMessage,
} from '../dist/index.js';

test('学习目录按真实父子关系编号为 1、1.1、1.1.1，并汇总分支完成数', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 1_800_000_000_000 });
    await repo.migrate();
    const project = await repo.createProject({ title: '线性代数' });
    const first = await repo.chapter(project.id, '向量');
    const second = await repo.chapter(project.id, '矩阵');
    const child = await repo.chapter(project.id, '线性空间', first);
    await repo.chapter(project.id, '基与维数', child);
    const source = await repo.importSource(project.id, async () => ({
      filename: '讲义.pdf',
      size: 42,
    }));
    await repo.cover(project.id, source, { pages: 12 }, 42);
    await repo.saveTask(project.id, {
      chapter: child,
      title: '理解子空间',
      source,
      range: '2-5',
    });
    await repo.saveDeckTask(project.id, { chapter: second, title: '矩阵运算牌组' });

    const outline = buildProjectOutline(await repo.workspace(project.id));
    assert.deepEqual(
      outline.chapters.map((chapter) => [chapter.number, chapter.title, chapter.done, chapter.total]),
      [
        ['1', '向量', 0, 1],
        ['2', '矩阵', 0, 1],
      ],
    );
    assert.equal(outline.chapters[0].children[0].number, '1.1');
    assert.equal(outline.chapters[0].children[0].children[0].number, '1.1.1');
    assert.equal(outline.chapters[0].children[0].tasks[0].title, '理解子空间');
  } finally {
    await db.close?.();
  }
});

test('任务行给出类型、中文学习目标与不只依赖颜色的状态', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const now = 1_800_000_000_000;
    const repo = createProjectRepository(db, { now: () => now });
    await repo.migrate();
    const project = await repo.createProject({ title: '概率论' });
    const chapter = await repo.chapter(project.id, '随机变量');
    const source = await repo.importSource(project.id, async () => ({
      filename: '讲义.pdf',
      size: 42,
    }));
    await repo.cover(project.id, source, { pages: 12 }, 42);
    await repo.saveTask(project.id, {
      chapter,
      title: '读讲义',
      source,
      range: '2-5',
    });
    const deck = await repo.saveDeckTask(project.id, { chapter, title: '分布牌组' });
    await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '伯努利分布',
      back: '一次试验的两种结果',
    });
    const paused = await repo.createCard(project.id, {
      deckId: deck.deckId,
      front: '二项分布',
      back: '重复独立伯努利试验',
    });
    await repo.suspendCard(project.id, paused.id, true);
    const quiz = await repo.createQuizTask(project.id, chapter, '期望测验');
    const question = await repo.saveQuizQuestion(project.id, quiz.quizId, {
      type: 'boolean',
      prompt: '期望可以不存在',
      options: ['正确', '错误'],
      answer: [0],
      explanation: '期望为无穷时不存在。',
    });
    await repo.submitQuiz(project.id, quiz.quizId, { [question.id]: [1] });

    let view = await repo.workspace(project.id);
    let tasks = buildProjectOutline(view, now).chapters[0].tasks;
    assert.deepEqual(
      tasks.map(({ kindLabel, statusLabel }) => [kindLabel, statusLabel]),
      [
        ['资料', '待学习'],
        ['牌组', '待复习'],
        ['测验', '已完成'],
      ],
    );
    assert.match(tasks[0].summary, /讲义\.pdf.*第 2–5 页/);
    assert.match(tasks[1].summary, /2 张卡片.*1 张待复习.*1 张已暂停/);
    assert.match(tasks[2].summary, /1 道题.*最近成绩 0 \/ 1/);

    view = {
      ...view,
      tasks: view.tasks.map((task, index) =>
        index === 0 ? { ...task, source_id: 'missing-source' } : task,
      ),
    };
    tasks = buildProjectOutline(view, now).chapters[0].tasks;
    assert.equal(tasks[0].status, 'error');
    assert.equal(tasks[0].statusLabel, '资料已缺失');
    assert.match(tasks[0].summary, /回到目录更新任务点/);
  } finally {
    await db.close?.();
  }
});

test('删除确认列出同时移除的子章节、任务点及测验作答后果', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    let clock = 1_800_000_000_000;
    const repo = createProjectRepository(db, { now: () => ++clock });
    await repo.migrate();
    const project = await repo.createProject({ title: '概率论' });
    const chapter = await repo.chapter(project.id, '随机变量');
    await repo.chapter(project.id, '离散分布', chapter);
    const quiz = await repo.createQuizTask(project.id, chapter, '期望测验');
    const question = await repo.saveQuizQuestion(project.id, quiz.quizId, {
      type: 'boolean',
      prompt: '期望可以不存在',
      options: ['正确', '错误'],
      answer: [0],
      explanation: '期望为无穷时不存在。',
    });
    await repo.submitQuiz(project.id, quiz.quizId, { [question.id]: [0] });

    const message = outlineDeletionMessage(await repo.workspace(project.id), chapter);
    assert.match(message, /离散分布/);
    assert.match(message, /期望测验/);
    assert.match(message, /1 个测验、1 道题和 1 条作答记录/);
  } finally {
    await db.close?.();
  }
});
