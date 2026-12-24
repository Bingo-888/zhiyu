import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSearchArrival, type SearchArrival } from '@zhiyu/storage';
import {
  arrivalForDestination,
  arrivalFromSearchString,
  arrivalOutlineChapterIds,
  parseSearchArrivalParam,
  projectArrivalPath,
  searchArrivalFitsDestination,
} from '../app/lib/search-arrival.ts';
import { searchArrivalScrollBlock } from '../app/lib/use-search-arrival-focus.ts';

const projectId = '项目/甲 乙';
const card: SearchArrival = { kind: 'card', id: 'card:1 / 2' };
const question: SearchArrival = { kind: 'question', id: 'quest:甲', parentId: 'quiz:1 /乙' };

test('projectArrivalPath：非项目条目把 focus 编入查询，项目结果保持普通路径', () => {
  const cardPath = projectArrivalPath(projectId, 'cards', card);
  assert.ok(cardPath.includes('/cards?focus='));
  const url = new URL(cardPath, 'https://example.test');
  assert.equal(url.pathname, '/project/%E9%A1%B9%E7%9B%AE%2F%E7%94%B2%20%E4%B9%99/cards');
  assert.deepEqual(parseSearchArrival(url.searchParams.get('focus')), card);

  const questionPath = projectArrivalPath(projectId, 'quizzes', question);
  const questionUrl = new URL(questionPath, 'https://example.test');
  assert.deepEqual(
    parseSearchArrival(questionUrl.searchParams.get('focus')),
    question,
    '题目 focus 必须往返保留 parentId 与自身 id（含冒号、空格）',
  );

  assert.equal(projectArrivalPath(projectId, 'home', null), '/project/%E9%A1%B9%E7%9B%AE%2F%E7%94%B2%20%E4%B9%99');
  assert.equal(projectArrivalPath(projectId, 'outline', undefined), '/project/%E9%A1%B9%E7%9B%AE%2F%E7%94%B2%20%E4%B9%99/outline');
});

test('projectArrivalPath：目的地不匹配或无法编码时只返回干净地址', () => {
  // 卡片不能抵达资料页；这里的保护同时阻止把坏 focus 带到错误弹窗/页面。
  assert.equal(
    projectArrivalPath(projectId, 'sources', card),
    '/project/%E9%A1%B9%E7%9B%AE%2F%E7%94%B2%20%E4%B9%99/sources',
  );
  assert.equal(
    projectArrivalPath(projectId, 'outline', { kind: 'task', id: '' }),
    '/project/%E9%A1%B9%E7%9B%AE%2F%E7%94%B2%20%E4%B9%99/outline',
  );
  assert.ok(searchArrivalFitsDestination(card, 'cards'));
  assert.equal(searchArrivalFitsDestination(card, 'sources'), false);
  assert.equal(searchArrivalFitsDestination(null, 'cards'), false);
});

test('from URL/Next searchParams：只接受单个合法字符串且必须与页签匹配', () => {
  assert.deepEqual(parseSearchArrivalParam('card:abc'), { kind: 'card', id: 'abc' });
  assert.equal(parseSearchArrivalParam(['card:abc']), null, '重复参数数组被忽略');
  assert.equal(parseSearchArrivalParam(undefined), null);
  assert.equal(parseSearchArrivalParam(123), null);
  assert.equal(parseSearchArrivalParam('card:abc:extra'), null, '多余段拒绝');
  assert.equal(parseSearchArrivalParam('unknown:abc'), null);
  assert.equal(parseSearchArrivalParam('card:%E0%A4%A'), null, '坏编码拒绝');

  assert.deepEqual(arrivalForDestination('card:abc', 'cards'), { kind: 'card', id: 'abc' });
  assert.equal(arrivalForDestination('card:abc', 'outline'), null, '不匹配目的地视为无抵达');
  assert.equal(arrivalForDestination(['card:abc'], 'cards'), null);
  assert.equal(arrivalForDestination('', 'cards'), null);

  assert.deepEqual(
    arrivalFromSearchString('?focus=question%3Aquiz%201%3Aq%201&foo=1', 'quizzes'),
    { kind: 'question', id: 'q 1', parentId: 'quiz 1' },
  );
  assert.equal(arrivalFromSearchString('?focus=question%3Aq%201', 'quizzes'), null);
  assert.equal(arrivalFromSearchString('?q=x', 'quizzes'), null);
  assert.equal(
    arrivalFromSearchString('?focus=card:first&focus=card:second', 'cards'),
    null,
    '重复 focus 与服务端同样视为无效，不取第一个',
  );
  assert.equal(arrivalFromSearchString('?focus=card:first&focus=', 'cards'), null);
  assert.deepEqual(
    arrivalFromSearchString('?focus=card%3Afirst&q=%E7%9F%A9%E9%98%B5', 'cards'),
    { kind: 'card', id: 'first' },
  );
});

