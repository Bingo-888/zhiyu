import test from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '@tursodatabase/database';
import {
  adaptTursoDatabase,
  buildProjectSources,
  sourceCoverImageError,
  sourceDeletionSummary,
  createProjectRepository,
} from '../dist/index.js';

test('ready 封面的读取或解码失败都提供同一个重新生成恢复动作', () => {
  assert.deepEqual(sourceCoverImageError('load-error'), {
    message: '封面加载失败',
    actionLabel: '重新生成封面',
  });
  assert.deepEqual(sourceCoverImageError('decode-error'), {
    message: '封面无法显示',
    actionLabel: '重新生成封面',
  });
});

test('资料清单派生类型、元信息、学习进度、封面状态与打开动作', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 1_800_000_000_000 });
    await repo.migrate();
    const project = await repo.createProject({ title: '资料清单' });
    const pdf = await repo.importSource(project.id, async () => ({
      filename: '线性代数讲义.pdf',
      size: 2048,
    }));
    await repo.cover(project.id, pdf, { pages: 12 }, 42);
    await repo.progress(project.id, pdf, 5, 42);
    const video = await repo.importSource(project.id, async () => ({
      filename: '课程录像.mp4',
      size: 2048,
    }));
    await repo.cover(project.id, video, { duration: 125 }, 42);
    const book = await repo.importSource(project.id, async () => ({
      filename: '概率论.epub',
      size: 1024,
    }));
    await repo.cover(project.id, book, { author: '陈老师', chapters: 8 }, 42);

    const model = buildProjectSources(await repo.workspace(project.id));
    assert.equal(model.empty, false);
    assert.equal(model.count, 3);
    const items = new Map(model.items.map((item) => [item.id, item]));

    assert.deepEqual(
      {
        title: items.get(pdf)?.title,
        kindLabel: items.get(pdf)?.kindLabel,
        coverState: items.get(pdf)?.coverState,
        progressPercent: items.get(pdf)?.progressPercent,
        progressLabel: items.get(pdf)?.progressLabel,
        openLabel: items.get(pdf)?.openLabel,
        initial: items.get(pdf)?.initial,
      },
      {
        title: '线性代数讲义.pdf',
        kindLabel: 'PDF',
        coverState: 'ready',
        progressPercent: 42,
        progressLabel: '学习进度 42%',
        openLabel: '阅读',
        initial: '线',
      },
    );
    assert.match(items.get(pdf)?.metaLabel ?? '', /12 页/);
    assert.match(items.get(pdf)?.metaLabel ?? '', /2 KB/);

    assert.equal(items.get(video)?.kindLabel, '视频');
    assert.equal(items.get(video)?.openLabel, '播放');
    assert.match(items.get(video)?.metaLabel ?? '', /2 分 5 秒/);
    assert.equal(items.get(video)?.progressLabel, '尚未开始');

    assert.equal(items.get(book)?.kindLabel, '电子书');
    assert.match(items.get(book)?.metaLabel ?? '', /陈老师/);
    assert.match(items.get(book)?.metaLabel ?? '', /8 章/);
  } finally {
    await db.close?.();
  }
});

test('移除后果列出当前资料关联的全部任务点，不把其他资料算进去', async () => {
  const db = adaptTursoDatabase(await connect(':memory:'));
  try {
    const repo = createProjectRepository(db, { now: () => 1_800_000_000_000 });
    await repo.migrate();
    const project = await repo.createProject({ title: '后果' });
    const chapter = await repo.chapter(project.id, '第一章');
    const source = await repo.importSource(project.id, async () => ({
      filename: '讲义.pdf',
      size: 42,
    }));
    const other = await repo.importSource(project.id, async () => ({
      filename: '补充.pdf',
      size: 42,
    }));
    await repo.cover(project.id, source, { pages: 10 }, 42);
    await repo.cover(project.id, other, { pages: 10 }, 42);
    await repo.saveTask(project.id, {
      chapter,
      title: '理解向量',
      source,
      range: '1-3',
    });
    await repo.saveTask(project.id, {
      chapter,
      title: '完成习题',
      source,
      range: '4-6',
    });
    await repo.saveTask(project.id, {
      chapter,
      title: '保留的任务点',
      source: other,
      range: '1-2',
    });

    const summary = sourceDeletionSummary(await repo.workspace(project.id), source);
    assert.ok(summary);
    assert.equal(summary.title, '讲义.pdf');
    assert.deepEqual(summary.taskPointTitles, ['理解向量', '完成习题']);
    assert.match(summary.lines.join('\n'), /本地文件、封面和标注/);
    assert.match(summary.lines.join('\n'), /理解向量、完成习题/);
    assert.doesNotMatch(summary.lines.join('\n'), /保留的任务点/);
    assert.equal(sourceDeletionSummary(await repo.workspace(project.id), 'missing'), null);
  } finally {
    await db.close?.();
  }
});
