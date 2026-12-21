import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type {
  ReviewCardResult,
  ReviewUndoHandle,
  TodayReviewQueue,
} from '@zhiyu/storage';
import {
  REVIEW_UNDO_CONFLICT_MESSAGE,
  REVIEW_UNDO_TEMP_MESSAGE,
  REVIEW_UNDO_UNAVAILABLE_MESSAGE,
  classifyReviewUndoFailure,
  createProjectReviewRefreshGate,
  pendingUndoFromResult,
  requestProjectReviewRefresh,
  reviewUndoAnnouncement,
  reviewUndoErrorCode,
  reviewUndoStableFocusTarget,
  settleProjectReviewWrite,
  type PendingReviewUndo,
} from '../src/review-undo.ts';
import { todayReviewSummary } from '../src/today-cue.ts';

const source = (name: string) =>
  readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const app = source('app.tsx');
const workspace = source('workspace.tsx');
const review = source('review-section.tsx');
const today = source('today-review.tsx');
const control = source('review-undo-control.tsx');
const ui = source('ui.tsx');
const accessibilityFocus = source('accessibility-focus.ts');

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `缺少片段起点：${start}`);
  const to = text.indexOf(end, from + start.length);
  assert.ok(to > from, `缺少片段终点：${end}`);
  return text.slice(from, to);
}

const handle = Object.freeze({}) as unknown as ReviewUndoHandle;

function reviewResult(overrides: Partial<ReviewCardResult> = {}): ReviewCardResult {
  return {
    undo: handle,
    deck: null,
    taskPointCompleted: null,
    ...overrides,
  } as unknown as ReviewCardResult;
}

test('原生撤回文案与 Web 合同一致，成功公告包含真实前缀与不可连撤说明', () => {
  assert.equal(
    REVIEW_UNDO_CONFLICT_MESSAGE,
    '撤回未完成：这张卡片或所在牌组的复习状态在评分后已经变化，本次评分没有回退。当前界面保持不变。',
  );
  assert.equal(
    REVIEW_UNDO_UNAVAILABLE_MESSAGE,
    '这次撤回已不可用，撤回按钮已移除；当前界面与已保存的评分保持不变。',
  );
  assert.equal(
    REVIEW_UNDO_TEMP_MESSAGE,
    '撤回没有完成，请重试。当前卡片、答案与已保存的评分保持不变。',
  );
  assert.equal(
    reviewUndoAnnouncement(0, 2),
    '已撤回上一张评分，请重新作答。本轮已完成 0 / 2 张；更早的评分不能再撤回。',
  );
  assert.match(reviewUndoAnnouncement(2, 3), /本轮已完成 2 \/ 3 张/);
});

test('错误分类只读字符串 code：冲突/不可用清 pending，其他错误保留能力且不泄露内部信息', () => {
  const conflict = Object.assign(new Error('secret SQL detail'), {
    code: 'REVIEW_UNDO_CONFLICT',
  });
  const unavailable = { code: 'REVIEW_UNDO_UNAVAILABLE', message: 'private row state' };
  assert.equal(reviewUndoErrorCode(conflict), 'REVIEW_UNDO_CONFLICT');
  assert.equal(reviewUndoErrorCode(unavailable), 'REVIEW_UNDO_UNAVAILABLE');
  assert.equal(reviewUndoErrorCode(new Error('network lost')), '');
  assert.equal(reviewUndoErrorCode({ code: 503 }), '');
  assert.equal(reviewUndoErrorCode({ code: ['REVIEW_UNDO_CONFLICT'] }), '');
  assert.equal(reviewUndoErrorCode(null), '');
  assert.equal(reviewUndoErrorCode(undefined), '');
  assert.equal(reviewUndoErrorCode('REVIEW_UNDO_CONFLICT'), '');

  assert.deepEqual(classifyReviewUndoFailure(conflict), {
    kind: 'conflict',
    clearPending: true,
    level: 'error',
    message: REVIEW_UNDO_CONFLICT_MESSAGE,
  });
  assert.deepEqual(classifyReviewUndoFailure(unavailable), {
    kind: 'unavailable',
    clearPending: true,
    level: 'notice',
    message: REVIEW_UNDO_UNAVAILABLE_MESSAGE,
  });
  for (const temporary of [
    new Error('database is locked: cards.sql'),
    { code: 'SQLITE_BUSY', message: 'internal SQL' },
    { code: 500 },
    'raw failure',
    null,
  ]) {
    const failure = classifyReviewUndoFailure(temporary);
    assert.deepEqual(failure, {
      kind: 'temporary',
      clearPending: false,
      level: 'error',
      message: REVIEW_UNDO_TEMP_MESSAGE,
    });
    assert.doesNotMatch(failure.message, /SQL|sqlite|database|locked|raw failure/);
  }
});

