import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CHAPTER_DEPTH,
  MAX_CHAPTER_TITLE_LENGTH,
  MAX_TASK_POINT_TITLE_LENGTH,
  buildOutline,
  chapterDepth,
  chapterDescendantIds,
  chapterSiblings,
  chapterSubtreeHeight,
  chapterTaskPoints,
  formatMaterialGoal,
  formatMaterialLocator,
  formatMaterialTarget,
  flatChapters,
  formatSeconds,
  nodeTaskCount,
  normalizeMaterial,
  outlineStats,
  parseTimeInput,
  sortOrdered,
  taskPointTypeLabel,
  validateChapterTitle,
  validateTaskPointTitle,
} from '../src/outline.js';

function outlineState() {
  return {
    chapters: [
      { id: 'root', projectId: 'p1', parentId: null, title: '第一章', order: 0, createdAt: 1000 },
      { id: 'child', projectId: 'p1', parentId: 'root', title: '第一节', order: 0, createdAt: 2000 },
      { id: 'grand', projectId: 'p1', parentId: 'child', title: '一、定义', order: 0, createdAt: 3000 },
      { id: 'second', projectId: 'p1', parentId: null, title: '第二章', order: 1, createdAt: 4000 },
      { id: 'other', projectId: 'p2', parentId: null, title: '别的项目', order: 0, createdAt: 5000 },
    ],
    taskPoints: [
      {
        id: 'tp1', projectId: 'p1', chapterId: 'child', title: '阅读讲义', order: 0,
        type: 'material', completedAt: null,
        material: { sourceId: 'pdf1', locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 100 } },
      },
      {
        id: 'tp2', projectId: 'p1', chapterId: 'grand', title: '看视频', order: 0,
        type: 'material', completedAt: 9000,
        material: { sourceId: 'video1', locator: { kind: 'time', start: 0, end: 60 }, target: { percent: 90 } },
      },
      {
        id: 'tp3', projectId: 'p1', chapterId: 'child', title: '第二个任务', order: 1,
        type: 'material', completedAt: null,
      },
    ],
  };
}

test('章节深度按父子链计算，最多三级', () => {
  const { chapters } = outlineState();
  assert.equal(MAX_CHAPTER_DEPTH, 3);
  assert.equal(chapterDepth(chapters, 'root'), 1);
  assert.equal(chapterDepth(chapters, 'child'), 2);
  assert.equal(chapterDepth(chapters, 'grand'), 3);
  assert.equal(chapterDepth(chapters, 'second'), 1);
  assert.equal(chapterDepth(chapters, 'missing'), 0);
  assert.equal(chapterSubtreeHeight(chapters, 'root'), 3);
  assert.equal(chapterSubtreeHeight(chapters, 'child'), 2);
  assert.equal(chapterSubtreeHeight(chapters, 'grand'), 1);
  assert.equal(chapterSubtreeHeight(chapters, 'missing'), 0);
  assert.deepEqual([...chapterDescendantIds(chapters, 'root')].sort(), ['child', 'grand']);
  assert.deepEqual(chapterDescendantIds(chapters, 'grand'), []);
  assert.deepEqual(chapterDescendantIds(chapters, 'missing'), []);
});

test('同级章节与任务点按 order、创建时间和 id 稳定排序', () => {
  const chapters = [
    { id: 'b', projectId: 'p1', parentId: null, order: 1, createdAt: 10 },
    { id: 'a', projectId: 'p1', parentId: null, order: 0, createdAt: 30 },
    { id: 'c', projectId: 'p1', parentId: null, order: 1, createdAt: 5 },
    { id: 'd', projectId: 'p1', parentId: 'a', order: 0, createdAt: 40 },
    { id: 'e', projectId: 'p2', parentId: null, order: 0, createdAt: 50 },
  ];
  assert.deepEqual(chapterSiblings(chapters, 'p1', null).map(item => item.id), ['a', 'c', 'b']);
  assert.deepEqual(chapterSiblings(chapters, 'p1', 'a').map(item => item.id), ['d']);
  assert.deepEqual(sortOrdered([{ id: 'x', order: 0 }, { id: 'y', order: 0, createdAt: 1 }]).map(item => item.id),
    ['x', 'y']);

  const taskPoints = [
    { id: 't2', projectId: 'p1', chapterId: 'a', order: 1 },
    { id: 't1', projectId: 'p1', chapterId: 'a', order: 0 },
    { id: 't3', projectId: 'p1', chapterId: 'b', order: 0 },
  ];
  assert.deepEqual(chapterTaskPoints(taskPoints, 'a').map(item => item.id), ['t1', 't2']);
  assert.deepEqual(chapterTaskPoints(taskPoints, 'b').map(item => item.id), ['t3']);
  assert.deepEqual(chapterTaskPoints(taskPoints, 'missing'), []);
});

