import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type {
  ProjectCardsModel,
  ProjectOutlineChapter,
  ProjectOutlineTask,
  ProjectQuizzesModel,
  SearchArrival,
} from '@zhiyu/storage';
import {
  arrivalScrollTarget,
  cardsArrivalExists,
  excerptArrivalExists,
  outlineArrivalExists,
  outlineArrivalExpansion,
  quizzesArrivalTarget,
  scheduleSearchArrivalFocus,
  searchArrivalHighlight,
  searchArrivalKey,
  sourceArrivalExists,
  type ArrivalFocusScheduler,
} from '../src/search-arrival-native.ts';
import {
  createSearchOrigin,
  createSearchSession,
  emptySearchQuery,
  restoredSearchResultKey,
  searchReturnState,
  workspaceBackTarget,
} from '../src/search-session.ts';

const read = (name: string) =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

function task(id: string, chapterId: string, title = id): ProjectOutlineTask {
  return {
    id,
    chapterId,
    kind: 'deck',
    kindLabel: '牌组',
    title,
    summary: '摘要',
    completed: false,
    status: 'pending',
    statusLabel: '待完成',
  };
}

function chapter(
  id: string,
  parentId: string | null,
  tasks: ProjectOutlineTask[] = [],
  children: ProjectOutlineChapter[] = [],
): ProjectOutlineChapter {
  return {
    id,
    parentId,
    depth: parentId ? 2 : 1,
    number: '1',
    title: id,
    done: 0,
    total: tasks.length,
    tasks,
    children,
  };
}

// a ─ b ─ c(tasks: t-c)
//   └ d(tasks: t-d)
const outline: ProjectOutlineChapter[] = [
  chapter('a', null, [], [
    chapter('b', 'a', [], [
      chapter('c', 'b', [task('t-c', 'c')]),
    ]),
    chapter('d', 'a', [task('t-d', 'd')]),
  ]),
];

test('目录抵达展开：章节只展开祖先、任务点连同所属章节一起展开，缺失或非目录为空', () => {
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'chapter', id: 'c' }), ['b', 'a']);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'chapter', id: 'b' }), ['a']);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'chapter', id: 'a' }), []);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'task', id: 't-c' }), ['c', 'b', 'a']);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'task', id: 't-d' }), ['d', 'a']);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'chapter', id: 'gone' }), []);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'task', id: 'gone' }), []);
  assert.deepEqual(outlineArrivalExpansion(outline, { kind: 'card', id: 'c' }), []);
  assert.deepEqual(outlineArrivalExpansion([], { kind: 'chapter', id: 'a' }), []);

  assert.equal(outlineArrivalExists(outline, { kind: 'chapter', id: 'c' }), true);
  assert.equal(outlineArrivalExists(outline, { kind: 'chapter', id: 'gone' }), false);
  assert.equal(outlineArrivalExists(outline, { kind: 'task', id: 't-d' }), true);
  assert.equal(outlineArrivalExists(outline, { kind: 'task', id: 'gone' }), false);
  assert.equal(outlineArrivalExists(outline, { kind: 'source', id: 'c' }), false);
});

