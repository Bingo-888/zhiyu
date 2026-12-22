import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name: string) =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const excerpts = read('excerpts-section.tsx');
const helper = read('excerpts-native.ts');
const workspace = read('workspace.tsx');
const more = read('project-more.tsx');
const reader = read('reader.tsx');
const bridge = read('reader-bridge.ts');

test('原生摘录本只用共享 UI 基础与 theme/design 令牌，不使用系统 Alert 或颜色/圆角字面量', () => {
  for (const component of [
    'SurfaceCard',
    'AppTextField',
    'AppButton',
    'AppModal',
    'Badge',
    'LoadingState',
    'EmptyState',
    'ErrorState',
  ]) {
    assert.match(excerpts, new RegExp(`\\b${component}\\b`), `缺少共享组件 ${component}`);
  }
  assert.doesNotMatch(excerpts, /\bAlert\b|Alert\.alert/);
  assert.doesNotMatch(excerpts, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  assert.doesNotMatch(helper, /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/);
  assert.doesNotMatch(excerpts, /borderRadius:\s*\d/);
  assert.doesNotMatch(excerpts, /borderRadius:\s*['"]/);
  assert.match(excerpts, /styleTokens\[appearanceStyle\]/);
  assert.match(excerpts, /tokens\.radii\./);
});

test('摘录读取在挂载、data 刷新与 Reader 关闭后重读，带 requestRef/mounted 保护并保留旧列表重试', () => {
  assert.match(excerpts, /repo\.listProjectAnnotations\(projectId\)/);
  assert.match(excerpts, /buildProjectExcerpts\(records, Date\.now\(\)\)/);
  assert.match(excerpts, /const request = \+\+requestRef\.current;/);
  assert.match(excerpts, /if \(!mountedRef\.current \|\| request !== requestRef\.current\) return;/);
  assert.match(excerpts, /requestRef\.current \+= 1;/);
  assert.match(excerpts, /useEffect\(\(\) => \{\s*void load\(\);\s*\}, \[load, data, refreshTick\]\);/);
  assert.match(excerpts, /!model && loading && \([\s\S]*?<LoadingState/);
  assert.match(excerpts, /!model && !loading && !!loadError && \([\s\S]*?<ErrorState/);
  assert.match(
    excerpts,
    /model && derived && \([\s\S]*?accessibilityRole="alert"\s*accessibilityLiveRegion="assertive"[\s\S]*?刷新摘录失败：\{loadError\}[\s\S]*?label="重试刷新"/,
  );
  assert.match(excerpts, /const derived = model \? deriveExcerptList\(model, filters\) : null;/);
});

test('摘录搜索/筛选/空态/长笔记折叠与行操作全部接入，且每行不使用 primary 实心按钮', () => {
  assert.match(excerpts, /label="搜索摘录"/);
  assert.match(excerpts, /placeholder=\{EXCERPT_SEARCH_PLACEHOLDER\}/);
  assert.match(excerpts, /value=\{filters\.query\}/);
  assert.match(
    excerpts,
    /onChangeText=\{\(value\) => setFilters\(\(current\) => \(\{ \.\.\.current, query: value \}\)\)\}/,
  );
  assert.match(excerpts, /label="全部资料"/);
  assert.match(excerpts, /model\.sources\.map\(\(source\) => \(/);
  assert.match(excerpts, /\{EXCERPT_KIND_OPTIONS\.map\(\(option\) => \(/);
  assert.match(excerpts, /label="清除搜索和筛选"/);
  assert.match(excerpts, /accessibilityState=\{\s*role === 'radio'/);
  assert.match(excerpts, /selected \? '✓ ' : '○ '/);
  assert.match(excerpts, /derived\.empty \? \(/);
  assert.match(excerpts, /derived\.noResults \? \(/);
  assert.match(excerpts, /excerptEmptyCopy\(hasSources\)/);
  assert.match(excerpts, /EXCERPT_NO_RESULTS_COPY/);
  assert.match(excerpts, /excerptNoteView\(item\.note, noteExpanded\)/);
  assert.match(excerpts, /label=\{noteExpanded \? '收起笔记' : '展开笔记'\}/);
  assert.match(excerpts, /expanded=\{noteExpanded\}/);
  assert.match(excerpts, /setExpandedNotes\(\(current\) => toggleExcerptNote\(current, item\.id\)\)/);
  assert.doesNotMatch(excerpts, /numberOfLines/);

  const rowStart = excerpts.indexOf('function renderExcerpt');
  const rowEnd = excerpts.indexOf('const noDeck =', rowStart);
  assert.ok(rowStart >= 0 && rowEnd > rowStart);
  const row = excerpts.slice(rowStart, rowEnd);
  assert.match(row, /label="回到原文"[\s\S]*?variant="secondary"/);
  assert.match(row, /label="转为卡片"[\s\S]*?variant="secondary"/);
  assert.match(row, /label="查看卡片"[\s\S]*?variant="secondary"/);
  assert.doesNotMatch(row, /variant="primary"|variant='primary'/);
  assert.match(row, /label="已转为卡片"[\s\S]*?tone="accent"/);
  assert.match(row, /牌组：\{linked\.deckTitle\}/);
  assert.match(row, /label="未转为卡片"/);
  assert.match(row, /focusTargets\.current\[sourceKey\] = node/);
  assert.match(row, /onNavigateTrigger\?\.\(cardKey\)/);
  assert.match(row, /onViewCards\(linked\.deckId\)/);
});

test('制卡弹窗使用 AppModal/AppTextField、共享草稿校验、busyRef 防重与 created:false 保留草稿', () => {
  assert.match(excerpts, /createExcerptConversionState\(item, data\.decks\.map\(\(deck\) => deck\.id\)\)/);
  assert.match(excerpts, /excerptConversionCheck\(modal, deckIds\)/);
  assert.match(helper, /validateExcerptCardDraft\(\s*\{ front: state\.front, back: state\.back, basis: state\.basis \},\s*state\.item\.quote,?\s*\)/);
  assert.match(helper, /excerptCardDraft\(item\)/);
  assert.match(excerpts, /<AppModal\s+visible=\{modalOpen\}[\s\S]*?busy=\{busy\}[\s\S]*?onRequestClose=\{requestCloseConversion\}[\s\S]*?onClosed=\{finishConversionModal\}/);
  assert.match(excerpts, /function requestCloseConversion\(\) \{\s*if \(busyRef\.current\) return;/);
  assert.match(
    excerpts,
    /async function submitConversion\(\) \{\s*if \(!modal \|\| !modalOpenRef\.current \|\| busyRef\.current\) return;/,
  );
  assert.match(excerpts, /busyRef\.current = true;/);
  assert.match(excerpts, /busyLabel="正在加入…"/);
  assert.match(excerpts, /label="正面"[\s\S]*?multiline[\s\S]*?maxLength=\{EXCERPT_TEXT_MAX_LENGTH\}/);
  assert.match(excerpts, /label="背面"[\s\S]*?multiline[\s\S]*?maxLength=\{EXCERPT_TEXT_MAX_LENGTH\}/);
  assert.match(excerpts, /label="依据"[\s\S]*?maxLength=\{EXCERPT_BASIS_MAX_LENGTH\}/);
  assert.match(excerpts, /\{EXCERPT_FRONT_HINT\}/);
  assert.match(excerpts, /error=\{modal\.fieldError\?\.field === 'front' \? modal\.fieldError\.message : undefined\}/);
  assert.match(excerpts, /error=\{modal\.fieldError\?\.field === 'back' \? modal\.fieldError\.message : undefined\}/);
  assert.match(excerpts, /error=\{modal\.fieldError\?\.field === 'basis' \? modal\.fieldError\.message : undefined\}/);
  assert.match(excerpts, /modal\.deckError/);
  assert.match(excerpts, /modal\.formError/);
  assert.match(excerpts, /repo\.createCardFromAnnotation\(projectId, \{/);
  assert.match(excerpts, /if \(!result\.created\) \{[\s\S]*?excerptConversionFailureMessage\(result\.reason\)/);
  assert.match(excerpts, /await onWorkspaceRefresh\(\);/);
  assert.match(excerpts, /await load\(\);/);
  assert.match(excerpts, /const message = `已加入牌组「\$\{deck\.title\}」`;/);
  assert.match(excerpts, /pendingCardFocusRef\.current = excerptCardFocusKey\(modal\.item\.id\)/);
  assert.match(excerpts, /function focusAfterSuccess\(key: string, remaining: number\)[\s\S]*?focusNativeView\(focusTargets\.current\[key\]\)/);
  assert.match(excerpts, /onNotify\?\.\(message\)/);
  // 无牌组时不渲染空表单，关闭后才调用 onCreateDeck。
  assert.match(excerpts, /const noDeck = data\.decks\.length === 0;/);
  assert.match(excerpts, /const shouldCreateDeck = pendingCreateDeckRef\.current;[\s\S]*?if \(shouldCreateDeck\) \{[\s\S]*?onCreateDeck\(\);/);
  assert.match(excerpts, /label="去目录创建牌组"/);
  assert.match(excerpts, /noDeck \? \([\s\S]*?这个项目还没有牌组[\s\S]*?: \(/);
  // 材料/卡片/测验/摘录之外没有新的摘录编辑或删除入口。
  assert.doesNotMatch(excerpts, /deleteAnnotation|saveAnnotation/);
});

test('Workspace 接入 excerpts 路由、返回原文一次性目标与关闭后刷新/恢复焦点，不污染 routeFocusKeys', () => {
  assert.match(workspace, /import \{ NativeExcerptsSection \} from '\.\/excerpts-section';/);
  assert.match(workspace, /excerpts: '摘录本'/);
  assert.match(workspace, /\['sources', 'cards', 'quizzes', 'review', 'excerpts'\]\.includes\(current\.destination\)/);
  assert.match(workspace, /onExcerpts=\{\(\) => navigateTo\('excerpts'\)\}/);
  assert.match(workspace, /\{route\.destination === 'excerpts' && \(\s*<NativeExcerptsSection/);
  assert.match(workspace, /refreshTick=\{readerCloseTick\}/);
  assert.match(workspace, /focusRequest=\{excerptFocusRequest\}/);
  assert.match(workspace, /onViewCards=\{\(\) => navigateTo\('cards'\)\}/);
  assert.match(workspace, /onCreateDeck=\{\(\) => openOutlineIntent\('deck'\)\}/);
  assert.match(workspace, /onGoSources=\{\(\) => navigateTo\('sources'\)\}/);
  assert.match(workspace, /onWorkspaceRefresh=\{async \(\) => \{\s*await run\(\);\s*\}\}/);
  assert.match(workspace, /const excerptReturnFocusRef = useRef<string \| null>\(null\);/);
  assert.match(
    workspace,
    /function setReading\(\s*source: Workspace\['sources'\]\[number\],\s*focusAnnotationId\?: string,\s*origin: 'excerpt' \| 'provenance' = 'excerpt',\s*\): Promise<void>/,
  );
  assert.match(
    workspace,
    /excerptReturnFocusRef\.current = focusAnnotationId && origin === 'excerpt'\s*\?\s*excerptSourceFocusKey\(focusAnnotationId\)\s*:\s*null;/,
  );
  assert.match(workspace, /focusAnnotationId=\{focusAnnotationId\}[\s\S]*?close=\{close\} \/>\);/);
  assert.match(workspace, /if \(returnKey\) \{\s*setExcerptFocusRequest\(\{ key: returnKey, seq: \+\+excerptFocusSeq\.current \}\);\s*\}/);
  assert.match(workspace, /setReaderCloseTick\(\(tick\) => tick \+ 1\);/);
  assert.match(workspace, /function handleExcerptFocusResult\(found: boolean\)[\s\S]*?setExcerptFocusRequest\(null\);[\s\S]*?focusWorkspaceHeading\(\);/);
  const readingStart = workspace.indexOf('function setReading(');
  const readingEnd = workspace.indexOf('if (data && route.destination === \'review\')', readingStart);
  const readingSlice = workspace.slice(readingStart, readingEnd);
  assert.doesNotMatch(readingSlice, /routeFocusKeys|pendingTriggerKey/, '回原文焦点恢复不得写入路由返回栈的焦点键');
  assert.match(readingSlice, /setExcerptFocusRequest/);
  assert.match(readingSlice, /focusAnnotationId=\{focusAnnotationId\}/);
  // 资料记录缺失时给出可读通知；资料记录存在但本地文件缺失继续交给 Reader 的错误态。
  assert.match(workspace, /if \(!source\) \{[\s\S]*?setLiveMessage\('这份摘录的来源资料已不存在，请刷新后再试'\);[\s\S]*?return;\s*\}\s*setReading\(source, item\.id\);/);
});

test('更多页第四入口摘录本使用真实 excerptCount 徽标与稳定 more:excerpts 焦点键', () => {
  const moreStart = more.indexOf('const entries = [');
  const moreEnd = more.indexOf('] as const;', moreStart);
  const entries = more.slice(moreStart, moreEnd);
  const order = ['sources', 'cards', 'quizzes', 'excerpts'].map((key) =>
    entries.indexOf(`key: '${key}'`),
  );
  assert.ok(order.every((index) => index >= 0));
  assert.deepEqual([...order].sort((a, b) => a - b), order, '摘录本位于资料/卡片/测验之后');
  assert.match(more, /onExcerpts: \(\) => void;/);
  assert.match(more, /badge: `\$\{summary\.excerptCount\} 条`/);
  assert.match(more, /title: '摘录本'/);
  assert.match(more, /action: summary\.excerptCount \? '查看摘录' : '去收集摘录'/);
  assert.match(more, /onPress: onExcerpts/);
  assert.match(more, /可搜索回看、回到原文并转为卡片/);
  assert.match(more, /focusTargets\.current\[`more:\$\{entry\.key\}`\] = node;/);
  assert.match(more, /onNavigateTrigger\?\.\(`more:\$\{entry\.key\}`\);/);
  assert.match(more, /资料、抽认卡和测验各自保存真实内容/, '保留既有冒烟契约的更多页说明');
});

test('Reader 哈希载荷与界面只在有值时携带 focusAnnotationId，且不修改恢复位置', () => {
  assert.match(reader, /focusAnnotationId\?: string;/);
  assert.match(reader, /buildReaderHashPayload\(source, resolvedStore, appearanceRef\.current, playlist, focusAnnotationId\)/);
  assert.match(reader, /\[resolvedStore, initialUri, source, playlist, focusAnnotationId, session\]/);
  assert.match(bridge, /const openAnnotationId = typeof focusAnnotationId === 'string' \? focusAnnotationId\.trim\(\) : '';/);
  assert.match(bridge, /if \(openAnnotationId\) payload\.openAnnotationId = openAnnotationId;/);
  assert.doesNotMatch(bridge, /source\.position\s*=/);
});

test('制卡校验失败后按牌组→正面→背面→依据的 rAF 焦点移动，聚焦真实输入/可操作牌组芯片且保留初始焦点', () => {
  assert.match(excerpts, /import \{[^}]*forwardRef[^}]*\} from 'react';/);
  assert.match(excerpts, /const ExcerptChip = forwardRef<View, ExcerptChipProps>\(function ExcerptChip\(/);
  assert.match(excerpts, /<FeedbackPressable\s+ref=\{ref\}/);
  assert.match(excerpts, /const frontInputRef = useRef<TextInput \| null>\(null\);/);
  assert.match(excerpts, /const backInputRef = useRef<TextInput \| null>\(null\);/);
  assert.match(excerpts, /const basisInputRef = useRef<TextInput \| null>\(null\);/);
  assert.match(excerpts, /const deckChoiceRefs = useRef<Record<string, View \| null>>\(\{\}\);/);
  // 仅无牌组初始焦点保持 noDeckAction；有牌组时初始焦点仍是正面输入。
  assert.match(excerpts, /initialFocusRef=\{noDeck \? noDeckActionRef : frontInputRef\}/);
  assert.match(excerpts, /ref=\{frontInputRef\}\s+label="正面"/);
  assert.match(excerpts, /ref=\{backInputRef\}\s+label="背面"/);
  assert.match(excerpts, /ref=\{basisInputRef\}\s+label="依据"/);
  assert.match(
    excerpts,
    /<ExcerptChip\s+key=\{deck\.id\}\s+ref=\{\(node\) => \{\s*deckChoiceRefs\.current\[deck\.id\] = node;\s*\}\}/,
    '牌组单选芯片转发 ref 并登记到 deckChoiceRefs，芯片本身带 role=radio 与 accessibilityLabel',
  );
  const submitStart = excerpts.indexOf('async function submitConversion()');
  const submitEnd = excerpts.indexOf('function registerHeading', submitStart);
  assert.ok(submitStart >= 0 && submitEnd > submitStart);
  const submit = excerpts.slice(submitStart, submitEnd);
  const validationStart = submit.indexOf('if (!check.ok) {');
  const successStart = submit.indexOf('const deck = data.decks.find((entry) => entry.id === check.deckId);');
  assert.ok(validationStart >= 0 && successStart > validationStart);
  const validation = submit.slice(validationStart, successStart);
  assert.match(
    validation,
    /const firstDeckId =\s*data\.decks\.find\(\(entry\) => entry\.id !== check\.deckId\)\?\.id \?\? data\.decks\[0\]\?\.id;/,
  );
  assert.match(validation, /requestAnimationFrame\(\(\) => \{/);
  assert.match(validation, /if \(!mountedRef\.current\) return;/);
  assert.match(validation, /if \(deckError\) \{[\s\S]*?if \(firstDeckId\) focusNativeView\(deckChoiceRefs\.current\[firstDeckId\] \?\? null\);[\s\S]*?return;/);
  assert.match(
    validation,
    /if \(!fieldError\) return;\s*const target =\s*fieldError\.field === 'front'\s*\?\s*frontInputRef\.current\s*:\s*fieldError\.field === 'back'\s*\?\s*backInputRef\.current\s*:\s*basisInputRef\.current;\s*focusNativeView\(target as unknown as View \| null\);/,
    '正面/背面/依据错误分别聚焦对应 AppTextField 的 TextInput 实例',
  );
  // 只在共享校验失败分支之内补焦点；后续写库/成功路径未被改动。
  assert.match(validation, /focusNativeView\(target as unknown as View \| null\);\s*\}\);\s*return;/);
  assert.doesNotMatch(validation, /createCardFromAnnotation|setModalOpen\(false\)/);
  assert.match(submit.slice(successStart), /repo\.createCardFromAnnotation\(projectId, \{/);
});
