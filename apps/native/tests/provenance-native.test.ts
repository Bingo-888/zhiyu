import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { CardProvenance, CardProvenanceSource } from '@zhiyu/storage';
import {
  PROVENANCE_ACTION_LABEL,
  PROVENANCE_READ_FAILURE_MESSAGE,
  PROVENANCE_UNAVAILABLE_MESSAGE,
  provenanceFocusTarget,
  resolveProvenanceOutcome,
} from '../src/provenance-native.ts';

const read = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const source = {
  id: 'source-a',
  projectId: 'project-a',
  title: '资料甲',
  filename: 'a.pdf',
  kind: 'pdf',
} as unknown as CardProvenanceSource;

test('原生出处只接受共享仓储返回且身份一致的 available / unavailable 结果', () => {
  const expected = { projectId: 'project-a', cardId: 'card-a' };
  const available = {
    status: 'available',
    projectId: 'project-a',
    cardId: 'card-a',
    annotationId: 'annotation-a',
    source,
  } satisfies CardProvenance;
  assert.deepEqual(resolveProvenanceOutcome(available, expected), {
    status: 'available',
    annotationId: 'annotation-a',
    source,
  });
  assert.deepEqual(
    resolveProvenanceOutcome(
      { status: 'unavailable', projectId: 'project-a', cardId: 'card-a', reason: 'removed' },
      expected,
    ),
    { status: 'unavailable' },
  );
  for (const invalid of [
    null,
    undefined,
    { status: 'unknown', projectId: 'project-a', cardId: 'card-a' },
    { ...available, projectId: 'project-b' },
    { ...available, cardId: 'card-b' },
    { ...available, annotationId: '   ' },
    { ...available, source: null },
    { ...available, status: 'unavailable', reason: 'removed', cardId: 'card-b' },
  ]) {
    assert.deepEqual(
      resolveProvenanceOutcome(invalid as CardProvenance | null | undefined, expected),
      { status: 'error' },
      JSON.stringify(invalid),
    );
  }
  assert.equal(PROVENANCE_ACTION_LABEL, '查看原文');
  assert.equal(PROVENANCE_UNAVAILABLE_MESSAGE, '原文摘录或资料已移除，卡片仍保留');
  assert.equal(PROVENANCE_READ_FAILURE_MESSAGE, '暂时无法读取原文出处，请重试。');
});

test('确定性失效落回卡面，读取失败与成功关闭归还触发入口', () => {
  assert.equal(provenanceFocusTarget('unavailable'), 'fallback');
  assert.equal(provenanceFocusTarget('error'), 'trigger');
  assert.equal(provenanceFocusTarget('available'), 'trigger');
  assert.equal(provenanceFocusTarget('error', false), 'fallback');
  assert.equal(provenanceFocusTarget('available', false), 'fallback');
});

