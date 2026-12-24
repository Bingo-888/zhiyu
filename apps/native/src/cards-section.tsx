import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import {
  buildCardUpdatePatch,
  buildProjectCards,
  cardDeletionSummary,
  deckDeletionSummary,
  deckCards,
  exportableProjectCards,
  importAnkiToProject,
  validateAnkiImportTarget,
  validateCardText,
  validateDeckTitle,
  type Card,
  type GenericFlashcard,
  type Project,
  type ProjectRepository,
  type SearchArrival,
  type Workspace,
} from '@zhiyu/storage';
import {
  space,
  styleTokens,
  typography,
  type DesignMotion,
  type DesignStyle,
} from '@zhiyu/design';
import { focusNativeView } from './accessibility-focus';
import { ankiExportFilename, exportNativeAnkiFile, pickNativeAnkiFile } from './anki';
import { NativeCardProvenance } from './card-provenance';
import { FeedbackPressable } from './feedback';
import type { ProvenanceOpenRequest, ProvenanceOpenResult } from './provenance-native';
import {
  cardsArrivalExists,
  scheduleSearchArrivalFocus,
  searchArrivalHighlight,
  type ArrivalFocusScheduler,
} from './search-arrival-native';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  Badge,
  EmptyState,
  SurfaceCard,
  type AppButtonVariant,
} from './ui';

const arrivalFrameScheduler: ArrivalFocusScheduler = (run) => {
  const frame = requestAnimationFrame(run);
  return () => cancelAnimationFrame(frame);
};

type Commit = <T>(action: () => Promise<T>) => Promise<T>;

type ModalState =
  | {
      kind: 'createCard';
      deckId: string;
      front: string;
      back: string;
      error: string;
      errorField: 'front' | 'back' | '';
    }
  | {
      kind: 'editCard';
      card: Card;
      front: string;
      back: string;
      basis: string;
      error: string;
      errorField: 'front' | 'back' | 'basis' | '';
    }
  | {
      kind: 'renameDeck';
      deck: Workspace['decks'][number];
      title: string;
      error: string;
      errorField: 'title' | '';
    }
  | {
      kind: 'deleteDeck';
      deck: Workspace['decks'][number];
      acknowledged: boolean;
      error: string;
      errorField: '';
    }
  | {
      kind: 'deleteCard';
      card: Card;
      acknowledged: boolean;
      error: string;
      errorField: '';
    }
  | {
      kind: 'importAnki';
      filename: string;
      parsed: GenericFlashcard[];
      destination: string;
      title: string;
      chapterId: string;
      error: string;
      errorField: 'file' | 'title' | 'chapter' | '';
    }
  | {
      kind: 'exportAnki';
      scope: string;
      format: 'apkg' | 'tsv';
      error: string;
      errorField: '';
    };

const MODAL_TITLES: Record<ModalState['kind'], string> = {
  createCard: '新增卡片',
  editCard: '编辑卡片',
  renameDeck: '重命名牌组',
  deleteDeck: '删除牌组',
  deleteCard: '删除卡片',
  importAnki: '导入 Anki 卡片',
  exportAnki: '导出 Anki 卡片',
};

function errorMessage(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message.trim() ? cause.message.trim() : fallback;
}

