import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Easing,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  findNodeHandle,
} from 'react-native';
import {
  motionTokens,
  space,
  styleTokens,
  typography,
  type DesignMotion,
} from '@zhiyu/design';
import {
  buildProjectHome,
  buildProjectOutline,
  formatProjectDeletionLines,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  searchArrivalDestination,
  searchArrivalMissingAnnouncement,
  searchArrivalSuccessMessage,
  validateProjectTitle,
  type PermissionMode,
  type ProjectDeletionSummary,
  type ProjectExcerpt,
  type ProjectHomeTask,
  type ProjectOutlineAction,
  type ProjectRepository,
  type ReaderPreferencesStore,
  type SearchArrival,
  type Workspace,
  type Project,
} from '@zhiyu/storage';
import { focusNativeView } from './accessibility-focus';
import { NativeCardsSection } from './cards-section';
import { NativeExcerptsSection } from './excerpts-section';
import {
  excerptSourceFocusKey,
  type ExcerptFocusRequest,
} from './excerpts-native';
import { FeedbackPressable } from './feedback';
import { NativeProjectHome } from './project-home';
import { NativeProjectMore } from './project-more';
import { NativeOutlineSection } from './outline-section';
import type { ProvenanceOpenRequest, ProvenanceOpenResult } from './provenance-native';
import { NativeSourcesSection } from './sources-section';
import { NativeQuizSession, NativeQuizzesSection } from './quizzes-section';
import { NativeReviewSection } from './review-section';
import { Reader } from './reader';
import { VideoPlayer } from './video';
import type { NativeReaderAppearance } from './reader-bridge';
import { generate } from './materials';
import { animationFallbackDelayMs } from './motion-fallback';
import { searchLandingAnnouncement } from './search-copy';
import { outlineArrivalExpansion } from './search-arrival-native';
import type { ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  AppTextField,
  SurfaceCard,
} from './ui';
import {
  backWorkspaceStack,
  parentWorkspaceRoute,
  pushWorkspaceStack,
  workspaceLandingStack,
  type NativeWorkspaceLanding,
  type NativeWorkspaceDestination,
  type NativeWorkspaceRoute,
  type NativeWorkspaceStack,
} from './workspace-navigation';

const permissionHelp = {
  confirm: '先执行安全操作，删除或跨父移动等危险操作须由你确认。',
  review: '每批操作先由一次独立的模型调用审核，无法获得有效审核时不执行。',
  trust: '无需确认或审核，AI 可直接执行项目操作。',
} satisfies Record<PermissionMode, string>;