test('原生出处控件按需查询、同步防重、关闭后复核并以共享令牌呈现', () => {
  const component = read('card-provenance.tsx');
  assert.match(component, /repo\.getCardProvenance\(projectId, cardId\)/);
  assert.equal((component.match(/repo\.getCardProvenance\(/g) || []).length, 2);
  assert.match(component, /if \(!annotationId \|\| busyRef\.current \|\| disabled \|\| unavailable\) return;/);
  assert.match(component, /busyRef\.current = true;\s*setBusy\(true\);/);
  assert.match(component, /const opened = await openRef\.current\(\{[\s\S]*?annotationId: outcome\.annotationId,[\s\S]*?source: outcome\.source,/);
  assert.match(component, /if \(opened === 'busy'\) return;/);
  assert.match(component, /阅读器关闭后重新核对真实关系[\s\S]*?const after = await repo\.getCardProvenance\(projectId, cardId\);/);
  assert.match(component, /afterOutcome\.status === 'unavailable'[\s\S]*?setUnavailable\(true\);\s*focusLater\(provenanceFocusTarget\('unavailable'\)\);/);
  assert.match(component, /afterOutcome\.status === 'error'[\s\S]*?setError\(PROVENANCE_READ_FAILURE_MESSAGE\);\s*focusLater\(provenanceFocusTarget\('error'\)\);/);
  assert.match(component, /setError\(''\);\s*focusLater\(provenanceFocusTarget\('available'\)\);/);
  assert.match(component, /return \(\) => \{[\s\S]*?mountedRef\.current = false;[\s\S]*?requestRef\.current \+= 1;[\s\S]*?frameRef\.current = null;/);
  assert.match(component, /busyLabel=\{PROVENANCE_BUSY_LABEL\}/);
  assert.match(component, /accessibilityRole="alert"/);
  assert.match(component, /accessibilityLiveRegion="polite"/);
  assert.match(component, /focusNativeView\(target === 'trigger' \? buttonRef\.current : fallbackRef\.current\(\)\)/);
  assert.match(component, /styleTokens\[appearanceStyle\]|AppButton/);
  assert.doesNotMatch(component, /\bAlert\b|Modal|#[0-9a-fA-F]{3,8}\b|rgba?\(|borderRadius:\s*['"\d]/);
  assert.doesNotMatch(component, /useEffect\(\(\) => \{\s*void handleOpen/);
});

test('卡片列表、项目专注与今日复习只在真实关联和已揭晓状态下提供入口', () => {
  const cards = read('cards-section.tsx');
  const review = read('review-section.tsx');
  const today = read('today-review.tsx');
  assert.match(cards, /<NativeCardProvenance[\s\S]*?annotationId=\{card\.sourceAnnotationId\}[\s\S]*?disabled=\{pending \|\| provenanceLocked\}[\s\S]*?openSource=\{onOpenProvenance\}[\s\S]*?fallbackTarget=\{\(\) => cardTitleRefs\.current\[card\.id\] \?\? null\}/);
  assert.match(cards, /onOpenProvenance: \(request: ProvenanceOpenRequest\) => Promise<ProvenanceOpenResult>;/);
  assert.match(cards, /ref=\{\(node\) => \{\s*cardTitleRefs\.current\[card\.id\] = node;/);
  for (const file of [review, today]) {
    const start = file.indexOf('          {shown && (');
    const end = file.indexOf('          {!shown ? (', start);
    assert.ok(start >= 0 && end > start);
    const answer = file.slice(start, end);
    assert.match(answer, /<NativeCardProvenance/);
    assert.match(answer, /annotationId=\{current\.sourceAnnotationId\}/);
    assert.match(answer, /disabled=\{busy \|\| provenanceLocked\}/);
    assert.match(answer, /openSource=\{openProvenance\}/);
    assert.match(answer, /fallbackTarget=\{\(\) => answerRef\.current\}/);
    assert.match(
      answer,
      /<View\s+ref=\{answerRef\}\s+accessible\s+accessibilityLabel=[\s\S]*?<\/View>\s*<NativeCardProvenance/,
      '答案标签是独立可访问节点，出处按钮与其为兄弟而非被并入父节点',
    );
  }
  assert.match(review, /projectId=\{project\.id\}[\s\S]*?cardId=\{current\.id\}/);
  assert.match(today, /projectId=\{current\.projectId\}[\s\S]*?cardId=\{current\.id\}/);
});

test('项目宿主在根层打开 Reader，关闭才结算等待且不触碰摘录返回或路由焦点栈', () => {
  const workspace = read('workspace.tsx');
  const start = workspace.indexOf('  function waitForReaderClose()');
  const end = workspace.indexOf("  if (data && route.destination === 'review')", start);
  assert.ok(start >= 0 && end > start);
  const readerHost = workspace.slice(start, end);
  assert.match(readerHost, /readerCloseWaitersRef\.current\.push\(resolve\)/);
  assert.match(readerHost, /const waiters = readerCloseWaitersRef\.current;\s*readerCloseWaitersRef\.current = \[\];\s*for \(const resolve of waiters\) resolve\(\);/);
  assert.match(readerHost, /function setReading\([\s\S]*?origin: 'excerpt' \| 'provenance' = 'excerpt',[\s\S]*?\): Promise<void>/);
  assert.match(readerHost, /excerptReturnFocusRef\.current = focusAnnotationId && origin === 'excerpt'\s*\? excerptSourceFocusKey\(focusAnnotationId\)\s*:\s*null;/);
  assert.match(readerHost, /const closed = waitForReaderClose\(\);/);
  assert.match(readerHost, /if \(origin === 'provenance'\) activeProvenanceCloseRef\.current = closed;/);
  assert.match(readerHost, /let finished = false;\s*const finish = \(draft\?: string\) => \{\s*if \(finished\) return;\s*finished = true;\s*setReadingOpen\(false\);\s*showReader\(\);\s*if \(provenanceReadingRef\.current\) \{[\s\S]*?activeProvenanceCloseRef\.current = null;[\s\S]*?notifyProvenanceReading\(false\);[\s\S]*?\}\s*settleReaderClose\(\);/);
  assert.match(readerHost, /if \(draft !== undefined\) \{\s*\/\/[^\n]*\n\s*onAssistantExcerpt\(id, draft\);\s*return;\s*\}/);
  assert.match(readerHost, /const close = \(\) => finish\(\);/);
  assert.match(readerHost, /onAssistantExcerpt=\{\(draft\) => finish\(draft\)\}/);
  assert.match(readerHost, /showReader\(<Reader[\s\S]*?focusAnnotationId=\{focusAnnotationId\}[\s\S]*?close=\{close\} \/>\);\s*return closed;/);
  assert.doesNotMatch(readerHost, /routeFocusKeys|pendingTriggerKey/);
  assert.match(workspace, /useEffect\(\(\) => \(\) => \{\s*settleReaderClose\(\);\s*if \(provenanceReadingRef\.current\) \{[\s\S]*?notifyProvenanceReading\(false\);\s*\}\s*\}, \[\]\);/);
  assert.equal(
    (workspace.match(/setReading\(request\.source, request\.annotationId, 'provenance'\)/g) || []).length,
    1,
    '卡片列表和项目专注共用同一个根 Reader 入口，摘录返回仍保持独立 origin',
  );
  assert.match(workspace, /function openProvenance\(request: ProvenanceOpenRequest\): Promise<ProvenanceOpenResult> \{\s*if \(provenanceReadingRef\.current\) return Promise\.resolve\('busy'\);\s*return setReading\(request\.source, request\.annotationId, 'provenance'\)\.then\(\(\) => 'opened'\);/);
  assert.match(workspace, /<NativeReviewSection[\s\S]*?onOpenProvenance=\{openProvenance\}\s+provenanceLocked=\{provenanceReading\}/);
  assert.match(workspace, /<NativeCardsSection[\s\S]*?onOpenProvenance=\{openProvenance\}\s+provenanceLocked=\{provenanceReading\}/);
  for (const guard of ['navigateTo', 'navigateBack', 'navigateHierarchy', 'openSettings']) {
    const start = workspace.indexOf(`  function ${guard}(`);
    assert.ok(start >= 0, `缺少 ${guard}`);
    assert.match(workspace.slice(start, start + 350), /^\s*function [\s\S]*?if \(provenanceReadingRef\.current\) return;/, `${guard} 必须在独立阅读窗口期间拒绝导航`);
  }
});

test('今日宿主独立覆盖 Reader，关闭后不清空今日会话或冻结队列', () => {
  const app = read('app.tsx');
  const start = app.indexOf('  function openTodayProvenance(');
  const end = app.indexOf('  function changeAssistantInput(', start);
  assert.ok(start >= 0 && end > start);
  const helper = app.slice(start, end);
  assert.match(helper, /function openTodayProvenance\(request: ProvenanceOpenRequest\): Promise<ProvenanceOpenResult> \{\s*if \(!repo \|\| provenanceReadingRef\.current\) return Promise\.resolve\('busy'\);/);
  assert.match(helper, /return new Promise<ProvenanceOpenResult>\(\(resolve\) => \{/);
  assert.match(helper, /let finished = false;/);
  assert.match(helper, /finished = true;\s*provenanceReadingRef\.current = false;\s*setProvenanceReading\(false\);\s*showReader\(undefined\);\s*resolve\('opened'\);/);
  assert.match(helper, /showReader\(\s*<Reader[\s\S]*?source=\{request\.source\}[\s\S]*?project=\{request\.projectId\}[\s\S]*?focusAnnotationId=\{request\.annotationId\}[\s\S]*?close=\{finish\}/);
  assert.match(helper, /onAssistantExcerpt=\{\(draft\) => \{\s*finish\(\);\s*void openAssistantExcerpt\(request\.projectId, draft\);/);
  assert.doesNotMatch(helper, /todaySessionRef|setTodaySession|exitTodayReview|refreshProjectData/);
  assert.match(app, /<NativeTodayReview[\s\S]*?onOpenProvenance=\{openTodayProvenance\}/);
  assert.match(app, /const readerOpenSequence = useRef\(0\);/);
  assert.match(app, /<NativeTodayReview[\s\S]*?provenanceLocked=\{provenanceReading\}/);
  assert.match(app, /<Center[\s\S]*?onProvenanceReadingChange=\{setRootProvenanceReading\}/);
  const navigate = app.slice(app.indexOf('function navigate(next: typeof page) {'), app.indexOf('function update(key:'));
  assert.match(navigate, /^function navigate\(next: typeof page\) \{\s*[\s\S]*?if \(provenanceReadingRef\.current\) return;[\s\S]*?if \(reviewPendingRef\.current\) return;/, '根导航在出处阅读期间冻结');
  const exit = app.slice(app.indexOf('const exitTodayReview = useCallback'), app.indexOf('const exitInsights'));
  assert.match(exit, /if \(provenanceReadingRef\.current\) return;/);
});

test('独立阅读窗口存续期间锁住评分、撤回、返回与重复打开，不改写原会话状态', () => {
  const review = read('review-section.tsx');
  const today = read('today-review.tsx');
  const workspace = read('workspace.tsx');
  for (const [name, source] of [['项目专注', review], ['今日复习', today]] as const) {
    assert.match(
      source,
      /async function openProvenance\(request: ProvenanceOpenRequest\): Promise<ProvenanceOpenResult> \{\s*if \(provenanceLockRef\.current\) return 'busy';\s*provenanceLockRef\.current = true;\s*try \{\s*return await onOpenProvenance\(request\);\s*\} finally \{\s*provenanceLockRef\.current = false;/,
      `${name} 需在出处 Promise 期间保留同步锁`,
    );
    assert.match(source, /if \(busyRef\.current \|\| provenanceLockRef\.current\) return;/);
    assert.match(source, /provenanceLocked\?: boolean;/);
    assert.match(source, /disabled=\{busy \|\| provenanceLocked\}/);
    assert.match(source, /disabled=\{provenanceLocked\}/);
  }
  assert.match(review, /if \(\s*!pending\s*\|\| busyRef\.current\s*\|\| provenanceLockRef\.current\s*\|\| pending\.submittedCursor !== cursor - 1\s*\) return;/);
  assert.match(review, /if \(!current \|\| busyRef\.current \|\| provenanceLockRef\.current\) return;/);
  assert.match(review, /function requestBack\(\) \{\s*if \(provenanceLockRef\.current \|\| undoing\) return;\s*onBackToCards\(\);/);
  assert.match(today, /if \(busyRef\.current \|\| provenanceLockRef\.current\) return true;/);
  assert.match(today, /function requestExit\(\) \{\s*if \(busyRef\.current \|\| provenanceLockRef\.current\) return;\s*onExit\(\);/);
  assert.match(workspace, /function toggleAssistant\(\) \{\s*if \(provenanceReadingRef\.current\) return;\s*onToggleAssistant\(\);/);
});

test('Windows 独立窗口打开失败会进入错误态，宿主返回时先卸载再关闭原生窗口', () => {
  const reader = read('reader.tsx');
  const opened = reader.slice(reader.indexOf('NativeZhiyuReader.openWindow('), reader.indexOf('return () => {', reader.indexOf('NativeZhiyuReader.openWindow(')));
  assert.match(
    opened,
    /NativeZhiyuReader\.openWindow\(windowTitle, initialUri\)\.then\(\s*\(opened\) => \{[\s\S]*?if \(!active\) \{[\s\S]*?if \(opened && activeNativeWindowOwner === owner\) \{[\s\S]*?activeNativeWindowOwner = null;[\s\S]*?NativeZhiyuReader\?\.closeWindow\(\);[\s\S]*?\}\s*return;[\s\S]*?\}\s*if \(!opened\) \{[\s\S]*?fail\('无法打开独立阅读窗口'\);[\s\S]*?\}[\s\S]*?\},\s*\(\) => \{[\s\S]*?if \(active\) \{[\s\S]*?fail\('无法打开独立阅读窗口'\);[\s\S]*?\},\s*\);/,
  );
  const exit = reader.slice(reader.indexOf('const exit = () => {'), reader.indexOf('const requestBack = () => {'));
  const closeAt = exit.indexOf('close();');
  const nativeCloseAt = exit.indexOf('NativeZhiyuReader.closeWindow();');
  assert.ok(closeAt > 0 && nativeCloseAt > closeAt, '先让宿主移除 Reader 与监听，再回收可能遗留的独立窗口');
  assert.match(exit, /if \(handlerRef\.current\) void handlerRef\.current\.flush\(\)\.then\(finish\);\s*else finish\(\);/);
});

test('从出处 Reader 把摘录交给 AI 时同样收口根锁、结算等待并回收独立窗口', () => {
  const workspace = read('workspace.tsx');
  const start = workspace.indexOf('  function setReading(');
  const end = workspace.indexOf('  function openExcerptSource(', start);
  assert.ok(start >= 0 && end > start);
  const session = workspace.slice(start, end);
  assert.match(
    session,
    /if \(origin === 'provenance'\) \{\s*\/\/[^\n]*\n\s*if \(assistantOpen\) onToggleAssistant\(\);\s*provenanceReadingRef\.current = true;/,
    '开始出处阅读先收起已停靠的助手，避免其写入冻结会话数据',
  );
  assert.match(session, /let finished = false;\s*const finish = \(draft\?: string\) => \{\s*if \(finished\) return;\s*finished = true;/);
  const finish = session.slice(session.indexOf('const finish = (draft?: string) => {'), session.indexOf('const close = () => finish();'));
  const unlockAt = finish.indexOf('notifyProvenanceReading(false)');
  const settleAt = finish.indexOf('settleReaderClose()');
  const handoffAt = finish.indexOf('onAssistantExcerpt(id, draft)');
  assert.ok(unlockAt > 0 && settleAt > unlockAt && handoffAt > settleAt);
  assert.match(finish, /if \(draft !== undefined\) \{[\s\S]*?onAssistantExcerpt\(id, draft\);\s*return;\s*\}/);
  assert.match(finish, /void repo\.getProject\(id\)\.then\(p => p \? run\(\) : back\(\)\)\.catch\(\(\) => void run\(\)\);/, '正常关闭仍刷新，而摘录转交助手不触发离开项目的回退');
  assert.match(session, /onAssistantExcerpt=\{\(draft\) => finish\(draft\)\}/);
  assert.match(workspace, /function toggleAssistant\(\) \{\s*if \(provenanceReadingRef\.current\) return;/);
});

test('被单飞拒绝的并发请求立即结束且不参与关闭后的复核与归焦', () => {
  const component = read('card-provenance.tsx');
  const handler = component.slice(component.indexOf('const handleOpen = useCallback'), component.indexOf('if (!annotationId) return null;'));
  const openedAt = handler.indexOf('const opened = await openRef.current({');
  const busyReturnAt = handler.indexOf("if (opened === 'busy') return;");
  const requeryAt = handler.indexOf('const after = await repo.getCardProvenance(projectId, cardId);');
  assert.ok(openedAt > 0 && busyReturnAt > openedAt && requeryAt > busyReturnAt);
  const busyBranch = handler.slice(busyReturnAt, requeryAt);
  assert.doesNotMatch(busyBranch, /setError|focusLater|setUnavailable|getCardProvenance/);
  assert.match(handler, /finally \{\s*if \(mountedRef\.current && request === requestRef\.current\) \{\s*busyRef\.current = false;\s*setBusy\(false\);/);
  assert.match(read('provenance-native.ts'), /export type ProvenanceOpenResult = 'opened' \| 'busy';/);
  assert.match(read('workspace.tsx'), /if \(provenanceReadingRef\.current\) return Promise\.resolve\('busy'\);/);
  assert.match(read('app.tsx'), /if \(!repo \|\| provenanceReadingRef\.current\) return Promise\.resolve\('busy'\);/);
});

test('Windows 独立窗口打开期间卡片管理、开始复习与已停靠助手均不可写', () => {
  const cards = read('cards-section.tsx');
  assert.match(cards, /const press = \(\) => \{\s*if \(provenanceLocked\) return;\s*if \(options\.focusKey\) onNavigateTrigger\?\.\(options\.focusKey\);/);
  assert.match(cards, /disabled=\{options\.disabled \|\| provenanceLocked\}/);
  assert.match(cards, /function showModal\(next: ModalState\) \{\s*if \(provenanceLocked\) return;/);
  assert.match(cards, /async function toggleSuspend\(card: Card\) \{\s*if \(provenanceLocked \|\| pendingCardsRef\.current\.has\(card\.id\)\) return;/);
  assert.match(cards, /async function pickAnki\(\) \{\s*if \(provenanceLocked \|\| !modal \|\| modal\.kind !== 'importAnki' \|\| busyRef\.current\) return;/);
  assert.match(cards, /async function submitModal\(\) \{\s*const current = modal;\s*if \(provenanceLocked \|\| !current \|\| busyRef\.current\) return;/);
  assert.match(read('workspace.tsx'), /function toggleAssistant\(\) \{\s*if \(provenanceReadingRef\.current\) return;\s*onToggleAssistant\(\);/);
  const reader = read('reader.tsx');
  assert.match(reader, /let activeNativeWindowOwner: symbol \| null = null;/);
  assert.match(reader, /if \(!active\) \{[\s\S]*?if \(opened && activeNativeWindowOwner === owner\) \{[\s\S]*?activeNativeWindowOwner = null;[\s\S]*?NativeZhiyuReader\?\.closeWindow\(\);[\s\S]*?\}/);
});
