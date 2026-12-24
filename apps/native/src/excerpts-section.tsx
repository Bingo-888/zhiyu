import { forwardRef, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import {
  buildProjectExcerpts,
  type ProjectExcerpt,
  type ProjectExcerptsModel,
  type ProjectRepository,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { FeedbackPressable } from './feedback';
import {
  excerptArrivalExists,
  scheduleSearchArrivalFocus,
  searchArrivalHighlight,
  type ArrivalFocusScheduler,
} from './search-arrival-native';
import {
  createExcerptConversionState,
  deriveExcerptList,
  excerptCardFocusKey,
  excerptConversionCheck,
  excerptConversionFailureMessage,
  excerptConvertFocusKey,
  excerptEmptyCopy,
  excerptMessageOf,
  excerptNoteView,
  excerptSourceFocusKey,
  excerptSummaryText,
  EXCERPT_BASIS_MAX_LENGTH,
  EXCERPT_CREATE_FALLBACK_ERROR,
  EXCERPT_FRONT_HINT,
  EXCERPT_KIND_OPTIONS,
  EXCERPT_NO_RESULTS_COPY,
  EXCERPT_SEARCH_PLACEHOLDER,
  EXCERPT_TEXT_MAX_LENGTH,
  hasActiveExcerptFilters,
  toggleExcerptNote,
  DEFAULT_EXCERPT_FILTERS,
  type ExcerptConversionState,
  type ExcerptFilterState,
  type ExcerptFocusRequest,
} from './excerpts-native';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  SurfaceCard,
} from './ui';

const arrivalFrameScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

type ExcerptChipProps = {
  label: string;
  selected: boolean;
  disabled?: boolean;
  role?: 'button' | 'radio';
  onPress: () => void;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
};

/**
 * 资料/类型筛选芯片：选中态同时用勾选标记、边框、底色与 accessibilityState 表达。
 * 转发 ref 让牌组单选芯片本身成为可聚焦的无障碍目标（role=radio + accessibilityLabel）。
 */
const ExcerptChip = forwardRef<View, ExcerptChipProps>(function ExcerptChip(
  {
    label,
    selected,
    disabled = false,
    role = 'button',
    onPress,
    appearanceStyle,
    motion,
    colors,
  },
  ref,
) {
  const tokens = styleTokens[appearanceStyle];
  return (
    <FeedbackPressable
      ref={ref}
      feedbackStyle={appearanceStyle}
      motion={motion}
      rippleColor={colors.ripple}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={
        role === 'radio'
          ? { checked: selected, disabled }
          : { selected, disabled }
      }
      disabled={disabled}
      onPress={disabled ? undefined : onPress}
      onAccessibilityTap={disabled ? undefined : onPress}
      style={{
        minHeight: tokens.density.minTarget,
        minWidth: tokens.density.minTarget,
        maxWidth: '100%',
        justifyContent: 'center',
        paddingHorizontal: space.sm,
        paddingVertical: space.xs,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.controlBorder,
        borderRadius: tokens.radii.pill,
        backgroundColor: selected ? colors.accentSoft : colors.surface,
        opacity: disabled ? 0.55 : 1,
      }}
      contentStyle={styles.chipContent}
    >
      <Text
        style={[
          styles.chipText,
          { color: selected ? colors.accent : colors.ink, flexShrink: 1 },
        ]}
      >
        {selected ? '✓ ' : '○ '}
        {label}
      </Text>
    </FeedbackPressable>
  );
});

export function NativeExcerptsSection({
  projectId,
  data,
  repo,
  colors,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
  windowHeight,
  refreshTick,
  focusRequest,
  onHeadingNode,
  onFocusRequestResult,
  arrival,
  onArrivalResult,
  revealRow,
  onReturnToSource,
  onViewCards,
  onCreateDeck,
  onGoSources,
  onWorkspaceRefresh,
  onNotify,
  onNavigateTrigger,
  restoreFocusKey,
  onFocusUnavailable,
}: {
  projectId: string;
  data: Workspace;
  repo: ProjectRepository;
  colors: ThemeColors;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
  windowHeight: number;
  /** Reader 每次关闭都会递增，随后重新读取项目摘录。 */
  refreshTick: number;
  /** 「回到原文」触发键，位于对应摘录刷新完成后再尝试恢复焦点。 */
  focusRequest?: ExcerptFocusRequest | null;
  onHeadingNode?: (node: View | null) => void;
  onFocusRequestResult?: (found: boolean) => void;
  arrival?: SearchArrival | null;
  onArrivalResult?: (found: boolean) => void;
  revealRow?: (row: View | null | undefined) => void;
  onReturnToSource: (item: ProjectExcerpt) => void;
  onViewCards: (deckId: string) => void;
  onCreateDeck: () => void;
  onGoSources: () => void;
  onWorkspaceRefresh: () => Promise<void>;
  onNotify?: (message: string) => void;
  onNavigateTrigger?: (key: string) => void;
  restoreFocusKey?: string | null;
  onFocusUnavailable?: () => void;
}) {
  const tokens = styleTokens[appearanceStyle];
  const [filters, setFilters] = useState<ExcerptFilterState>({ ...DEFAULT_EXCERPT_FILTERS });
  const [model, setModel] = useState<ProjectExcerptsModel | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [expandedNotes, setExpandedNotes] = useState<ReadonlySet<string>>(() => new Set());
  const [modal, setModal] = useState<ExcerptConversionState | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const requestRef = useRef(0);
  const mountedRef = useRef(true);
  const modalOpenRef = useRef(false);
  const busyRef = useRef(false);
  const handledFocusSeqRef = useRef(0);
  const pendingFocusRequestRef = useRef<ExcerptFocusRequest | null>(null);
  const awaitingFreshLoadRef = useRef(false);
  const handledRestoreKeyRef = useRef<string | null>(null);
  const pendingCardFocusRef = useRef<string | null>(null);
  const pendingCreateDeckRef = useRef(false);
  const focusTargets = useRef<Record<string, View | null>>({});
  const activeTriggerRef = useRef<View | null>(null);
  const frontInputRef = useRef<TextInput | null>(null);
  const backInputRef = useRef<TextInput | null>(null);
  const basisInputRef = useRef<TextInput | null>(null);
  const deckChoiceRefs = useRef<Record<string, View | null>>({});
  const noDeckActionRef = useRef<View | null>(null);
  const headingRef = useRef<View | null>(null);
  const onFocusRequestResultRef = useRef(onFocusRequestResult);
  onFocusRequestResultRef.current = onFocusRequestResult;
  const onFocusUnavailableRef = useRef(onFocusUnavailable);
  onFocusUnavailableRef.current = onFocusUnavailable;
  const [arrivalTarget, setArrivalTarget] = useState<string | null>(null);
  const arrivalHandledRef = useRef<SearchArrival | null>(null);
  const arrivalCancelRef = useRef<(() => void) | null>(null);
  const excerptQuoteRefs = useRef<Record<string, View | null>>({});
  const revealRowRef = useRef(revealRow);
  revealRowRef.current = revealRow;
  const onArrivalResultRef = useRef(onArrivalResult);
  onArrivalResultRef.current = onArrivalResult;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // 使所有在途读取失效：卸载后迟到的响应不得再 setState / 聚焦。
      requestRef.current += 1;
      arrivalCancelRef.current?.();
      arrivalCancelRef.current = null;
    };
  }, []);

  const load = useCallback(async () => {
    const request = ++requestRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const records = await repo.listProjectAnnotations(projectId);
      if (!mountedRef.current || request !== requestRef.current) return;
      const next = buildProjectExcerpts(records, Date.now());
      awaitingFreshLoadRef.current = false;
      setModel(next);
      setLoadError('');
    } catch (cause) {
      if (!mountedRef.current || request !== requestRef.current) return;
      awaitingFreshLoadRef.current = false;
      setLoadError(excerptMessageOf(cause, '无法读取项目摘录'));
    } finally {
      if (mountedRef.current && request === requestRef.current) setLoading(false);
    }
  }, [repo, projectId]);

  // 新的「回到原文」请求：等这次刷新读完后才尝试恢复原按钮焦点。
  useEffect(() => {
    if (!focusRequest) {
      // 请求被宿主撤销（例如尚未落焦就离开摘录页）：作废旧目标，避免下次挂载误聚焦。
      pendingFocusRequestRef.current = null;
      awaitingFreshLoadRef.current = false;
      return;
    }
    if (focusRequest.seq === handledFocusSeqRef.current) return;
    handledFocusSeqRef.current = focusRequest.seq;
    pendingFocusRequestRef.current = focusRequest;
    awaitingFreshLoadRef.current = true;
  }, [focusRequest]);

  // 挂载、Workspace data 刷新、Reader 关闭后都重读项目摘录；requestRef 保证最新一次生效。
  useEffect(() => {
    void load();
  }, [load, data, refreshTick]);

  // 统一检索抵达摘录：必须等真实摘录列表读取落定（loading=false + model），
  // 再到未筛选的完整条目里确认目标并聚焦引文；真实缺失才交还宿主报“未找到”。
  // 读取失败不等同于缺失：保留抵达意图与错误重试，重试成功后仍会继续定位。
  // 这里不把取消函数作为 effect 清理：列表的再次刷新不应打断已经开始的聚焦重试，
  // 真正的取消只在卸载时发生（见 loaded 清理 arrivalCancelRef）。
  useEffect(() => {
    if (!arrival || arrival.kind !== 'excerpt' || loading) return undefined;
    if (arrivalHandledRef.current === arrival) return undefined;
    if (!model) {
      // 读取失败时列表根本还没就绪：不能把「没读到」误报成「已被删除」。
      // 保留抵达意图，ErrorState 提供既有重试；重试成功后 model 就绪会继续定位。
      if (loadError) {
        const frame = requestAnimationFrame(() => {
          if (mountedRef.current) focusNativeView(headingRef.current);
        });
        return () => cancelAnimationFrame(frame);
      }
      return undefined;
    }
    arrivalHandledRef.current = arrival;
    if (!excerptArrivalExists(model.items, arrival)) {
      onArrivalResultRef.current?.(false);
      return undefined;
    }
    setArrivalTarget(arrival.id);
    const readNode = () => excerptQuoteRefs.current[arrival.id] ?? null;
    revealRowRef.current?.(readNode());
    arrivalCancelRef.current?.();
    arrivalCancelRef.current = scheduleSearchArrivalFocus(
      () => focusNativeView(readNode()),
      (found) => {
        if (!mountedRef.current) return;
        if (!found) setArrivalTarget(null);
        onArrivalResultRef.current?.(found);
      },
      { scheduler: arrivalFrameScheduler },
    );
    return undefined;
  }, [arrival, loading, model, loadError]);

  // 刷新落定后才尝试聚焦「回到原文」；按钮已不存在时交还宿主落到标题并播报。
  useEffect(() => {
    const pending = pendingFocusRequestRef.current;
    if (!pending || awaitingFreshLoadRef.current || loading) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      pendingFocusRequestRef.current = null;
      const found = focusNativeView(focusTargets.current[pending.key]);
      onFocusRequestResultRef.current?.(found);
    });
    return () => cancelAnimationFrame(frame);
  }, [model, loading, loadError, focusRequest]);

  // 路由返回（例如从卡片页硬件返回摘录本）时恢复行内触发按钮。
  useEffect(() => {
    if (!restoreFocusKey) {
      handledRestoreKeyRef.current = null;
      return undefined;
    }
    if (!restoreFocusKey.startsWith('excerpt:') || model === null) return undefined;
    if (handledRestoreKeyRef.current === restoreFocusKey) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      handledRestoreKeyRef.current = restoreFocusKey;
      if (!focusNativeView(focusTargets.current[restoreFocusKey])) {
        onFocusUnavailableRef.current?.();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [restoreFocusKey, model]);

  function focusAfterSuccess(key: string, remaining: number) {
    requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      if (focusNativeView(focusTargets.current[key])) return;
      if (remaining > 0) focusAfterSuccess(key, remaining - 1);
      else focusNativeView(headingRef.current);
    });
  }

  function openConversion(item: ProjectExcerpt) {
    if (busyRef.current) return;
    setStatus('');
    busyRef.current = false;
    setBusy(false);
    pendingCreateDeckRef.current = false;
    pendingCardFocusRef.current = null;
    setModal(createExcerptConversionState(item, data.decks.map((deck) => deck.id)));
    modalOpenRef.current = true;
    setModalOpen(true);
  }

  function requestCloseConversion() {
    if (busyRef.current) return;
    modalOpenRef.current = false;
    setModalOpen(false);
  }

  function requestCreateDeckFromModal() {
    if (busyRef.current) return;
    pendingCreateDeckRef.current = true;
    modalOpenRef.current = false;
    setModalOpen(false);
  }

  function finishConversionModal() {
    const shouldCreateDeck = pendingCreateDeckRef.current;
    pendingCreateDeckRef.current = false;
    if (!modalOpenRef.current) setModal(null);
    busyRef.current = false;
    if (shouldCreateDeck) {
      // 等模态完全关闭后再离开摘录页去目录，避免退场动画与路由切换争用焦点。
      onCreateDeck();
      return;
    }
    const pendingKey = pendingCardFocusRef.current;
    pendingCardFocusRef.current = null;
    if (pendingKey) focusAfterSuccess(pendingKey, 8);
  }

  async function submitConversion() {
    if (!modal || !modalOpenRef.current || busyRef.current) return;
    const deckIds = data.decks.map((deck) => deck.id);
    const check = excerptConversionCheck(modal, deckIds);
    if (!check.ok) {
      const deckError = check.deckError;
      const fieldError = check.fieldError;
      // 与 Web 同一焦点顺序：牌组 > 正面 > 背面 > 依据；rAF 等错误态与弹窗内容提交后再聚焦。
      const firstDeckId =
        data.decks.find((entry) => entry.id !== check.deckId)?.id ?? data.decks[0]?.id;
      setModal((current) =>
        current && current.item.id === modal.item.id
          ? {
              ...current,
              deckId: check.deckId,
              deckError: check.deckError,
              fieldError: check.fieldError,
              formError: '',
            }
          : current,
      );
      requestAnimationFrame(() => {
        if (!mountedRef.current) return;
        if (deckError) {
          // 聚焦实际可操作、带 radio/accessibilityLabel 的牌组芯片，而不是纯 View/Text。
          if (firstDeckId) focusNativeView(deckChoiceRefs.current[firstDeckId] ?? null);
          return;
        }
        if (!fieldError) return;
        const target =
          fieldError.field === 'front'
            ? frontInputRef.current
            : fieldError.field === 'back'
              ? backInputRef.current
              : basisInputRef.current;
        focusNativeView(target as unknown as View | null);
      });
      return;
    }
    const deck = data.decks.find((entry) => entry.id === check.deckId);
    if (!deck) {
      setModal((current) =>
        current && current.item.id === modal.item.id
          ? { ...current, deckId: '', deckError: '请选择目标牌组', fieldError: null, formError: '' }
          : current,
      );
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setModal({ ...modal, deckId: check.deckId, deckError: '', fieldError: null, formError: '' });
    try {
      const result = await repo.createCardFromAnnotation(projectId, {
        annotationId: modal.item.id,
        deckId: deck.id,
        front: check.values.front,
        back: check.values.back,
        basis: check.values.basis,
      });
      if (!mountedRef.current) return;
      if (!result.created) {
        // 重复/已转卡不是异常：保留字段、牌组与弹窗，让用户改题面或换牌组再试。
        setModal((current) =>
          current && current.item.id === modal.item.id
            ? { ...current, formError: excerptConversionFailureMessage(result.reason) }
            : current,
        );
        return;
      }
      pendingCardFocusRef.current = excerptCardFocusKey(modal.item.id);
      try {
        await onWorkspaceRefresh();
      } catch {
        // 卡片已落盘；Workspace 刷新异常不把成功写入误报为失败。
      }
      if (!mountedRef.current) return;
      await load();
      if (!mountedRef.current) return;
      const message = `已加入牌组「${deck.title}」`;
      setStatus(message);
      onNotify?.(message);
      modalOpenRef.current = false;
      setModalOpen(false);
    } catch (cause) {
      if (!mountedRef.current) return;
      const message = excerptMessageOf(cause, EXCERPT_CREATE_FALLBACK_ERROR);
      setModal((current) =>
        current && current.item.id === modal.item.id
          ? { ...current, formError: message }
          : current,
      );
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  function registerHeading(node: View | null) {
    headingRef.current = node;
    onHeadingNode?.(node);
  }

  const derived = model ? deriveExcerptList(model, filters) : null;
  const effectiveFilters = derived?.filters ?? filters;
  const hasSources = data.sources.length > 0;

  function renderExcerpt(item: ProjectExcerpt) {
    const noteExpanded = expandedNotes.has(item.id);
    const noteView = excerptNoteView(item.note, noteExpanded);
    const sourceKey = excerptSourceFocusKey(item.id);
    const convertKey = excerptConvertFocusKey(item.id);
    const cardKey = excerptCardFocusKey(item.id);
    const linked = item.linkedCard;
    const arrivalHere = arrivalTarget === item.id;
    return (
      <SurfaceCard
        key={item.id}
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={[styles.card, arrivalHere ? searchArrivalHighlight(colors) : null]}
      >
        <View style={styles.cardMetaRow}>
          <Badge
            label={item.kindLabel}
            appearanceStyle={appearanceStyle}
            colors={colors}
          />
          <Text style={[styles.sourceTitle, { color: colors.ink }]}>{item.sourceTitle}</Text>
          <Text style={[styles.metaText, { color: colors.inkSecondary }]}>{item.locationLabel}</Text>
          <Text style={[styles.metaText, { color: colors.inkSecondary }]}>{item.timeLabel}</Text>
        </View>
        <View
          style={[
            styles.quoteBox,
            { backgroundColor: colors.inset, borderRadius: tokens.radii.inset },
          ]}
        >
          <Text
            ref={(node) => {
              excerptQuoteRefs.current[item.id] = node;
            }}
          {...(Platform.OS === 'windows' &&
          ((arrival?.kind === 'excerpt' && arrival.id === item.id) || arrivalTarget === item.id)
            ? { focusable: true }
            : null)}
            style={[styles.quoteText, { color: colors.ink }]}
          >
            {item.quote}
          </Text>
        </View>
        {!!item.note && (
          <View style={styles.noteBlock}>
            <Text style={[styles.noteLabel, { color: colors.inkSecondary }]}>笔记</Text>
            <Text style={[styles.noteText, { color: colors.ink }]}>{noteView.text}</Text>
            {noteView.collapsible && (
              <View style={styles.actionStart}>
                <AppButton
                  label={noteExpanded ? '收起笔记' : '展开笔记'}
                  variant="text"
                  expanded={noteExpanded}
                  onPress={() => setExpandedNotes((current) => toggleExcerptNote(current, item.id))}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            )}
          </View>
        )}
        <View style={[styles.cardFooter, { borderTopColor: colors.line }]}>
          <View style={styles.statusRow}>
            {linked ? (
              <>
                <Badge
                  label="已转为卡片"
                  tone="accent"
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
                <Text style={[styles.deckText, { color: colors.inkSecondary }]}>
                  牌组：{linked.deckTitle}
                </Text>
              </>
            ) : (
              <Badge
                label="未转为卡片"
                appearanceStyle={appearanceStyle}
                colors={colors}
              />
            )}
          </View>
          <View style={styles.rowActions}>
            <AppButton
              ref={(node) => {
                focusTargets.current[sourceKey] = node;
              }}
              label="回到原文"
              variant="secondary"
              onPress={() => onReturnToSource(item)}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
            />
            {linked ? (
              <AppButton
                ref={(node) => {
                  focusTargets.current[cardKey] = node;
                }}
                label="查看卡片"
                variant="secondary"
                onPress={() => {
                  onNavigateTrigger?.(cardKey);
                  onViewCards(linked.deckId);
                }}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            ) : (
              <AppButton
                ref={(node) => {
                  focusTargets.current[convertKey] = node;
                }}
                label="转为卡片"
                variant="secondary"
                onPress={() => {
                  activeTriggerRef.current = focusTargets.current[convertKey] ?? null;
                  openConversion(item);
                }}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            )}
          </View>
        </View>
      </SurfaceCard>
    );
  }

  const noDeck = data.decks.length === 0;
  const modalTitle = modal ? '将摘录转为卡片' : '';

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View
          ref={registerHeading}
          {...(Platform.OS === 'windows' ? { focusable: true } : null)}
          accessible
          accessibilityRole="header"
          accessibilityLabel="摘录本"
          style={styles.headingGroup}
        >
          <Text
            accessible={false}
            importantForAccessibility="no"
            style={[styles.eyebrow, { color: colors.inkSecondary }]}
          >
            阅读沉淀
          </Text>
          <Text
            accessible={false}
            importantForAccessibility="no"
            style={[styles.title, { color: colors.ink }]}
          >
            摘录本
          </Text>
        </View>
        {model && (
          <Text style={[styles.summary, { color: colors.ink }]}>{excerptSummaryText(model)}</Text>
        )}
        <Text style={[styles.intro, { color: colors.inkSecondary }]}>
          搜索、筛选阅读时留下的高亮与笔记，可回到原文，或把值得记住的内容改写成抽认卡。
        </Text>
      </View>

      {!!status && (
        <Text
          accessibilityLiveRegion="polite"
          style={[styles.statusText, { color: colors.accent }]}
        >
          {status}
        </Text>
      )}

      {!model && loading && (
        <LoadingState
          label="正在读取项目摘录…"
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
        />
      )}

      {!model && !loading && !!loadError && (
        <ErrorState
          title="无法读取摘录本"
          message={loadError}
          retryLabel="重试读取摘录"
          onRetry={() => void load()}
          appearanceStyle={appearanceStyle}
          motion={motion}
          theme={theme}
          colors={colors}
        />
      )}

      {model && derived && (
        <>
          {!!loadError && (
            <View
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              style={[
                styles.alertBox,
                {
                  borderColor: colors.danger,
                  backgroundColor: colors.dangerSoft,
                  borderRadius: tokens.radii.inset,
                },
              ]}
            >
              <Text style={[styles.alertText, { color: colors.ink }]}>
                刷新摘录失败：{loadError}。下面保留的是上次读取的内容。
              </Text>
              <View style={styles.alertAction}>
                <AppButton
                  label="重试刷新"
                  variant="secondary"
                  busy={loading}
                  busyLabel="正在刷新…"
                  onPress={() => void load()}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            </View>
          )}

          {loading && (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.helperText, { color: colors.inkSecondary }]}
            >
              正在刷新摘录…
            </Text>
          )}

          {derived.empty ? (
            <EmptyState
              title={excerptEmptyCopy(hasSources).title}
              description={excerptEmptyCopy(hasSources).description}
              action={
                <AppButton
                  label={excerptEmptyCopy(hasSources).actionLabel}
                  variant="secondary"
                  onPress={onGoSources}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              }
              appearanceStyle={appearanceStyle}
              theme={theme}
              colors={colors}
            />
          ) : (
            <>
              <View style={styles.controls}>
                <AppTextField
                  label="搜索摘录"
                  value={filters.query}
                  placeholder={EXCERPT_SEARCH_PLACEHOLDER}
                  onChangeText={(value) => setFilters((current) => ({ ...current, query: value }))}
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />

                <View style={styles.fieldGroup}>
                  <Text style={[styles.groupLabel, { color: colors.inkSecondary }]}>按资料筛选</Text>
                  <View style={styles.chipRow}>
                    <ExcerptChip
                      label="全部资料"
                      selected={effectiveFilters.sourceId === 'all'}
                      onPress={() => setFilters((current) => ({ ...current, sourceId: 'all' }))}
                      appearanceStyle={appearanceStyle}
                      motion={motion}
                      colors={colors}
                    />
                    {model.sources.map((source) => (
                      <ExcerptChip
                        key={source.sourceId}
                        label={source.title}
                        selected={effectiveFilters.sourceId === source.sourceId}
                        onPress={() =>
                          setFilters((current) => ({ ...current, sourceId: source.sourceId }))
                        }
                        appearanceStyle={appearanceStyle}
                        motion={motion}
                        colors={colors}
                      />
                    ))}
                  </View>
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={[styles.groupLabel, { color: colors.inkSecondary }]}>按类型筛选</Text>
                  <View style={styles.chipRow}>
                    {EXCERPT_KIND_OPTIONS.map((option) => (
                      <ExcerptChip
                        key={option.value}
                        label={option.label}
                        selected={effectiveFilters.kind === option.value}
                        onPress={() => setFilters((current) => ({ ...current, kind: option.value }))}
                        appearanceStyle={appearanceStyle}
                        motion={motion}
                        colors={colors}
                      />
                    ))}
                  </View>
                </View>
              </View>

              <View style={styles.listToolbar}>
                <Text
                  accessibilityLiveRegion="polite"
                  style={[styles.resultCount, { color: colors.inkSecondary }]}
                >
                  {derived.active
                    ? `筛选结果 ${derived.filtered.length} / ${model.total} 条`
                    : `全部 ${model.total} 条摘录`}
                </Text>
                {hasActiveExcerptFilters(effectiveFilters) && (
                  <AppButton
                    label="清除搜索和筛选"
                    variant="secondary"
                    onPress={() => setFilters({ ...DEFAULT_EXCERPT_FILTERS })}
                    appearanceStyle={appearanceStyle}
                    motion={motion}
                    colors={colors}
                  />
                )}
              </View>

              {derived.noResults ? (
                <EmptyState
                  title={EXCERPT_NO_RESULTS_COPY.title}
                  description={EXCERPT_NO_RESULTS_COPY.description}
                  action={
                    <AppButton
                      label={EXCERPT_NO_RESULTS_COPY.actionLabel}
                      variant="secondary"
                      onPress={() => setFilters({ ...DEFAULT_EXCERPT_FILTERS })}
                      appearanceStyle={appearanceStyle}
                      motion={motion}
                      colors={colors}
                    />
                  }
                  appearanceStyle={appearanceStyle}
                  theme={theme}
                  colors={colors}
                />
              ) : (
                <View style={styles.list}>{derived.filtered.map((item) => renderExcerpt(item))}</View>
              )}
            </>
          )}
        </>
      )}

      <AppModal
        visible={modalOpen}
        title={modalTitle}
        busy={busy}
        onRequestClose={requestCloseConversion}
        onClosed={finishConversionModal}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        initialFocusRef={noDeck ? noDeckActionRef : frontInputRef}
        returnFocusRef={activeTriggerRef}
        actions={
          noDeck ? (
            <>
              <AppButton
                label="取消"
                variant="text"
                onPress={requestCloseConversion}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                ref={noDeckActionRef}
                label="去目录创建牌组"
                variant="primary"
                onPress={requestCreateDeckFromModal}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </>
          ) : (
            <>
              <AppButton
                label="取消"
                variant="text"
                disabled={busy}
                onPress={requestCloseConversion}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                label="加入牌组"
                variant="primary"
                busy={busy}
                busyLabel="正在加入…"
                onPress={() => void submitConversion()}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </>
          )
        }
      >
        {modal &&
          (noDeck ? (
            <View style={styles.modalBody}>
              <Text style={[styles.contextQuote, { color: colors.ink }]}>
                这个项目还没有牌组，暂时不能把摘录转为卡片。
              </Text>
              <Text style={[styles.helperText, { color: colors.inkSecondary }]}>
                请先到学习目录创建牌组任务点，再回来选择这条摘录改写制卡。
              </Text>
            </View>
          ) : (
            <View style={styles.modalBody}>
              <View
                style={[
                  styles.contextBox,
                  {
                    backgroundColor: colors.inset,
                    borderColor: colors.line,
                    borderRadius: tokens.radii.inset,
                  },
                ]}
              >
                <Text style={[styles.contextMeta, { color: colors.inkSecondary }]}>
                  《{modal.item.sourceTitle}》 · {modal.item.locationLabel}
                </Text>
                <Text style={[styles.contextQuote, { color: colors.ink }]}>{modal.item.quote}</Text>
                <Text style={[styles.contextLabel, { color: colors.inkSecondary }]}>笔记</Text>
                <Text style={[styles.contextNote, { color: colors.ink }]}>
                  {modal.item.note || '（无笔记）'}
                </Text>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.groupLabel, { color: colors.ink }]}>目标牌组</Text>
                <View style={styles.chipRow}>
                  {data.decks.map((deck) => (
                    <ExcerptChip
                      key={deck.id}
                      ref={(node) => {
                        deckChoiceRefs.current[deck.id] = node;
                      }}
                      label={deck.title}
                      role="radio"
                      selected={modal.deckId === deck.id}
                      disabled={busy}
                      onPress={() =>
                        setModal((current) =>
                          current
                            ? { ...current, deckId: deck.id, deckError: '', formError: '' }
                            : current,
                        )
                      }
                      appearanceStyle={appearanceStyle}
                      motion={motion}
                      colors={colors}
                    />
                  ))}
                </View>
                {data.decks.length > 1 && !modal.deckId && !modal.deckError && (
                  <Text style={[styles.helperText, { color: colors.inkSecondary }]}>
                    项目里有多个牌组，请先选择一个目标牌组。
                  </Text>
                )}
                {!!modal.deckError && (
                  <Text
                    accessibilityRole="alert"
                    accessibilityLiveRegion="polite"
                    style={[styles.fieldError, { color: colors.danger }]}
                  >
                    {modal.deckError}
                  </Text>
                )}
              </View>

              <Text style={[styles.helperText, { color: colors.inkSecondary }]}>
                {EXCERPT_FRONT_HINT}
              </Text>
              <AppTextField
                ref={frontInputRef}
                label="正面"
                multiline
                maxLength={EXCERPT_TEXT_MAX_LENGTH}
                value={modal.front}
                editable={!busy}
                accessibilityHint={EXCERPT_FRONT_HINT}
                placeholder="写成问题或提示，帮助自己主动回忆"
                error={modal.fieldError?.field === 'front' ? modal.fieldError.message : undefined}
                onChangeText={(front) =>
                  setModal((current) =>
                    current
                      ? {
                          ...current,
                          front,
                          fieldError:
                            current.fieldError?.field === 'front' ? null : current.fieldError,
                          formError: '',
                        }
                      : current,
                  )
                }
                appearanceStyle={appearanceStyle}
                colors={colors}
                style={[styles.multilineInput, { minHeight: tokens.density.controlHeight * 2 }]}
              />
              <AppTextField
                ref={backInputRef}
                label="背面"
                multiline
                maxLength={EXCERPT_TEXT_MAX_LENGTH}
                value={modal.back}
                editable={!busy}
                placeholder="写下答案或解释"
                error={modal.fieldError?.field === 'back' ? modal.fieldError.message : undefined}
                onChangeText={(back) =>
                  setModal((current) =>
                    current
                      ? {
                          ...current,
                          back,
                          fieldError:
                            current.fieldError?.field === 'back' ? null : current.fieldError,
                          formError: '',
                        }
                      : current,
                  )
                }
                appearanceStyle={appearanceStyle}
                colors={colors}
                style={[styles.multilineInput, { minHeight: tokens.density.controlHeight * 2 }]}
              />
              <AppTextField
                ref={basisInputRef}
                label="依据"
                maxLength={EXCERPT_BASIS_MAX_LENGTH}
                value={modal.basis}
                editable={!busy}
                placeholder="写明出处，便于日后核对"
                error={modal.fieldError?.field === 'basis' ? modal.fieldError.message : undefined}
                onChangeText={(basis) =>
                  setModal((current) =>
                    current
                      ? {
                          ...current,
                          basis,
                          fieldError:
                            current.fieldError?.field === 'basis' ? null : current.fieldError,
                          formError: '',
                        }
                      : current,
                  )
                }
                appearanceStyle={appearanceStyle}
                colors={colors}
              />

              {!!modal.formError && (
                <View
                  accessibilityRole="alert"
                  accessibilityLiveRegion="assertive"
                  style={[
                    styles.modalErrorBox,
                    {
                      borderColor: colors.danger,
                      backgroundColor: colors.dangerSoft,
                      borderRadius: tokens.radii.inset,
                    },
                  ]}
                >
                  <Text style={[styles.errorText, { color: colors.ink }]}>{modal.formError}</Text>
                </View>
              )}
            </View>
          ))}
      </AppModal>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.lg },
  header: { gap: space.xs },
  headingGroup: { gap: space.xxs, alignSelf: 'flex-start' },
  eyebrow: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '600',
  },
  title: {
    fontSize: typography.pageTitle.size,
    lineHeight: typography.pageTitle.lineHeight,
    fontWeight: '600',
  },
  summary: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    fontWeight: '600',
  },
  intro: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
  },
  controls: { gap: space.md },
  fieldGroup: { gap: space.xs },
  groupLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  chipContent: { alignItems: 'center', justifyContent: 'center' },
  chipText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  listToolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.xs,
  },
  resultCount: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  list: { gap: space.md },
  card: { gap: space.sm },
  cardMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
  },
  sourceTitle: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    flexShrink: 1,
  },
  metaText: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  quoteBox: { padding: space.md },
  quoteText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  noteBlock: { gap: space.xs },
  noteLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  noteText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  actionStart: { alignSelf: 'flex-start', maxWidth: '100%' },
  cardFooter: { gap: space.xs, paddingTop: space.xs, borderTopWidth: StyleSheet.hairlineWidth },
  statusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.xs,
  },
  deckText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
    flexShrink: 1,
  },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  alertBox: { borderWidth: 1, padding: space.sm, gap: space.xs },
  alertText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  alertAction: { alignSelf: 'flex-start', maxWidth: '100%' },
  statusText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  helperText: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '500',
  },
  multilineInput: { textAlignVertical: 'top', paddingTop: space.xs },
  fieldError: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  modalBody: { gap: space.md },
  contextBox: { borderWidth: StyleSheet.hairlineWidth, padding: space.md, gap: space.xs },
  contextMeta: {
    fontSize: typography.meta.size,
    lineHeight: typography.meta.lineHeight,
    fontWeight: '600',
  },
  contextQuote: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  contextLabel: {
    fontSize: typography.label.size,
    lineHeight: typography.label.lineHeight,
    fontWeight: '600',
  },
  contextNote: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
  modalErrorBox: { borderWidth: 1, padding: space.sm },
  errorText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
    flexShrink: 1,
  },
});