test('牌组/卡片/测验/题目/资料/摘录目标只按真实 id 命中；题目必须属于 parentId 指定的测验', () => {
  const cardsModel = {
    decks: [
      { id: 'd1', cards: [{ id: 'card1' }, { id: 'card2' }] },
      { id: 'd2', cards: [] },
    ],
  } as unknown as Pick<ProjectCardsModel, 'decks'>;
  assert.equal(cardsArrivalExists(cardsModel, { kind: 'deck', id: 'd1' }), true);
  assert.equal(cardsArrivalExists(cardsModel, { kind: 'deck', id: 'd3' }), false);
  assert.equal(cardsArrivalExists(cardsModel, { kind: 'card', id: 'card2' }), true);
  assert.equal(cardsArrivalExists(cardsModel, { kind: 'card', id: 'd1' }), false);
  assert.equal(cardsArrivalExists(cardsModel, { kind: 'card', id: 'card9' }), false);
  assert.equal(cardsArrivalExists(cardsModel, { kind: 'quiz', id: 'd1' }), false);

  const quizzesModel = {
    quizzes: [
      { id: 'q1', quiz: { questions: [{ id: 'qq1' }, { id: 'qq2' }] } },
      { id: 'q2', quiz: { questions: [] } },
    ],
  } as unknown as Pick<ProjectQuizzesModel, 'quizzes'>;
  assert.deepEqual(quizzesArrivalTarget(quizzesModel, { kind: 'quiz', id: 'q1' }), {
    quizId: 'q1',
    questionId: null,
  });
  assert.equal(quizzesArrivalTarget(quizzesModel, { kind: 'quiz', id: 'gone' }), null);
  assert.deepEqual(
    quizzesArrivalTarget(quizzesModel, { kind: 'question', id: 'qq2', parentId: 'q1' }),
    { quizId: 'q1', questionId: 'qq2' },
  );
  assert.equal(
    quizzesArrivalTarget(quizzesModel, { kind: 'question', id: 'qq2', parentId: 'q2' }),
    null,
    '题目换了所属测验不能张冠李戴',
  );
  assert.equal(
    quizzesArrivalTarget(quizzesModel, { kind: 'question', id: 'qq9', parentId: 'q1' }),
    null,
  );
  assert.equal(quizzesArrivalTarget(quizzesModel, { kind: 'question', id: 'qq1', parentId: 'gone' }), null);
  assert.equal(quizzesArrivalTarget(quizzesModel, { kind: 'deck', id: 'd1' }), null);

  const sources = [{ id: 's1' }, { id: 's2' }];
  assert.equal(sourceArrivalExists(sources, { kind: 'source', id: 's2' }), true);
  assert.equal(sourceArrivalExists(sources, { kind: 'source', id: 's3' }), false);
  assert.equal(sourceArrivalExists(sources, { kind: 'excerpt', id: 's1' }), false);
  const excerpts = [{ id: 'e1' }];
  assert.equal(excerptArrivalExists(excerpts, { kind: 'excerpt', id: 'e1' }), true);
  assert.equal(excerptArrivalExists(excerpts, { kind: 'excerpt', id: 'e2' }), false);
  assert.equal(excerptArrivalExists(excerpts, { kind: 'source', id: 'e1' }), false);
});

test('抵达静态高亮只用共享语义色（强调底+强调描边），不写死颜色也不依赖动效', () => {
  const colors = { accent: '#116655', accentSoft: '#d7efe8' };
  const style = searchArrivalHighlight(colors);
  assert.equal(style.backgroundColor, colors.accentSoft);
  assert.equal(style.borderColor, colors.accent);
  assert.equal(style.borderWidth, 1);
  assert.equal(JSON.stringify(style).includes('opacity'), false);
  assert.equal(JSON.stringify(style).includes('animation'), false);
  assert.notEqual(searchArrivalHighlight({ accent: '#000', accentSoft: '#111' }).backgroundColor, style.backgroundColor);

  const normal = searchArrivalKey({ kind: 'card', id: 'card1' });
  assert.equal(normal, 'card:card1');
  assert.equal(
    searchArrivalKey({ kind: 'question', id: 'qq1', parentId: 'q1' }),
    'question:q1:qq1',
  );
  assert.notEqual(
    searchArrivalKey({ kind: 'question', id: 'qq1', parentId: 'q1' }),
    searchArrivalKey({ kind: 'question', id: 'qq1', parentId: 'q2' }),
  );
});