test('成功评分结果映射为同身份的单槽待撤能力并带任务点标题', () => {
  const deck = { title: '牌组甲' } as NonNullable<ReviewCardResult['deck']>;
  const pending = pendingUndoFromResult(
    reviewResult({
      deck,
      taskPointCompleted: { id: 'task-1', completedAt: 123 },
    }),
    'project-1',
    'card-1',
    1,
    '备用标题',
  );
  assert.deepEqual<PendingReviewUndo | null>(pending, {
    handle,
    projectId: 'project-1',
    cardId: 'card-1',
    submittedCursor: 1,
    taskPointCompleted: { id: 'task-1', title: '牌组甲' },
  });
  assert.equal(pending?.handle, handle);

  const fallback = pendingUndoFromResult(
    reviewResult({ taskPointCompleted: { id: 'task-2', completedAt: 456 } }),
    'p',
    'c',
    0,
    '当前牌组名',
  );
  assert.deepEqual(fallback?.taskPointCompleted, { id: 'task-2', title: '当前牌组名' });
  const generic = pendingUndoFromResult(reviewResult(), 'p', 'c', 2, '');
  assert.equal(generic?.taskPointCompleted, null);
  assert.equal(generic?.submittedCursor, 2);

  const noHandle = pendingUndoFromResult(
    reviewResult({ undo: undefined as unknown as ReviewUndoHandle }),
    'p',
    'c',
    0,
    '牌组',
  );
  assert.equal(noHandle, null);
});

test('失败回焦落在当前仍存在的区域，摘要只统计真实已提交前缀', () => {
  assert.equal(reviewUndoStableFocusTarget(2, 2, false), 'complete');
  assert.equal(reviewUndoStableFocusTarget(0, 2, true), 'answer');
  assert.equal(reviewUndoStableFocusTarget(1, 3, false), 'question');

  const mk = (id: string, projectId: string, projectTitle: string, bucket: 'review' | 'new') =>
    ({
      id,
      projectId,
      projectTitle,
      bucket,
      bucketLabel: bucket === 'new' ? '新卡片' : '待复习',
    }) as TodayReviewQueue['items'][number];
  const snapshot = [
    mk('a1', 'a', '项目甲', 'review'),
    mk('a2', 'a', '项目甲', 'new'),
    mk('b1', 'b', '项目乙', 'review'),
  ];
  const afterUndoLast = todayReviewSummary(snapshot.slice(0, 2));
  assert.equal(afterUndoLast.total, 2);
  assert.equal(afterUndoLast.reviewCount, 1);
  assert.equal(afterUndoLast.newCount, 1);
  assert.deepEqual(afterUndoLast.origins, [
    { projectId: 'a', projectTitle: '项目甲', count: 2 },
  ]);
});