export function Center({
  repo,
  project,
  colors,
  appearance,
  readerPreferences,
  onPreferencesSynced,
  back,
  showReader,
  assistantOpen,
  assistantReturnRef,
  onToggleAssistant,
  onAssistantExcerpt,
  onProjectChanged,
  onProjectDeleted,
  onNotify,
  windowWidth,
  windowHeight,
  readWorkspaceScroll,
  restoreWorkspaceScroll,
  revealWorkspaceRow,
  onCancelReveal,
  refreshToken,
  initialLanding,
  onInitialLandingConsumed,
  onReviewPendingChange,
  onReviewPersisted,
  onProvenanceReadingChange,
}: {
  repo: ProjectRepository;
  project: Project;
  colors: ThemeColors;
  appearance: NativeReaderAppearance;
  readerPreferences: ReaderPreferencesStore | null;
  onPreferencesSynced: (store: ReaderPreferencesStore) => void;
  back: () => void;
  showReader: (reader?: React.ReactElement) => void;
  assistantOpen: boolean;
  assistantReturnRef: RefObject<View | null>;
  onToggleAssistant: () => void;
  onAssistantExcerpt: (projectId: string, draft: string) => void;
  onProjectChanged: (project: Project) => void;
  /** 当前项目已在设置中删除：显式离开应回项目列表并清检索来源，不误返搜索。 */
  onProjectDeleted?: (projectId: string) => void;
  onNotify: (message: string) => void;
  windowWidth: number;
  windowHeight: number;
  readWorkspaceScroll: () => number;
  restoreWorkspaceScroll: (offset: number) => void;
  /** App 外层 ScrollView 的滚动能力：measureLayout + scrollTo，失败自带重试。 */
  revealWorkspaceRow?: (row: View | null | undefined) => boolean;
  /** 取消 App 尚在等待 measureLayout 的抵达滚动，避免卸载后滚动新页面。 */
  onCancelReveal?: () => void;
  refreshToken: number;
  initialLanding?: NativeWorkspaceLanding | null;
  onInitialLandingConsumed?: () => void;
  /** 项目评分或撤回在途通知；只有 kind === 'undo' 锁本地返回与 App 导航。 */
  onReviewPendingChange?: (pending: boolean, kind: 'rate' | 'undo') => void;
  /** 项目评分或撤回已落盘，通知 App 刷新根概览、Today 与 insights。 */
  onReviewPersisted?: () => void;
  /** 根级出处阅读器打开/关闭，通知 App 在独立阅读窗口期间锁住全局导航。 */
  onProvenanceReadingChange?: (active: boolean) => void;
}) {
  const initialLandingRef = useRef<NativeWorkspaceLanding | null>(
    initialLanding && initialLanding.projectId === project.id ? initialLanding : null,
  );
  const onCancelRevealRef = useRef(onCancelReveal);
  onCancelRevealRef.current = onCancelReveal;
  useEffect(
    () => () => {
      onCancelRevealRef.current?.();
    },
    [],
  );
  const [initialRouteStack] = useState<NativeWorkspaceStack>(() =>
    initialLandingRef.current
      ? workspaceLandingStack(initialLandingRef.current.destination)
      : [{ destination: 'home' }],
  );
  const initialLandingApplied = useRef(Boolean(initialLandingRef.current));
  const landingConsumedRef = useRef(false);
  const [routeStack, setRouteStack] = useState<NativeWorkspaceStack>(initialRouteStack);
  const routeStackRef = useRef<NativeWorkspaceStack>(routeStack);
  const routeScroll = useRef<Record<string, number>>({});
  const routeFocusKeys = useRef<Record<string, string>>({});
  const pendingTriggerKey = useRef<string | null>(null);
  const route = routeStack.at(-1) as NativeWorkspaceRoute;
  const routeKey = `${route.destination}:${route.targetId ?? ''}`;
  const [direction, setDirection] = useState<'tab' | 'forward' | 'back'>('tab');
  const [liveMessage, setLiveMessage] = useState('');
  const [restoreFocusKey, setRestoreFocusKey] = useState<string | null>(null);
  // 统一检索的一次性条目抵达：与 routeStack 完全分离，只在当前 Center 生命周期内有效。
  const [arrivalRequest, setArrivalRequest] = useState<SearchArrival | null>(
    () => initialLandingRef.current?.arrival ?? null,
  );
  const [arrivalArmed, setArrivalArmed] = useState(false);
  const arrivalHandledRef = useRef<SearchArrival | null>(null);
  const routeHeadingRef = useRef<View | null>(null);
  const registerRouteHeading = useCallback((node: View | null) => {
    routeHeadingRef.current = node;
  }, []);
  const firstRoute = useRef(true);
  const contentProgress = useRef(new Animated.Value(1)).current;
  const tabPosition = useRef(new Animated.Value(0)).current;
  const [tabWidth, setTabWidth] = useState(0);
  const [readingOpen, setReadingOpen] = useState(false);
  const [provenanceReading, setProvenanceReading] = useState(false);
  const provenanceReadingRef = useRef(false);
  const activeProvenanceCloseRef = useRef<Promise<void> | null>(null);
  const onProvenanceReadingChangeRef = useRef(onProvenanceReadingChange);
  onProvenanceReadingChangeRef.current = onProvenanceReadingChange;
  const [readerCloseTick, setReaderCloseTick] = useState(0);
  const [excerptFocusRequest, setExcerptFocusRequest] = useState<ExcerptFocusRequest | null>(null);
  const excerptReturnFocusRef = useRef<string | null>(null);
  const excerptFocusSeq = useRef(0);
  const excerptsHeadingRef = useRef<View>(null);
  const registerExcerptsHeading = useCallback((node: View | null) => {
    excerptsHeadingRef.current = node;
    routeHeadingRef.current = node;
  }, []);
  const [name, rename] = useState(project.title);
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState('');
  const [outlineIntent, setOutlineIntent] = useState<'chapter' | 'deck' | 'quiz' | null>(null);
  const [collapsedOutline, setCollapsedOutline] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMode, setSettingsMode] = useState<'settings' | 'delete'>('settings');
  const [settingsName, setSettingsName] = useState(project.title);
  const [settingsError, setSettingsError] = useState('');
  const [settingsActionError, setSettingsActionError] = useState('');
  const [settingsMessage, setSettingsMessage] = useState('');
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [permissionMode, setPermissionMode] = useState(project.permissionMode);
  const [deleteSummary, setDeleteSummary] = useState<ProjectDeletionSummary>();
  const [deleteAcknowledged, setDeleteAcknowledged] = useState(false);
  const settingsBusyRef = useRef(false);
  const settingsReturnRef = useRef<View>(null);
  const settingsNameRef = useRef<TextInput>(null);
  const deleteNavigationRef = useRef(false);
  const reviewUndoPendingRef = useRef(false);
  const projectHeadingRef = useRef<Text>(null);
  // Windows 仅在需要兜底聚焦时才让项目标题进入焦点顺序，避免抵达成功时
  // 根组件把自动焦点给到新出现的项目标题，抢走目标行或恢复按钮的焦点。
  const [projectHeadingFocusable, setProjectHeadingFocusable] = useState(false);
  const handleReviewPending = useCallback(
    (pending: boolean, kind: 'rate' | 'undo') => {
      if (kind === 'undo') reviewUndoPendingRef.current = pending;
      onReviewPendingChange?.(pending, kind);
    },
    [onReviewPendingChange],
  );
  useEffect(() => {
    if (!initialLandingApplied.current || landingConsumedRef.current) return;
    landingConsumedRef.current = true;
    const landing = initialLandingRef.current;
    if (landing?.arrival) {
      // 到达条目：等真实面板就绪后只播报成功定位或缺失回退，绝不先播报页级「已打开…」。
      onInitialLandingConsumed?.();
      return;
    }
    const destination = landing?.destination ?? 'home';
    setLiveMessage(searchLandingAnnouncement(destination));
    onInitialLandingConsumed?.();
  }, []);
  useEffect(() => {
    if (!initialLandingApplied.current) return undefined;
    // 到达条目由目标行的焦点接管；初始项目标题不得抢走这次聚焦。
    if (initialLandingRef.current?.arrival) return undefined;
    if (Platform.OS === 'windows') setProjectHeadingFocusable(true);
    const frame = requestAnimationFrame(() => {
      if (focusNativeView(projectHeadingRef.current)) return;
      const handle = findNodeHandle(projectHeadingRef.current);
      if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  // 数据就绪后先展开目录祖先（或由题目面板自己展开测验的题目管理区），再放行抵达。
  // 折叠状态仍只存在本组件的会话内存中，不写数据库、不进 routeStack。
  useEffect(() => {
    if (!arrivalRequest || arrivalHandledRef.current === arrivalRequest) return;
    if (!data) return;
    if (arrivalRequest.kind === 'chapter' || arrivalRequest.kind === 'task') {
      const outline = buildProjectOutline(data, Date.now());
      const expand = outlineArrivalExpansion(outline.chapters, arrivalRequest);
      if (expand.length > 0) {
        setCollapsedOutline((current) => {
          if (!expand.some((chapterId) => current.has(chapterId))) return current;
          const next = new Set(current);
          for (const chapterId of expand) next.delete(chapterId);
          return next;
        });
      }
    }
    setArrivalArmed(true);
  }, [arrivalRequest, data]);

  // 项目内容本身读取失败时，抵达不可能成立：同样落到项目标题并播报缺失。
  useEffect(() => {
    if (arrivalRequest && !data && error) handleArrivalResult(false);
  }, [arrivalRequest, data, error]);

  function handleArrivalResult(found: boolean) {
    const arrival = arrivalRequest;
    if (!arrival) return;
    arrivalHandledRef.current = arrival;
    setArrivalRequest(null);
    setArrivalArmed(false);
    if (found) {
      setLiveMessage(searchArrivalSuccessMessage(arrival));
      return;
    }
    setLiveMessage(searchArrivalMissingAnnouncement(arrival));
    requestAnimationFrame(() => {
      if (!focusNativeView(routeHeadingRef.current)) focusWorkspaceHeading();
    });
  }

  const settingsBusyMessage = settingsBusy ? '正在保存，请稍候…' : '';
  const readerOpen = useRef(0);
  const readerCloseWaitersRef = useRef<Array<() => void>>([]);
  const id = project.id;
  const appearanceStyle = appearance.style;
  const theme = appearance.theme;
  const motion: DesignMotion = appearance.reducedMotion ? 'reduced' : 'standard';
  const tokens = styleTokens[appearanceStyle];
  const effectiveMotion = motionTokens(appearanceStyle, motion);
  const ink = { color: colors.ink };
  const panel = {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: StyleSheet.hairlineWidth,
    padding: tokens.density.cardPadding,
    borderRadius: tokens.radii.card,
    gap: space.sm,
  };
  const row = { flexDirection: 'row', flexWrap: 'wrap', gap: space.xxs } as const;
  function button(text: string, press: () => void, active = false) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        onAccessibilityTap={press}
        accessibilityState={{ selected: active }}
        onPress={press}
        style={{
          padding: space.sm,
          minHeight: tokens.density.minTarget,
          borderRadius: tokens.radii.control,
          backgroundColor: active ? colors.selected : colors.surface,
          borderColor: colors.controlBorder,
          borderWidth: StyleSheet.hairlineWidth,
        }}
      >
        <Text style={{ color: colors.accent }}>{text}</Text>
      </Pressable>
    );
  }

  function destinationLabel(destination: NativeWorkspaceDestination) {
    return {
      home: '首页',
      outline: '目录',
      more: '更多',
      sources: '资料',
      cards: '卡片',
      quizzes: '测验',
      review: '复习',
      quiz: '测验作答',
      excerpts: '摘录本',
    }[destination];
  }

  function focusWorkspaceHeading() {
    if (Platform.OS === 'windows') setProjectHeadingFocusable(true);
    requestAnimationFrame(() => {
      if (focusNativeView(projectHeadingRef.current)) return;
      const handle = findNodeHandle(projectHeadingRef.current);
      if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
    });
  }

  function rememberNavigationTrigger(key: string) {
    pendingTriggerKey.current = key;
  }

  function navigationTargetMissing() {
    setLiveMessage('原来的入口已不存在，已落到当前页面标题');
    focusWorkspaceHeading();
  }

  function handleExcerptFocusResult(found: boolean) {
    setExcerptFocusRequest(null);
    if (found) {
      setLiveMessage('已回到摘录本，可继续查看摘录');
      return;
    }
    setLiveMessage('原来的摘录已不存在，已落到摘录本标题');
    requestAnimationFrame(() => {
      if (!focusNativeView(excerptsHeadingRef.current)) focusWorkspaceHeading();
    });
  }

  function notifyProvenanceReading(active: boolean) {
    try {
      onProvenanceReadingChangeRef.current?.(active);
    } catch {
      // 宿主通知失败不能卡住出处阅读状态与 Promise 结算。
    }
  }

  function navigateTo(
    destination: NativeWorkspaceDestination,
    targetId?: string,
  ) {
    if (provenanceReadingRef.current) return;
    onCancelRevealRef.current?.();
    setExcerptFocusRequest(null);
    if (destination === 'review' && assistantOpen) onToggleAssistant();
    const nextRoute: NativeWorkspaceRoute = {
      destination,
      targetId:
        destination === 'quiz' || destination === 'review' ? targetId : undefined,
    };
    const nextStack = pushWorkspaceStack(routeStackRef.current, nextRoute);
    if (nextStack === routeStackRef.current) return;
    // 用户手动切页即取消尚未完成的条目抵达，避免之后回到该页被旧抵达抢焦点。
    setArrivalRequest(null);
    setArrivalArmed(false);
    routeHeadingRef.current = null;
    routeScroll.current[routeKey] = readWorkspaceScroll();
    routeFocusKeys.current[routeKey] = pendingTriggerKey.current ?? '';
    pendingTriggerKey.current = null;
    setRestoreFocusKey(null);
    const currentDepth = currentRouteDepth(routeStackRef.current.at(-1) as NativeWorkspaceRoute);
    const nextDepth = currentRouteDepth(nextRoute);
    setDirection(nextDepth > currentDepth ? 'forward' : nextDepth < currentDepth ? 'back' : 'tab');
    routeStackRef.current = nextStack;
    setRouteStack(nextStack);
    setLiveMessage(`已打开${destinationLabel(destination)}`);
    restoreWorkspaceScroll(0);
  }

  function currentRouteDepth(current: NativeWorkspaceRoute) {
    return current.destination === 'quiz' || (current.destination === 'review' && current.targetId)
      ? 3
      : ['sources', 'cards', 'quizzes', 'review', 'excerpts'].includes(current.destination)
        ? 2
        : 1;
  }

  function navigateBack() {
    if (provenanceReadingRef.current) return;
    onCancelRevealRef.current?.();
    setExcerptFocusRequest(null);
    routeScroll.current[routeKey] = readWorkspaceScroll();
    const previous = backWorkspaceStack(routeStackRef.current);
    if (!previous) {
      back();
      return;
    }
    setArrivalRequest(null);
    setArrivalArmed(false);
    routeHeadingRef.current = null;
    routeStackRef.current = previous.stack;
    setRouteStack(previous.stack);
    setDirection('back');
    const nextKey = `${previous.route.destination}:${previous.route.targetId ?? ''}`;
    const focusKey = routeFocusKeys.current[nextKey] || null;
    setRestoreFocusKey(focusKey);
    if (!focusKey) focusWorkspaceHeading();
    setLiveMessage(`已返回${destinationLabel(previous.route.destination)}`);
    restoreWorkspaceScroll(
      routeScroll.current[
        nextKey
      ] ?? 0,
    );
  }

  function navigateHierarchy() {
    if (provenanceReadingRef.current) return;
    onCancelRevealRef.current?.();
    setExcerptFocusRequest(null);
    const current = routeStackRef.current.at(-1) as NativeWorkspaceRoute;
    const parent = parentWorkspaceRoute(current);
    if (!parent) {
      back();
      return;
    }
    setArrivalRequest(null);
    setArrivalArmed(false);
    routeHeadingRef.current = null;
    routeScroll.current[routeKey] = readWorkspaceScroll();
    routeFocusKeys.current[routeKey] = pendingTriggerKey.current ?? '';
    pendingTriggerKey.current = null;
    const stack = routeStackRef.current;
    let parentIndex = -1;
    for (let index = stack.length - 2; index >= 0; index -= 1) {
      const item = stack[index];
      if (
        item.destination === parent.destination &&
        item.targetId === parent.targetId
      ) {
        parentIndex = index;
        break;
      }
    }
    const nextStack =
      parentIndex >= 0
        ? stack.slice(0, parentIndex + 1)
        : [...stack.slice(0, -1), parent];
    routeStackRef.current = nextStack;
    setRouteStack(nextStack);
    setDirection('back');
    const nextKey = `${parent.destination}:${parent.targetId ?? ''}`;
    const focusKey = routeFocusKeys.current[nextKey] || null;
    setRestoreFocusKey(focusKey);
    if (!focusKey) focusWorkspaceHeading();
    setLiveMessage(`已返回${destinationLabel(parent.destination)}`);
    restoreWorkspaceScroll(
      routeScroll.current[
        `${parent.destination}:${parent.targetId ?? ''}`
      ] ?? 0,
    );
  }

  function openSettings() {
    if (provenanceReadingRef.current) return;
    settingsBusyRef.current = false;
    setSettingsBusy(false);
    setSettingsMode('settings');
    setSettingsName(name);
    setSettingsError('');
    setSettingsActionError('');
    setSettingsMessage('');
    setDeleteSummary(undefined);
    setDeleteAcknowledged(false);
    setSettingsOpen(true);
  }

  async function saveSettingsName() {
    if (settingsBusyRef.current) return;
    const checked = validateProjectTitle(settingsName);
    if (!checked.ok) {
      setSettingsError(checked.error);
      setSettingsMessage('');
      return;
    }
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsActionError('');
    setSettingsMessage('');
    try {
      const saved = await repo.renameProject(id, checked.title);
      setSettingsName(saved.title);
      rename(saved.title);
      onProjectChanged(saved);
      setSettingsMessage('项目名称已保存');
      setSettingsError('');
      onNotify('项目名称已保存');
    } catch (cause) {
      setSettingsError(cause instanceof Error ? cause.message : '保存项目名称失败');
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  async function changePermission(mode: PermissionMode) {
    if (settingsBusyRef.current || mode === permissionMode) return;
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsActionError('');
    setSettingsMessage('');
    try {
      const saved = await repo.setProjectPermissionMode(id, mode);
      setPermissionMode(saved.permissionMode);
      onProjectChanged(saved);
      setSettingsMessage('AI 权限模式已保存');
      onNotify('AI 权限模式已保存');
    } catch (cause) {
      setSettingsActionError(
        cause instanceof Error ? cause.message : '无法保存 AI 权限模式',
      );
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  async function switchToDelete() {
    if (settingsBusyRef.current) return;
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsActionError('');
    setSettingsMessage('');
    try {
      const summary = await repo.getProjectDeletionSummary(id);
      setDeleteSummary(summary);
      setDeleteAcknowledged(false);
      setSettingsMode('delete');
    } catch (cause) {
      setSettingsActionError(
        cause instanceof Error ? cause.message : '无法读取删除范围',
      );
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }

  async function deleteProject() {
    if (settingsBusyRef.current || !deleteAcknowledged) return;
    settingsBusyRef.current = true;
    setSettingsBusy(true);
    setSettingsError('');
    setSettingsActionError('');
    try {
      await repo.deleteProject(id);
      deleteNavigationRef.current = true;
      setSettingsOpen(false);
      onNotify('已删除项目');
    } catch (cause) {
      setSettingsActionError(
        cause instanceof Error ? cause.message : '删除项目失败',
      );
    } finally {
      settingsBusyRef.current = false;
      setSettingsBusy(false);
    }
  }
  const run = useCallback(async (action?: () => Promise<unknown>) => {
    try {
      fail('');
      await action?.();
      const next = await repo.workspace(id);
      set(next);
      repo.scheduleCovers(id, next.sources, (s) => generate(repo, id, s), {
        refresh: () => void run(),
        fail: (e) => fail(e.message),
      });
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败');
    }
  }, [id, repo]);
  const backgroundRefreshRef = useRef(Promise.resolve());
  async function commit<T>(
    action: () => Promise<T>,
    refresh: 'wait' | 'background' = 'wait',
  ): Promise<T> {
    fail('');
    const result = await action();
    if (refresh === 'background') {
      backgroundRefreshRef.current = backgroundRefreshRef.current
        .then(async () => set(await repo.workspace(id)))
        .catch((cause) => {
          fail(
            `操作已保存，但刷新项目内容失败：${cause instanceof Error ? cause.message : '请稍后重试'}`,
          );
        });
      return result;
    }
    try {
      const next = await repo.workspace(id);
      set(next);
      repo.scheduleCovers(id, next.sources, (source) => generate(repo, id, source), {
        refresh: () => void run(),
        fail: (cause) => fail(cause.message),
      });
    } catch (cause) {
      fail(
        `操作已保存，但刷新项目内容失败：${cause instanceof Error ? cause.message : '请稍后重试'}`,
      );
    }
    return result;
  }
  useEffect(() => {
    void run();
  }, [run, refreshToken]);
  useEffect(() => {
    rename(project.title);
    setPermissionMode(project.permissionMode);
  }, [project.id, project.permissionMode, project.title]);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (readingOpen || settingsOpen) return false;
      if (reviewUndoPendingRef.current) return true;
      navigateBack();
      return true;
    });
    return () => subscription.remove();
  }, [readingOpen, settingsOpen]);
  useEffect(() => {
    if (firstRoute.current) {
      firstRoute.current = false;
      return;
    }
    contentProgress.stopAnimation();
    if (motion === 'reduced') {
      contentProgress.setValue(1);
      return;
    }
    contentProgress.setValue(0);
    const curve = effectiveMotion.curves.decelerate;
    const animation = Animated.timing(contentProgress, {
      toValue: 1,
      duration: effectiveMotion.durations.state,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    animation.start();
    const settle = setTimeout(() => {
      contentProgress.stopAnimation();
      contentProgress.setValue(1);
    }, animationFallbackDelayMs(effectiveMotion.durations.state));
    return () => {
      clearTimeout(settle);
      animation.stop();
      contentProgress.setValue(1);
    };
  }, [appearanceStyle, motion, routeKey]);
  const activeTabIndex =
    route.destination === 'home' ? 0 : route.destination === 'outline' ? 1 : 2;
  useEffect(() => {
    const indicatorWidth = Math.max(
      0,
      (tabWidth - space.xxs * 4) / 3,
    );
    const target = activeTabIndex * (indicatorWidth + space.xxs);
    tabPosition.stopAnimation();
    if (motion === 'reduced') {
      tabPosition.setValue(target);
      return;
    }
    const curve = effectiveMotion.curves.emphasized;
    const animation = Animated.timing(tabPosition, {
      toValue: target,
      duration: effectiveMotion.durations.state,
      easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [activeTabIndex, appearanceStyle, motion, tabWidth]);
  function openOutlineIntent(kind: 'chapter' | 'deck' | 'quiz') {
    setOutlineIntent(kind);
    navigateTo('outline');
  }
  function toggleOutlineChapter(chapterId: string) {
    setCollapsedOutline((current) => {
      const next = new Set(current);
      if (next.has(chapterId)) next.delete(chapterId);
      else next.add(chapterId);
      return next;
    });
  }
  async function commitOutline(
    action: (repository: ProjectRepository) => Promise<unknown>,
    message: string,
  ) {
    await action(repo);
    onNotify(message);
    try {
      const next = await repo.workspace(id);
      set(next);
      return next;
    } catch {
      fail(`${message}，但刷新目录失败；请重新打开目录确认结果`);
      return null;
    }
  }
  function openOutlineAction(action: ProjectOutlineAction) {
    if (action.destination === 'reader') {
      const target = data?.sources.find((item) => item.id === action.targetId);
      if (target) setReading(target);
      else {
        fail('这项任务引用的资料已不存在，请到目录更新任务点');
        navigateTo('outline');
      }
      return;
    }
    if (action.destination === 'review' || action.destination === 'quiz') {
      navigateTo(action.destination, action.targetId);
      return;
    }
    navigateTo(action.destination);
  }
  function askAiForOutline() {
    if (!assistantOpen) onToggleAssistant();
    setLiveMessage('已打开 AI 助手');
  }
  function toggleAssistant() {
    if (provenanceReadingRef.current) return;
    onToggleAssistant();
  }
  const reviewDeckId = route.destination === 'review' ? route.targetId : undefined;
  const quizId = route.destination === 'quiz' ? route.targetId : undefined;
  const activeQuiz = data?.quizzes.find((quiz) => quiz.id === quizId);
  const home = data ? buildProjectHome(data, Date.now()) : undefined;
  // 抵达只交给真实目的地的面板；目录祖先已在本组件展开后才 armed，避免面板先判缺失。
  const arrivalForRoute =
    arrivalArmed &&
    arrivalRequest &&
    searchArrivalDestination(arrivalRequest) === route.destination
      ? arrivalRequest
      : null;
  function openTask(task: ProjectHomeTask) {
    if (task.action.destination === 'reader') {
      const target = data?.sources.find((item) => item.id === task.action.targetId);
      if (target) setReading(target);
      else {
        fail('这项任务引用的资料已不存在，请到目录更新任务点');
        navigateTo('outline');
      }
      return;
    }
    navigateTo(
      task.action.destination,
      task.action.destination === 'quiz' || task.action.destination === 'review'
        ? task.action.targetId
        : undefined,
    );
  }
  const syncWorkspace = useCallback(() => { void run(); }, [run]);
  function waitForReaderClose() {
    return new Promise<void>((resolve) => {
      readerCloseWaitersRef.current.push(resolve);
    });
  }

  function settleReaderClose() {
    const waiters = readerCloseWaitersRef.current;
    readerCloseWaitersRef.current = [];
    for (const resolve of waiters) resolve();
  }

  useEffect(() => () => {
    settleReaderClose();
    if (provenanceReadingRef.current) {
      provenanceReadingRef.current = false;
      activeProvenanceCloseRef.current = null;
      notifyProvenanceReading(false);
    }
  }, []);

  function openProvenance(request: ProvenanceOpenRequest): Promise<ProvenanceOpenResult> {
    if (provenanceReadingRef.current) return Promise.resolve('busy');
    return setReading(request.source, request.annotationId, 'provenance').then(() => 'opened');
  }

  function setReading(
    source: Workspace['sources'][number],
    focusAnnotationId?: string,
    origin: 'excerpt' | 'provenance' = 'excerpt',
  ): Promise<void> {
    if (origin === 'provenance') {
      // Windows 独立窗口不遮住主窗口；收起已停靠的助手，避免其写操作改变冻结会话所依赖的数据。
      if (assistantOpen) onToggleAssistant();
      provenanceReadingRef.current = true;
      setProvenanceReading(true);
      notifyProvenanceReading(true);
    }
    setReadingOpen(true);
    setExcerptFocusRequest(null);
    // 仅由摘录本「回到原文」打开时记录行内触发键；普通打开阅读器清空，避免误恢复。
    excerptReturnFocusRef.current = focusAnnotationId && origin === 'excerpt'
      ? excerptSourceFocusKey(focusAnnotationId)
      : null;
    const closed = waitForReaderClose();
    if (origin === 'provenance') activeProvenanceCloseRef.current = closed;
    const readerKey = `${source.id}:${++readerOpen.current}`;
    const videos = data?.sources.filter((s) => s.kind === 'video') ?? [];
    const playlist = videos.map((s) => ({ id: s.id, title: s.title }));
    const openById = (targetId: string) => {
      const target = data?.sources.find((s) => s.id === targetId);
      if (target) {
        // 在阅读器内跳转资料仍属于这次「回到原文」，保留待恢复的触发键。
        const pendingReturn = excerptReturnFocusRef.current;
        setReading(target);
        excerptReturnFocusRef.current = pendingReturn;
      }
    };
    let finished = false;
    const finish = (draft?: string) => {
      if (finished) return;
      finished = true;
      setReadingOpen(false);
      showReader();
      if (provenanceReadingRef.current) {
        provenanceReadingRef.current = false;
        activeProvenanceCloseRef.current = null;
        setProvenanceReading(false);
        notifyProvenanceReading(false);
      }
      settleReaderClose();
      const returnKey = excerptReturnFocusRef.current;
      excerptReturnFocusRef.current = null;
      if (draft !== undefined) {
        // 用摘录开启助手同样结束本次阅读：释放根锁、结算等待并让旧 Reader 卸载。
        onAssistantExcerpt(id, draft);
        return;
      }
      if (returnKey) {
        setExcerptFocusRequest({ key: returnKey, seq: ++excerptFocusSeq.current });
      }
      // 无论从何处打开，关闭 Reader 后都通知摘录页重读；摘录页未挂载时无副作用。
      setReaderCloseTick((tick) => tick + 1);
      void repo.getProject(id).then(p => p ? run() : back()).catch(() => void run());
    };
    const close = () => finish();
    if (source.kind === 'video' && Platform.OS === 'android') {
      showReader(<VideoPlayer key={readerKey} source={source} project={id} repo={repo}
        playlist={videos}
        appearance={appearance}
        onSync={syncWorkspace}
        onOpenSource={openById}
        close={close} />);
      return closed;
    }
    showReader(<Reader key={readerKey} source={source} project={id} repo={repo}
      appearance={appearance}
      preferencesStore={readerPreferences}
      playlist={playlist}
      focusAnnotationId={focusAnnotationId}
      windowWidth={windowWidth}
      windowHeight={windowHeight}
      onOpenSource={openById}
      onSync={syncWorkspace}
      onPreferencesSynced={onPreferencesSynced}
      onAssistantExcerpt={(draft) => finish(draft)}
      close={close} />);
    return closed;
  }
  function openExcerptSource(item: ProjectExcerpt) {
    const source = data?.sources.find((entry) => entry.id === item.sourceId);
    if (!source) {
      // 资料记录本身已不在项目里；资料存在但本地文件缺失仍交给 Reader 的既有错误态。
      setLiveMessage('这份摘录的来源资料已不存在，请刷新后再试');
      onNotify('来源资料已不存在');
      void run();
      return;
    }
    setReading(source, item.id);
  }
  if (data && route.destination === 'review') {
    return (
      <View style={{ gap: tokens.density.pageGap }}>
        <NativeReviewSection
          project={project}
          data={data}
          deckId={reviewDeckId}
          colors={colors}
          repo={repo}
          commit={commit}
          appearanceStyle={appearanceStyle}
          motion={motion}
          theme={theme}
          onPendingChange={handleReviewPending}
          onReviewPersisted={onReviewPersisted}
          onOpenProvenance={openProvenance}
          provenanceLocked={provenanceReading}
          onBackToCards={() => {
            if (reviewUndoPendingRef.current || provenanceReadingRef.current) return;
            navigateHierarchy();
          }}
        />
        <Text accessibilityLiveRegion="polite" style={{ opacity: 0, height: 1 }}>
          {liveMessage}
        </Text>
      </View>
    );
  }
  if (data && route.destination === 'quiz') {
    return (
      <Modal
        visible
        animationType="none"
        onRequestClose={navigateHierarchy}
      >
        <View style={{ flex: 1, backgroundColor: colors.canvas }}>
        {activeQuiz ? (
          <NativeQuizSession
            key={activeQuiz.id}
            quiz={activeQuiz}
            projectId={id}
            data={data}
            colors={colors}
            repo={repo}
            refresh={run}
            appearanceStyle={appearanceStyle}
            motion={motion}
            theme={theme}
            windowWidth={windowWidth}
            windowHeight={windowHeight}
            onClose={navigateHierarchy}
            onGoCreateDeck={() => openOutlineIntent('deck')}
          />
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', padding: space.lg, gap: space.md }}>
            <SurfaceCard
              appearanceStyle={appearanceStyle}
              theme={theme}
              colors={colors}
              style={{ padding: tokens.density.pageGap, gap: space.md }}
            >
              <Text
                accessibilityRole="header"
                accessibilityLiveRegion="assertive"
                style={{
                  color: colors.ink,
                  fontSize: typography.section.size,
                  lineHeight: typography.section.lineHeight,
                  fontWeight: '600',
                }}
              >
                找不到这个测验
              </Text>
              <Text style={{ color: colors.inkSecondary }}>
                测验可能已被删除。请返回测验列表重新选择，或从目录创建新的测验任务点。
              </Text>
              <AppButton
                label="返回测验列表"
                variant="primary"
                onPress={navigateHierarchy}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </SurfaceCard>
          </View>
        )}
          <Text accessibilityLiveRegion="polite" style={{ opacity: 0, height: 1 }}>
            {liveMessage}
          </Text>
        </View>
      </Modal>
    );
  }
  return (
    <View style={{ gap: tokens.density.pageGap }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: space.sm,
        }}
      >
        <View style={[row, { alignItems: 'flex-start', flex: 1, minWidth: 220 }]}>
          <AppButton
            label={
              currentRouteDepth(route) === 1 ? '返回项目' : '返回上一级'
            }
            variant="text"
            onPress={navigateHierarchy}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <View style={{ flex: 1, minWidth: 120, gap: space.xxs }}>
            <Text
              style={{
                color: colors.inkSecondary,
                fontSize: typography.meta.size,
                lineHeight: typography.meta.lineHeight,
                fontWeight: '600',
              }}
            >
              项目
            </Text>
            <Text
              ref={projectHeadingRef}
              {...(Platform.OS === 'windows' && projectHeadingFocusable
                ? { focusable: true }
                : null)}
              accessibilityRole="header"
              style={{
                color: colors.ink,
                fontSize: typography.pageTitle.size,
                lineHeight: typography.pageTitle.lineHeight,
                fontWeight: '600',
              }}
            >
              {name}
            </Text>
          </View>
        </View>
        <View style={row}>
          <AppButton
            ref={assistantReturnRef}
            label="AI 助手"
            variant="text"
            accessibilityLabel="AI 助手"
            expanded={assistantOpen}
            onPress={toggleAssistant}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
          <AppButton
            ref={settingsReturnRef}
            label="项目设置"
            variant="text"
            onPress={openSettings}
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
          />
        </View>
      </View>

      <View
        accessibilityLabel="项目页面"
        onLayout={(event) => setTabWidth(event.nativeEvent.layout.width)}
        style={{
          flexDirection: 'row',
          gap: space.xxs,
          padding: space.xxs,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.line,
          borderRadius: tokens.radii.pill,
          backgroundColor: colors.inset,
        }}
      >
        {tabWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: space.xxs,
              bottom: space.xxs,
              left: space.xxs,
              width: Math.max(0, (tabWidth - space.xxs * 4) / 3),
              transform: [{ translateX: tabPosition }],
              borderRadius: tokens.radii.pill,
              backgroundColor: colors.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.line,
            }}
          />
        )}
        {[
          ['首页', 'home'],
          ['目录', 'outline'],
          ['更多', 'more'],
        ].map(([label, destination]) => {
          const selected =
            (destination === 'home' && route.destination === 'home') ||
            (destination === 'outline' && route.destination === 'outline') ||
            (destination === 'more' &&
              route.destination !== 'home' &&
              route.destination !== 'outline');
          return (
            <FeedbackPressable
              key={destination}
              feedbackStyle={appearanceStyle}
              motion={motion}
              rippleColor={colors.ripple}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onAccessibilityTap={() => navigateTo(destination as NativeWorkspaceDestination)}
              onPress={() => navigateTo(destination as NativeWorkspaceDestination)}
              style={{
                flex: 1,
                minHeight: tokens.density.minTarget,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: space.xs,
                borderRadius: tokens.radii.pill,
              }}
              contentStyle={{ alignItems: 'center', justifyContent: 'center' }}
            >
              <Text
                style={{
                  color: selected ? colors.accent : colors.inkSecondary,
                  fontSize: typography.label.size,
                  lineHeight: typography.label.lineHeight,
                  fontWeight: '600',
                }}
              >
                {label}
              </Text>
            </FeedbackPressable>
          );
        })}
      </View>

      <Text
        accessibilityLiveRegion="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          opacity: 0,
        }}
      >
        {liveMessage}
      </Text>
      {!!error && <Text style={{ color: colors.danger }}>{error}</Text>}
      {data && (
        <Animated.View
          style={{
            gap: tokens.density.pageGap,
            transform: [
              {
                translateX: contentProgress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [
                    direction === 'back'
                      ? -effectiveMotion.offsets.small
                      : effectiveMotion.offsets.small,
                    0,
                  ],
                }),
              },
            ],
          }}
        >
          {route.destination === 'home' && home && (
            <NativeProjectHome
              workspace={data}
              home={home}
              appearanceStyle={appearanceStyle}
              theme={theme}
              motion={motion}
              colors={colors}
              onTask={openTask}
              onNewChapter={() => openOutlineIntent('chapter')}
              onImportSource={() => navigateTo('sources')}
              onAskAi={askAiForOutline}
              onReview={() => navigateTo('review')}
              onOutline={() => navigateTo('outline')}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'more' && (
            <NativeProjectMore
              workspace={data}
              appearanceStyle={appearanceStyle}
              theme={theme}
              motion={motion}
              colors={colors}
              onSources={() => navigateTo('sources')}
              onCards={() => navigateTo('cards')}
              onQuizzes={() => navigateTo('quizzes')}
              onExcerpts={() => navigateTo('excerpts')}
              onQuickCreate={(kind) => openOutlineIntent(kind)}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'cards' && (
            <NativeCardsSection
              project={project}
              data={data}
              colors={colors}
              repo={repo}
              commit={commit}
              appearanceStyle={appearanceStyle}
              motion={motion}
              theme={theme}
              windowWidth={windowWidth}
              windowHeight={windowHeight}
              onGoOutline={() => navigateTo('outline')}
              onStartReview={(deckId) => navigateTo('review', deckId)}
              onOpenProvenance={openProvenance}
              provenanceLocked={provenanceReading}
              arrival={arrivalForRoute}
              onArrivalResult={handleArrivalResult}
              onHeadingNode={registerRouteHeading}
              revealRow={revealWorkspaceRow}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'quizzes' && (
            <NativeQuizzesSection
              projectId={id}
              data={data}
              colors={colors}
              repo={repo}
              refresh={run}
              appearanceStyle={appearanceStyle}
              motion={motion}
              theme={theme}
              windowWidth={windowWidth}
              windowHeight={windowHeight}
              onGoOutline={() => {
                if (data.chapters.length > 0) openOutlineIntent('quiz');
                else openOutlineIntent('chapter');
              }}
              onGoCreateDeck={() => openOutlineIntent('deck')}
              onStart={(quizId) => navigateTo('quiz', quizId)}
              arrival={arrivalForRoute}
              onArrivalResult={handleArrivalResult}
              onHeadingNode={registerRouteHeading}
              revealRow={revealWorkspaceRow}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'excerpts' && (
            <NativeExcerptsSection
              projectId={id}
              data={data}
              repo={repo}
              colors={colors}
              appearanceStyle={appearanceStyle}
              motion={motion}
              theme={theme}
              windowWidth={windowWidth}
              windowHeight={windowHeight}
              refreshTick={readerCloseTick}
              focusRequest={excerptFocusRequest}
              onHeadingNode={registerExcerptsHeading}
              onFocusRequestResult={handleExcerptFocusResult}
              arrival={arrivalForRoute}
              onArrivalResult={handleArrivalResult}
              revealRow={revealWorkspaceRow}
              onReturnToSource={openExcerptSource}
              onViewCards={() => navigateTo('cards')}
              onCreateDeck={() => openOutlineIntent('deck')}
              onGoSources={() => navigateTo('sources')}
              onWorkspaceRefresh={async () => {
                await run();
              }}
              onNotify={onNotify}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'sources' && (
            <NativeSourcesSection
              projectId={id}
              workspace={data}
              repo={repo}
              colors={colors}
              appearanceStyle={appearanceStyle}
              motion={motion}
              theme={theme}
              windowWidth={windowWidth}
              windowHeight={windowHeight}
              arrival={arrivalForRoute}
              onArrivalResult={handleArrivalResult}
              onHeadingNode={registerRouteHeading}
              revealRow={revealWorkspaceRow}
              onWorkspaceChange={set}
              onOpenSource={setReading}
              onNotify={onNotify}
              onError={fail}
            />
          )}
          {route.destination === 'outline' && (
            <NativeOutlineSection
              projectId={id}
              workspace={data}
              repo={repo}
              colors={colors}
              appearanceStyle={appearanceStyle}
              motion={motion}
              theme={theme}
              windowWidth={windowWidth}
              windowHeight={windowHeight}
              collapsed={collapsedOutline}
              onToggleCollapsed={toggleOutlineChapter}
              onMutate={commitOutline}
              onOpenAction={openOutlineAction}
              onImportSources={() => navigateTo('sources')}
              onAskAi={askAiForOutline}
              startIntent={outlineIntent}
              onStartIntentHandled={() => setOutlineIntent(null)}
              arrival={arrivalForRoute}
              onArrivalResult={handleArrivalResult}
              onHeadingNode={registerRouteHeading}
              revealRow={revealWorkspaceRow}
            />
          )}
        </Animated.View>
      )}

      <AppModal
        visible={settingsOpen}
        title={settingsMode === 'settings' ? '项目设置' : '删除项目'}
        busy={settingsBusy}
        onRequestClose={() => {
          if (!settingsBusyRef.current) setSettingsOpen(false);
        }}
        onClosed={() => {
          settingsBusyRef.current = false;
          setSettingsBusy(false);
          setSettingsError('');
          setSettingsActionError('');
          setSettingsMessage('');
          setSettingsMode('settings');
          if (deleteNavigationRef.current) {
            deleteNavigationRef.current = false;
            if (onProjectDeleted) onProjectDeleted(id);
            else back();
          }
        }}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        initialFocusRef={settingsNameRef}
        returnFocusRef={settingsReturnRef}
        actions={
          settingsMode === 'settings' ? (
            <>
              <AppButton
                label="删除项目…"
                accessibilityLabel="删除项目"
                variant="dangerText"
                disabled={settingsBusy}
                onPress={() => void switchToDelete()}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                label="完成"
                disabled={settingsBusy}
                onPress={() => setSettingsOpen(false)}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                label="保存名称"
                variant="primary"
                busy={settingsBusy}
                busyLabel="正在保存…"
                onPress={() => void saveSettingsName()}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </>
          ) : (
            <>
              <AppButton
                label="返回设置"
                disabled={settingsBusy}
                onPress={() => {
                  setSettingsMode('settings');
                  setSettingsError('');
                  setSettingsActionError('');
                  setDeleteAcknowledged(false);
                }}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
              <AppButton
                label="确认删除"
                variant="danger"
                busy={settingsBusy}
                busyLabel="正在删除…"
                disabled={!deleteAcknowledged}
                onPress={() => void deleteProject()}
                appearanceStyle={appearanceStyle}
                motion={motion}
                colors={colors}
              />
            </>
          )
        }
      >
        {settingsMode === 'settings' ? (
          <View style={{ gap: space.md }}>
            <AppTextField
              ref={settingsNameRef}
              label="项目名称"
              value={settingsName}
              editable={!settingsBusy}
              error={settingsError || undefined}
              onChangeText={(value) => {
                setSettingsName(value);
                setSettingsError('');
                setSettingsMessage('');
              }}
              appearanceStyle={appearanceStyle}
              colors={colors}
            />
            {data && (
              <Text style={{ color: colors.inkSecondary }}>
                {data.sources.length} 份资料 · {data.chapters.length} 个章节 · {data.tasks.length} 个任务点 · {data.decks.length} 个牌组 · {data.cards.length} 张抽认卡
              </Text>
            )}
            <Text accessibilityRole="header" style={ink}>AI 权限模式</Text>
            <View style={{ gap: space.xs }}>
              {PERMISSION_MODES.map((mode) => {
                const checked = permissionMode === mode;
                const chooseMode = () => void changePermission(mode);
                return (
                  <FeedbackPressable
                    key={mode}
                    feedbackStyle={appearanceStyle}
                    motion={motion}
                    rippleColor={colors.ripple}
                    accessibilityRole="radio"
                    accessibilityLabel={PERMISSION_MODE_LABELS[mode]}
                    accessibilityHint={permissionHelp[mode]}
                    accessibilityState={{ checked, disabled: settingsBusy }}
                    disabled={settingsBusy}
                    onPress={chooseMode}
                    style={[
                      panel,
                      {
                        minHeight: tokens.density.minTarget,
                        backgroundColor: checked ? colors.selected : colors.surface,
                      },
                    ]}
                    contentStyle={{ gap: space.xxs, alignItems: 'flex-start' }}
                  >
                    <Text style={{ color: checked ? colors.accent : colors.ink }}>
                      {PERMISSION_MODE_LABELS[mode]}
                    </Text>
                    <Text style={{ color: colors.inkSecondary }}>{permissionHelp[mode]}</Text>
                  </FeedbackPressable>
                );
              })}
            </View>
            {(settingsBusy || settingsMessage) && (
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: settingsError ? colors.danger : colors.accent }}
              >
                {settingsMessage || settingsBusyMessage}
              </Text>
            )}
            {!!settingsActionError && (
              <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
                {settingsActionError}
              </Text>
            )}
          </View>
        ) : (
          <View style={{ gap: space.md }}>
            <Text style={ink}>
              删除项目「{name}」后，以下内容会从本机永久移除，且无法恢复。
            </Text>
            {deleteSummary && formatProjectDeletionLines(deleteSummary).length > 0 ? (
              <View style={{ gap: space.xs }}>
                {formatProjectDeletionLines(deleteSummary).map((line) => (
                  <Text key={line} style={{ color: colors.inkSecondary }}>• {line}</Text>
                ))}
              </View>
            ) : (
              <Text style={{ color: colors.inkSecondary }}>该项目暂无关联学习记录。</Text>
            )}
            <FeedbackPressable
              feedbackStyle={appearanceStyle}
              motion={motion}
              rippleColor={colors.ripple}
              accessibilityRole="checkbox"
              accessibilityLabel="我已知晓，删除后无法恢复"
              accessibilityState={{ checked: deleteAcknowledged, disabled: settingsBusy }}
              disabled={settingsBusy}
              onPress={() => {
                setDeleteAcknowledged((current) => !current);
                setSettingsActionError('');
              }}
              style={[
                panel,
                {
                  minHeight: tokens.density.minTarget,
                  backgroundColor: deleteAcknowledged ? colors.dangerSoft : colors.surface,
                },
              ]}
              contentStyle={{ alignItems: 'center' }}
            >
              <Text style={ink}>
                {deleteAcknowledged ? '☑' : '☐'} 我已知晓，删除后无法恢复
              </Text>
            </FeedbackPressable>
            {!!settingsActionError && (
              <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
                {settingsActionError}
              </Text>
            )}
          </View>
        )}
      </AppModal>
    </View>
  );
}