test('抵达滚动偏移：已在视口内不动，下方/上方把目标行带到视口约三分之一处并夹紧到 0', () => {
  const viewportHeight = 800;
  // 可视区上下各留 15% = 120px 的呼吸空间。
  assert.equal(
    arrivalScrollTarget({ rowTop: 200, rowHeight: 80, viewportHeight, currentOffset: 0 }),
    0,
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: 100, rowHeight: 80, viewportHeight, currentOffset: 0 }),
    0,
    '紧贴顶部的行放回三分之一处，但不越过 0',
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: 900, rowHeight: 80, viewportHeight, currentOffset: 0 }),
    900 - 240,
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: 1800, rowHeight: 80, viewportHeight, currentOffset: 1000 }),
    1800 - 240,
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: 100, rowHeight: 80, viewportHeight, currentOffset: 1000 }),
    0,
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: 420, rowHeight: 40, viewportHeight, currentOffset: 100 }),
    100,
    '完整落在呼吸区内的行不产生滚动',
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: 790, rowHeight: 40, viewportHeight, currentOffset: 100 }),
    790 - 240,
    '被底部呼吸区截断的行仍会滚到三分之一处',
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: -50, rowHeight: 20, viewportHeight: 0, currentOffset: -30 }),
    0,
  );
  assert.equal(
    arrivalScrollTarget({ rowTop: Number.NaN, rowHeight: 20, viewportHeight: 600, currentOffset: Number.NaN }),
    0,
  );
  // 小视口上下呼吸区收敛到 24px，避免 15% 小于最小值时可视区反相。
  assert.equal(
    arrivalScrollTarget({ rowTop: 40, rowHeight: 20, viewportHeight: 200, currentOffset: 0 }),
    0,
  );
});

function manualScheduler() {
  const queue: Array<() => void> = [];
  const scheduler: ArrivalFocusScheduler = (run) => {
    queue.push(run);
    return () => {
      const index = queue.indexOf(run);
      if (index >= 0) queue.splice(index, 1);
    };
  };
  return { queue, scheduler };
}

test('抵达焦点有限重试：下一帧才尝试、成功只结算一次、耗尽报 false、取消后不再结算', () => {
  const first = manualScheduler();
  let attempts = 0;
  const results: boolean[] = [];
  scheduleSearchArrivalFocus(
    () => {
      attempts += 1;
      return attempts >= 3;
    },
    (found) => results.push(found),
    { retries: 5, scheduler: first.scheduler },
  );
  assert.equal(attempts, 0, '不阻塞数据就绪的同一帧');
  assert.equal(first.queue.length, 1);
  first.queue.shift()!();
  assert.equal(attempts, 1);
  first.queue.shift()!();
  assert.equal(attempts, 2);
  first.queue.shift()!();
  assert.equal(attempts, 3);
  assert.deepEqual(results, [true]);
  assert.equal(first.queue.length, 0, '成功即停，不再排队');

  const second = manualScheduler();
  let failing = 0;
  const failed: boolean[] = [];
  scheduleSearchArrivalFocus(
    () => {
      failing += 1;
      return false;
    },
    (found) => failed.push(found),
    { retries: 2, scheduler: second.scheduler },
  );
  while (second.queue.length > 0) second.queue.shift()!();
  assert.equal(failing, 3, '首次尝试 + 2 次重试');
  assert.deepEqual(failed, [false], '全部失败只结算一次');

  const third = manualScheduler();
  let cancelledAttempts = 0;
  const cancelledResults: boolean[] = [];
  const cancel = scheduleSearchArrivalFocus(
    () => {
      cancelledAttempts += 1;
      return false;
    },
    (found) => cancelledResults.push(found),
    { retries: 5, scheduler: third.scheduler },
  );
  cancel();
  while (third.queue.length > 0) third.queue.shift()!();
  assert.equal(cancelledAttempts, 0);
  assert.deepEqual(cancelledResults, []);

  const fourth = manualScheduler();
  let cancelAfterFirst = () => {};
  const lateResults: boolean[] = [];
  cancelAfterFirst = scheduleSearchArrivalFocus(
    () => {
      cancelAfterFirst();
      return false;
    },
    (found) => lateResults.push(found),
    { retries: 5, scheduler: fourth.scheduler },
  );
  fourth.queue.shift()!();
  while (fourth.queue.length > 0) fourth.queue.shift()!();
  assert.deepEqual(lateResults, [], '回调内取消后不再重试或结算');
});