test('根刷新闸门在项目评分在途时只挂起，settle 后仅触发一次真实刷新，撤回不误计数', () => {
  const gate = createProjectReviewRefreshGate();
  assert.equal(requestProjectReviewRefresh(gate), true);
  assert.equal(settleProjectReviewWrite(gate, true, 'rate'), false);
  assert.deepEqual(gate, { pendingRates: 1, deferred: false });
  // 用户评分在途离开根页，或 onReviewPersisted 在 finally 前触发：都不得立即读取旧值。
  assert.equal(requestProjectReviewRefresh(gate), false);
  assert.equal(requestProjectReviewRefresh(gate), false);
  assert.deepEqual(gate, { pendingRates: 1, deferred: true });
  // finally 的 false 通知结算最后一个评分，即使评分失败也释放挂起读取。
  assert.equal(settleProjectReviewWrite(gate, false, 'rate'), true);
  assert.deepEqual(gate, { pendingRates: 0, deferred: false });
  assert.equal(requestProjectReviewRefresh(gate), true, '结算后的真实刷新可以立即读取');

  assert.equal(settleProjectReviewWrite(gate, true, 'rate'), false);
  assert.equal(settleProjectReviewWrite(gate, false, 'rate'), false, '没有挂起需求时不额外刷新');
  assert.equal(requestProjectReviewRefresh(gate), true);

  // 失败路径没有 onReviewPersisted：离开根页时挂起，finally 仍会触发一次刷新。
  assert.equal(settleProjectReviewWrite(gate, true, 'rate'), false);
  assert.equal(requestProjectReviewRefresh(gate), false);
  assert.equal(settleProjectReviewWrite(gate, false, 'rate'), true);
  assert.equal(gate.deferred, false);

  // 两个项目评分重叠时计数，只有最后一个 settle 才放行一次。
  assert.equal(settleProjectReviewWrite(gate, true, 'rate'), false);
  assert.equal(settleProjectReviewWrite(gate, true, 'rate'), false);
  assert.equal(requestProjectReviewRefresh(gate), false);
  assert.equal(settleProjectReviewWrite(gate, false, 'rate'), false);
  assert.equal(gate.pendingRates, 1);
  assert.equal(settleProjectReviewWrite(gate, false, 'rate'), true);
  assert.equal(settleProjectReviewWrite(gate, false, 'rate'), false, '重复 false 不会变成负数或额外刷新');
  assert.equal(gate.pendingRates, 0);

  // 撤回不写入评分计数；即使与其他评分重叠，也等评分结算才放行挂起刷新。
  const undoGate = createProjectReviewRefreshGate();
  assert.equal(settleProjectReviewWrite(undoGate, true, 'undo'), false);
  assert.equal(requestProjectReviewRefresh(undoGate), true);
  assert.equal(settleProjectReviewWrite(undoGate, false, 'undo'), false);
  assert.equal(settleProjectReviewWrite(undoGate, true, 'rate'), false);
  assert.equal(requestProjectReviewRefresh(undoGate), false);
  assert.equal(settleProjectReviewWrite(undoGate, false, 'undo'), false);
  assert.equal(undoGate.deferred, true);
  assert.equal(settleProjectReviewWrite(undoGate, false, 'rate'), true);
});