const nestedChapters = [
  { id: 'root', title: '根', parent_id: null },
  { id: 'mid', title: '中', parent_id: 'root' },
  { id: 'leaf', title: '叶', parent_id: 'mid' },
];
const nestedTasks = [
  { id: 'task-leaf', chapter_id: 'leaf' },
  { id: 'task-root', chapter_id: 'root' },
];

test('arrivalOutlineChapterIds：目录章节只展开父链，任务展开所在章节及父链（snake_case 行）', () => {
  const chapterArrival: SearchArrival = { kind: 'chapter', id: 'leaf' };
  assert.deepEqual(arrivalOutlineChapterIds(nestedChapters, nestedTasks, chapterArrival), ['mid', 'root']);
  assert.deepEqual(
    arrivalOutlineChapterIds(nestedChapters, nestedTasks, { kind: 'chapter', id: 'root' }),
    [],
  );
  assert.deepEqual(
    arrivalOutlineChapterIds(nestedChapters, nestedTasks, { kind: 'task', id: 'task-leaf' }),
    ['leaf', 'mid', 'root'],
    '任务先展开所在章节，再向上展开所有祖先',
  );
  assert.deepEqual(
    arrivalOutlineChapterIds(nestedChapters, nestedTasks, { kind: 'task', id: 'task-root' }),
    ['root'],
  );
});

test('arrivalOutlineChapterIds：兼容驼峰字段，缺失/坏数据/成环不会死循环', () => {
  const camelChapters = [
    { id: 'a', parentId: null },
    { id: 'b', parentId: 'a' },
    { id: 'c', parentId: 'b' },
  ];
  assert.deepEqual(
    arrivalOutlineChapterIds(camelChapters, [{ id: 't', chapterId: 'c' }], {
      kind: 'task',
      id: 't',
    }),
    ['c', 'b', 'a'],
  );
  assert.deepEqual(
    arrivalOutlineChapterIds(nestedChapters, nestedTasks, { kind: 'chapter', id: 'missing' }),
    [],
  );
  assert.deepEqual(
    arrivalOutlineChapterIds(nestedChapters, nestedTasks, { kind: 'task', id: 'missing' }),
    [],
  );
  assert.deepEqual(
    arrivalOutlineChapterIds(nestedChapters, nestedTasks, card),
    [],
    '非目录目标不触碰折叠集合',
  );
  const cycle = [
    { id: 'x', parent_id: 'y' },
    { id: 'y', parent_id: 'x' },
  ];
  assert.deepEqual(
    arrivalOutlineChapterIds(cycle, [{ id: 't', chapter_id: 'x' }], { kind: 'task', id: 't' }),
    ['x', 'y'],
  );
});

test('容器型抵达目标高于视口 72% 时对齐起始边，普通行仍居中', () => {
  assert.equal(searchArrivalScrollBlock(300, 844), 'center');
  assert.equal(searchArrivalScrollBlock(600, 844), 'center');
  assert.equal(searchArrivalScrollBlock(608, 844), 'start');
  assert.equal(searchArrivalScrollBlock(2400, 844), 'start');
  assert.equal(searchArrivalScrollBlock(Number.NaN, Number.NaN), 'center');
});