test('目录树把章节、子章节和任务点组装成三级结构', () => {
  const tree = buildOutline(outlineState(), 'p1');
  assert.equal(tree.length, 2);
  assert.equal(tree[0].chapter.id, 'root');
  assert.equal(tree[1].chapter.id, 'second');
  assert.deepEqual(tree[0].children.map(node => node.chapter.id), ['child']);
  assert.deepEqual(tree[0].children[0].children.map(node => node.chapter.id), ['grand']);
  assert.deepEqual(tree[0].children[0].taskPoints.map(item => item.id), ['tp1', 'tp3']);
  assert.deepEqual(tree[0].children[0].children[0].taskPoints.map(item => item.id), ['tp2']);
  assert.deepEqual(tree[1].children, []);

  // 父章节缺失时按顶级章节处理，避免整棵目录消失。
  const orphan = buildOutline({
    chapters: [{ id: 'x', projectId: 'p1', parentId: 'gone', title: '游离章节', order: 0 }],
    taskPoints: [],
  }, 'p1');
  assert.deepEqual(orphan.map(node => node.chapter.id), ['x']);

  const flat = flatChapters(outlineState(), 'p1');
  assert.deepEqual(flat.map(row => row.chapter.id + ':' + row.depth),
    ['root:1', 'child:2', 'grand:3', 'second:1']);
});

test('目录统计聚合同级任务点与子章节完成情况', () => {
  const state = outlineState();
  const tree = buildOutline(state, 'p1');
  assert.deepEqual(nodeTaskCount(tree[0]), { total: 3, completed: 1 });
  assert.deepEqual(nodeTaskCount(tree[1]), { total: 0, completed: 0 });
  assert.deepEqual(outlineStats(state, 'p1'), {
    chapterCount: 4,
    taskPointCount: 3,
    completedTaskCount: 1,
  });
  assert.deepEqual(outlineStats(state, 'p2'), {
    chapterCount: 1,
    taskPointCount: 0,
    completedTaskCount: 0,
  });
});

test('时间显示与时长时间解析使用一致的秒数语义', () => {
  assert.equal(formatSeconds(0), '00:00');
  assert.equal(formatSeconds(90), '01:30');
  assert.equal(formatSeconds(3661), '1:01:01');
  assert.equal(formatSeconds(7384), '2:03:04');
  assert.equal(formatSeconds(-5), '00:00');
  assert.equal(formatSeconds('abc'), '00:00');

  assert.equal(parseTimeInput('90'), 90);
  assert.equal(parseTimeInput(' 1:30 '), 90);
  assert.equal(parseTimeInput('01:30'), 90);
  assert.equal(parseTimeInput('0:00:05'), 5);
  assert.equal(parseTimeInput('1:01:01'), 3661);
  assert.equal(parseTimeInput('2:03:04'), 7384);
  for (const invalid of ['', '   ', 'abc', '1:2:3:4', '-1', '1:-2', '1::2', '1:60', '90s']) {
    assert.ok(Number.isNaN(parseTimeInput(invalid)), '应拒绝时间输入 ' + JSON.stringify(invalid));
  }
});

test('任务点显示资料范围与学习目标', () => {
  const video = { id: 'v1', kind: 'video', title: '视频', duration: 600 };
  const timeMaterial = { sourceId: 'v1', locator: { kind: 'time', start: 0, end: 300 }, target: { percent: 90 } };
  assert.equal(formatMaterialLocator(video, timeMaterial), '观看 00:00–05:00');
  assert.equal(formatMaterialTarget(video, timeMaterial), '完成标准 90%');
  assert.equal(formatMaterialGoal(video, timeMaterial), '观看 00:00–05:00（完成标准 90%）');

  const percentMaterial = { sourceId: 'v1', locator: { kind: 'percent', start: 0, end: 50 }, target: { percent: 80 } };
  assert.equal(formatMaterialLocator(video, percentMaterial), '观看 0%–50%');
  assert.equal(formatMaterialGoal(video, percentMaterial), '观看 0%–50%（完成标准 80%）');

  const pdf = { id: 'p1', kind: 'pdf', title: '讲义', pageCount: 20 };
  const pagesMaterial = { sourceId: 'p1', locator: { kind: 'pages', start: 1, end: 20 }, target: { percent: 100 } };
  assert.equal(formatMaterialLocator(pdf, pagesMaterial), '阅读第 1–20 页');
  assert.equal(formatMaterialTarget(pdf, pagesMaterial), '读到范围末尾');
  assert.equal(formatMaterialGoal(pdf, pagesMaterial), '阅读第 1–20 页（读到范围末尾）');

  const book = { id: 'b1', kind: 'book', title: '电子书' };
  const chapterMaterial = { sourceId: 'b1', locator: { kind: 'chapter', chapter: '第二章' }, target: { percent: 100 } };
  assert.equal(formatMaterialLocator(book, chapterMaterial), '阅读「第二章」');
  assert.equal(formatMaterialGoal(book, chapterMaterial), '阅读「第二章」（读到范围末尾）');

  assert.equal(formatMaterialGoal(video, null), '未设置资料范围');
  assert.equal(formatMaterialGoal(video, { locator: { kind: 'unknown' } }), '未设置资料范围');
  assert.equal(taskPointTypeLabel('material'), '资料');
  assert.equal(taskPointTypeLabel('deck'), '牌组');
  assert.equal(taskPointTypeLabel('quiz'), '测验');
  assert.equal(taskPointTypeLabel('unknown'), '任务点');
});