test('共享撤回控件低权重、具稳定可访问名称与持久行内 live region，不使用弹窗或字面量样式', () => {
  assert.match(control, /if \(!visible && !error && !notice\) return null;/);
  assert.match(control, /label="撤回上一张评分"/);
  assert.match(control, /accessibilityLabel="撤回上一张评分"/);
  assert.match(control, /variant="text"/);
  assert.match(control, /busy=\{undoing\}/);
  assert.match(control, /busyLabel="正在撤回…"/);
  assert.match(control, /disabled=\{busy \|\| disabled\}/);
  assert.match(control, /testID=\{testID\}/);
  assert.match(control, /accessibilityRole="alert"/);
  assert.match(control, /accessibilityLiveRegion="assertive"/);
  assert.match(control, /accessibilityLiveRegion="polite"/);
  assert.match(control, /\{!!error && \([\s\S]*?\{error\}[\s\S]*?\{!!notice && \(/);
  assert.match(ui, /export type AppButtonProps = \{[\s\S]*?testID\?: string;/);
  assert.match(ui, /accessibilityLabel=\{accessibilityLabel \?\? label\}[\s\S]*?busy \? \(busyLabel \?\? label\) : label/);
  for (const text of [control, review, today]) {
    assert.doesNotMatch(text, /Alert\.alert|AppModal|<Modal/);
  }
  assert.doesNotMatch(control, /#[0-9a-fA-F]{3,8}\b|rgba?\(|Animated|setTimeout|setInterval/);
});

test('项目专注只保存内存 pending，共用同步 busy/undoing，并在卸载后仍通知落盘且释放回调', () => {
  assert.doesNotMatch(review, /AsyncStorage|localStorage|sessionStorage|MMKV|window\.|document\./);
  assert.deepEqual(
    [...review.matchAll(/repo\.([A-Za-z]+)\(/g)].map((match) => match[1]),
    ['reviewCard', 'undoLastReview'],
  );
  assert.match(review, /const pendingUndoRef = useRef<PendingReviewUndo \| null>\(null\);/);
  assert.match(review, /const \[pendingUndo, setPendingUndo\] = useState<PendingReviewUndo \| null>\(null\);/);
  assert.match(review, /pendingUndoRef\.current = null;[\s\S]*?animationRef\.current\?\.stop\(\);/);
  assert.match(
    review,
    /function notifyPending\(pending: boolean, kind: 'rate' \| 'undo'\) \{\s*try \{\s*onPendingChange\?\.\(pending, kind\);\s*\} catch \{/,
  );
  assert.doesNotMatch(review, /undoingRef/, '同步保护来自 busyRef、按钮 state 与父级 ref，不保留只写死变量');
  assert.equal((review.match(/notifyPending\(true, 'rate'\)/g) ?? []).length, 1);
  assert.equal((review.match(/notifyPending\(false, 'rate'\)/g) ?? []).length, 1);
  assert.equal((review.match(/notifyPending\(true, 'undo'\)/g) ?? []).length, 1);
  assert.equal((review.match(/notifyPending\(false, 'undo'\)/g) ?? []).length, 1);

  const rate = between(review, 'async function handleRate', 'async function handleUndo');
  assert.match(
    rate,
    /busyRef\.current = true;[\s\S]*?notifyPending\(true, 'rate'\);[\s\S]*?await commit\([\s\S]*?repo\.reviewCard/,
  );
  assert.match(rate, /onReviewPersisted\?\.\(\);[\s\S]*?if \(!mountedRef\.current\) return;[\s\S]*?pendingUndoFromResult\(/);
  assert.match(rate, /pendingUndoRef\.current = nextPending;[\s\S]*?setPendingUndo\(nextPending\);/);
  assert.match(
    rate,
    /finally \{\s*busyRef\.current = false;\s*try \{\s*if \(mountedRef\.current\) \{\s*setBusy\(false\);\s*setUndoing\(false\);\s*\}\s*\} finally \{\s*notifyPending\(false, 'rate'\);\s*\}\s*\}/,
  );
  assert.match(rate, /setTaskCompletionOverrides[\s\S]*?\[completedId\]: true/);
  assert.match(rate, /setCompletedNotices[\s\S]*?\[completedId\]: `「\$\{title\}」牌组任务点已完成`/);
  assert.doesNotMatch(rate, /setPendingUndo\(null\)/, '新评分失败或开始都不能清掉旧的上一张能力');

  const undo = between(review, 'async function handleUndo', 'function action(');
  assert.match(
    undo,
    /if \(\s*!pending\s*\|\| busyRef\.current\s*\|\| provenanceLockRef\.current\s*\|\| pending\.submittedCursor !== cursor - 1\s*\) return;/,
  );
  assert.match(undo, /busyRef\.current = true;[\s\S]*?setBusy\(true\);[\s\S]*?setUndoing\(true\);[\s\S]*?notifyPending\(true, 'undo'\);[\s\S]*?repo\.undoLastReview/);
  assert.match(undo, /repo\.undoLastReview\(pending\.projectId, pending\.cardId, pending\.handle\)/);
  const persistedAt = undo.indexOf('onReviewPersisted?.()');
  const mountedAt = undo.indexOf('if (!mountedRef.current) return;');
  const cursorAt = undo.indexOf('setCursor(pending.submittedCursor)');
  assert.ok(persistedAt > 0 && persistedAt < mountedAt && mountedAt < cursorAt);
  assert.ok(undo.indexOf('pendingUndoRef.current = null') < cursorAt);
  assert.match(undo, /stopSwap\(\);[\s\S]*?setCursor\(pending\.submittedCursor\);[\s\S]*?setShown\(false\);[\s\S]*?setAnnouncement\(reviewUndoAnnouncement\(pending\.submittedCursor, snapshot\.length\)\);[\s\S]*?focusAfterStateChange\('question'\)/);
  assert.match(undo, /delete nextNotices\[restoredId\];/);
  assert.match(undo, /\[restoredId\]: false/);
  assert.match(undo, /classifyReviewUndoFailure\(cause\)/);
  assert.match(undo, /focusAfterStateChange\(stableFocusTarget\)/);
  assert.match(undo, /setUndoError\(failure\.message\);[\s\S]*?focusAfterStateChange\('undo'\)/);
  assert.doesNotMatch(undo, /cause\.message|cause\.stack|setInterval/);
  assert.match(
    undo,
    /finally \{\s*busyRef\.current = false;\s*try \{\s*if \(mountedRef\.current\) \{\s*setBusy\(false\);\s*setUndoing\(false\);\s*\}\s*\} finally \{\s*notifyPending\(false, 'undo'\);\s*\}\s*\}/,
  );

  assert.match(review, /const undoAvailable = Boolean\(pendingUndo && pendingUndo\.submittedCursor === cursor - 1\);/);
  assert.match(review, /taskCompletionOverrides\[taskPoint\.id\] \?\? Boolean\(taskPoint\.completed\)/);
  assert.doesNotMatch(review, /taskPoint\?\.completed \|\| completedNotice/);
  assert.match(review, /completionNotices\.map\(\(\[id, notice\]\) =>/);
  assert.match(review, /\{undoControl\}[\s\S]*?action\('返回卡片页', requestBack, \{[\s\S]*?variant: 'primary',[\s\S]*?disabled: undoing \|\| provenanceLocked,/);
  assert.match(review, /action\('返回卡片', requestBack, \{[\s\S]*?variant: 'text',[\s\S]*?disabled: undoing \|\| provenanceLocked,/);
  assert.match(review, /action\('显示答案', showAnswer, \{[\s\S]*?variant: 'primary',[\s\S]*?disabled: busy \|\| provenanceLocked,/);
  assert.match(review, /busy=\{busy && !undoing && failedRating !== null\}[\s\S]*?disabled=\{failedRating === null \|\| busy \|\| provenanceLocked\}/);
  assert.match(review, /ref=\{questionRef\}[\s\S]*?accessibilityLabel=\{current\.front\}[\s\S]*?ref=\{answerRef\}/);
  assert.match(review, /ref=\{completeHeadingRef\}[\s\S]*?accessibilityLabel="本轮复习完成"/);
  assert.match(review, /const stableFocusTarget = reviewUndoStableFocusTarget\(cursor, snapshot\.length, shown\)/);
  assert.match(review, /focusNativeView\(target\)/);
  assert.match(review, /return \(\) => cancelAnimationFrame\(frame\)/);
  assert.match(review, /const target = Math\.min\(cursor, snapshot\.length\);/);
  assert.match(accessibilityFocus, /try \{\s*const handle = findNodeHandle\(target\);\s*if \(!handle\) return false;\s*AccessibilityInfo\.setAccessibilityFocus\(handle\);\s*return true;\s*\} catch \{[\s\S]*?return false;/);
});

test('今日复习保持冻结快照与真实摘要前缀，撤回只移除被恢复的任务点并让题面接管焦点', () => {
  assert.doesNotMatch(today, /AsyncStorage|localStorage|sessionStorage|MMKV|window\.|document\.|getTodayReviewQueue/);
  assert.doesNotMatch(today, /undoingRef/, '同步保护来自 busyRef、按钮 state 与父级 App ref');
  assert.match(
    today,
    /function notifyPending\(pending: boolean\) \{\s*try \{\s*onPendingChange\?\.\(pending\);\s*\} catch \{/,
  );
  assert.equal((today.match(/repo\.undoLastReview\(/g) ?? []).length, 1);
  assert.equal((today.match(/notifyPending\(true\)/g) ?? []).length, 2);
  assert.equal((today.match(/notifyPending\(false\)/g) ?? []).length, 2);
  assert.match(
    today,
    /if \(\s*!pending\s*\|\| busyRef\.current\s*\|\| provenanceLockRef\.current\s*\|\| pending\.submittedCursor !== cursor - 1\s*\) return;/,
  );
  assert.match(today, /const \[snapshot\] = useState<TodayReviewItem\[\]>\(\(\) => queue\.items\)/);
  assert.match(today, /const submittedSummary = todayReviewSummary\(snapshot\.slice\(0, progressDone\)\);/);
  assert.match(today, /if \(cursor >= total\) \{\s*const summary = submittedSummary;/);
  assert.doesNotMatch(today, /todayReviewSummary\(snapshot\)/);
  assert.match(today, /const result = await repo\.reviewCard\(current\.projectId, current\.id, rating\);/);
  assert.match(today, /pendingUndoFromResult\([\s\S]*?result,[\s\S]*?current\.projectId,[\s\S]*?current\.id,[\s\S]*?cursor,[\s\S]*?title/);

  const rate = between(today, 'async function handleRate', 'async function handleUndo');
  assert.match(rate, /onReviewPersisted\?\.\(\);[\s\S]*?if \(!mountedRef\.current\) return;/);
  assert.match(rate, /pendingUndoRef\.current = nextPending;[\s\S]*?setPendingUndo\(nextPending\);/);
  assert.match(rate, /list\.some\(\(item\) => item\.id === completedId\)/);
  assert.doesNotMatch(rate, /setPendingUndo\(null\)/);
  assert.match(
    rate,
    /finally \{\s*busyRef\.current = false;\s*try \{\s*if \(mountedRef\.current\) \{\s*setBusy\(false\);\s*setUndoing\(false\);\s*\}\s*\} finally \{\s*notifyPending\(false\);\s*\}\s*\}/,
  );

  const undo = between(today, 'async function handleUndo', 'function action(');
  assert.match(undo, /busyRef\.current = true;[\s\S]*?setBusy\(true\);[\s\S]*?setUndoing\(true\);[\s\S]*?notifyPending\(true\);[\s\S]*?repo\.undoLastReview/);
  const persistedAt = undo.indexOf('onReviewPersisted?.()');
  const mountedAt = undo.indexOf('if (!mountedRef.current) return;');
  const cursorAt = undo.indexOf('setCursor(pending.submittedCursor)');
  assert.ok(persistedAt > 0 && persistedAt < mountedAt && mountedAt < cursorAt);
  assert.match(undo, /pendingUndoRef\.current = null;[\s\S]*?setPendingUndo\(null\);[\s\S]*?stopSwap\(\);[\s\S]*?setError\(''\);[\s\S]*?setFailedRating\(null\);/);
  assert.match(undo, /result\.taskPointRestored[\s\S]*?setCompletedDecks\(\(list\) => list\.filter\(\(item\) => item\.id !== restoredId\)\);/);
  assert.match(undo, /setCursor\(pending\.submittedCursor\);[\s\S]*?setShown\(false\);[\s\S]*?setAnnouncement\(reviewUndoAnnouncement\(pending\.submittedCursor, snapshot\.length\)\);[\s\S]*?focusAfterStateChange\('question'\)/);
  assert.match(undo, /classifyReviewUndoFailure\(cause\)/);
  assert.match(undo, /failure\.clearPending/);
  assert.match(undo, /reviewUndoStableFocusTarget\(cursor, total, shown\)/);
  assert.match(undo, /focusAfterStateChange\('undo'\)/);
  assert.match(
    undo,
    /finally \{\s*busyRef\.current = false;\s*try \{\s*if \(mountedRef\.current\) \{\s*setBusy\(false\);\s*setUndoing\(false\);\s*\}\s*\} finally \{\s*notifyPending\(false\);\s*\}\s*\}/,
  );
  assert.doesNotMatch(undo, /cause\.message|setInterval|setCompletedDecks\(\[\]/);

  assert.match(today, /const \[completedDecks, setCompletedDecks\] = useState[\s\S]*?\(\[\]\);/);
  assert.match(today, /const explicitFocusRef = useRef\(false\);/);
  assert.match(today, /function focusAfterStateChange\(target: ReviewUndoFocusTarget\) \{\s*explicitFocusRef\.current = true;/);
  assert.match(
    today,
    /try \{\s*focusNativeView\(target\);\s*\} finally \{[\s\S]*?explicitFocusRef\.current = false;\s*\}/,
    '平台焦点抛错也必须复位 gate',
  );
  assert.ok((today.match(/if \(explicitFocusRef\.current\) return undefined;/g) ?? []).length >= 4);
  assert.match(today, /ref=\{questionRef\}[\s\S]*?accessibilityLabel=\{current\.front\}[\s\S]*?ref=\{answerRef\}/);
  assert.match(today, /BackHandler\.addEventListener\('hardwareBackPress', \(\) => \{[\s\S]*?if \(busyRef\.current \|\| provenanceLockRef\.current\) return true;[\s\S]*?onExit\(\);/);
  assert.match(today, /\{undoControl\}[\s\S]*?action\('返回项目', requestExit, \{[\s\S]*?variant: 'primary',[\s\S]*?disabled: busy \|\| provenanceLocked,/, '完成页撤回后仍出现持久错误/notice');
  assert.match(today, /busy: busy && !undoing && failedRating !== null,[\s\S]*?disabled: failedRating === null \|\| busy \|\| provenanceLocked/);
  assert.match(today, /action\('返回项目', requestExit, \{[\s\S]*?variant: 'text',[\s\S]*?disabled: busy \|\| provenanceLocked,/);
  assert.match(today, /testID="today-review-undo-action"/);
});

test('Workspace 的同步本地锁仅在撤回时吞 Android Back 与页头返回，评分仍可离开', () => {
  assert.match(workspace, /onReviewPendingChange\?: \(pending: boolean, kind: 'rate' \| 'undo'\) => void;/);
  assert.match(workspace, /onReviewPersisted\?: \(\) => void;/);
  assert.match(workspace, /if \(kind === 'undo'\) reviewUndoPendingRef\.current = pending;/);
  const back = between(
    workspace,
    "BackHandler.addEventListener('hardwareBackPress', () => {",
    'return () => subscription.remove();',
  );
  const undoGuard = back.indexOf('if (reviewUndoPendingRef.current) return true;');
  const navigateAt = back.indexOf('navigateBack();');
  assert.ok(undoGuard > 0 && navigateAt > undoGuard);
  assert.doesNotMatch(back, /busy|reviewPendingRef/);
  const child = between(workspace, '<NativeReviewSection', 'onReviewPersisted={onReviewPersisted}');
  assert.match(child, /onPendingChange=\{handleReviewPending\}/);
  assert.match(
    workspace,
    /onBackToCards=\{\(\) => \{\s*if \(reviewUndoPendingRef\.current \|\| provenanceReadingRef\.current\) return;\s*navigateHierarchy\(\);\s*\}\}/,
  );
  assert.doesNotMatch(
    between(workspace, 'onBackToCards={() => {', '}}'),
    /busy|undoing/,
  );
});

test('App 接线项目落盘刷新与仅撤回导航锁，同时保留 Today 活跃会话不重载的语义', () => {
  assert.match(
    app,
    /import \{[\s\S]*?createProjectReviewRefreshGate,[\s\S]*?requestProjectReviewRefresh,[\s\S]*?settleProjectReviewWrite,[\s\S]*?type ProjectReviewRefreshGate,[\s\S]*?\} from '\.\/review-undo';/,
  );
  assert.match(
    app,
    /const reviewPendingRef = useRef\(false\);\s*const projectReviewUndoRef = useRef\(false\);\s*const projectRefreshGateRef = useRef<ProjectReviewRefreshGate>\(createProjectReviewRefreshGate\(\)\);/,
  );
  assert.match(
    app,
    /const handleReviewPersisted = useCallback\(\(\) => \{\s*\/\/[^\n]*\n\s*if \(!todaySessionRef\.current && repo\) refreshProjectData\(repo\);\s*\}, \[repo, refreshProjectData\]\);/,
  );

  const overviewsLoad = between(app, 'const loadProjectOverviews = useCallback', 'const loadTodayQueue = useCallback');
  assert.match(
    overviewsLoad,
    /setProjectsStatus\(\(status\) =>\s*mode === 'initial' \|\| status === 'loading' \? 'error' : status,?\s*\);/,
    '挂起刷新进入 loading 后若读取失败，必须退出 loading 到可重试错误态',
  );

  const refresh = between(app, 'const refreshProjectData = useCallback', 'const exitTodayReview = useCallback');
  const deferAt = refresh.indexOf('if (!requestProjectReviewRefresh(projectRefreshGateRef.current))');
  const invalidateAt = refresh.indexOf('overviewRequestRef.current += 1;');
  const hideAt = refresh.indexOf('setOverviews([]);');
  const loadingAt = refresh.indexOf("setProjectsStatus('loading');");
  const firstLoadAt = refresh.indexOf("void loadProjectOverviews(targetRepo, 'refresh');");
  assert.ok(
    deferAt >= 0 &&
      invalidateAt > deferAt &&
      hideAt > invalidateAt &&
      loadingAt > hideAt &&
      firstLoadAt > loadingAt,
  );
  assert.match(
    refresh,
    /if \(!requestProjectReviewRefresh\(projectRefreshGateRef\.current\)\) \{[\s\S]*?overviewRequestRef\.current \+= 1;[\s\S]*?setOverviews\(\[\]\);\s*setProjectsStatus\('loading'\);\s*return;\s*\}\s*void loadProjectOverviews\(targetRepo, 'refresh'\);\s*void loadTodayQueue\(targetRepo, 'refresh'\);\s*void loadInsights\(targetRepo, 'refresh'\);/,
  );
  assert.equal((refresh.match(/requestProjectReviewRefresh/g) ?? []).length, 1);

  const projectPending = between(app, 'const handleProjectReviewPending = useCallback', 'const handleProjectReviewPersisted');
  assert.match(
    projectPending,
    /if \(kind === 'undo'\) \{\s*projectReviewUndoRef\.current = pending;\s*return;\s*\}/,
    '撤回只锁导航，不进入评分刷新计数',
  );
  assert.match(
    projectPending,
    /if \(settleProjectReviewWrite\(projectRefreshGateRef\.current, pending, kind\) && repo\) \{\s*refreshProjectData\(repo\);\s*\}/,
    'finally 的 rate=false 只在挂起时调用一次真实刷新',
  );
  assert.match(projectPending, /\},\s*\[repo, refreshProjectData\],\s*\);/);
  assert.doesNotMatch(projectPending, /reviewPendingRef|setO|setT|setI|setP|setA|setS/);
  assert.match(
    app,
    /const handleProjectReviewPersisted = useCallback\(\(\) => \{[\s\S]*?if \(repo\) refreshProjectData\(repo\);[\s\S]*?\}, \[repo, refreshProjectData\]\);/,
  );
  const nav = between(app, 'function navigate(next: typeof page) {', 'function update(key:');
  const todayLock = nav.indexOf('if (reviewPendingRef.current) return;');
  const projectLock = nav.indexOf('if (projectReviewUndoRef.current) return;');
  assert.ok(todayLock > 0 && projectLock > todayLock);
  assert.match(
    app,
    /<NativeTodayReview[\s\S]*?onExit=\{exitTodayReview\}[\s\S]*?onReviewPersisted=\{handleReviewPersisted\}[\s\S]*?onPendingChange=\{handleReviewPending\}/,
  );
  assert.match(
    app,
    /<Center[\s\S]*?onReviewPendingChange=\{handleProjectReviewPending\}[\s\S]*?onReviewPersisted=\{handleProjectReviewPersisted\}/,
  );
  assert.match(app, /<NativeReviewSection|onPendingChange=\{handleReviewPending\}/);
});
