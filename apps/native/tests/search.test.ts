import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildUnifiedSearch,
  clipUnifiedSearchQuery,
  MAX_UNIFIED_SEARCH_QUERY_LENGTH,
  type UnifiedSearchDestination,
  type UnifiedSearchFacts,
  type UnifiedSearchOutcome,
  type UnifiedSearchResult,
} from '@zhiyu/storage';
import {
  SEARCH_ALL_PROJECTS_LABEL,
  SEARCH_ANNOUNCEMENT_DELAY_MS,
  SEARCH_BACK_LABEL,
  SEARCH_CLEAR_LABEL,
  SEARCH_EMPTY_QUERY_DESCRIPTION,
  SEARCH_EMPTY_QUERY_TITLE,
  SEARCH_ERROR_TITLE,
  SEARCH_FIELD_SCOPE_NOTE,
  SEARCH_INPUT_HINT,
  SEARCH_INPUT_LABEL,
  SEARCH_LOADING_LABEL,
  SEARCH_NO_PROJECTS_TITLE,
  SEARCH_NO_RESULTS_TITLE,
  SEARCH_PAGE_EYEBROW,
  SEARCH_PAGE_TITLE,
  SEARCH_RETRY_LABEL,
  SEARCH_SCOPE_FALLBACK_MESSAGE,
  SEARCH_SWITCH_ALL_LABEL,
  searchGroupCountLabel,
  searchGroupHiddenCopy,
  searchLandingAnnouncement,
  searchNoResultsDescription,
  searchOpenActionAccessibilityLabel,
  searchOpenActionLabel,
  searchResultAnnouncement,
  searchResultContext,
  searchScopeChipText,
  searchSnippetText,
  searchSummaryText,
} from '../src/search-copy.ts';
import {
  backWorkspaceStack,
  parentWorkspaceRoute,
  workspaceLandingStack,
} from '../src/workspace-navigation.ts';

const read = (name: string) =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const appSource = read('app.tsx');
const searchSource = read('search.tsx');
const searchCopySource = read('search-copy.ts');
const projectsSource = read('projects-section.tsx');
const workspaceSource = read('workspace.tsx');
const navigationSource = read('workspace-navigation.ts');

