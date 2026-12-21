import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import {
  motionTokens,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  deckCards as storedDeckCards,
  dueCards as storedDueCards,
  FSRS_GRADES as STORED_FSRS_GRADES,
  intervalLabel as storedIntervalLabel,
  nextDueCard as storedNextDueCard,
  reviewChoices as storedReviewChoices,
  reviewDoneSummary as storedReviewDoneSummary,
  reviewEmptySummary as storedReviewEmptySummary,
  sortDecks as storedSortDecks,
  type Card,
  type Project,
  type ProjectRepository,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { NativeCardProvenance } from './card-provenance';
import { animationFallbackDelayMs } from './motion-fallback';
import type { ProvenanceOpenResult, ProvenanceOpenRequest } from './provenance-native';
import {
  classifyReviewUndoFailure,
  pendingUndoFromResult,
  reviewUndoAnnouncement,
  reviewUndoStableFocusTarget,
  type PendingReviewUndo,
  type ReviewUndoFocusTarget,
} from './review-undo';
import { ReviewUndoControl } from './review-undo-control';
import type { ThemeColors } from './theme';
import { AppButton, SurfaceCard } from './ui';

type Commit = <T>(
  action: () => Promise<T>,
  refresh?: 'wait' | 'background',
) => Promise<T>;

export function NativeReviewSection({
  project,
  data,
  deckId,
  colors,
  repo,
  commit,
  appearanceStyle,
  motion,
  theme,
  onBackToCards,
  onPendingChange,
  onReviewPersisted,
  onOpenProvenance,
  provenanceLocked = false,
}: {
  project: Project;
  data: Workspace;
  deckId?: string;
  colors: ThemeColors;
  repo: ProjectRepository;
  commit: Commit;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  onBackToCards: () => void;
  /** 评分或撤回同步开始/结束通知；父级仅在 kind === 'undo' 时锁返回与导航。 */
  onPendingChange?: (pending: boolean, kind: 'rate' | 'undo') => void;
  /** 评分或撤回已落盘；即使本组件已卸载也通知宿主刷新根数据。 */
  onReviewPersisted?: () => void;
  /** 答案揭晓后按真实摘录关系打开根层阅读器；不提交评分或重建冻结队列。 */
  onOpenProvenance: (request: ProvenanceOpenRequest) => Promise<ProvenanceOpenResult>;
  /** 宿主根级出处阅读器打开期间，锁住评分、撤回、返回与重复入口。 */
  provenanceLocked?: boolean;
}) {
  const decks = storedSortDecks(data.decks);
  const deck = deckId ? decks.find((item) => item.id === deckId) ?? null : null;
  const deckTitleById = useMemo(
    () => new Map(decks.map((item) => [item.id, item.title])),
    [decks],
  );
  const scopeCards = useMemo(
    () => (deck ? storedDeckCards(data.cards, deck.id) : data.cards),
    [data.cards, deck],
  );
  const [snapshot] = useState<Card[]>(() => storedDueCards(scopeCards));
  const [cursor, setCursor] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const provenanceLockRef = useRef(false);
  const pendingUndoRef = useRef<PendingReviewUndo | null>(null);
  const [pendingUndo, setPendingUndo] = useState<PendingReviewUndo | null>(null);
  const [undoError, setUndoError] = useState('');
  const [undoNotice, setUndoNotice] = useState('');
  const [taskCompletionOverrides, setTaskCompletionOverrides] = useState<Record<string, boolean>>({});
  const [completedNotices, setCompletedNotices] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [failedRating, setFailedRating] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [swapFrom, setSwapFrom] = useState<Card | null>(null);
  const [progressWidth, setProgressWidth] = useState(0);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const incomingOpacity = useRef(new Animated.Value(1)).current;
  const outgoingOpacity = useRef(new Animated.Value(0)).current;
  const animationRef = useRef<Animated.CompositeAnimation | null>(null);
  const swapFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const questionRef = useRef<View>(null);
  const answerRef = useRef<View>(null);
  const completeHeadingRef = useRef<View>(null);
  const undoButtonRef = useRef<View>(null);
  const focusNonceRef = useRef(0);
  const [focusRequest, setFocusRequest] = useState<{
    target: ReviewUndoFocusTarget;
    nonce: number;
  } | null>(null);
  const effective = motionTokens(appearanceStyle, motion);
  const tokens = styleTokens[appearanceStyle];
  const row = {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
  } as const;

  function clearSwapFallback() {
    if (swapFallbackRef.current) {
      clearTimeout(swapFallbackRef.current);
      swapFallbackRef.current = null;
    }
  }

  function resetSwapVisual() {
    incomingOpacity.setValue(1);
    outgoingOpacity.setValue(0);
  }

  function notifyPending(pending: boolean, kind: 'rate' | 'undo') {
    try {
      onPendingChange?.(pending, kind);
    } catch {
      // 宿主通知异常不能卡住 busyRef，也不能跳过 finally 的释放与平衡通知。
    }
  }

  async function openProvenance(request: ProvenanceOpenRequest): Promise<ProvenanceOpenResult> {
    if (provenanceLockRef.current) return 'busy';
    provenanceLockRef.current = true;
    try {
      return await onOpenProvenance(request);
    } finally {
      provenanceLockRef.current = false;
    }
  }

  function requestBack() {
    if (provenanceLockRef.current || undoing) return;
    onBackToCards();
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      provenanceLockRef.current = false;
      pendingUndoRef.current = null;
      clearSwapFallback();
      animationRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!focusRequest) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      const target =
        focusRequest.target === 'complete'
          ? completeHeadingRef.current
          : focusRequest.target === 'answer'
            ? answerRef.current
            : focusRequest.target === 'undo'
              ? undoButtonRef.current
              : questionRef.current;
      focusNativeView(target);
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);
  const stableFocusTarget = reviewUndoStableFocusTarget(cursor, snapshot.length, shown);

  function focusAfterStateChange(target: ReviewUndoFocusTarget) {
    focusNonceRef.current += 1;
    setFocusRequest({ target, nonce: focusNonceRef.current });
  }

  useEffect(() => {
    if (!effective.reduced) return;
    clearSwapFallback();
    animationRef.current?.stop();
    animationRef.current = null;
    resetSwapVisual();
    setSwapFrom(null);
  }, [effective.reduced, incomingOpacity, outgoingOpacity]);

  useEffect(() => {
    const target = Math.min(cursor, snapshot.length);
    if (effective.reduced || effective.durations.enter <= 0) {
      progressAnim.stopAnimation();
      progressAnim.setValue(target);
      return undefined;
    }
    const animation = Animated.timing(progressAnim, {
      toValue: target,
      duration: effective.durations.enter,
      easing: Easing.bezier(...effective.curves.decelerate),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [
    cursor,
    snapshot.length,
    effective.reduced,
    effective.durations.enter,
    effective.curves.decelerate[0],
    effective.curves.decelerate[1],
    effective.curves.decelerate[2],
    effective.curves.decelerate[3],
    progressAnim,
  ]);

  function stopSwap() {
    clearSwapFallback();
    animationRef.current?.stop();
    animationRef.current = null;
    resetSwapVisual();
    if (mountedRef.current) setSwapFrom(null);
  }

  function moveTo(from: Card, nextCursor: number, nextAnnouncement: string) {
    clearSwapFallback();
    animationRef.current?.stop();
    animationRef.current = null;
    setCursor(nextCursor);
    setShown(false);
    setError('');
    setFailedRating(null);
    setAnnouncement(nextAnnouncement);
    if (effective.reduced || effective.durations.enter <= 0 || nextCursor >= snapshot.length) {
      setSwapFrom(null);
      resetSwapVisual();
      return;
    }
    setSwapFrom(from);
    incomingOpacity.setValue(0);
    outgoingOpacity.setValue(1);
    swapFallbackRef.current = setTimeout(() => {
      swapFallbackRef.current = null;
      if (!mountedRef.current) return;
      animationRef.current?.stop();
      animationRef.current = null;
      resetSwapVisual();
      setSwapFrom(null);
    }, animationFallbackDelayMs(effective.durations.enter));
    const animation = Animated.parallel([
      Animated.timing(incomingOpacity, {
        toValue: 1,
        duration: effective.durations.enter,
        easing: Easing.bezier(...effective.curves.decelerate),
        useNativeDriver: true,
      }),
      Animated.timing(outgoingOpacity, {
        toValue: 0,
        duration: effective.durations.enter,
        easing: Easing.bezier(...effective.curves.accelerate),
        useNativeDriver: true,
      }),
    ]);
    animationRef.current = animation;
    animation.start(({ finished }) => {
      if (!finished || !mountedRef.current) return;
      clearSwapFallback();
      animationRef.current = null;
      resetSwapVisual();
      setSwapFrom(null);
    });
  }

  function showAnswer() {
    if (busyRef.current || provenanceLockRef.current) return;
    stopSwap();
    setShown(true);
    setError('');
    setAnnouncement('答案和评分已显示');
  }

  async function handleRate(rating: number) {
    const current = snapshot[cursor];
    if (!current || busyRef.current || provenanceLockRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setUndoing(false);
    notifyPending(true, 'rate');
    setError('');
    setFailedRating(null);
    try {
      const result = await commit(
        () => repo.reviewCard(project.id, current.id, rating),
        'background',
      );
      try {
        onReviewPersisted?.();
      } catch {
        // 评分已经落盘；宿主刷新通知失败不能误报为评分保存失败。
      }
      if (!mountedRef.current) return;
      const title = result.deck?.title || deck?.title || '牌组';
      const nextPending = pendingUndoFromResult(
        result,
        project.id,
        current.id,
        cursor,
        title,
      );
      pendingUndoRef.current = nextPending;
      setPendingUndo(nextPending);
      setUndoError('');
      setUndoNotice('');
      if (result.taskPointCompleted) {
        const completedId = result.taskPointCompleted.id;
        setTaskCompletionOverrides((currentOverrides) => ({
          ...currentOverrides,
          [completedId]: true,
        }));
        setCompletedNotices((currentNotices) => ({
          ...currentNotices,
          [completedId]: `「${title}」牌组任务点已完成`,
        }));
      }
      const nextCursor = cursor + 1;
      moveTo(
        current,
        nextCursor,
        nextCursor >= snapshot.length
          ? `本轮复习完成，共 ${snapshot.length} 张卡片`
          : `第 ${nextCursor + 1} / ${snapshot.length} 张卡片已就绪`,
      );
    } catch (cause) {
      if (mountedRef.current) {
        const reason =
          cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : '无法保存评分';
        setError(`${reason}。当前卡片和答案已保留，请重试。`);
        setFailedRating(rating);
        setAnnouncement('评分保存失败，请重试');
      }
    } finally {
      busyRef.current = false;
      try {
        if (mountedRef.current) {
          setBusy(false);
          setUndoing(false);
        }
      } finally {
        notifyPending(false, 'rate');
      }
    }
  }

  async function handleUndo() {
    const pending = pendingUndoRef.current;
    if (
      !pending
      || busyRef.current
      || provenanceLockRef.current
      || pending.submittedCursor !== cursor - 1
    ) return;
    busyRef.current = true;
    setBusy(true);
    setUndoing(true);
    notifyPending(true, 'undo');
    setUndoError('');
    setUndoNotice('');
    try {
      const result = await commit(
        () => repo.undoLastReview(pending.projectId, pending.cardId, pending.handle),
        'background',
      );
      try {
        onReviewPersisted?.();
      } catch {
        // 撤回已经落盘；宿主刷新通知失败不能改写真实结果。
      }
      if (!mountedRef.current) return;
      pendingUndoRef.current = null;
      setPendingUndo(null);
      stopSwap();
      setError('');
      setFailedRating(null);
      if (result.taskPointRestored) {
        const restoredId = result.taskPointRestored.id;
        setTaskCompletionOverrides((currentOverrides) => ({
          ...currentOverrides,
          [restoredId]: false,
        }));
        setCompletedNotices((currentNotices) => {
          const nextNotices = { ...currentNotices };
          delete nextNotices[restoredId];
          return nextNotices;
        });
      }
      setCursor(pending.submittedCursor);
      setShown(false);
      setUndoError('');
      setUndoNotice('');
      setAnnouncement(reviewUndoAnnouncement(pending.submittedCursor, snapshot.length));
      focusAfterStateChange('question');
    } catch (cause) {
      if (!mountedRef.current) return;
      const failure = classifyReviewUndoFailure(cause);
      if (failure.clearPending) {
        pendingUndoRef.current = null;
        setPendingUndo(null);
      }
      if (failure.kind === 'conflict' || failure.kind === 'unavailable') {
        stopSwap();
        setUndoError(failure.level === 'error' ? failure.message : '');
        setUndoNotice(failure.level === 'notice' ? failure.message : '');
        focusAfterStateChange(stableFocusTarget);
      } else {
        setUndoNotice('');
        setUndoError(failure.message);
        focusAfterStateChange('undo');
      }
    } finally {
      busyRef.current = false;
      try {
        if (mountedRef.current) {
          setBusy(false);
          setUndoing(false);
        }
      } finally {
        notifyPending(false, 'undo');
      }
    }
  }

  function action(
    label: string,
    onPress: () => void,
    options: {
      variant?: 'primary' | 'secondary' | 'text';
      busy?: boolean;
      busyLabel?: string;
      disabled?: boolean;
      accessibilityLabel?: string;
      style?: object;
    } = {},
  ) {
    return (
      <AppButton
        label={label}
        accessibilityLabel={options.accessibilityLabel}
        variant={options.variant}
        busy={options.busy}
        busyLabel={options.busyLabel}
        disabled={options.disabled}
        onPress={onPress}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
        style={options.style}
      />
    );
  }

  if (deckId && !deck) {
    return (
      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={{ gap: space.md }}
      >
        <Text
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontSize: typography.section.size,
            lineHeight: typography.section.lineHeight,
            fontWeight: '600',
          }}
        >
          找不到这个牌组
        </Text>
        <Text style={{ color: colors.inkSecondary }}>该牌组可能已被删除，或这个复习链接已经失效。</Text>
        {action('返回卡片', requestBack, { variant: 'primary' })}
      </SurfaceCard>
    );
  }

  const total = snapshot.length;
  const title = deck ? deck.title : project.title;
  const scopeLabel = deck ? '牌组专注复习' : '整个项目的到期卡片';
  const taskPoint = deck ? data.tasks.find((task) => task.id === deck.taskPointId) : null;
  const progressDone = Math.min(cursor, total);
  const progressPercent = total ? Math.round((progressDone / total) * 100) : 0;
  const undoAvailable = Boolean(pendingUndo && pendingUndo.submittedCursor === cursor - 1);
  const undoControl = (
    <ReviewUndoControl
      visible={undoAvailable}
      busy={busy}
      undoing={undoing}
      error={undoError}
      notice={undoNotice}
      disabled={provenanceLocked}
      onUndo={() => void handleUndo()}
      colors={colors}
      appearanceStyle={appearanceStyle}
      motion={motion}
      actionRef={undoButtonRef}
      testID="review-undo-action"
    />
  );

  function header(done: number, count: string) {
    return (
      <View style={[row, { justifyContent: 'space-between', gap: space.sm }]}>
        {action('返回卡片', requestBack, {
          variant: 'text',
          disabled: undoing || provenanceLocked,
        })}
        <View style={{ flex: 1, minWidth: 140, alignItems: 'center' }}>
          <Text style={{ color: colors.inkTertiary, fontSize: typography.meta.size }}>
            {scopeLabel}
          </Text>
          <Text
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: typography.cardTitle.size,
              lineHeight: typography.cardTitle.lineHeight,
              fontWeight: '600',
              textAlign: 'center',
            }}
          >
            {title}
          </Text>
        </View>
        <Text style={{ color: colors.inkSecondary, fontWeight: '600' }}>{count}</Text>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`本轮复习进度，已完成 ${done} / ${total} 张，${total ? Math.round((done / total) * 100) : 0}%`}
          style={{
            width: '100%',
            height: 8,
            overflow: 'hidden',
            borderRadius: tokens.radii.pill,
            backgroundColor: colors.inset,
          }}
          onLayout={(event) => setProgressWidth(event.nativeEvent.layout.width)}
        >
          <Animated.View
            style={{
              width:
                progressWidth > 0
                  ? progressAnim.interpolate({
                      inputRange: [0, Math.max(1, total)],
                      outputRange: [0, progressWidth],
                      extrapolate: 'clamp',
                    })
                  : 0,
              height: '100%',
              backgroundColor: colors.accent,
            }}
          />
        </View>
      </View>
    );
  }

  if (total === 0) {
    const next = storedNextDueCard(data.cards, deck?.id);
    const summary = storedReviewEmptySummary(scopeCards, deck, next);
    const paused = scopeCards.filter((card) => card.suspended && card.reviews.length === 0).length;
    return (
      <View style={{ gap: tokens.density.pageGap }}>
        {header(0, '0 / 0')}
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={{ gap: space.md }}
        >
          <Text style={{ color: colors.accent, fontWeight: '600' }}>现在没有需要评分的卡片</Text>
          <Text
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: typography.section.size,
              lineHeight: typography.section.lineHeight,
              fontWeight: '600',
            }}
          >
            {summary.title}
          </Text>
          <Text style={{ color: colors.inkSecondary }}>{summary.description}</Text>
          {paused > 0 && (
            <Text style={{ color: colors.inkSecondary }}>
              还有 {paused} 张卡片处于暂停状态，恢复后会重新进入到期队列。
            </Text>
          )}
          {action(
            scopeCards.length === 0
              ? '返回卡片页新增卡片'
              : paused > 0
                ? '返回卡片恢复暂停卡片'
                : '返回卡片查看下次到期',
            requestBack,
            { variant: 'primary' },
          )}
        </SurfaceCard>
      </View>
    );
  }

  if (cursor >= total) {
    const next = storedNextDueCard(data.cards, deck?.id);
    const taskCompleted = taskPoint
      ? (taskCompletionOverrides[taskPoint.id] ?? Boolean(taskPoint.completed))
      : false;
    const summary = storedReviewDoneSummary(total, deck, taskCompleted, next);
    const completionNotices = Object.entries(completedNotices);
    return (
      <View style={{ gap: tokens.density.pageGap }}>
        {header(total, `${total} / ${total}`)}
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={{ gap: space.md }}
        >
          <Text style={{ color: colors.accent, fontWeight: '600' }}>本轮结束</Text>
          <View
            ref={completeHeadingRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel="本轮复习完成"
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={{
                color: colors.ink,
                fontSize: typography.section.size,
                lineHeight: typography.section.lineHeight,
                fontWeight: '600',
              }}
            >
              本轮复习完成
            </Text>
          </View>
          <Text style={{ color: colors.inkSecondary }}>{summary}</Text>
          {completionNotices.map(([id, notice]) => (
            <Text key={id} style={{ color: colors.ink }}>{notice}</Text>
          ))}
          {undoControl}
          {action('返回卡片页', requestBack, {
            variant: 'primary',
            disabled: undoing || provenanceLocked,
          })}
        </SurfaceCard>
        <Text accessibilityLiveRegion="polite" style={{ opacity: 0, height: 1 }}>
          {announcement}
        </Text>
      </View>
    );
  }

  const current = snapshot[cursor];
  const now = new Date();
  const choices = shown ? storedReviewChoices(current, now) : null;
  const cardPanel = {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: tokens.radii.card,
    padding: space.lg,
    gap: space.md,
  } as const;

  return (
    <View style={{ gap: tokens.density.pageGap }}>
      {header(progressDone, `已完成 ${progressDone} / ${total}`)}
      <View style={{ position: 'relative' }}>
        {swapFrom && (
          <Animated.View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[
              cardPanel,
              StyleSheet.absoluteFill,
              { opacity: outgoingOpacity, zIndex: 0 },
            ]}
          >
            <Text style={{ color: colors.inkTertiary }}>
              {deckTitleById.get(swapFrom.deckId) || '牌组'}
            </Text>
            <Text style={{ color: colors.ink, fontSize: typography.section.size, fontWeight: '600' }}>
              {swapFrom.front}
            </Text>
            <View
              style={{
                padding: space.md,
                borderRadius: tokens.radii.inset,
                backgroundColor: colors.inset,
              }}
            >
              <Text style={{ color: colors.ink }}>{swapFrom.back}</Text>
            </View>
          </Animated.View>
        )}
        <Animated.View
          style={[
            cardPanel,
            {
              opacity: swapFrom ? incomingOpacity : 1,
              zIndex: 1,
              minHeight: 360,
            },
          ]}
        >
          <View style={[row, { justifyContent: 'space-between' }]}>
            <Text style={{ color: colors.inkTertiary }}>
              {deckTitleById.get(current.deckId) || '牌组'}
            </Text>
            <Text style={{ color: colors.inkTertiary }}>
              第 {cursor + 1} / {total} 张
            </Text>
          </View>
          <View
            ref={questionRef}
            accessible
            accessibilityLabel={current.front}
            accessibilityLiveRegion="polite"
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={{
                color: colors.ink,
                fontSize: typography.section.size,
                lineHeight: typography.section.lineHeight,
                fontWeight: '600',
              }}
            >
              {current.front}
            </Text>
          </View>
          {shown && (
            <View
              style={{
                gap: space.sm,
                padding: space.md,
                borderRadius: tokens.radii.inset,
                backgroundColor: colors.inset,
              }}
            >
              <View
                ref={answerRef}
                accessible
                accessibilityLabel={
                  current.basis
                    ? `答案：${current.back}。依据：${current.basis}`
                    : `答案：${current.back}`
                }
                style={{ gap: space.sm }}
              >
                <Text
                  accessible={false}
                  importantForAccessibility="no"
                  style={{ color: colors.ink }}
                >
                  {current.back}
                </Text>
                {!!current.basis && (
                  <Text
                    accessible={false}
                    importantForAccessibility="no"
                    style={{ color: colors.inkTertiary }}
                  >
                    依据：{current.basis}
                  </Text>
                )}
              </View>
              <NativeCardProvenance
                projectId={project.id}
                cardId={current.id}
                annotationId={current.sourceAnnotationId}
                disabled={busy || provenanceLocked}
                repo={repo}
                colors={colors}
                appearanceStyle={appearanceStyle}
                motion={motion}
                openSource={openProvenance}
                fallbackTarget={() => answerRef.current}
              />
            </View>
          )}
          {!shown ? (
            action('显示答案', showAnswer, {
              variant: 'primary',
              disabled: busy || provenanceLocked,
            })
          ) : (
            <View style={row}>
              {STORED_FSRS_GRADES.map(([grade, label]) => (
                <View key={grade} style={{ flexGrow: 1, minWidth: '45%' }}>
                  {action(
                    `${label}（${choices ? storedIntervalLabel(choices[grade].card.due, now) : ''}）`,
                    () => void handleRate(grade),
                    {
                      variant: grade === 3 ? 'primary' : 'secondary',
                      disabled: busy || provenanceLocked,
                    },
                  )}
                </View>
              ))}
            </View>
          )}
          {undoControl}
          {!!error && (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={{
                gap: space.sm,
                padding: space.sm,
                borderRadius: tokens.radii.inset,
                borderWidth: 1,
                borderColor: colors.danger,
                backgroundColor: colors.dangerSoft,
              }}
            >
              <Text style={{ color: colors.ink }}>{error}</Text>
              {shown && (
                <AppButton
                  label="重试保存"
                  variant="secondary"
                  busy={busy && !undoing && failedRating !== null}
                  busyLabel="正在重试…"
                  disabled={failedRating === null || busy || provenanceLocked}
                  onPress={() => {
                    if (failedRating !== null) void handleRate(failedRating);
                  }}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              )}
            </View>
          )}
        </Animated.View>
      </View>
      <Text accessibilityLiveRegion="polite" style={{ opacity: 0, height: 1 }}>
        {announcement}
      </Text>
    </View>
  );
}
