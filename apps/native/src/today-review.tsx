import { useEffect, useRef, useState, type Ref } from 'react';
import {
  Animated,
  BackHandler,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  motionTokens,
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  FSRS_GRADES as STORED_FSRS_GRADES,
  intervalLabel as storedIntervalLabel,
  reviewChoices as storedReviewChoices,
  type ProjectRepository,
  type TodayReviewItem,
  type TodayReviewQueue,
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
import { todayEmptyCopy, todayReviewSummary } from './today-cue';
import { AppButton, Badge, SurfaceCard } from './ui';

/**
 * 跨项目「今日复习」专注会话。
 * 父页把已经读取好的今日队列快照交给这里，会话期间不回查仓储；
 * 每张卡的评分写回它所属的项目，退出后由父页统一刷新项目与今日计数。
 */
export function NativeTodayReview({
  queue,
  repo,
  colors,
  appearanceStyle,
  motion,
  theme,
  onExit,
  onReviewPersisted,
  onPendingChange,
  onOpenProvenance,
  provenanceLocked = false,
}: {
  queue: TodayReviewQueue;
  repo: ProjectRepository;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  onExit: () => void;
  /** 评分或撤回已落盘的通知；若用户已在写入途中离开会话，父页据此补一次刷新。 */
  onReviewPersisted?: () => void;
  /** 评分或撤回事务开始/结束通知，宿主据此在落盘前阻止切换页或重新进入旧队列。 */
  onPendingChange?: (pending: boolean) => void;
  /** 按该队列项真实 projectId/cardId 打开根层阅读器；不退出今日会话或重载队列。 */
  onOpenProvenance: (request: ProvenanceOpenRequest) => Promise<ProvenanceOpenResult>;
  /** 根级出处阅读器打开期间，锁住评分、撤回、返回会话与硬件返回键。 */
  provenanceLocked?: boolean;
}) {
  const [snapshot] = useState<TodayReviewItem[]>(() => queue.items);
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
  const [error, setError] = useState('');
  const [failedRating, setFailedRating] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState(() =>
    queue.totalDue > 0
      ? `今日复习已就绪，共 ${queue.totalDue} 张卡片，来自 ${queue.projectCount} 个项目`
      : '今天没有到期卡片',
  );
  const [completedDecks, setCompletedDecks] = useState<{ id: string; title: string }[]>([]);
  const [swapFrom, setSwapFrom] = useState<TodayReviewItem | null>(null);
  const [progressWidth, setProgressWidth] = useState(0);
  const progressAnim = useRef(new Animated.Value(0)).current;
  const incomingOpacity = useRef(new Animated.Value(1)).current;
  const outgoingOpacity = useRef(new Animated.Value(0)).current;
  const animationRef = useRef<Animated.CompositeAnimation | null>(null);
  const swapFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleRef = useRef<View>(null);
  const completeHeadingRef = useRef<View>(null);
  const emptyHeadingRef = useRef<View>(null);
  const showAnswerButtonRef = useRef<View>(null);
  const goodButtonRef = useRef<View>(null);
  const questionRef = useRef<View>(null);
  const answerRef = useRef<View>(null);
  const undoButtonRef = useRef<View>(null);
  const focusNonceRef = useRef(0);
  const explicitFocusRef = useRef(false);
  const [focusRequest, setFocusRequest] = useState<{
    target: ReviewUndoFocusTarget;
    nonce: number;
  } | null>(null);
  const effective = motionTokens(appearanceStyle, motion);
  const tokens = styleTokens[appearanceStyle];
  const total = snapshot.length;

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

  function notifyPending(pending: boolean) {
    try {
      onPendingChange?.(pending);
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

  function requestExit() {
    if (busyRef.current || provenanceLockRef.current) return;
    onExit();
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      provenanceLockRef.current = false;
      pendingUndoRef.current = null;
      clearSwapFallback();
      animationRef.current?.stop();
      animationRef.current = null;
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
      try {
        focusNativeView(target);
      } finally {
        // 即使平台焦点调用抛错，也必须解除自动聚焦 gate，不能让后续评分永远失焦。
        explicitFocusRef.current = false;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);

  function focusAfterStateChange(target: ReviewUndoFocusTarget) {
    explicitFocusRef.current = true;
    focusNonceRef.current += 1;
    setFocusRequest({ target, nonce: focusNonceRef.current });
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      focusNativeView(titleRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // 评分写入途中先不退出，避免父页在写入落盘前刷新出旧计数。
      if (busyRef.current || provenanceLockRef.current) return true;
      onExit();
      return true;
    });
    return () => subscription.remove();
  }, [onExit]);

  useEffect(() => {
    if (explicitFocusRef.current) return undefined;
    if (total === 0 || cursor < total) return undefined;
    const frame = requestAnimationFrame(() => {
      focusNativeView(completeHeadingRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [cursor, total]);

  useEffect(() => {
    if (explicitFocusRef.current) return undefined;
    if (total !== 0) return undefined;
    const frame = requestAnimationFrame(() => {
      focusNativeView(emptyHeadingRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [total]);

  // 换到下一张后评分按钮已卸载：把无障碍焦点交给新卡的「显示答案」。
  useEffect(() => {
    if (explicitFocusRef.current) return undefined;
    if (cursor === 0 || cursor >= total || shown) return undefined;
    const frame = requestAnimationFrame(() => {
      focusNativeView(showAnswerButtonRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [cursor, shown, total]);

  // 揭晓答案后「显示答案」卸载：焦点进入评分区的默认主操作「良好」。
  useEffect(() => {
    if (explicitFocusRef.current) return undefined;
    if (!shown || cursor >= total) return undefined;
    const frame = requestAnimationFrame(() => {
      focusNativeView(goodButtonRef.current);
    });
    return () => cancelAnimationFrame(frame);
  }, [cursor, shown, total]);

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

  function moveTo(from: TodayReviewItem, nextCursor: number, nextAnnouncement: string) {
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
    notifyPending(true);
    setError('');
    setFailedRating(null);
    try {
      const result = await repo.reviewCard(current.projectId, current.id, rating);
      try {
        onReviewPersisted?.();
      } catch {
        // 评分已经落盘；父页补刷失败不能误报为评分保存失败。
      }
      if (!mountedRef.current) return;
      const title = result.deck?.title || current.deckTitle || '牌组';
      const nextPending = pendingUndoFromResult(
        result,
        current.projectId,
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
        setCompletedDecks((list) =>
          list.some((item) => item.id === completedId)
            ? list
            : [...list, { id: completedId, title }],
        );
      }
      const nextCursor = cursor + 1;
      const next = snapshot[nextCursor];
      const nextAnnouncement = next
        ? `第 ${nextCursor + 1} / ${total} 张卡片已就绪：${next.projectTitle}，${next.deckTitle}`
        : `今日复习完成，共复习 ${total} 张卡片`;
      moveTo(current, nextCursor, nextAnnouncement);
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
        notifyPending(false);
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
    notifyPending(true);
    setUndoError('');
    setUndoNotice('');
    try {
      const result = await repo.undoLastReview(
        pending.projectId,
        pending.cardId,
        pending.handle,
      );
      try {
        onReviewPersisted?.();
      } catch {
        // 撤回已经落盘；父页补刷失败不能误报为撤回失败。
      }
      if (!mountedRef.current) return;
      pendingUndoRef.current = null;
      setPendingUndo(null);
      stopSwap();
      setError('');
      setFailedRating(null);
      if (result.taskPointRestored) {
        const restoredId = result.taskPointRestored.id;
        setCompletedDecks((list) => list.filter((item) => item.id !== restoredId));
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
        focusAfterStateChange(
          reviewUndoStableFocusTarget(cursor, total, shown),
        );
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
        notifyPending(false);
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
      style?: object;
      ref?: Ref<View>;
    } = {},
  ) {
    return (
      <AppButton
        label={label}
        variant={options.variant}
        busy={options.busy}
        busyLabel={options.busyLabel}
        disabled={options.disabled}
        onPress={onPress}
        ref={options.ref}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
        style={options.style}
      />
    );
  }

  const progressDone = Math.min(cursor, total);
  const submittedSummary = todayReviewSummary(snapshot.slice(0, progressDone));
  const undoAvailable = Boolean(pendingUndo && pendingUndo.submittedCursor === cursor - 1);
  const undoControl = (
    <ReviewUndoControl
      visible={undoAvailable}
      busy={busy}
      undoing={undoing}
      disabled={provenanceLocked}
      error={undoError}
      notice={undoNotice}
      onUndo={() => void handleUndo()}
      colors={colors}
      appearanceStyle={appearanceStyle}
      motion={motion}
      actionRef={undoButtonRef}
      testID="today-review-undo-action"
    />
  );

  function header(done: number, count: number) {
    return (
      <View style={{ gap: space.xs }}>
        <View style={todayStyles.headerRow}>
          {action('返回项目', requestExit, {
            variant: 'text',
            disabled: busy || provenanceLocked,
          })}
          <View
            ref={titleRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel="今日复习"
            style={todayStyles.headerTitle}
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[todayStyles.headerEyebrow, { color: colors.inkTertiary }]}
            >
              跨项目专注复习
            </Text>
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[todayStyles.headerHeading, { color: colors.ink }]}
            >
              今日复习
            </Text>
          </View>
          <Text style={[todayStyles.count, { color: colors.inkSecondary }]}>
            已完成 {done} / {count}
          </Text>
        </View>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={`本轮复习进度，已完成 ${done} / ${total} 张，${total ? Math.round((done / total) * 100) : 0}%`}
          accessibilityValue={{ min: 0, max: total, now: Math.min(done, total) }}
          style={[
            todayStyles.progressTrack,
            { borderRadius: tokens.radii.pill, backgroundColor: colors.inset },
          ]}
          onLayout={(event) => setProgressWidth(event.nativeEvent.layout.width)}
        >
          <Animated.View
            style={[
              todayStyles.progressFill,
              {
                width:
                  progressWidth > 0
                    ? progressAnim.interpolate({
                        inputRange: [0, Math.max(1, total)],
                        outputRange: [0, progressWidth],
                        extrapolate: 'clamp',
                      })
                    : 0,
                backgroundColor: colors.accent,
              },
            ]}
          />
        </View>
      </View>
    );
  }

  if (total === 0) {
    const copy = todayEmptyCopy(queue);
    return (
      <View style={{ gap: tokens.density.pageGap }}>
        {header(0, 0)}
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={{ gap: space.md }}
        >
          <Text style={[todayStyles.eyebrow, { color: colors.accent }]}>
            现在没有需要评分的卡片
          </Text>
          <View
            ref={emptyHeadingRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel={copy.title}
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[todayStyles.sectionTitle, { color: colors.ink }]}
            >
              {copy.title}
            </Text>
          </View>
          <Text style={[todayStyles.body, { color: colors.inkSecondary }]}>
            {copy.description}
          </Text>
          <View style={todayStyles.actionStart}>
            {action('返回项目', requestExit, {
              variant: 'primary',
              disabled: busy || provenanceLocked,
            })}
          </View>
        </SurfaceCard>
        <Text accessibilityLiveRegion="polite" style={todayStyles.liveRegion}>
          {announcement}
        </Text>
      </View>
    );
  }

  if (cursor >= total) {
    const summary = submittedSummary;
    const countParts: string[] = [];
    if (summary.reviewCount > 0) countParts.push(`待复习 ${summary.reviewCount} 张`);
    if (summary.newCount > 0) countParts.push(`新卡片 ${summary.newCount} 张`);
    return (
      <View style={{ gap: tokens.density.pageGap }}>
        {header(total, total)}
        <SurfaceCard
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
          style={{ gap: space.md }}
        >
          <Text style={[todayStyles.eyebrow, { color: colors.accent }]}>
            今日复习 · 本轮结束
          </Text>
          <View
            ref={completeHeadingRef}
            accessible
            accessibilityRole="header"
            accessibilityLabel="本轮今日复习完成"
          >
            <Text
              accessible={false}
              importantForAccessibility="no"
              style={[todayStyles.sectionTitle, { color: colors.ink }]}
            >
              本轮今日复习完成
            </Text>
          </View>
          <Text style={[todayStyles.body, { color: colors.inkSecondary }]}>
            本轮完成 {summary.total} 张卡片：{countParts.join('，')}，来自 {summary.origins.length}{' '}
            个项目。评分已保存，下次复习已排好。
          </Text>
          <Text style={[todayStyles.snapshotHint, { color: colors.inkTertiary }]}>
            新到期或需要再次巩固的卡片，会在下次进入时重新汇总。
          </Text>
          <View style={todayStyles.distribution}>
            <Text style={[todayStyles.distributionLabel, { color: colors.inkSecondary }]}>
              本轮复习分布
            </Text>
            {summary.origins.map((origin) => (
              <View
                key={origin.projectId}
                style={[
                  todayStyles.originItem,
                  { borderRadius: tokens.radii.inset, backgroundColor: colors.inset },
                ]}
              >
                <Text style={[todayStyles.originTitle, { color: colors.ink }]}>
                  {origin.projectTitle}
                </Text>
                <Text style={[todayStyles.originCount, { color: colors.inkSecondary }]}>
                  {origin.count} 张
                </Text>
              </View>
            ))}
          </View>
          {completedDecks.length > 0 && (
            <Text style={[todayStyles.body, { color: colors.ink }]}>
              已完成牌组任务点：
              {completedDecks.map((item) => `「${item.title}」`).join('、')}
            </Text>
          )}
          {undoControl}
          <View style={todayStyles.actionStart}>
            {action('返回项目', requestExit, {
              variant: 'primary',
              disabled: busy || provenanceLocked,
            })}
          </View>
        </SurfaceCard>
        <Text accessibilityLiveRegion="polite" style={todayStyles.liveRegion}>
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
      {header(progressDone, total)}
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
            <Text style={[todayStyles.originText, { color: colors.inkSecondary }]}>
              来自项目「{swapFrom.projectTitle}」· 牌组「{swapFrom.deckTitle}」
            </Text>
            <Text style={[todayStyles.front, { color: colors.ink }]}>{swapFrom.front}</Text>
            <View
              style={[
                todayStyles.answerBox,
                { borderRadius: tokens.radii.inset, backgroundColor: colors.inset },
              ]}
            >
              <Text style={[todayStyles.backText, { color: colors.ink }]}>{swapFrom.back}</Text>
              {!!swapFrom.basis && (
                <Text style={[todayStyles.basisText, { color: colors.inkTertiary }]}>
                  依据：{swapFrom.basis}
                </Text>
              )}
            </View>
          </Animated.View>
        )}
        <Animated.View
          style={[
            cardPanel,
            todayStyles.card,
            {
              opacity: swapFrom ? incomingOpacity : 1,
              zIndex: 1,
            },
          ]}
        >
          <View style={todayStyles.cardMetaRow}>
            <View style={todayStyles.originRow}>
              <Badge
                label={current.bucketLabel}
                tone={current.bucket === 'review' ? 'accent' : 'neutral'}
                appearanceStyle={appearanceStyle}
                colors={colors}
              />
              <Text style={[todayStyles.originText, { color: colors.inkSecondary }]}>
                来自项目「{current.projectTitle}」· 牌组「{current.deckTitle}」
              </Text>
            </View>
            <Text style={[todayStyles.stepText, { color: colors.inkTertiary }]}>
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
              style={[todayStyles.front, { color: colors.ink }]}
            >
              {current.front}
            </Text>
          </View>
          {shown && (
            <View
              style={[
                todayStyles.answerBox,
                { borderRadius: tokens.radii.inset, backgroundColor: colors.inset },
              ]}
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
                  style={[todayStyles.backText, { color: colors.ink }]}
                >
                  {current.back}
                </Text>
                {!!current.basis && (
                  <Text
                    accessible={false}
                    importantForAccessibility="no"
                    style={[todayStyles.basisText, { color: colors.inkTertiary }]}
                  >
                    依据：{current.basis}
                  </Text>
                )}
              </View>
              <NativeCardProvenance
                projectId={current.projectId}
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
            <View style={todayStyles.actionStart}>
              {action('显示答案', showAnswer, {
                variant: 'primary',
                disabled: busy || provenanceLocked,
                ref: showAnswerButtonRef,
              })}
            </View>
          ) : (
            <View style={todayStyles.actionRow}>
              {STORED_FSRS_GRADES.map(([grade, label]) => (
                <View key={grade} style={todayStyles.ratingCell}>
                  {action(
                    `${label}（${choices ? storedIntervalLabel(choices[grade].card.due, now) : ''}）`,
                    () => void handleRate(grade),
                    {
                      variant: grade === 3 ? 'primary' : 'secondary',
                      disabled: busy || provenanceLocked,
                      ref: grade === 3 ? goodButtonRef : undefined,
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
              style={[
                todayStyles.errorBox,
                {
                  borderRadius: tokens.radii.inset,
                  borderColor: colors.danger,
                  backgroundColor: colors.dangerSoft,
                },
              ]}
            >
              <Text style={[todayStyles.errorText, { color: colors.ink }]}>{error}</Text>
              {shown && (
                <View style={todayStyles.actionStart}>
                  {action(
                    '重试保存',
                    () => {
                      if (failedRating !== null) void handleRate(failedRating);
                    },
                    {
                      variant: 'secondary',
                      busy: busy && !undoing && failedRating !== null,
                      busyLabel: '正在重试…',
                      disabled: failedRating === null || busy || provenanceLocked,
                    },
                  )}
                </View>
              )}
            </View>
          )}
        </Animated.View>
      </View>
      <Text accessibilityLiveRegion="polite" style={todayStyles.liveRegion}>
        {announcement}
      </Text>
    </View>
  );
}

const todayStyles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  headerTitle: { flexGrow: 1, flexShrink: 1, minWidth: 140, alignItems: 'center' },
  headerEyebrow: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    textAlign: 'center',
  },
  headerHeading: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    textAlign: 'center',
  },
  count: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  progressTrack: { width: '100%', height: 8, overflow: 'hidden' },
  progressFill: { height: '100%' },
  card: { gap: space.md, minHeight: 360 },
  cardMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  originRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 1,
  },
  originText: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  stepText: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
  },
  front: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  answerBox: { gap: space.sm, padding: space.md },
  backText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  basisText: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  actionStart: { alignSelf: 'flex-start', maxWidth: '100%' },
  ratingCell: { flexGrow: 1, minWidth: '45%' },
  errorBox: { gap: space.sm, padding: space.sm, borderWidth: 1 },
  errorText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  eyebrow: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  sectionTitle: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
  },
  body: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  },
  snapshotHint: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
  },
  distribution: { gap: space.xs },
  distributionLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  originItem: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  originTitle: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  originCount: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  liveRegion: { opacity: 0, height: 1 },
});
