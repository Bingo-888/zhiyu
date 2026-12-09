import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIBRARY_VIEW_KEY, annotationCounts, continueItems, detailStatItems, filterResources,
  findReadingRecord, formatSize, grouping, isReaderKind, normalizeLibraryView, readLibraryView,
  sortResources, writeLibraryView,
} from '../src/library-state.js';

const resource = (id, overrides = {}) => ({
  id,
  kind: 'book',
  title: id,
  filename: id + '.epub',
  collection: '阅读',
  created: 1000,
  size: 2048,
  ...overrides,
});

test('资料库视图状态对非法输入回退到网格与最近学习', () => {
  assert.deepEqual(normalizeLibraryView(null), { mode: 'grid', sort: 'recent' });
  assert.deepEqual(normalizeLibraryView({ mode: 'masonry', sort: 'size' }), { mode: 'grid', sort: 'recent' });
  assert.deepEqual(normalizeLibraryView('{"mode":"list","sort":"title"}'), { mode: 'list', sort: 'title' });
  assert.deepEqual(normalizeLibraryView('not json'), { mode: 'grid', sort: 'recent' });
});

test('资料库视图状态可读写 localStorage 形状的对象', () => {
  const data = new Map();
  const storage = {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, value),
  };
  assert.deepEqual(readLibraryView(storage), { mode: 'grid', sort: 'recent' });
  writeLibraryView({ mode: 'list', sort: 'progress' }, storage);
  assert.equal(JSON.parse(data.get(LIBRARY_VIEW_KEY)).mode, 'list');
  assert.deepEqual(readLibraryView(storage), { mode: 'list', sort: 'progress' });
});

test('排序覆盖最近学习、添加时间、标题与进度', () => {
  const items = [
    resource('b', { title: 'Beta', created: 300, lastOpened: 10, percent: 20 }),
    resource('a', { title: 'Alpha', created: 100, lastOpened: 30, percent: 80 }),
    resource('c', { title: 'Gamma', created: 200, lastOpened: 20, percent: 50 }),
  ];
  assert.deepEqual(sortResources(items, 'recent').map(item => item.id), ['a', 'c', 'b']);
  assert.deepEqual(sortResources(items, 'added').map(item => item.id), ['b', 'c', 'a']);
  assert.deepEqual(sortResources(items, 'progress').map(item => item.id), ['a', 'c', 'b']);
  assert.deepEqual(sortResources(items, 'title').map(item => item.id), ['a', 'b', 'c']);
  assert.deepEqual(sortResources(items, 'unknown').map(item => item.id), ['a', 'c', 'b']);
});

test('筛选组合搜索、类型与分组，空查询返回全部', () => {
  const items = [
    resource('a', { title: '线性代数', filename: 'linear.mp4', kind: 'video', collection: '学习' }),
    resource('b', { title: '人类简史', kind: 'book', collection: '' }),
    resource('c', { title: '深度学习', kind: 'pdf', collection: '阅读' }),
  ];
  assert.equal(filterResources(items, {}).length, 3);
  assert.deepEqual(filterResources(items, { query: 'LINEAR' }).map(item => item.id), ['a']);
  assert.deepEqual(filterResources(items, { type: 'pdf' }).map(item => item.id), ['c']);
  assert.deepEqual(filterResources(items, { group: '阅读' }).map(item => item.id), ['c']);
  assert.deepEqual(filterResources(items, { group: '未分组' }).map(item => item.id), ['b']);
  assert.equal(grouping(items[1]), '未分组');
  assert.equal(filterResources(items, { group: '' }).length, 3);
  const namedAll = resource('d', { title: '同名分组', collection: 'all' });
  assert.deepEqual(filterResources([...items, namedAll], { group: 'all' }).map(item => item.id), ['d']);
});

test('继续阅读排除当前资料，只保留有打开记录的项', () => {
  const items = [
    resource('a', { lastOpened: 30 }),
    resource('b', { lastOpened: 20 }),
    resource('c', { lastOpened: 0 }),
    resource('d', { lastOpened: 10 }),
  ];
  assert.deepEqual(continueItems(items, 'a').map(item => item.id), ['b', 'd']);
  assert.deepEqual(continueItems(items, 'a', 1).map(item => item.id), ['b']);
  assert.deepEqual(continueItems([], 'a'), []);
});

test('标注计数忽略未知类型与空记录', () => {
  assert.deepEqual(annotationCounts(null), { bookmark: 0, highlight: 0, note: 0 });
  assert.deepEqual(annotationCounts([
    { type: 'bookmark' }, { type: 'highlight' }, { type: 'highlight' }, { type: 'note' }, { type: 'other' }, null,
  ]), { bookmark: 1, highlight: 2, note: 1 });
});

test('详情统计覆盖视频与书籍，并标记待加载的标注计数', () => {
  const video = detailStatItems(resource('v', {
    kind: 'video', duration: 2712, position: 1180, lastOpened: 10,
    cues: [{ text: 'a' }, { text: 'b' }], transcript: '逐字稿内容',
  }));
  const labels = video.map(item => item.label);
  assert.deepEqual(labels, ['格式', '分组', '大小', '最近学习', '时长', '上次位置', '字幕', '逐字稿']);
  assert.equal(video.find(item => item.label === '字幕').value, '2 句');
  assert.equal(video.find(item => item.label === '逐字稿').value, '5 字');

  const pending = detailStatItems(resource('b', { pageCount: 320 }));
  assert.equal(pending.find(item => item.label === '页数').value, '320 页');
  assert.equal(pending.find(item => item.label === '书签').pending, true);
  assert.equal(pending.find(item => item.label === '书签').value, '');

  const loaded = detailStatItems(resource('b', { pageCount: 320 }), { bookmark: 2, highlight: 3, note: 1 });
  assert.equal(loaded.find(item => item.label === '书签').value, '2');
  assert.equal(loaded.find(item => item.label === '笔记').pending, false);
});

test('文件大小格式化为中文常用单位', () => {
  assert.equal(formatSize(0), '—');
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(2048), '2 KB');
  assert.equal(formatSize(15728640), '15 MB');
  assert.equal(formatSize(3221225472), '3 GB');
});

test('阅读记录优先从项目资料解析，找不到时回退旧资料库', () => {
  const state = {
    sources: [{ id: 's1', projectId: 'p1', kind: 'pdf' }],
    resources: [{ id: 's1', kind: 'book' }, { id: 'r1', kind: 'video' }],
  };
  assert.equal(findReadingRecord(state, 's1').kind, 'pdf', '项目资料优先于同名旧资料');
  assert.equal(findReadingRecord(state, 'r1').kind, 'video');
  assert.equal(findReadingRecord(state, 'missing'), null);
  assert.equal(findReadingRecord(null, 's1'), null);
  assert.equal(isReaderKind('pdf'), true);
  assert.equal(isReaderKind('book'), true);
  assert.equal(isReaderKind('video'), false);
});