test('回查会话：点击结果冻结查询/范围/触发结果/滚动位置；顶层返回只认同一项目的来源', () => {
  assert.deepEqual(emptySearchQuery(), { query: '', scopeProjectId: null });
  const empty = emptySearchQuery();
  empty.query = 'changed';
  assert.equal(emptySearchQuery().query, '', '每次返回新对象');

  const session = createSearchSession({
    query: '特征值',
    scopeProjectId: 'p1',
    resultKey: 'card:p1:card1',
    scrollY: 512.6,
  });
  assert.deepEqual(session, {
    query: '特征值',
    scopeProjectId: 'p1',
    resultKey: 'card:p1:card1',
    scrollY: 513,
  });
  assert.equal(
    createSearchSession({ query: 'x', scopeProjectId: null, resultKey: '', scrollY: 0 }),
    null,
    '没有触发结果不构成一次回查会话',
  );
  const weirdWindow = createSearchSession({
    query: 'x',
    scopeProjectId: '',
    resultKey: 'card:x',
    scrollY: Number.NaN,
  });
  assert.deepEqual(weirdWindow, {
    query: 'x',
    scopeProjectId: null,
    resultKey: 'card:x',
    scrollY: 0,
  });
  assert.equal(
    createSearchSession({ query: 'x', scopeProjectId: 'p1', resultKey: 'card:x', scrollY: -40 })?.scrollY,
    0,
  );

  assert.equal(createSearchOrigin('', session), null);
  assert.equal(createSearchOrigin('p1', null), null);
  const origin = createSearchOrigin('p1', session);
  assert.ok(origin);
  assert.equal(origin.projectId, 'p1');

  assert.equal(workspaceBackTarget(origin, 'p1'), 'search');
  assert.equal(workspaceBackTarget(origin, 'p2'), 'list', '另一个项目不能误返搜索');
  assert.equal(workspaceBackTarget(origin, null), 'list');
  assert.equal(workspaceBackTarget(origin, undefined), 'list');
  assert.equal(workspaceBackTarget(null, 'p1'), 'list', '普通项目回项目列表');

  assert.deepEqual(searchReturnState(origin), {
    query: '特征值',
    scopeProjectId: 'p1',
    restore: { resultKey: 'card:p1:card1', scrollY: 513 },
  });

  const items = [{ key: 'card:p1:card1' }, { key: 'question:q1:qq1' }];
  assert.equal(restoredSearchResultKey(items, 'question:q1:qq1'), 'question:q1:qq1');
  assert.equal(restoredSearchResultKey(items, 'card:p1:gone'), null);
  assert.equal(restoredSearchResultKey([], 'card:p1:card1'), null);
  assert.equal(restoredSearchResultKey(items, ''), null);
});