test('normalizeMaterial 校验资料类型、范围与完成标准', () => {
  const pdf = { id: 's1', kind: 'pdf', pageCount: 20 };
  const valid = normalizeMaterial(pdf, {
    sourceId: 's1', locator: { kind: 'pages', start: 1, end: 20, extra: 'drop' }, target: { percent: 100 },
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.material, {
    sourceId: 's1',
    locator: { kind: 'pages', start: 1, end: 20 },
    target: { percent: 100 },
  });

  const failures = [
    [null, { locator: { kind: 'pages', start: 1, end: 2 } }, 'SOURCE_NOT_FOUND'],
    [pdf, null, 'INVALID_MATERIAL'],
    [pdf, { sourceId: 's1' }, 'INVALID_MATERIAL'],
    [pdf, { locator: { kind: 'time', start: 0, end: 1 } }, 'RANGE_KIND_MISMATCH'],
    [pdf, { locator: { kind: 'pages', start: 0, end: 2 } }, 'INVALID_RANGE'],
    [pdf, { locator: { kind: 'pages', start: 5, end: 2 } }, 'INVALID_RANGE'],
    [pdf, { locator: { kind: 'pages', start: 1, end: 21 } }, 'INVALID_RANGE'],
    [{ id: 'x', kind: 'audio' }, { locator: { kind: 'chapter', chapter: '一' } }, 'UNSUPPORTED_SOURCE_KIND'],
    [pdf, { locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 0 } }, 'INVALID_TARGET'],
    [pdf, { locator: { kind: 'pages', start: 1, end: 2 }, target: { percent: 101 } }, 'INVALID_TARGET'],
  ];
  for (const [source, raw, code] of failures) {
    const outcome = normalizeMaterial(source, raw);
    assert.equal(outcome.ok, false, code);
    assert.equal(outcome.code, code);
  }

  const video = { id: 'v1', kind: 'video', duration: 300 };
  const time = normalizeMaterial(video, { locator: { kind: 'time', start: 0, end: 300 } });
  assert.equal(time.ok, true);
  assert.deepEqual(time.material.target, { percent: 90 }, '视频完成标准默认 90%');
  const customTarget = normalizeMaterial(video, {
    locator: { kind: 'time', start: 0, end: 60 }, target: { percent: 75 },
  });
  assert.equal(customTarget.ok, true);
  assert.deepEqual(customTarget.material.target, { percent: 75 });
  assert.equal(normalizeMaterial(video, { locator: { kind: 'time', start: 0, end: 301 } }).code, 'INVALID_RANGE');
  assert.equal(normalizeMaterial(video, { locator: { kind: 'time', start: -1, end: 10 } }).code, 'INVALID_RANGE');
  assert.equal(normalizeMaterial(video, { locator: { kind: 'time', start: 10, end: 5 } }).code, 'INVALID_RANGE');
  assert.equal(normalizeMaterial(video, { locator: { kind: 'percent', start: 0, end: 101 } }).code, 'INVALID_RANGE');
  assert.equal(normalizeMaterial(video, { locator: { kind: 'percent', start: 60, end: 50 } }).code, 'INVALID_RANGE');

  const book = { id: 'b1', kind: 'book' };
  const chapter = normalizeMaterial(book, { locator: { kind: 'chapter', chapter: '  第二章  ' } });
  assert.equal(chapter.ok, true);
  assert.deepEqual(chapter.material.locator, { kind: 'chapter', chapter: '第二章' });
  assert.equal(normalizeMaterial(book, { locator: { kind: 'chapter', chapter: '   ' } }).code, 'INVALID_RANGE');
  assert.equal(normalizeMaterial(book, {
    locator: { kind: 'chapter', chapter: '长'.repeat(201) },
  }).code, 'INVALID_RANGE');
});

test('章节与任务点标题校验去空格并限制长度', () => {
  assert.deepEqual(validateChapterTitle('  第一章  '), { ok: true, title: '第一章' });
  assert.equal(validateChapterTitle('').code, 'INVALID_TITLE');
  assert.equal(validateChapterTitle(null).code, 'INVALID_TITLE');
  assert.equal(validateChapterTitle('x'.repeat(MAX_CHAPTER_TITLE_LENGTH + 1)).code, 'INVALID_TITLE');
  assert.deepEqual(validateTaskPointTitle(' 阅读  '), { ok: true, title: '阅读' });
  assert.equal(validateTaskPointTitle('   ').code, 'INVALID_TITLE');
  assert.equal(validateTaskPointTitle('x'.repeat(MAX_TASK_POINT_TITLE_LENGTH + 1)).code, 'INVALID_TITLE');
});