function shortText(text: string, limit = 32) {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function statusTone(status: string): 'neutral' | 'accent' | 'buoy' {
  if (status === 'due') return 'buoy';
  if (status === 'completed') return 'accent';
  return 'neutral';
}

export function NativeCardsSection({
  project,
  data,
  colors,
  repo,
  commit,
  appearanceStyle,
  motion,
  theme,
  windowWidth,
  windowHeight,
  onGoOutline,
  onStartReview,
  onOpenProvenance,
  provenanceLocked = false,
  arrival,
  onArrivalResult,
  onHeadingNode,
  revealRow,
  onNavigateTrigger,
  restoreFocusKey,
  onFocusUnavailable,
}: {
  project: Project;
  data: Workspace;
  colors: ThemeColors;
  repo: ProjectRepository;
  commit: Commit;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  windowWidth: number;
  windowHeight: number;
  onGoOutline: () => void;
  onStartReview: (deckId?: string) => void;
  onOpenProvenance: (request: ProvenanceOpenRequest) => Promise<ProvenanceOpenResult>;
  /** 根级出处阅读器打开期间冻结其它卡的入口，独立阅读窗口不阻塞主窗口时尤其重要。 */
  provenanceLocked?: boolean;
  arrival?: SearchArrival | null;
  onArrivalResult?: (found: boolean) => void;
  onHeadingNode?: (node: View | null) => void;
  revealRow?: (row: View | null | undefined) => void;
  onNavigateTrigger?: (key: string) => void;
  restoreFocusKey?: string | null;
  onFocusUnavailable?: () => void;
}) {
  const model = buildProjectCards(data, Date.now());
  const [modal, setModal] = useState<ModalState | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const modalOpenRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [status, setStatus] = useState('');
  const [pendingCards, setPendingCards] = useState<ReadonlySet<string>>(() => new Set());
  const pendingCardsRef = useRef(new Set<string>());
  const [rowError, setRowError] = useState<{ cardId: string; message: string } | null>(null);
  const [openDeckMenu, setOpenDeckMenu] = useState('');
  const [openCardMenu, setOpenCardMenu] = useState('');
  const mountedRef = useRef(true);
  const focusTargets = useRef<Record<string, View | null>>({});
  const cardTitleRefs = useRef<Record<string, View | null>>({});
  const deckTitleRefs = useRef<Record<string, View | null>>({});
  const [arrivalTarget, setArrivalTarget] = useState<SearchArrival | null>(null);
  const arrivalHandledRef = useRef<SearchArrival | null>(null);
  const revealRowRef = useRef(revealRow);
  revealRowRef.current = revealRow;
  const onArrivalResultRef = useRef(onArrivalResult);
  onArrivalResultRef.current = onArrivalResult;
  const buttonNodesRef = useRef<Record<string, View | null>>({});
  const activeTriggerRef = useRef<View | null>(null);
  const firstTextRef = useRef<TextInput | null>(null);
  const firstControlRef = useRef<View | null>(null);
  const tokens = styleTokens[appearanceStyle];
  const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs } as const;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!restoreFocusKey?.startsWith('cards:')) return;
    if (!focusNativeView(focusTargets.current[restoreFocusKey])) onFocusUnavailable?.();
  }, [restoreFocusKey, onFocusUnavailable]);

  // 牌组抵达聚焦牌组标题并高亮整张牌组卡；卡片抵达聚焦真实卡片行标题，
  // 两者都不打开编辑/删除/复习会话，静态高亮不依赖动效。
  useEffect(() => {
    if (!arrival || (arrival.kind !== 'deck' && arrival.kind !== 'card')) {
      return undefined;
    }
    if (arrivalHandledRef.current === arrival) return undefined;
    arrivalHandledRef.current = arrival;
    if (!cardsArrivalExists(model, arrival)) {
      onArrivalResultRef.current?.(false);
      return undefined;
    }
    setArrivalTarget(arrival);
    const readNode = () =>
      arrival.kind === 'deck'
        ? deckTitleRefs.current[arrival.id] ?? null
        : cardTitleRefs.current[arrival.id] ?? null;
    revealRowRef.current?.(readNode());
    return scheduleSearchArrivalFocus(
      () => focusNativeView(readNode()),
      (found) => {
        if (!found) setArrivalTarget(null);
        onArrivalResultRef.current?.(found);
      },
      { scheduler: arrivalFrameScheduler },
    );
  }, [arrival]);

  function button(
    label: string,
    onPress: () => void,
    options: {
      variant?: AppButtonVariant;
      accessibilityLabel?: string;
      busy?: boolean;
      busyLabel?: string;
      disabled?: boolean;
      focusKey?: string;
      style?: object;
      modalTrigger?: boolean;
      initialFocus?: boolean;
    } = {},
  ) {
    const nodeKey = options.focusKey || options.accessibilityLabel || label;
    const press = () => {
      if (provenanceLocked) return;
      if (options.focusKey) onNavigateTrigger?.(options.focusKey);
      if (options.modalTrigger) activeTriggerRef.current = buttonNodesRef.current[nodeKey] ?? null;
      onPress();
    };
    return (
      <AppButton
        key={options.focusKey || label}
        ref={(node) => {
          buttonNodesRef.current[nodeKey] = node;
          if (options.focusKey) focusTargets.current[options.focusKey] = node;
          if (options.initialFocus) firstControlRef.current = node;
        }}
        label={label}
        accessibilityLabel={options.accessibilityLabel}
        variant={options.variant}
        busy={options.busy}
        busyLabel={options.busyLabel}
        disabled={options.disabled || provenanceLocked}
        onPress={press}
        appearanceStyle={appearanceStyle}
        motion={motion}
        colors={colors}
        style={options.style}
      />
    );
  }

  function showModal(next: ModalState) {
    if (provenanceLocked) return;
    setStatus('');
    setModal(next);
    modalOpenRef.current = true;
    setModalOpen(true);
  }

  function requestClose() {
    if (busyRef.current) return;
    modalOpenRef.current = false;
    setModalOpen(false);
  }

  function finishModal() {
    if (!modalOpenRef.current) setModal(null);
  }

  function failModal(current: ModalState, message: string, field: ModalState['errorField'] = '') {
    if (!mountedRef.current) return;
    setModal({ ...current, error: message, errorField: field } as ModalState);
  }

  function openCreate(deckId = model.decks[0]?.id) {
    if (!deckId) return;
    showModal({
      kind: 'createCard',
      deckId,
      front: '',
      back: '',
      error: '',
      errorField: '',
    });
  }

  async function toggleSuspend(card: Card) {
    if (provenanceLocked || pendingCardsRef.current.has(card.id)) return;
    pendingCardsRef.current.add(card.id);
    setPendingCards(new Set(pendingCardsRef.current));
    setRowError(null);
    try {
      await commit(() => repo.suspendCard(project.id, card.id, !card.suspended));
      if (mountedRef.current) setStatus(card.suspended ? '已恢复卡片' : '已暂停卡片');
    } catch (cause) {
      if (mountedRef.current) {
        setRowError({
          cardId: card.id,
          message: errorMessage(cause, card.suspended ? '恢复卡片失败' : '暂停卡片失败'),
        });
      }
    } finally {
      pendingCardsRef.current.delete(card.id);
      if (mountedRef.current) setPendingCards(new Set(pendingCardsRef.current));
    }
  }

  async function pickAnki() {
    if (provenanceLocked || !modal || modal.kind !== 'importAnki' || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const picked = await pickNativeAnkiFile();
      if (!picked || !mountedRef.current) return;
      if (!picked.cards.length) {
        failModal(modal, '没有找到可导入的问答卡，请重新选择', 'file');
        return;
      }
      const base = picked.filename.replace(/\.[^.]+$/, '');
      setModal({
        ...modal,
        filename: picked.filename,
        parsed: picked.cards,
        title: base && modal.title === '导入牌组' ? base.slice(0, 120) : modal.title,
        error: '',
        errorField: '',
      });
    } catch (cause) {
      failModal(modal, errorMessage(cause, '读取 Anki 文件失败，请重试'), 'file');
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function submitModal() {
    const current = modal;
    if (provenanceLocked || !current || busyRef.current) return;
    if (
      (current.kind === 'deleteDeck' || current.kind === 'deleteCard') &&
      !current.acknowledged
    ) {
      return failModal(current, '请先勾选确认删除');
    }
    let perform: (() => Promise<string>) | null = null;

    if (current.kind === 'createCard') {
      const front = validateCardText(current.front, '正面');
      if (!front.ok) return failModal(current, front.error, 'front');
      const back = validateCardText(current.back, '背面');
      if (!back.ok) return failModal(current, back.error, 'back');
      perform = async () => {
        await commit(() =>
          repo.createCard(project.id, {
            deckId: current.deckId,
            front: front.text,
            back: back.text,
          }),
        );
        return '已添加卡片';
      };
    } else if (current.kind === 'editCard') {
      const built = buildCardUpdatePatch(current.card, {
        front: current.front,
        back: current.back,
        basis: current.basis,
        hasBasisField: Boolean(current.card.basis),
      });
      if (!built.ok) {
        const field = built.error.includes('正面')
          ? 'front'
          : built.error.includes('背面')
            ? 'back'
            : 'basis';
        return failModal(current, built.error, field);
      }
      if (Object.keys(built.patch).length === 0) {
        requestClose();
        return;
      }
      perform = async () => {
        await commit(() => repo.updateCard(project.id, current.card.id, built.patch));
        return '已保存卡片';
      };
    } else if (current.kind === 'renameDeck') {
      const checked = validateDeckTitle(current.title);
      if (!checked.ok) return failModal(current, checked.error, 'title');
      perform = async () => {
        await commit(() => repo.renameDeck(project.id, current.deck.id, checked.title));
        return '已重命名牌组';
      };
    } else if (current.kind === 'deleteDeck') {
      perform = async () => {
        await commit(() => repo.deleteDeck(project.id, current.deck.id));
        return '已删除牌组、任务点和卡片';
      };
    } else if (current.kind === 'deleteCard') {
      perform = async () => {
        await commit(() => repo.deleteCard(project.id, current.card.id));
        return '已删除卡片';
      };
    } else if (current.kind === 'importAnki') {
      if (!current.parsed.length) return failModal(current, '请先选择有效的 Anki 文件', 'file');
      const checked = validateAnkiImportTarget({
        destination: current.destination,
        title: current.title,
        chapterId: current.chapterId,
      });
      if (!checked.ok) {
        return failModal(
          current,
          checked.error,
          checked.error.includes('章节') ? 'chapter' : 'title',
        );
      }
      perform = async () => {
        let message = '';
        await commit(async () => {
          const outcome = await importAnkiToProject(repo, {
            projectId: project.id,
            chapterId: current.chapterId,
            destination: current.destination,
            title: current.title,
            parsed: current.parsed,
            existingCards: data.cards,
          });
          message = outcome.status;
        });
        return message;
      };
    } else {
      const scoped =
        current.scope === 'project' ? data.cards : deckCards(data.cards, current.scope);
      const exportable = exportableProjectCards(scoped, data.decks);
      if (!exportable.length) return failModal(current, '当前范围没有可导出的卡片');
      perform = async () => {
        const scopeTitle =
          current.scope === 'project'
            ? project.title
            : model.decks.find((deck) => deck.id === current.scope)?.title || '牌组';
        const filename = ankiExportFilename(scopeTitle, current.format);
        const saved = await exportNativeAnkiFile(filename, exportable, current.format);
        return saved ? `已导出 ${filename}` : '已取消导出';
      };
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const message = await perform();
      if (!mountedRef.current) return;
      setStatus(message);
      modalOpenRef.current = false;
      setModalOpen(false);
    } catch (cause) {
      failModal(current, errorMessage(cause, '保存失败，请检查后重试'));
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  const deleteDeckImpact =
    modal?.kind === 'deleteDeck' ? deckDeletionSummary(data, modal.deck.id) : null;
  const deleteCardImpact =
    modal?.kind === 'deleteCard' ? cardDeletionSummary(data, modal.card.id) : null;
  const modalSubmitLabel =
    modal?.kind === 'createCard'
      ? '新增'
      : modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard'
        ? '确认删除'
        : modal?.kind === 'importAnki'
          ? '开始导入'
          : modal?.kind === 'exportAnki'
            ? '确认导出'
            : '保存';
  const modalBusyLabel =
    modal?.kind === 'importAnki'
      ? '正在导入…'
      : modal?.kind === 'exportAnki'
        ? '正在导出…'
        : modal?.kind === 'deleteCard' || modal?.kind === 'deleteDeck'
          ? '正在删除…'
          : '正在保存…';

  return (
    <View style={{ gap: tokens.density.pageGap }}>
      <View
        style={[
          row,
          {
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: space.md,
          },
        ]}
      >
        <View style={{ flex: 1, minWidth: 220, gap: space.xxs }}>
          <Text
            style={{
              color: colors.accent,
              fontSize: typography.label.size,
              lineHeight: typography.label.lineHeight,
              fontWeight: '600',
            }}
          >
            卡片
          </Text>
          <Text
            ref={onHeadingNode}
            {...(Platform.OS === 'windows' ? { focusable: true } : null)}
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontSize: typography.section.size,
              lineHeight: typography.section.lineHeight,
              fontWeight: '600',
            }}
          >
            按牌组整理，再专注复习
          </Text>
          <Text style={{ color: colors.inkSecondary }}>
            {model.deckCount
              ? `共 ${model.deckCount} 个牌组、${model.cardCount} 张卡片；${
                  model.dueCount ? `有 ${model.dueCount} 张等待复习` : '当前没有到期卡片'
                }。`
              : '先在学习目录中创建牌组任务点，或从 Anki 导入已有内容。'}
          </Text>
        </View>
        {model.primaryAction === 'review' &&
          button('开始复习', () => onStartReview(), {
            variant: 'primary',
            focusKey: 'cards:review-all',
          })}
        {model.primaryAction === 'createCard' &&
          button('新增卡片', () => openCreate(), {
            variant: 'primary',
            focusKey: 'cards:create',
            modalTrigger: true,
          })}
      </View>

      {!!status && (
        <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>
          {status}
        </Text>
      )}

      {model.deckCount === 0 ? (
        <EmptyState
          title="项目内还没有牌组"
          description="牌组来自学习目录中的牌组任务点。创建后即可添加卡片、导入 Anki，并在到期时开始专注复习。"
          action={
            <View style={row}>
              {button(model.primaryLabel, onGoOutline, { variant: 'primary' })}
              {data.chapters.length > 0 &&
                button('从 Anki 导入', () =>
                  showModal({
                    kind: 'importAnki',
                    filename: '',
                    parsed: [],
                    destination: model.decks[0]?.id || 'new',
                    title: '导入牌组',
                    chapterId: data.chapters[0]?.id || '',
                    error: '',
                    errorField: '',
                  }),
                  { modalTrigger: true },
                )}
            </View>
          }
          appearanceStyle={appearanceStyle}
          theme={theme}
          colors={colors}
        />
      ) : (
        <>
          <SurfaceCard
            appearanceStyle={appearanceStyle}
            theme={theme}
            colors={colors}
            style={{ gap: space.sm }}
          >
            <View style={row}>
              <Text style={{ color: colors.ink, fontWeight: '600' }}>
                待复习 {model.dueCount} · 已复习 {model.reviewedCount} · 已暂停{' '}
                {model.suspendedCount}
              </Text>
            </View>
            <View style={row}>
              {button('导入 Anki', () =>
                showModal({
                  kind: 'importAnki',
                  filename: '',
                  parsed: [],
                  destination: model.decks[0]?.id || 'new',
                  title: '导入牌组',
                  chapterId: data.chapters[0]?.id || '',
                  error: '',
                  errorField: '',
                }),
                { variant: 'text', modalTrigger: true },
              )}
              {button('导出 Anki', () =>
                showModal({
                  kind: 'exportAnki',
                  scope: 'project',
                  format: 'apkg',
                  error: '',
                  errorField: '',
                }),
                { variant: 'text', modalTrigger: true },
              )}
            </View>
          </SurfaceCard>

          {model.decks.map((deck) => {
            const deckMenuOpen = openDeckMenu === deck.id;
            const deckArrival =
              arrivalTarget?.kind === 'deck' && arrivalTarget.id === deck.id;
            return (
              <SurfaceCard
                key={deck.id}
                appearanceStyle={appearanceStyle}
                theme={theme}
                colors={colors}
                style={[
                  { gap: space.md },
                  deckArrival ? searchArrivalHighlight(colors) : null,
                ]}
              >
                <View
                  style={[
                    row,
                    { justifyContent: 'space-between', alignItems: 'flex-start' },
                  ]}
                >
                  <View style={{ flex: 1, minWidth: 180, gap: space.xxs }}>
                    <View style={row}>
                      <Text
                        ref={(node) => {
                          deckTitleRefs.current[deck.id] = node;
                        }}
                        {...(Platform.OS === 'windows' &&
                        ((arrival?.kind === 'deck' && arrival.id === deck.id) ||
                          (arrivalTarget?.kind === 'deck' && arrivalTarget.id === deck.id))
                          ? { focusable: true }
                          : null)}
                        accessibilityRole="header"
                        style={{
                          color: colors.ink,
                          fontSize: typography.cardTitle.size,
                          lineHeight: typography.cardTitle.lineHeight,
                          fontWeight: '600',
                          flexShrink: 1,
                        }}
                      >
                        {deck.title}
                      </Text>
                      <Badge
                        label={deck.statusLabel}
                        tone={deck.dueCount ? 'buoy' : deck.completed ? 'accent' : 'neutral'}
                        appearanceStyle={appearanceStyle}
                        colors={colors}
                      />
                    </View>
                    <Text style={{ color: colors.inkSecondary }}>
                      {deck.cardCount} 张卡片 · 新卡片 {deck.newCount} · 已复习{' '}
                      {deck.reviewedCount}
                      {deck.suspendedCount ? ` · 已暂停 ${deck.suspendedCount}` : ''}
                    </Text>
                  </View>
                  <View style={row}>
                    {deck.dueCount > 0 &&
                      button(`开始复习 ${deck.dueCount} 张`, () => onStartReview(deck.id), {
                        accessibilityLabel: `开始复习牌组「${deck.title}」，${deck.dueCount} 张`,
                        focusKey: `cards:review:${deck.id}`,
                      })}
                    {button('新增卡片', () => openCreate(deck.id), {
                      accessibilityLabel: `在牌组「${deck.title}」中新增卡片`,
                      modalTrigger: true,
                    })}
                    {button('管理', () => setOpenDeckMenu(deckMenuOpen ? '' : deck.id), {
                      variant: 'text',
                      accessibilityLabel: `管理牌组「${deck.title}」`,
                    })}
                  </View>
                </View>
                {deckMenuOpen && (
                  <View style={row}>
                    {button('重命名牌组', () => {
                      showModal({
                        kind: 'renameDeck',
                        deck: deck.deck,
                        title: deck.title,
                        error: '',
                        errorField: '',
                      });
                    }, {
                      variant: 'text',
                      accessibilityLabel: `重命名牌组「${deck.title}」`,
                      modalTrigger: true,
                    })}
                    {button('删除牌组', () => {
                      showModal({
                        kind: 'deleteDeck',
                        deck: deck.deck,
                        acknowledged: false,
                        error: '',
                        errorField: '',
                      });
                    }, {
                      variant: 'dangerText',
                      accessibilityLabel: `删除牌组「${deck.title}」`,
                      modalTrigger: true,
                    })}
                  </View>
                )}

                <View style={{ gap: space.xs }}>
                  <View
                    accessibilityRole="progressbar"
                    accessibilityLabel={`「${deck.title}」学习进度`}
                    accessibilityValue={{
                      min: 0,
                      max: deck.cardCount,
                      now: deck.reviewedCount,
                      text: deck.progressLabel,
                    }}
                    style={{
                      height: 8,
                      overflow: 'hidden',
                      borderRadius: tokens.radii.pill,
                      backgroundColor: colors.inset,
                    }}
                  >
                    <View
                      style={{
                        width: `${deck.progressPercent}%`,
                        height: '100%',
                        backgroundColor: colors.accent,
                      }}
                    />
                  </View>
                  <View style={[row, { justifyContent: 'space-between' }]}>
                    <Text style={{ color: colors.inkSecondary }}>{deck.progressLabel}</Text>
                    <Text style={{ color: colors.inkSecondary }}>
                      {deck.progressPercent}%
                    </Text>
                  </View>
                </View>

                {deck.cards.length === 0 ? (
                  <View style={{ gap: space.sm }}>
                    <Text style={{ color: colors.inkSecondary }}>
                      这个牌组还没有卡片。
                    </Text>
                    {button('新增第一张卡片', () => openCreate(deck.id), {
                      accessibilityLabel: `在空牌组「${deck.title}」中新增第一张卡片`,
                      modalTrigger: true,
                    })}
                  </View>
                ) : (
                  deck.cards.map((card) => {
                    const label = shortText(card.front);
                    const pending = pendingCards.has(card.id);
                    const cardMenuOpen = openCardMenu === card.id;
                    const cardArrival =
                      arrivalTarget?.kind === 'card' && arrivalTarget.id === card.id;
                    return (
                      <View
                        key={card.id}
                        style={[
                          {
                            gap: space.xs,
                            paddingTop: space.md,
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: colors.line,
                          },
                          cardArrival
                            ? [
                                searchArrivalHighlight(colors),
                                {
                                  paddingHorizontal: space.xs,
                                  paddingBottom: space.xs,
                                  borderRadius: tokens.radii.inset,
                                },
                              ]
                            : null,
                        ]}
                      >
                        <Text
                          ref={(node) => {
                            cardTitleRefs.current[card.id] = node;
                          }}
                          {...(Platform.OS === 'windows' &&
                          ((arrival?.kind === 'card' && arrival.id === card.id) ||
                            (arrivalTarget?.kind === 'card' && arrivalTarget.id === card.id))
                            ? { focusable: true }
                            : null)}
                          style={{
                            color: colors.ink,
                            fontSize: typography.cardTitle.size,
                            lineHeight: typography.cardTitle.lineHeight,
                            fontWeight: '600',
                          }}
                        >
                          {card.front}
                        </Text>
                        <Text style={{ color: colors.inkSecondary }}>背面：{card.back}</Text>
                        {(!!card.basis || !!card.sourceAnnotationId) && (
                          <View style={{ gap: space.xxs, alignItems: 'flex-start' }}>
                            {!!card.basis && (
                              <Text style={{ color: colors.inkTertiary }}>
                                依据：{card.basis}
                              </Text>
                            )}
                            <NativeCardProvenance
                              projectId={project.id}
                              cardId={card.id}
                              annotationId={card.sourceAnnotationId}
                              disabled={pending || provenanceLocked}
                              repo={repo}
                              colors={colors}
                              appearanceStyle={appearanceStyle}
                              motion={motion}
                              openSource={onOpenProvenance}
                              fallbackTarget={() => cardTitleRefs.current[card.id] ?? null}
                            />
                          </View>
                        )}
                        <View style={[row, { justifyContent: 'space-between' }]}>
                          <Badge
                            label={card.statusLabel}
                            tone={statusTone(card.status)}
                            appearanceStyle={appearanceStyle}
                            colors={colors}
                          />
                          <View style={row}>
                            {button('编辑', () =>
                              showModal({
                                kind: 'editCard',
                                card,
                                front: card.front,
                                back: card.back,
                                basis: card.basis ?? '',
                                error: '',
                                errorField: '',
                              }),
                              {
                                variant: 'text',
                                accessibilityLabel: `编辑卡片「${label}」`,
                                modalTrigger: true,
                              },
                            )}
                            {button(card.suspended ? '恢复' : '暂停', () => void toggleSuspend(card), {
                              variant: 'text',
                              accessibilityLabel: `${card.suspended ? '恢复' : '暂停'}卡片「${label}」`,
                              busy: pending,
                              busyLabel: card.suspended ? '恢复中…' : '暂停中…',
                            })}
                            {button('更多', () => setOpenCardMenu(cardMenuOpen ? '' : card.id), {
                              variant: 'text',
                              accessibilityLabel: `更多操作：卡片「${label}」`,
                            })}
                          </View>
                        </View>
                        {cardMenuOpen &&
                          button('删除卡片', () => {
                            showModal({
                              kind: 'deleteCard',
                              card,
                              acknowledged: false,
                              error: '',
                              errorField: '',
                            });
                          }, {
                            variant: 'dangerText',
                            accessibilityLabel: `删除卡片「${label}」`,
                            modalTrigger: true,
                          })}
                        {rowError?.cardId === card.id && (
                          <Text
                            accessibilityRole="alert"
                            accessibilityLiveRegion="polite"
                            style={{ color: colors.danger }}
                          >
                            {rowError.message}
                          </Text>
                        )}
                      </View>
                    );
                  })
                )}
              </SurfaceCard>
            );
          })}
        </>
      )}

      <AppModal
        visible={modalOpen}
        title={modal ? MODAL_TITLES[modal.kind] : ''}
        busy={busy}
        onRequestClose={requestClose}
        onClosed={finishModal}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        initialFocusRef={
          modal?.kind === 'createCard' ||
          modal?.kind === 'editCard' ||
          modal?.kind === 'renameDeck'
            ? firstTextRef
            : modal
              ? firstControlRef
              : undefined
        }
        returnFocusRef={activeTriggerRef}
        actions={
          <>
            {button('取消', requestClose, { variant: 'text', disabled: busy })}
            {button(modalSubmitLabel, () => void submitModal(), {
              variant:
                modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard'
                  ? 'danger'
                  : 'primary',
              busy,
              busyLabel: modalBusyLabel,
              disabled:
                (modal?.kind === 'deleteDeck' || modal?.kind === 'deleteCard') &&
                !modal.acknowledged,
            })}
          </>
        }
      >
        {modal && (
          <View style={{ gap: space.md }}>
            {modal.kind === 'createCard' && (
              <>
                <Text style={{ color: colors.inkSecondary }}>所属牌组</Text>
                <View style={row}>
                  {model.decks.map((deck) =>
                    button(deck.title, () => setModal({ ...modal, deckId: deck.id }), {
                      variant: modal.deckId === deck.id ? 'secondary' : 'text',
                    }),
                  )}
                </View>
                <AppTextField
                  ref={firstTextRef}
                  label="正面"
                  multiline
                  value={modal.front}
                  error={modal.errorField === 'front' ? modal.error : undefined}
                  onChangeText={(front) =>
                    setModal({ ...modal, front, error: '', errorField: '' })
                  }
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
                <AppTextField
                  label="背面"
                  multiline
                  value={modal.back}
                  error={modal.errorField === 'back' ? modal.error : undefined}
                  onChangeText={(back) =>
                    setModal({ ...modal, back, error: '', errorField: '' })
                  }
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
              </>
            )}
            {modal.kind === 'editCard' && (
              <>
                <AppTextField
                  ref={firstTextRef}
                  label="正面"
                  multiline
                  value={modal.front}
                  error={modal.errorField === 'front' ? modal.error : undefined}
                  onChangeText={(front) =>
                    setModal({ ...modal, front, error: '', errorField: '' })
                  }
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
                <AppTextField
                  label="背面"
                  multiline
                  value={modal.back}
                  error={modal.errorField === 'back' ? modal.error : undefined}
                  onChangeText={(back) =>
                    setModal({ ...modal, back, error: '', errorField: '' })
                  }
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
                {!!modal.card.basis && (
                  <AppTextField
                    label="依据"
                    value={modal.basis}
                    error={modal.errorField === 'basis' ? modal.error : undefined}
                    onChangeText={(basis) =>
                      setModal({ ...modal, basis, error: '', errorField: '' })
                    }
                    appearanceStyle={appearanceStyle}
                    colors={colors}
                  />
                )}
              </>
            )}
            {modal.kind === 'renameDeck' && (
              <>
                <AppTextField
                  ref={firstTextRef}
                  label="牌组名称"
                  value={modal.title}
                  error={modal.errorField === 'title' ? modal.error : undefined}
                  onChangeText={(title) =>
                    setModal({ ...modal, title, error: '', errorField: '' })
                  }
                  appearanceStyle={appearanceStyle}
                  colors={colors}
                />
                <Text style={{ color: colors.inkSecondary }}>
                  学习目录里的同名任务点会一起改名。
                </Text>
              </>
            )}
            {(modal.kind === 'deleteDeck' && deleteDeckImpact) ||
            (modal.kind === 'deleteCard' && deleteCardImpact) ? (
              <>
                {(modal.kind === 'deleteDeck' ? deleteDeckImpact : deleteCardImpact)?.lines.map(
                  (line) => (
                    <Text key={line} style={{ color: colors.inkSecondary }}>
                      • {line}
                    </Text>
                  ),
                )}
                <FeedbackPressable
                  ref={firstControlRef}
                  feedbackStyle={appearanceStyle}
                  motion={motion}
                  rippleColor={colors.ripple}
                  accessibilityRole="checkbox"
                  accessibilityLabel="我已知晓，删除后无法恢复"
                  accessibilityState={{ checked: modal.acknowledged }}
                  onPress={() =>
                    modal.kind === 'deleteDeck' || modal.kind === 'deleteCard'
                      ? setModal({ ...modal, acknowledged: !modal.acknowledged, error: '' })
                      : undefined
                  }
                  style={{ minHeight: 44, justifyContent: 'center' }}
                >
                  <Text style={{ color: colors.ink }}>
                    {modal.acknowledged ? '✓ ' : '○ '}
                    我已知晓，删除后无法恢复
                  </Text>
                </FeedbackPressable>
              </>
            ) : null}
            {modal.kind === 'importAnki' && (
              <>
                {button('选择 Anki 文件 (.apkg/.tsv)', () => void pickAnki(), {
                  busy,
                  busyLabel: '正在读取…',
                  initialFocus: true,
                })}
                {!!modal.filename && (
                  <Text style={{ color: colors.ink }}>已选择：{modal.filename}</Text>
                )}
                <Text style={{ color: colors.inkSecondary }}>导入到</Text>
                <View style={row}>
                  {data.chapters.length > 0 &&
                    button('新建牌组', () =>
                      setModal({ ...modal, destination: 'new', error: '' }),
                    )}
                  {data.chapters.length > 0 &&
                    button('按文件牌组自动导入', () =>
                      setModal({ ...modal, destination: 'byDeck', error: '' }),
                    )}
                  {model.decks.map((deck) =>
                    button(`${deck.title}（${deck.cardCount} 张）`, () =>
                      setModal({ ...modal, destination: deck.id, error: '' }),
                    ),
                  )}
                </View>
                {modal.destination === 'new' && (
                  <AppTextField
                    label="牌组名称"
                    value={modal.title}
                    error={modal.errorField === 'title' ? modal.error : undefined}
                    onChangeText={(title) =>
                      setModal({ ...modal, title, error: '', errorField: '' })
                    }
                    appearanceStyle={appearanceStyle}
                    colors={colors}
                  />
                )}
                {(modal.destination === 'new' || modal.destination === 'byDeck') && (
                  <>
                    <Text style={{ color: colors.inkSecondary }}>所属章节</Text>
                    <View style={row}>
                      {data.chapters.map((chapter) =>
                        button(chapter.title, () =>
                          setModal({ ...modal, chapterId: chapter.id, error: '' }),
                        ),
                      )}
                    </View>
                  </>
                )}
                <Text style={{ color: colors.inkSecondary }}>
                  按 Anki 标识或正反面自动去重，不会自动完成牌组任务点。
                </Text>
              </>
            )}
            {modal.kind === 'exportAnki' && (
              <>
                <Text style={{ color: colors.inkSecondary }}>导出范围</Text>
                <View style={row}>
                  {button(`整个项目（${data.cards.length} 张）`, () =>
                    setModal({ ...modal, scope: 'project', error: '' }),
                    { initialFocus: true },
                  )}
                  {model.decks.map((deck) =>
                    button(`${deck.title}（${deck.cardCount} 张）`, () =>
                      setModal({ ...modal, scope: deck.id, error: '' }),
                    ),
                  )}
                </View>
                <Text style={{ color: colors.inkSecondary }}>文件格式</Text>
                <View style={row}>
                  {button('Anki 牌组包 (.apkg)', () =>
                    setModal({ ...modal, format: 'apkg', error: '' }),
                  )}
                  {button('Anki 制表符文本 (.tsv)', () =>
                    setModal({ ...modal, format: 'tsv', error: '' }),
                  )}
                </View>
              </>
            )}
            {!!modal.error && (
              <Text
                accessibilityRole="alert"
                accessibilityLiveRegion="assertive"
                style={{ color: colors.danger }}
              >
                {modal.error}
              </Text>
            )}
          </View>
        )}
      </AppModal>
    </View>
  );
}