test('源码契约：查询/范围受控，回查重新读取语料后才恢复滚动与焦点，来源在显式离开时清除', () => {
  const app = read('app.tsx');
  const search = read('search.tsx');
  const workspace = read('workspace.tsx');
  const outline = read('outline-section.tsx');
  const cards = read('cards-section.tsx');
  const quizzes = read('quizzes-section.tsx');
  const sources = read('sources-section.tsx');
  const excerpts = read('excerpts-section.tsx');

  // 受控：NativeSearch 自己不再持有 query/scope 状态。
  assert.doesNotMatch(search, /setQuery\(|setScopeProjectId\(/);
  assert.match(search, /onChangeText=\{\(value\) => onQueryChange\(clipUnifiedSearchQuery\(value\)\)\}/);
  assert.match(search, /onRestoreScroll\?\.\(restore\.scrollY\);/);
  // 返回搜索时由 App 重新读取语料（绝不是复用旧 searchCorpus）。
  assert.match(app, /function workspaceTopBack\(\) \{[\s\S]*?setSearchOpen\(true\);\s*setSearchLoading\(true\);\s*setSearchCorpus\(null\);\s*setSearchError\(''\);[\s\S]*?void loadSearchCorpus\(repo\);/);
  assert.match(app, /setSearchQuery\(returned\.query\);\s*setSearchScopeProjectId\(returned\.scopeProjectId\);\s*setSearchRestore\(returned\.restore\);/);
  // 显式离开：每个入口都清检索来源（同一函数体里有 setSearchOrigin(null)）。
  for (const [name, next] of [
    ['function openInsights()', 'function startTodayReview()'],
    ['function startTodayReview()', 'function openSearch()'],
    ['function openProject(project: Project)', 'function openSearchResult(result: UnifiedSearchResult)'],
  ] as const) {
    const from = app.indexOf(name);
    const to = app.indexOf(next, from + name.length);
    assert.ok(from >= 0 && to > from, `找不到 ${name}`);
    assert.match(app.slice(from, to), /setSearchOrigin\(null\);/, `${name} 必须清掉检索来源`);
  }
  for (const [name, next] of [
    ['const exitTodayReview = useCallback', 'const exitInsights = useCallback'],
    ['const exitInsights = useCallback', 'const clearSearchOrigin = useCallback'],
    ['const exitSearch = useCallback', 'const handleReviewPending'],
  ] as const) {
    const from = app.indexOf(name);
    const to = app.indexOf(next, from + name.length);
    assert.ok(from >= 0 && to > from, `找不到 ${name}`);
    assert.match(app.slice(from, to), /setSearchOrigin\(null\);/, `${name} 必须清掉检索来源`);
  }
  const nav = app.slice(app.indexOf('function navigate(next: typeof page)'), app.indexOf('function update(key:'));
  assert.match(nav, /if \(active\) \{\s*setAssistantOpen\(false\);\s*setSearchOrigin\(null\);\s*setSearchRestore\(null\);\s*open\(undefined\);/, '底栏/品牌切回项目是显式离开');
  assert.match(nav, /setSearchOrigin\(null\);\s*setSearchRestore\(null\);\s*if \(insightsOpen\) setInsightsOpen\(false\);/, '切到设置等其它页面也清来源');
  assert.match(nav, /if \(searchOpen\) \{\s*setAssistantOpen\(false\);\s*exitSearch\(\);\s*return;\s*\}/, '搜索页同页品牌点击走 exitSearch（回列表并清来源）');

  // 项目路由栈只由 destination 派生；arrival 不进入 routeStack。
  assert.match(workspace, /workspaceLandingStack\(initialLandingRef\.current\.destination\)/);
  assert.doesNotMatch(workspace, /workspaceLandingStack\([^)]*arrival/);
  assert.doesNotMatch(workspace, /pushWorkspaceStack\([^)]*arrival/);
  assert.match(workspace, /if \(!initialLandingApplied\.current\) return undefined;\s*\/\/[^\n]*\n\s*if \(initialLandingRef\.current\?\.arrival\) return undefined;/);

  // 五类面板都等真实数据/列表就绪后处理抵达并聚焦真实行，而不是打开编辑/删除/作答。
  for (const [name, source] of [
    ['outline', outline],
    ['cards', cards],
    ['quizzes', quizzes],
    ['sources', sources],
    ['excerpts', excerpts],
  ] as const) {
    assert.match(source, /scheduleSearchArrivalFocus\(/, `${name} 必须使用有限重试聚焦`);
    assert.match(source, /searchArrivalHighlight\(colors\)/, `${name} 必须用共享令牌静态高亮`);
    assert.match(source, /revealRowRef\.current\?\.\(/, `${name} 必须把真实行交给外层滚动定位`);
    assert.match(source, /revealRow\?: \(row: View \| null \| undefined\) => void;/, `${name} 必须接收 revealRow 回调`);
  }
  // 目录：祖先展开由 Center 应用；章节/任务各自高亮（任务行与章节卡）。
  assert.match(outline, /outlineArrivalExists\(outline\.chapters, arrival\)/);
  assert.match(outline, /const arrivalHere = arrivalTarget\?\.kind === 'task' && arrivalTarget\.id === task\.id;/);
  assert.match(outline, /const arrivalHere =\s*arrivalTarget\?\.kind === 'chapter' && arrivalTarget\.id === chapter\.id;/);
  // 卡片：牌组卡与卡片行高亮；不自动打开模态/复习。
  assert.match(cards, /cardsArrivalExists\(model, arrival\)/);
  assert.match(cards, /const deckArrival =\s*arrivalTarget\?\.kind === 'deck' && arrivalTarget\.id === deck\.id;/);
  assert.match(cards, /const cardArrival =\s*arrivalTarget\?\.kind === 'card' && arrivalTarget\.id === card\.id;/);
  // 测验：题目抵达只展开管理区；不调用 onStart / 作答会话。
  assert.match(quizzes, /quizzesArrivalTarget\(model, arrival\)/);
  assert.match(quizzes, /if \(arrival\.kind === 'question'\) setShowQuestions\(true\);/);
  assert.doesNotMatch(
    quizzes.slice(quizzes.indexOf('export function NativeQuizzesSection'), quizzes.indexOf('function ResultOption')),
    /onStart\(/,
    '抵达处理本身不得进入作答会话',
  );
  // 资料：标题是行内可访问标题（不是内部动作按钮）；打开阅读仍只由显式按钮触发。
  assert.match(sources, /sourceArrivalExists\(workspace\.sources, arrival\)/);
  assert.match(sources, /accessible\s+accessibilityRole="header"[\s\S]*?\{item\.title\}/);
  assert.doesNotMatch(sources, /accessibilityLabel=\{`打开《\$\{item\.title\}》`\}/, '标题不再冒充打开阅读的内部按钮');
  assert.match(sources, /label=\{item\.openLabel\}/);
  // 摘录：等 loading=false 的真实列表就绪后才确认/高亮；读取失败不误报缺失。
  assert.match(excerpts, /if \(!arrival \|\| arrival\.kind !== 'excerpt' \|\| loading\) return undefined;/);
  assert.match(excerpts, /excerptArrivalExists\(model\.items, arrival\)/);
  assert.match(excerpts, /onArrivalResultRef\.current\?\.\(false\)/);
  const excerptsArrival = excerpts.slice(
    excerpts.indexOf('// 统一检索抵达摘录'),
    excerpts.indexOf('// 刷新落定后才尝试聚焦'),
  );
  assert.ok(excerptsArrival.length > 0);
  assert.match(
    excerptsArrival,
    /if \(!model\) \{[\s\S]*?if \(loadError\) \{[\s\S]*?focusNativeView\(headingRef\.current\)[\s\S]*?return undefined;\s*\}\s*arrivalHandledRef\.current = arrival;/,
    '摘录读取失败（loading=false 且 model=null）不得被当作已删除：不消费抵达，重试成功仍可定位',
  );
  assert.doesNotMatch(
    excerptsArrival.slice(0, excerptsArrival.indexOf('arrivalHandledRef.current = arrival;')),
    /onArrivalResultRef\.current\?\.\(false\)/,
    '列表尚未就绪时不得误报缺失',
  );
  // App 的 reveal 回调基于 measureLayout + scrollTo，带有限重试。
  assert.match(app, /row\.measureLayout\(\s*content,/);
  assert.match(app, /if \(attempts < 6\) \{\s*revealTimerRef\.current = setTimeout\(measure, 48\);/);
  assert.match(app, /scroller\.scrollTo\(\{ y: target, animated: false \}\);/);
  assert.match(app, /generation !== revealGenerationRef\.current\) return;/);
  assert.match(app, /cancelWorkspaceReveal\(\);/);
});

test('源码契约：Center 汇报抵达结果前不抢播页级文案，成功/缺失播报用共享协议文案', () => {
  const workspace = read('workspace.tsx');
  const slice = (start: string, end: string) => {
    const from = workspace.indexOf(start);
    const to = workspace.indexOf(end, from + start.length);
    assert.ok(from >= 0 && to > from, `找不到 ${start}`);
    return workspace.slice(from, to);
  };
  const landingStart = workspace.indexOf(
    'if (!initialLandingApplied.current || landingConsumedRef.current) return;',
  );
  const landingEnd = workspace.indexOf('const destination = landing', landingStart);
  assert.ok(landingStart >= 0 && landingEnd > landingStart);
  const landing = workspace.slice(landingStart, landingEnd);
  assert.match(landing, /if \(landing\?\.arrival\) \{[\s\S]*?onInitialLandingConsumed\?\.\(\);\s*return;\s*\}/);
  assert.doesNotMatch(
    landing.slice(landing.indexOf('if (landing?.arrival)')),
    /setLiveMessage/,
    '到达条目不得先播报“已打开…页”再报定位结果',
  );
  const handler = slice('function handleArrivalResult(found: boolean) {', 'const settingsBusyMessage');
  assert.match(handler, /setArrivalRequest\(null\);\s*setArrivalArmed\(false\);/);
  assert.match(handler, /setLiveMessage\(searchArrivalSuccessMessage\(arrival\)\);/);
  assert.match(handler, /setLiveMessage\(searchArrivalMissingAnnouncement\(arrival\)\);/);
  assert.match(handler, /if \(!focusNativeView\(routeHeadingRef\.current\)\) focusWorkspaceHeading\(\);/);
  assert.doesNotMatch(handler, /setReading\(|openEditor\(|setEditor\(|showModal\(/);
  assert.match(workspace, /if \(found\) \{\s*setLiveMessage\(searchArrivalSuccessMessage\(arrival\)\);/);
});

test('Windows 抵达焦点改用宿主 focus 命令与 focusable，设备冒烟断言真实键盘焦点', () => {
  const focus = read('accessibility-focus.ts');
  const windowsBranch = focus.slice(
    focus.indexOf("if (Platform.OS === 'windows')"),
    focus.indexOf('const handle = findNodeHandle'),
  );
  assert.match(windowsBranch, /const host = target as unknown as \{ focus\?: \(\) => void \};/);
  assert.match(windowsBranch, /const focus = host\.focus\.bind\(host\);/);
  assert.match(windowsBranch, /focus\(\);/);
  assert.match(
    focus,
    /const WINDOWS_FOCUS_RETRY_FRAMES = 4;[\s\S]*?remaining -= 1;\s*if \(remaining > 0\) requestAnimationFrame\(dispatch\);/,
    'RNW 的 focusable prop 与 focus 命令跨线程提交：首帧派发后须随后续帧重申，避免首次空派发即假成功',
  );
  assert.match(focus, /if \(token !== windowsFocusDispatch\) return;/);
  assert.match(
    read('cards-section.tsx'),
    /arrival\?\.kind === 'card' && arrival\.id === card\.id/,
    '卡片目标在 arrival prop 首次渲染时就应带 Windows focusable，不等本地 arrivalTarget 状态二次提交',
  );
  assert.doesNotMatch(
    windowsBranch.replace(/\/\/[^\n]*/g, ''),
    /AccessibilityInfo\.setAccessibilityFocus/,
    'Windows 不再调用 Fabric 中为 assert(false)/空操作的 accessibility 事件入口',
  );
  for (const panel of [
    'outline-section.tsx',
    'cards-section.tsx',
    'quizzes-section.tsx',
    'sources-section.tsx',
    'excerpts-section.tsx',
  ]) {
    assert.match(read(panel), /\{\*?\.\.\.\(Platform\.OS === 'windows'/, `${panel} 要为抵达目标/标题提供 Windows focusable`);
  }
  assert.match(
    read('search.tsx'),
    /ref=\{headingRef\}\s+\{\.\.\.\(Platform\.OS === 'windows' && headingFocusable \? \{ focusable: true \} : null\)\}\s+accessible\s+accessibilityRole="header"/,
    '搜索标题只在缺失回退时按需可聚焦，不能抢返回恢复的原结果焦点',
  );
  assert.match(read('search.tsx'), /if \(restore\) return undefined;\s*setHeadingFocusable\(true\);/);
  assert.match(
    read('workspace.tsx'),
    /ref=\{projectHeadingRef\}\s+\{\.\.\.\(Platform\.OS === 'windows' && projectHeadingFocusable\s+\? \{ focusable: true \}\s+: null\)\}\s+accessibilityRole="header"/,
    '项目标题只在兜底聚焦时按需可聚焦，不能抢抵达目标焦点',
  );
  assert.match(
    read('workspace.tsx'),
    /if \(initialLandingRef\.current\?\.arrival\) return undefined;\s*if \(Platform\.OS === 'windows'\) setProjectHeadingFocusable\(true\);/,
    '抵达条目时不得提前启用项目标题焦点',
  );
  const windowsSmoke = readFileSync(
    new URL('../../../scripts/smoke-native-windows.ps1', import.meta.url),
    'utf8',
  );
  assert.match(windowsSmoke, /Wait-ElementFocused \$targetCard 8/);
  assert.match(windowsSmoke, /Wait-ElementFocused \$restoredResult 8/);
});

test('Android 抵达冒烟等待真实可见目标行，返回后先核结果再回顶核查询', () => {
  const androidSmoke = readFileSync(
    new URL('../../../scripts/smoke-native-android.py', import.meta.url),
    'utf8',
  );
  const start = androidSmoke.indexOf('def check_search_arrival_android():');
  const end = androidSmoke.indexOf('\ndef close_dialog_if_open', start);
  assert.ok(start >= 0 && end > start);
  const block = androidSmoke.slice(start, end);
  assert.doesNotMatch(
    block,
    /find\('按牌组整理，再专注复习'/,
    '抵达后页头会滚出 uiautomator 可见树，不能把它当成到达成功的前置',
  );
  assert.doesNotMatch(
    block,
    /find\('已定位到卡片'/,
    '隐藏 live region 不在 Android 可见语义树中，不能等待它出现',
  );
  assert.match(block, /card_attrs = find\(result_front, timeout=30\)/);
  assert.match(block, /if card_top >= 0 and card_bottom <= height - int\(72 \* density\):/);
  assert.match(block, /screenshot\('android-search-arrival-card'\)/);
  assert.match(
    block,
    /restored = find\(result_label, timeout=30\)[\s\S]*?screenshot\('android-search-return-restored'\)[\s\S]*?scroll_to_top\(\)[\s\S]*?restored_input = find_edit\('搜索学习内容'\)[\s\S]*?if restored_input\.get\('text'\) != result_front:/,
    '返回恢复先验证真实结果按钮位置，再回顶验证查询仍受控保留',
  );
});

test('显式删除当前项目会清搜索来源并回项目列表，迟到测量在导航时取消', () => {
  const app = read('app.tsx');
  assert.match(
    app,
    /function exitAfterProjectDeleted\(projectId: string\) \{[\s\S]*?clearSearchOrigin\(\);[\s\S]*?setSearchQuery\(''\);[\s\S]*?setOverviews\([\s\S]*?open\(undefined\);[\s\S]*?refreshProjectData\(repo\);/,
  );
  assert.match(app, /onProjectDeleted=\{exitAfterProjectDeleted\}/);
  assert.match(app, /onCancelReveal=\{cancelWorkspaceReveal\}/);
  const workspace = read('workspace.tsx');
  assert.match(workspace, /if \(deleteNavigationRef\.current\) \{\s*deleteNavigationRef\.current = false;\s*if \(onProjectDeleted\) onProjectDeleted\(id\);\s*else back\(\);/);
  assert.ok(
    (workspace.match(/onCancelRevealRef\.current\?\.\(\);/g) ?? []).length >= 4,
    '切页/返回/层级导航与卸载都需取消迟到测量',
  );
});