function between(source: string, start: string, end: string) {
  const from = source.indexOf(start);
  assert.ok(from >= 0, `未找到起点：${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to > from, `未找到终点：${end}`);
  return source.slice(from, to);
}

const facts: UnifiedSearchFacts = {
  projects: [
    { id: 'p1', title: '线性代数', updatedAt: 1_000 },
    { id: 'p2', title: '英语精读', updatedAt: 2_000 },
  ],
  chapters: [
    { id: 'c1', projectId: 'p1', parentId: null, title: '矩阵与特征值', updatedAt: 3_000 },
    { id: 'c2', projectId: 'p2', parentId: null, title: '长难句', updatedAt: 3_100 },
  ],
  tasks: [
    { id: 't1', projectId: 'p1', chapterId: 'c1', title: '矩阵资料任务', taskType: 'material', updatedAt: 4_000 },
    { id: 't2', projectId: 'p1', chapterId: 'c1', title: '特征值牌组任务', taskType: 'deck', updatedAt: 4_100 },
    { id: 't3', projectId: 'p1', chapterId: 'c1', title: '矩阵小测任务', taskType: 'quiz', updatedAt: 4_200 },
  ],
  decks: [
    { id: 'd1', projectId: 'p1', taskPointId: 't2', title: '特征值牌组', updatedAt: 5_000 },
  ],
  quizzes: [{ id: 'q1', projectId: 'p1', taskPointId: 't3', title: '矩阵小测' }],
  sources: [
    { id: 's1', projectId: 'p1', title: '矩阵讲义', filename: 'matrix.pdf', kind: 'pdf', updatedAt: 6_000 },
    { id: 's2', projectId: 'p2', title: '精读文章', filename: 'reading.pdf', kind: 'pdf', updatedAt: 6_100 },
  ],
  cards: [
    {
      id: 'card1',
      projectId: 'p1',
      deckId: 'd1',
      front: '什么是特征值？',
      back: '矩阵作用后的伸缩倍数',
      basis: '定义',
      tags: ['线性代数'],
      updatedAt: 7_000,
    },
    {
      id: 'card2',
      projectId: 'p1',
      deckId: 'd1',
      front: '矩阵可对角化条件',
      back: 'n 个线性无关特征向量',
      basis: null,
      tags: [],
      updatedAt: 7_100,
    },
  ],
  questions: [
    {
      id: 'qq1',
      projectId: 'p1',
      quizId: 'q1',
      questionType: 'single',
      prompt: '下列哪个矩阵一定可对角化？',
      options: ['单位矩阵', '零矩阵'],
      explanation: '矩阵有 n 个线性无关特征向量',
      updatedAt: 8_000,
    },
  ],
  excerpts: [
    {
      id: 'e1',
      projectId: 'p1',
      sourceId: 's1',
      sourceTitle: '矩阵讲义',
      sourceKindLabel: 'PDF',
      kind: 'highlight',
      quote: '矩阵的秩',
      note: '复习秩的定义',
      chapter: '第一章',
      locationLabel: '第 2 页',
      updatedAt: 9_000,
    },
  ],
};

test('搜索纯文案覆盖四态、真实计数、分组溢出、片段与页级动作且不承诺条目定位', () => {
  assert.equal(SEARCH_PAGE_EYEBROW, '跨项目找回');
  assert.equal(SEARCH_PAGE_TITLE, '查找学习内容');
  assert.equal(SEARCH_ALL_PROJECTS_LABEL, '全部项目');
  assert.equal(SEARCH_BACK_LABEL, '返回项目');
  assert.equal(SEARCH_INPUT_LABEL, '搜索学习内容');
  assert.equal(SEARCH_LOADING_LABEL, '正在读取本地学习内容…');
  assert.equal(SEARCH_ERROR_TITLE, '无法读取学习内容');
  assert.equal(SEARCH_RETRY_LABEL, '重试读取');
  assert.equal(SEARCH_NO_PROJECTS_TITLE, '还没有可查找的内容');
  assert.equal(SEARCH_EMPTY_QUERY_TITLE, '输入关键词开始查找');
  assert.equal(SEARCH_NO_RESULTS_TITLE, '没有找到相关结果');
  assert.equal(SEARCH_CLEAR_LABEL, '清空搜索词');
  assert.equal(SEARCH_SWITCH_ALL_LABEL, '改为在全部项目中查找');
  assert.equal(SEARCH_SCOPE_FALLBACK_MESSAGE, '原来选择的项目已不存在，已在全部项目中查找。');
  assert.equal(SEARCH_FIELD_SCOPE_NOTE, '只查找已保存的标题与文本字段；不搜索资料正文、字幕、AI 对话或作答记录。');
  assert.match(SEARCH_INPUT_HINT, /多个词需同时出现/);
  assert.match(SEARCH_INPUT_HINT, /至少一个词已命中内容时补全/);
  assert.match(SEARCH_INPUT_HINT, /单独搜索上下文不会列出其下全部内容/);
  assert.match(SEARCH_EMPTY_QUERY_DESCRIPTION, /选择项目可缩小范围/);
  assert.equal(SEARCH_ANNOUNCEMENT_DELAY_MS, 350);

  assert.equal(searchSummaryText({ total: 0, shown: 0, truncated: false }), '');
  assert.equal(searchSummaryText({ total: 7, shown: 7, truncated: false }), '找到 7 条结果');
  assert.equal(
    searchSummaryText({ total: 27, shown: 16, truncated: true }),
    '找到 27 条结果，显示前 16 条',
  );
  assert.equal(searchResultAnnouncement({ query: '', total: 0, shown: 0, truncated: false }), '');
  assert.equal(
    searchResultAnnouncement({ query: 'missing', total: 0, shown: 0, truncated: false }),
    '没有找到相关结果',
  );
  assert.equal(
    searchResultAnnouncement({ query: '矩阵', total: 27, shown: 16, truncated: true }),
    '找到 27 条结果，显示前 16 条',
  );

  assert.equal(searchGroupCountLabel(5), '5 条');
  assert.equal(searchGroupHiddenCopy(0), '');
  assert.equal(searchGroupHiddenCopy(3), '本组另有 3 条未显示；补充关键词可缩小范围。');
  assert.equal(searchScopeChipText('全部项目', true), '✓ 全部项目');
  assert.equal(searchScopeChipText('线性代数', false), '○ 线性代数');
  assert.match(searchNoResultsDescription(false), /清空关键词/);
  assert.match(searchNoResultsDescription(true), /改为在全部项目中查找/);

  const cardResult: Pick<UnifiedSearchResult, 'kind' | 'projectTitle' | 'context'> = {
    kind: 'card',
    projectTitle: '线性代数',
    context: ['牌组「特征值」'],
  };
  assert.equal(searchResultContext(cardResult), '项目「线性代数」 · 牌组「特征值」');
  assert.equal(
    searchResultContext({ kind: 'project', projectTitle: '线性代数', context: [] }),
    '',
  );
  assert.equal(searchSnippetText(null), '');
  assert.equal(
    searchSnippetText({ label: '背面', text: '矩阵作用后的伸缩倍数', matched: true }),
    '命中「背面」：矩阵作用后的伸缩倍数',
  );
  assert.equal(
    searchSnippetText({ label: '背面', text: 'n 个线性无关特征向量', matched: false }),
    '背面：n 个线性无关特征向量',
  );

  const actions: [UnifiedSearchDestination, string, string][] = [
    ['home', '打开项目', '已打开项目'],
    ['outline', '打开目录', '已打开目录'],
    ['cards', '打开卡片页', '已打开卡片页'],
    ['quizzes', '打开测验列表', '已打开测验列表'],
    ['sources', '打开资料页', '已打开资料页'],
    ['excerpts', '打开摘录本', '已打开摘录本'],
  ];
  for (const [destination, action, announcement] of actions) {
    assert.equal(searchOpenActionLabel(destination), action);
    assert.equal(searchLandingAnnouncement(destination), announcement);
    assert.doesNotMatch(action, /定位|已找到|该卡|该题|具体条目/);
  }
  const cardActionLabel = searchOpenActionAccessibilityLabel({
    kind: 'card',
    projectTitle: '线性代数',
    title: '矩阵的秩是什么？',
    target: { projectId: 'p1', destination: 'cards' },
  });
  assert.equal(cardActionLabel, '打开卡片页：项目「线性代数」的结果「矩阵的秩是什么？」');
  assert.notEqual(
    cardActionLabel,
    searchOpenActionAccessibilityLabel({
      kind: 'card',
      projectTitle: '线性代数',
      title: '矩阵乘法满足交换律吗？',
      target: { projectId: 'p1', destination: 'cards' },
    }),
    '同页多个结果动作的可访问名称各不相同',
  );
  assert.equal(
    searchOpenActionAccessibilityLabel({
      kind: 'project',
      projectTitle: '线性代数',
      title: '线性代数',
      target: { projectId: 'p1', destination: 'home' },
    }),
    '打开项目：线性代数',
  );
  assert.doesNotMatch(searchCopySource, /react-native|from 'react'|@zhiyu\/design|\bAlert\b|\bModal\b/);
});

test('原生接线使用共享即时检索：原文裁剪、空白/全角归一、五组真实计数与未知范围回退', () => {
  const raw = '  ＡＢＣ   矩阵  ';
  assert.equal(clipUnifiedSearchQuery(raw), raw, '裁剪 helper 不 trim、不改写全角或压缩空白');
  const long = '😀'.repeat(MAX_UNIFIED_SEARCH_QUERY_LENGTH + 8);
  const clipped = clipUnifiedSearchQuery(long);
  assert.equal(Array.from(clipped).length, MAX_UNIFIED_SEARCH_QUERY_LENGTH);
  assert.equal(Array.from(clipped).every((char) => char === '😀'), true, '不得拆开代理对');

  const outcome = buildUnifiedSearch(facts, { query: '  矩阵  ' });
  assert.equal(outcome.query, '矩阵');
  assert.deepEqual(
    outcome.groups.map((group) => [group.id, group.label]),
    [
      ['catalog', '项目与目录'],
      ['cards', '卡片与牌组'],
      ['quizzes', '测验与题目'],
      ['sources', '资料'],
      ['excerpts', '摘录'],
    ],
  );
  assert.equal(outcome.total, 8);
  assert.equal(outcome.shown, 8);
  assert.equal(searchSummaryText(outcome), '找到 8 条结果');
  assert.equal(outcome.items.some((result) => result.kind === 'project'), false);
  assert.equal(outcome.items.some((result) => result.kind === 'task' && result.id !== 't1'), false);
  assert.deepEqual(
    outcome.groups.map((group) => group.count),
    [2, 2, 2, 1, 1],
  );
  const card = outcome.items.find((result) => result.kind === 'card' && result.id === 'card1');
  assert.ok(card);
  assert.equal(searchResultContext(card), '项目「线性代数」 · 牌组「特征值牌组」');
  assert.equal(card.snippet?.matched, true);
  assert.equal(searchSnippetText(card.snippet), `命中「${card.snippet?.label}」：${card.snippet?.text}`);
  const question = outcome.items.find((result) => result.kind === 'question');
  assert.ok(question);
  assert.equal(searchOpenActionLabel(question.target.destination), '打开测验列表');
  assert.equal(question.target.destination, 'quizzes');

  const projectOnly = buildUnifiedSearch(facts, { query: '英语精读' });
  assert.equal(projectOnly.total, 1);
  assert.equal(projectOnly.items[0].kind, 'project');
  assert.equal(projectOnly.items[0].id, 'p2');
  const contextAssisted = buildUnifiedSearch(facts, { query: '线性代数 特征值' });
  const deck = contextAssisted.items.find((result) => result.kind === 'deck');
  assert.ok(deck, '上下文项目名可补齐自身字段命中，但不能单独带出子记录');
  assert.equal(deck.id, 'd1');
  const scoped = buildUnifiedSearch(facts, { query: '矩阵', projectId: 'p2' });
  assert.equal(scoped.total, 0);
  const fallback = buildUnifiedSearch(facts, { query: '矩阵', projectId: 'missing-project' });
  assert.equal(fallback.scopeFallback, true);
  assert.equal(fallback.scopeProjectId, null);
  assert.equal(fallback.total, outcome.total);
});

test('根项目页只在项目就绪且有项目时提供低权重入口，不抢主操作也不预取语料', () => {
  assert.match(projectsSource, /const showSearch = status === 'ready' && overviews\.length > 0;/);
  const showStart = projectsSource.indexOf('const showSearch');
  const returnStart = projectsSource.indexOf('return (', showStart);
  const region = projectsSource.slice(showStart, returnStart);
  assert.match(region, /<AppButton\s+label="查找学习内容"[\s\S]*?variant="text"[\s\S]*?onPress=\{onOpenSearch\}/);
  assert.doesNotMatch(region, /variant="primary"|getSearchCorpus|loadSearchCorpus|today|Today|insights|Insights|\d+\s*条/);
  assert.match(projectsSource, /onOpenSearch: \(\) => void;/);
  assert.doesNotMatch(projectsSource, /getSearchCorpus|loadSearchCorpus|NativeSearch/);
  assert.match(
    projectsSource,
    /\{errorBanner\}\s*\{todayRegion\}\s*\{insightsRegion\}\s*\{searchRegion\}\s*\{content\}/,
  );
  const regionStart = projectsSource.indexOf('const searchRegion');
  const todayCueStart = projectsSource.indexOf('function TodayCue(');
  const todayCueEnd = projectsSource.indexOf('function InsightsCue(');
  assert.ok(regionStart > todayCueEnd && todayCueEnd > todayCueStart);
  const todayCue = projectsSource.slice(todayCueStart, todayCueEnd);
  assert.equal((todayCue.match(/variant="primary"/g) ?? []).length, 1);
  assert.match(todayCue, /label="开始今日复习"[\s\S]*?variant="primary"/);

  assert.match(appSource, /onOpenSearch=\{openSearch\}/);
  assert.match(appSource, /onOpen=\{openProject\}/);
  assert.match(appSource, /const pages = \['项目', '设置'\] as const;/);
});

test('App 独立维护搜索状态与请求代次：每次打开清旧重读、失败只写 searchError、启动与刷新不加载', () => {
  for (const line of [
    'const [searchOpen, setSearchOpen] = useState(false);',
    'const [searchCorpus, setSearchCorpus] = useState<UnifiedSearchFacts | null>(null);',
    'const [searchLoading, setSearchLoading] = useState(false);',
    "const [searchError, setSearchError] = useState('');",
    'const searchRequestRef = useRef(0);',
    'const [searchLanding, setSearchLanding] = useState<NativeWorkspaceLanding | null>(null);',
  ]) {
    assert.ok(appSource.includes(line), `缺少独立搜索状态：${line}`);
  }
  assert.equal((appSource.match(/\.getSearchCorpus\(/g) ?? []).length, 1);

  const loadSlice = between(appSource, 'const loadSearchCorpus = useCallback', 'const bootStorage = useCallback');
  assert.match(
    loadSlice,
    /const request = \+\+searchRequestRef\.current;\s*setSearchLoading\(true\);\s*setSearchCorpus\(null\);\s*setSearchError\(''\);/,
  );
  assert.match(loadSlice, /const corpus = await targetRepo\.getSearchCorpus\(\);/);
  assert.equal(
    (loadSlice.match(/if \(!mountedRef\.current \|\| request !== searchRequestRef\.current\) return;/g) ?? []).length,
    2,
    '成功与失败都要校验挂载和最新请求代次',
  );
  assert.match(loadSlice, /setSearchCorpus\(corpus\);/);
  assert.match(
    loadSlice,
    /if \(mountedRef\.current && request === searchRequestRef\.current\) \{\s*setSearchLoading\(false\);/,
    '仅当前代次在 finally 清 loading',
  );
  const catchSlice = between(loadSlice, '} catch {', '} finally {');
  assert.match(catchSlice, /setSearchError\('搜索暂时不可用，请重试'\);/);
  assert.doesNotMatch(catchSlice, /cause|message|String\(|instanceof|\.trim\(/);
  assert.doesNotMatch(catchSlice, /setSearch(?!Error)/);
  assert.doesNotMatch(catchSlice, /today|Today|insights|Insights|reviewPendingRef|setSearchLoading|setSearchCorpus/);
  assert.doesNotMatch(loadSlice, /today|Today|insights|Insights|reviewPendingRef|setOverviews|setProjects|setPage|refreshProjectData/);

  const openSlice = between(appSource, 'function openSearch() {', 'function retrySearch() {');
  assert.match(openSlice, /if \(!repo\) return;\s*setAssistantOpen\(false\);\s*setSearchLanding\(null\);\s*setSearchOpen\(true\);\s*workspaceScrollRef\.current\?\.scrollTo\(\{ y: 0, animated: false \}\);\s*workspaceScrollY\.current = 0;\s*void loadSearchCorpus\(repo\);/);
  assert.doesNotMatch(openSlice, /reviewPendingRef|today|Today|insights|Insights|getSearchCorpus|refreshProjectData/);

  const retrySlice = between(appSource, 'function retrySearch() {', 'function openProject(');
  assert.match(retrySlice, /if \(repo\) void loadSearchCorpus\(repo\);/);
  assert.doesNotMatch(retrySlice, /setSearchCorpus|setSearchError|setSearchOpen|today|Today|insights|Insights/);

  const exitSlice = between(appSource, 'const exitSearch = useCallback', 'const handleReviewPending');
  assert.match(exitSlice, /searchRequestRef\.current \+= 1;/);
  assert.match(exitSlice, /setSearchOpen\(false\);\s*setSearchLoading\(false\);\s*setSearchCorpus\(null\);\s*setSearchError\(''\);/);
  assert.match(exitSlice, /workspaceScrollRef\.current\?\.scrollTo\(\{ y: 0, animated: false \}\);\s*workspaceScrollY\.current = 0;/);
  assert.match(exitSlice, /requestAnimationFrame\(\(\) => focusNativeView\(pageHeadingRef\.current\)\);/);
  assert.doesNotMatch(exitSlice, /reviewPendingRef|today|Today|insights|Insights|refreshProjectData|open\(/);

  const bootSlice = between(appSource, 'const bootStorage = useCallback', 'useEffect(() => {');
  assert.doesNotMatch(bootSlice, /loadSearchCorpus|getSearchCorpus|setSearchOpen|setSearchCorpus/);
  const refreshSlice = between(appSource, 'const refreshProjectData = useCallback', 'const exitTodayReview = useCallback');
  assert.doesNotMatch(refreshSlice, /loadSearchCorpus|getSearchCorpus|setSearch/);
  const retryProjectsSlice = between(appSource, 'function retryProjects()', 'function retryToday()');
  assert.doesNotMatch(retryProjectsSlice, /loadSearchCorpus|getSearchCorpus|setSearch/);
  const exitTodaySlice = between(appSource, 'const exitTodayReview = useCallback', 'const exitInsights = useCallback');
  assert.doesNotMatch(exitTodaySlice, /loadSearchCorpus|getSearchCorpus|setSearch/);
  assert.equal(
    (appSource.match(/loadSearchCorpus\(repo\)/g) ?? []).length,
    2,
    '仅打开与手动重试读取语料',
  );
});

test('导航锁与页头：searchOpen 优先显式退出、切设置只清状态，Today/Insights 顺序与分支保持', () => {
  const nav = between(appSource, 'function navigate(next: typeof page) {', 'function update(key:');
  assert.match(
    nav,
    /^function navigate\(next: typeof page\) \{[\s\S]*?if \(provenanceReadingRef\.current\) return;[\s\S]*?if \(reviewPendingRef\.current\) return;/,
  );
  const sameStart = nav.indexOf('if (next === page) {');
  const insightsAt = nav.indexOf('if (insightsOpen) {', sameStart);
  const todayAt = nav.indexOf('if (todaySession) {', sameStart);
  const activeAt = nav.indexOf('if (active) {', sameStart);
  assert.ok(sameStart >= 0);
  assert.ok(todayAt > insightsAt && activeAt > todayAt);
  const sameSlice = nav.slice(sameStart, nav.indexOf('// 切到设置等其他页面'));
  const searchAt = sameSlice.indexOf('if (searchOpen) {');
  assert.ok(searchAt > 0, '同页项目时应先处理 searchOpen');
  assert.ok(searchAt < sameSlice.indexOf('if (insightsOpen) {'));
  const searchBranch = sameSlice.slice(searchAt, sameSlice.indexOf('if (insightsOpen) {', searchAt));
  assert.match(searchBranch, /if \(searchOpen\) \{\s*setAssistantOpen\(false\);\s*exitSearch\(\);\s*return;\s*\}/);
  assert.doesNotMatch(searchBranch, /setInsightsOpen|setTodaySession|reviewPendingRef|setSearchOpen/);
  assert.doesNotMatch(searchBranch, /focusNativeView|scrollTo|loadSearchCorpus/);

  const switchStart = nav.indexOf('// 切到设置等其他页面');
  const closeInsightsAt = nav.indexOf('if (insightsOpen) setInsightsOpen(false);', switchStart);
  const switchSearch = nav.slice(switchStart, closeInsightsAt);
  assert.match(switchSearch, /if \(searchOpen\) \{[\s\S]*?searchRequestRef\.current \+= 1;[\s\S]*?setSearchOpen\(false\);[\s\S]*?setSearchCorpus\(null\);[\s\S]*?setSearchError\(''\);[\s\S]*?\}/);
  assert.doesNotMatch(switchSearch, /focusNativeView|scrollTo|workspaceScrollRef|exitSearch|exitInsights|todaySession|setTodaySession/);
  assert.match(
    nav,
    /if \(insightsOpen\) setInsightsOpen\(false\);\s*if \(todaySession\) exitTodayReview\(\);\s*setPage\(next\);/,
  );
  assert.match(nav, /if \(next === '项目' && repo\) \{\s*refreshProjectData\(repo\);/);
  assert.doesNotMatch(nav, /loadSearchCorpus|getSearchCorpus/);

  assert.match(
    appSource,
    /!\(page === '项目' && \(active \|\| todaySession \|\| insightsOpen \|\| searchOpen\)\)/,
  );
  const projectBranch = appSource.indexOf("{page === '项目' ? (");
  const todayRender = appSource.indexOf('todaySession && repo ? (', projectBranch);
  const activeRender = appSource.indexOf('active && repo ? (', todayRender);
  const insightsRender = appSource.indexOf('insightsOpen ? (', activeRender);
  const searchRender = appSource.indexOf('searchOpen ? (', insightsRender);
  const projectsRender = appSource.indexOf('<ProjectsSection', searchRender);
  assert.ok(projectBranch >= 0 && todayRender > projectBranch);
  assert.ok(activeRender > todayRender && insightsRender > activeRender);
  assert.ok(searchRender > insightsRender && projectsRender > searchRender);

  const insightsSlice = appSource.slice(insightsRender, searchRender);
  assert.match(insightsSlice, /<NativeInsights/);
  assert.match(insightsSlice, /onExit=\{exitInsights\}/);
  const searchSlice = appSource.slice(searchRender, projectsRender);
  for (const prop of [
    'corpus={searchCorpus}',
    'loading={searchLoading}',
    'error={searchError}',
    'onRetry={retrySearch}',
    'onExit={exitSearch}',
    'onOpenResult={openSearchResult}',
    'colors={colors}',
    'appearanceStyle={style}',
    'motion={motion}',
    'theme={theme}',
    'windowWidth={width}',
  ]) {
    assert.ok(searchSlice.includes(prop), `NativeSearch 缺少接线 ${prop}`);
  }
  assert.doesNotMatch(searchSlice, /repo=\{repo\}|\brepo\b/);
  assert.match(appSource, /insightsOpen \? \([\s\S]*?\) : searchOpen \? \(/);
});

test('NativeSearch 是只读页：共享组件、四态互斥、即时过滤、输入保留、范围芯片与可访问实时播报', () => {
  const propsBlock = between(searchSource, 'export type NativeSearchProps', 'function SearchScopeChip');
  assert.match(propsBlock, /corpus: UnifiedSearchFacts \| null;/);
  assert.match(propsBlock, /loading: boolean;/);
  assert.match(propsBlock, /error: string;/);
  assert.match(propsBlock, /onRetry: \(\) => void;/);
  assert.match(propsBlock, /onExit: \(\) => void;/);
  assert.match(propsBlock, /onOpenResult: \(result: UnifiedSearchResult\) => void;/);
  assert.doesNotMatch(propsBlock, /\brepo\b|ProjectRepository/);

  assert.doesNotMatch(
    searchSource,
    /\brepo\b|ProjectRepository|getSearchCorpus|getSearch|reviewCard|createCard|createProject|renameProject|deleteProject|saveAnnotation|createCardFromAnnotation|updateReaderPreferences|scheduleCovers/,
  );
  assert.doesNotMatch(searchSource, /\bModal\b|\bAlert\b|Alert\.alert|\bAnimated\b|Easing|<TextInput\s|numberOfLines|autoFocus|Keyboard|accessibilityRole="status"|accessibilityRole="alert"/);
  assert.doesNotMatch(searchSource, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  assert.doesNotMatch(searchSource, /borderRadius:\s*(?:['"\d])/);
  assert.doesNotMatch(searchSource, /\.trim\(\)/);

  for (const component of [
    'AppButton',
    'AppTextField',
    'Badge',
    'SurfaceCard',
    'LoadingState',
    'EmptyState',
    'ErrorState',
    'FeedbackPressable',
  ]) {
    assert.match(searchSource, new RegExp(`\\b${component}\\b`), `缺少共享组件 ${component}`);
  }
  assert.match(searchSource, /layout\.readingMaxWidth/);
  assert.match(searchSource, /styleTokens\[appearanceStyle\]/);
  assert.match(searchSource, /windowWidth < 600/);
  assert.match(searchSource, /const readyCorpus =\s*!loading && !error && corpus && corpus\.projects\.length > 0 \? corpus : null;/);

  const outcomeStart = searchSource.indexOf('const outcome = useMemo');
  const outcomeEnd = searchSource.indexOf('useEffect(', outcomeStart);
  const outcomeBlock = searchSource.slice(outcomeStart, outcomeEnd);
  assert.match(
    outcomeBlock,
    /buildUnifiedSearch\(readyCorpus, \{\s*query,\s*projectId: scopeProjectId,\s*\}\)/,
  );
  assert.match(outcomeBlock, /\[readyCorpus, query, scopeProjectId\]/);
  assert.doesNotMatch(outcomeBlock, /setTimeout|setInterval/);
  assert.ok(outcomeStart >= 0 && outcomeEnd > outcomeStart);

  assert.match(
    searchSource,
    /useEffect\(\(\) => \{\s*const frame = requestAnimationFrame\(\(\) => \{\s*focusNativeView\(headingRef\.current\);\s*\}\);\s*return \(\) => cancelAnimationFrame\(frame\);\s*\}, \[\]\);/,
    '进入页面只把焦点交给标题，不弹软键盘',
  );
  assert.match(
    searchSource,
    /if \(Platform\.OS !== 'android'\) return undefined;\s*const subscription = BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{\s*onExit\(\);\s*return true;\s*\}\);\s*return \(\) => subscription\.remove\(\);/,
  );
  assert.equal((searchSource.match(/inputRef\.current\?\.focus\(\)/g) ?? []).length, 2);
  assert.doesNotMatch(searchSource, /focusNativeView\(inputRef/);

  const clearSlice = between(searchSource, 'function clearQuery() {', 'function switchToAllProjects() {');
  assert.match(clearSlice, /setQuery\(''\);\s*requestAnimationFrame\(\(\) => \{\s*inputRef\.current\?\.focus\(\);\s*\}\);/);
  assert.doesNotMatch(clearSlice, /setScopeProjectId|Keyboard/);
  const switchSlice = between(searchSource, 'function switchToAllProjects() {', 'let content;');
  assert.match(switchSlice, /setScopeProjectId\(null\);\s*requestAnimationFrame\(\(\) => \{\s*inputRef\.current\?\.focus\(\);\s*\}\);/);

  const fields = between(searchSource, '<AppTextField', '/>');
  assert.match(fields, /ref=\{inputRef\}/);
  assert.match(fields, /label=\{SEARCH_INPUT_LABEL\}/);
  assert.match(fields, /accessibilityHint=\{SEARCH_INPUT_HINT\}/);
  assert.match(fields, /value=\{query\}/);
  assert.match(fields, /onChangeText=\{\(value\) => setQuery\(clipUnifiedSearchQuery\(value\)\)\}/);
  assert.match(fields, /multiline=\{false\}/);
  assert.match(searchSource, /\{query\.length > 0 \? \(\s*<AppButton\s+label=\{SEARCH_CLEAR_LABEL\}\s+variant="text"\s+onPress=\{clearQuery\}/);

  const chipSlice = between(searchSource, 'function SearchScopeChip(', 'export function NativeSearch(');
  assert.match(chipSlice, /<FeedbackPressable/);
  assert.match(chipSlice, /accessibilityLabel=\{label\}/);
  assert.match(chipSlice, /accessibilityState=\{\{ selected \}\}/);
  assert.match(chipSlice, /searchScopeChipText\(label, selected\)/);
  assert.match(chipSlice, /minHeight: tokens\.density\.minTarget/);
  assert.match(chipSlice, /minWidth: tokens\.density\.minTarget/);
  assert.match(chipSlice, /borderRadius: tokens\.radii\.pill/);
  assert.match(chipSlice, /colors\.accentSoft/);

  const contentSlice = between(searchSource, 'let content;', 'return (');
  const loadingAt = contentSlice.indexOf('if (loading) {');
  const errorAt = contentSlice.indexOf('} else if (error) {');
  const emptyAt = contentSlice.indexOf('} else if (!corpus || corpus.projects.length === 0) {');
  const outcomeAt = contentSlice.indexOf('} else if (outcome) {');
  assert.ok(loadingAt >= 0 && errorAt > loadingAt && emptyAt > errorAt && outcomeAt > emptyAt);
  const loadingSlice = contentSlice.slice(loadingAt, errorAt);
  assert.match(loadingSlice, /<LoadingState\s+label=\{SEARCH_LOADING_LABEL\}/);
  assert.doesNotMatch(loadingSlice, /EmptyState|ErrorState|SurfaceCard/);
  const errorSlice = contentSlice.slice(errorAt, emptyAt);
  assert.match(errorSlice, /<ErrorState\s+title=\{SEARCH_ERROR_TITLE\}\s+message=\{error\}\s+retryLabel=\{SEARCH_RETRY_LABEL\}/);
  assert.match(errorSlice, /retryFocusPendingRef\.current = true;\s*onRetry\(\);/);
  assert.doesNotMatch(errorSlice, /EmptyState|SurfaceCard|LoadingState/);
  const emptySlice = contentSlice.slice(emptyAt, outcomeAt);
  assert.match(emptySlice, /<EmptyState\s+title=\{SEARCH_NO_PROJECTS_TITLE\}\s+description=\{SEARCH_NO_PROJECTS_DESCRIPTION\}/);
  assert.doesNotMatch(emptySlice, /SurfaceCard|LoadingState|ErrorState/);

  const readySlice = contentSlice.slice(outcomeAt);
  assert.match(readySlice, /\{SEARCH_FIELD_SCOPE_NOTE\}/, '字段范围说明在 ready 有项目时始终可见');
  assert.match(readySlice, /\{SEARCH_INPUT_HINT\}/, '上下文补词口径对有项目就绪页始终可见');
  assert.match(readySlice, /\{SEARCH_SCOPE_LABEL\}/);
  assert.match(readySlice, /label=\{SEARCH_ALL_PROJECTS_LABEL\}/);
  assert.match(readySlice, /scopeOptions\.map\(\(project\) => \(/);
  assert.match(readySlice, /buildUnifiedSearchScopeOptions\(\s*corpus\.projects,\s*Date\.now\(\),\s*\)/);
  assert.match(readySlice, /outcome\.scopeFallback \? \(/);
  assert.match(readySlice, /\{SEARCH_SCOPE_FALLBACK_MESSAGE\}/);
  assert.match(readySlice, /\{!outcome\.query \? \(/);
  assert.match(readySlice, /title=\{SEARCH_EMPTY_QUERY_TITLE\}/);
  assert.match(readySlice, /description=\{SEARCH_EMPTY_QUERY_DESCRIPTION\}/);
  assert.match(readySlice, /\) : outcome\.total === 0 \? \(/);
  assert.match(readySlice, /title=\{SEARCH_NO_RESULTS_TITLE\}/);
  assert.match(readySlice, /description=\{searchNoResultsDescription\(selectedScope !== null\)\}/);
  assert.match(readySlice, /label=\{SEARCH_CLEAR_LABEL\}\s+variant="secondary"\s+onPress=\{clearQuery\}/);
  assert.match(readySlice, /selectedScope !== null \? \(\s*<AppButton\s+label=\{SEARCH_SWITCH_ALL_LABEL\}\s+variant="secondary"\s+onPress=\{switchToAllProjects\}/);
  assert.match(readySlice, /\{searchSummaryText\(outcome\)\}/);
  assert.match(readySlice, /outcome\.groups\.map\(\(group\) =>\s*group\.items\.length > 0 \? \(/);
  assert.match(readySlice, /accessibilityRole="header"[\s\S]*?\{group\.label\}/);
  assert.match(readySlice, /searchGroupCountLabel\(group\.count\)/);
  assert.match(readySlice, /group\.hiddenCount > 0 \? \([\s\S]*?searchGroupHiddenCopy\(group\.hiddenCount\)/);

  const itemStart = readySlice.indexOf('group.items.map((result, index) => (');
  const itemEnd = readySlice.indexOf('{group.hiddenCount > 0', itemStart);
  const itemSlice = readySlice.slice(itemStart, itemEnd);
  assert.ok(itemStart >= 0 && itemEnd > itemStart);
  assert.match(itemSlice, /<View\s+key=\{result\.key\}/);
  assert.match(itemSlice, /<Badge\s+label=\{result\.kindLabel\}/);
  assert.match(itemSlice, /result\.updatedAt !== null \?/);
  assert.match(itemSlice, /formatRelativeTime\(result\.updatedAt, Date\.now\(\)\)/);
  assert.match(itemSlice, /\{result\.title\}/);
  assert.match(itemSlice, /result\.kind !== 'project' \?/);
  assert.match(itemSlice, /searchResultContext\(result\)/);
  assert.match(itemSlice, /result\.snippet \?/);
  assert.match(itemSlice, /searchSnippetText\(result\.snippet\)/);
  assert.match(itemSlice, /label=\{searchOpenActionLabel\(result\.target\.destination\)\}\s+accessibilityLabel=\{searchOpenActionAccessibilityLabel\(result\)\}\s+variant="secondary"\s+onPress=\{\(\) => onOpenResult\(result\)\}/);
  assert.equal((itemSlice.match(/<AppButton/g) ?? []).length, 1, '每项只有一个真实操作按钮');
  assert.doesNotMatch(itemSlice, /<FeedbackPressable|<Pressable|onPress=.*onPress/);

  assert.match(
    searchSource,
    /const timer = setTimeout\(\(\) => \{\s*setAnnouncement\(searchResultAnnouncement\(outcome\)\);\s*\}, SEARCH_ANNOUNCEMENT_DELAY_MS\);\s*return \(\) => clearTimeout\(timer\);/,
  );
  assert.match(searchSource, /<Text accessible accessibilityLiveRegion="polite" style=\{styles\.srOnly\}>\s*\{announcement\}\s*<\/Text>/);
  assert.equal((searchSource.match(/setTimeout\(/g) ?? []).length, 1, '只防抖读屏播报，不防抖过滤');
  assert.match(searchSource, /const retryFocusPendingRef = useRef\(false\);/);
  assert.match(searchSource, /if \(loading \|\| !retryFocusPendingRef\.current \|\| \(!corpus && !error\)\)/);
});

test('统一检索结果只做页级 landing：纯映射初始栈、Center 一次性消费、普通打开不继承', () => {
  const expected: Record<UnifiedSearchDestination, string[]> = {
    home: ['home'],
    outline: ['home', 'outline'],
    cards: ['home', 'more', 'cards'],
    quizzes: ['home', 'more', 'quizzes'],
    sources: ['home', 'more', 'sources'],
    excerpts: ['home', 'more', 'excerpts'],
  };
  for (const destination of Object.keys(expected) as UnifiedSearchDestination[]) {
    const stack = workspaceLandingStack(destination);
    assert.deepEqual(stack.map((route) => route.destination), expected[destination]);
    assert.equal(stack.every((route) => route.targetId === undefined), true);
    assert.equal(stack.some((route) => route.destination === 'review' || route.destination === 'quiz'), false);
    if (destination === 'outline') {
      assert.equal(backWorkspaceStack(stack)?.route.destination, 'home');
      assert.equal(parentWorkspaceRoute(stack[stack.length - 1]), null);
    } else if (destination !== 'home') {
      assert.equal(parentWorkspaceRoute(stack[stack.length - 1])?.destination, 'more');
      assert.equal(stack[stack.length - 2].destination, 'more');
    }
  }
  const cards = workspaceLandingStack('cards');
  assert.deepEqual(backWorkspaceStack(cards)?.route, { destination: 'more' });
  assert.deepEqual(backWorkspaceStack(backWorkspaceStack(cards)!.stack)?.route, { destination: 'home' });
  cards.pop();
  assert.equal(workspaceLandingStack('cards').length, 3, '每次返回新的栈，修改不污染共享定义');
  assert.match(navigationSource, /export type NativeWorkspaceLanding = \{\s*projectId: string;\s*destination: UnifiedSearchDestination;\s*\};/);
  assert.match(navigationSource, /export function workspaceLandingStack\(\s*destination: UnifiedSearchDestination,\s*\): NativeWorkspaceStack/);

  assert.match(workspaceSource, /import \{ searchLandingAnnouncement \} from '\.\/search-copy';/);
  assert.match(workspaceSource, /workspaceLandingStack,/);
  assert.match(workspaceSource, /type NativeWorkspaceLanding,/);
  const centerStart = workspaceSource.indexOf('export function Center({');
  const centerEnd = workspaceSource.indexOf('function destinationLabel(', centerStart);
  const center = workspaceSource.slice(centerStart, centerEnd);
  assert.ok(centerStart >= 0 && centerEnd > centerStart);
  assert.match(center, /initialLanding\?: NativeWorkspaceLanding \| null;/);
  assert.match(center, /onInitialLandingConsumed\?: \(\) => void;/);
  assert.match(center, /const initialLandingRef = useRef<NativeWorkspaceLanding \| null>\(\s*initialLanding && initialLanding\.projectId === project\.id \? initialLanding : null,\s*\);/);
  assert.match(center, /const \[initialRouteStack\] = useState<NativeWorkspaceStack>\(\(\) =>\s*initialLandingRef\.current\s*\? workspaceLandingStack\(initialLandingRef\.current\.destination\)\s*: \[\{ destination: 'home' \}\],\s*\);/);
  assert.match(center, /const landingConsumedRef = useRef\(false\);/);
  assert.match(center, /if \(!initialLandingApplied\.current \|\| landingConsumedRef\.current\) return;\s*landingConsumedRef\.current = true;\s*const destination = initialLandingRef\.current\?\.destination \?\? 'home';\s*setLiveMessage\(searchLandingAnnouncement\(destination\)\);\s*onInitialLandingConsumed\?\.\(\);/);
  assert.match(center, /if \(!initialLandingApplied\.current\) return undefined;\s*const frame = requestAnimationFrame\(\(\) => \{\s*const handle = findNodeHandle\(projectHeadingRef\.current\);\s*if \(handle\) AccessibilityInfo\.setAccessibilityFocus\(handle\);\s*\}\);\s*return \(\) => cancelAnimationFrame\(frame\);/);

  const resultSlice = between(appSource, 'function openSearchResult(result: UnifiedSearchResult) {', 'async function submitDialog()');
  assert.match(resultSlice, /const \{ projectId, destination \} = result\.target;/);
  assert.match(resultSlice, /overviews\.find\(\(row\) => row\.project\.id === projectId\)\?\.project/);
  assert.match(resultSlice, /if \(!project\) \{\s*setPage\('项目'\);\s*setStorageError\('这条结果所属的项目已不存在，已返回项目列表。'\);\s*exitSearch\(\);\s*return;\s*\}/);
  assert.match(resultSlice, /setSearchLanding\(\{ projectId: project\.id, destination \}\);/);
  assert.match(resultSlice, /setAssistantOpen\(false\);\s*open\(project\);/);
  assert.match(resultSlice, /searchRequestRef\.current \+= 1;\s*setSearchOpen\(false\);\s*setSearchLoading\(false\);\s*setSearchCorpus\(null\);\s*setSearchError\(''\);/);
  assert.match(resultSlice, /workspaceScrollRef\.current\?\.scrollTo\(\{ y: 0, animated: false \}\);\s*workspaceScrollY\.current = 0;/);
  assert.doesNotMatch(resultSlice, /reviewPendingRef|todaySession|todaySessionRef|insights|loadToday|loadInsights|refreshProjectData|quizId|reviewDeck/);
  assert.match(appSource, /function openProject\(project: Project\) \{\s*setSearchLanding\(null\);\s*open\(project\);\s*\}/);
  assert.match(
    appSource,
    /initialLanding=\{\s*searchLanding\?\.projectId === active\.id \? searchLanding : null\s*\}\s*onInitialLandingConsumed=\{\(\) => setSearchLanding\(null\)\}/,
  );
});
