import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Easing,
  Image,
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
  deckCards,
  dueCards,
  formatProjectDeletionLines,
  goalText,
  outlineDeletionMessage,
  PERMISSION_MODE_LABELS,
  PERMISSION_MODES,
  quizTaskSummary,
  validateProjectTitle,
  type PermissionMode,
  type ProjectDeletionSummary,
  type ProjectHomeTask,
  type ProjectRepository,
  type ReaderPreferencesStore,
  type Workspace,
  type Project,
} from '@zhiyu/storage';
import { NativeCardsSection } from './cards-section';
import { FeedbackPressable } from './feedback';
import { NativeProjectHome } from './project-home';
import { NativeProjectMore } from './project-more';
import { NativeQuizSession, NativeQuizzesSection } from './quizzes-section';
import { NativeReviewSection } from './review-section';
import { material } from './storage';
import { Reader } from './reader';
import { VideoPlayer } from './video';
import type { NativeReaderAppearance } from './reader-bridge';
import { generate } from './materials';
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
  type NativeWorkspaceDestination,
  type NativeWorkspaceRoute,
  type NativeWorkspaceStack,
} from './workspace-navigation';

const permissionHelp = {
  confirm: '先执行安全操作，删除或跨父移动等危险操作须由你确认。',
  review: '每批操作先由一次独立的模型调用审核，无法获得有效审核时不执行。',
  trust: '无需确认或审核，AI 可直接执行项目操作。',
} satisfies Record<PermissionMode, string>;

function Thumbnail({ id, video }: { id: string; video: boolean }) {
  const [uri, set] = useState('');
  useEffect(() => {
    void material('thumbnail', id)
      .then(set)
      .catch(() => {});
  }, [id]);
  return uri ? (
    <Image source={{ uri }} style={{ width: video ? 160 : 72, height: video ? 90 : 108 }} />
  ) : null;
}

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
  onToggleAssistant,
  onAssistantExcerpt,
  onProjectChanged,
  onNotify,
  windowWidth,
  windowHeight,
  readWorkspaceScroll,
  restoreWorkspaceScroll,
  refreshToken,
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
  onToggleAssistant: () => void;
  onAssistantExcerpt: (projectId: string, draft: string) => void;
  onProjectChanged: (project: Project) => void;
  onNotify: (message: string) => void;
  windowWidth: number;
  windowHeight: number;
  readWorkspaceScroll: () => number;
  restoreWorkspaceScroll: (offset: number) => void;
  refreshToken: number;
}) {
  const [routeStack, setRouteStack] = useState<NativeWorkspaceStack>([{ destination: 'home' }]);
  const routeStackRef = useRef<NativeWorkspaceStack>(routeStack);
  const routeScroll = useRef<Record<string, number>>({});
  const routeFocusKeys = useRef<Record<string, string>>({});
  const pendingTriggerKey = useRef<string | null>(null);
  const route = routeStack.at(-1) as NativeWorkspaceRoute;
  const routeKey = `${route.destination}:${route.targetId ?? ''}`;
  const [direction, setDirection] = useState<'tab' | 'forward' | 'back'>('tab');
  const [liveMessage, setLiveMessage] = useState('');
  const [restoreFocusKey, setRestoreFocusKey] = useState<string | null>(null);
  const firstRoute = useRef(true);
  const contentProgress = useRef(new Animated.Value(1)).current;
  const tabPosition = useRef(new Animated.Value(0)).current;
  const [tabWidth, setTabWidth] = useState(0);
  const [readingOpen, setReadingOpen] = useState(false);
  const [name, rename] = useState(project.title);
  const [data, set] = useState<Workspace>();
  const [error, fail] = useState('');
  const [confirm, ask] = useState<{ message: string; action: () => Promise<unknown> }>();
  const [editor, edit] = useState<{ task: boolean; taskType?: 'material' | 'deck' | 'quiz'; key?: string }>();
  const [title, label] = useState('');
  const [parent, move] = useState('');
  const [source, choose] = useState('');
  const [range, change] = useState('');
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
  const projectHeadingRef = useRef<Text>(null);
  const settingsBusyMessage = settingsBusy ? '正在保存，请稍候…' : '';
  const readerOpen = useRef(0);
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
    }[destination];
  }

  function focusWorkspaceHeading() {
    requestAnimationFrame(() => {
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

  function navigateTo(
    destination: NativeWorkspaceDestination,
    targetId?: string,
  ) {
    const nextRoute: NativeWorkspaceRoute = {
      destination,
      targetId:
        destination === 'quiz' || destination === 'review' ? targetId : undefined,
    };
    const nextStack = pushWorkspaceStack(routeStackRef.current, nextRoute);
    if (nextStack === routeStackRef.current) return;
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
      : ['sources', 'cards', 'quizzes', 'review'].includes(current.destination)
        ? 2
        : 1;
  }

  function navigateBack() {
    routeScroll.current[routeKey] = readWorkspaceScroll();
    const previous = backWorkspaceStack(routeStackRef.current);
    if (!previous) {
      back();
      return;
    }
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
    const current = routeStackRef.current.at(-1) as NativeWorkspaceRoute;
    const parent = parentWorkspaceRoute(current);
    if (!parent) {
      back();
      return;
    }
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
  function field(hint: string, value: string, onChangeText: (text: string) => void) {
    return (
      <TextInput
        accessibilityLabel={hint}
        placeholder={hint}
        placeholderTextColor={colors.muted}
        style={[panel, ink]}
        value={value}
        onChangeText={onChangeText}
      />
    );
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
    return () => animation.stop();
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
  function open(task: boolean, key?: string, preferredType?: 'deck' | 'quiz') {
    const c = data?.chapters.find((x) => x.id === key);
    const t = data?.tasks.find((x) => x.id === key);
    const s = data?.sources.find((x) => x.id === t?.source_id) ?? data?.sources[0];
    const resolvedTaskType = preferredType ?? (t?.task_type === 'quiz' ? 'quiz'
      : t?.task_type === 'deck' ? 'deck'
      : t || data?.sources.length ? 'material' : 'deck');
    edit({ task, taskType: resolvedTaskType, key });
    label(c?.title || t?.title || '');
    move(c?.parent_id || t?.chapter_id || (task ? data?.chapters[0]?.id : '') || '');
    choose(s?.id || '');
    change(t?.task_type === 'material' ? goalText(t) : '');
  }
  function actions(key: string, task: boolean) {
    return (
      <View style={row}>
        {button('编辑', () => open(task, key))}
        {button('上移', () => run(() => repo.shift(id, key, -1)))}
        {button('下移', () => run(() => repo.shift(id, key, 1)))}
        {button('删除', () =>
          ask({ message: outlineDeletionMessage(data, key), action: () => repo.removeNode(id, key) }),
        )}
      </View>
    );
  }
  const reviewDeckId = route.destination === 'review' ? route.targetId : undefined;
  const quizId = route.destination === 'quiz' ? route.targetId : undefined;
  const activeQuiz = data?.quizzes.find((quiz) => quiz.id === quizId);
  const home = data ? buildProjectHome(data, Date.now()) : undefined;
  function quizTaskAction(quiz: Workspace['quizzes'][number]) {
    return button(quiz.questions.length ? '开始作答' : '前往测验', () => {
      if (quiz.questions.length) navigateTo('quiz', quiz.id);
      else navigateTo('quizzes');
    });
  }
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
  function setReading(source: Workspace['sources'][number]) {
    setReadingOpen(true);
    const readerKey = `${source.id}:${++readerOpen.current}`;
    const videos = data?.sources.filter((s) => s.kind === 'video') ?? [];
    const playlist = videos.map((s) => ({ id: s.id, title: s.title }));
    const openById = (targetId: string) => {
      const target = data?.sources.find((s) => s.id === targetId);
      if (target) setReading(target);
    };
    const close = () => {
      setReadingOpen(false);
      showReader();
      void repo.getProject(id).then(p => p ? run() : back()).catch(() => void run());
    };
    if (source.kind === 'video' && Platform.OS === 'android') {
      showReader(<VideoPlayer key={readerKey} source={source} project={id} repo={repo}
        playlist={videos}
        colors={colors}
        onSync={syncWorkspace}
        onOpenSource={openById}
        close={close} />);
      return;
    }
    showReader(<Reader key={readerKey} source={source} project={id} repo={repo}
      appearance={appearance}
      preferencesStore={readerPreferences}
      playlist={playlist}
      onOpenSource={openById}
      onSync={syncWorkspace}
      onPreferencesSynced={onPreferencesSynced}
      onAssistantExcerpt={(draft) => onAssistantExcerpt(id, draft)}
      close={close} />);
  }
  const kind = data?.sources.find((x) => x.id === source)?.kind;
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
            label="AI 助手"
            variant="text"
            accessibilityLabel="AI 助手"
            onPress={onToggleAssistant}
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
      {confirm && (
        <View style={panel}>
          <Text style={ink}>{confirm.message}</Text>
          {button('确认删除', () => {
            void run(confirm.action);
            ask(undefined);
          })}
          {button('取消', () => ask(undefined))}
        </View>
      )}
      {data && (
        <Animated.View
          style={{
            gap: tokens.density.pageGap,
            opacity: contentProgress,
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
              onNewChapter={() => {
                navigateTo('outline');
                open(false);
              }}
              onImportSource={() => navigateTo('sources')}
              onAskAi={() => {
                onToggleAssistant();
                setLiveMessage('已打开 AI 助手');
              }}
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
              onQuickCreate={(kind) => {
                navigateTo('outline');
                open(true, undefined, kind);
              }}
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
              run={run}
              onGoOutline={() => navigateTo('outline')}
              onStartReview={(deckId) => navigateTo('review', deckId)}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'review' &&
          reviewDeckId &&
          !data.decks.some((deck) => deck.id === reviewDeckId) ? (
            <SurfaceCard appearanceStyle={appearanceStyle} theme={theme} colors={colors}>
              <View style={panel}>
                <Text
                  accessibilityRole="header"
                  accessibilityLiveRegion="assertive"
                  style={ink}
                >
                  找不到这个牌组
                </Text>
                <Text style={{ color: colors.inkSecondary }}>
                  牌组可能已被删除。请返回卡片列表重新选择可复习的牌组。
                </Text>
                <AppButton
                  label="返回卡片列表"
                  onPress={() => navigateTo('cards')}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            </SurfaceCard>
          ) : route.destination === 'review' ? (
            <NativeReviewSection
              project={project}
              data={data}
              deckId={reviewDeckId}
              colors={colors}
              repo={repo}
              run={run}
              onBackToCards={() => navigateTo('cards')}
            />
          ) : null}
          {route.destination === 'quizzes' && (
            <NativeQuizzesSection
              projectId={id}
              data={data}
              colors={colors}
              repo={repo}
              refresh={run}
              onGoOutline={() => {
                navigateTo('outline');
                if (data.chapters.length > 0) open(true, undefined, 'quiz');
                else open(false);
              }}
              onStart={(quizId) => navigateTo('quiz', quizId)}
              onNavigateTrigger={rememberNavigationTrigger}
              restoreFocusKey={restoreFocusKey}
              onFocusUnavailable={navigationTargetMissing}
            />
          )}
          {route.destination === 'quiz' && !activeQuiz ? (
            <SurfaceCard appearanceStyle={appearanceStyle} theme={theme} colors={colors}>
              <View style={panel}>
                <Text
                  accessibilityRole="header"
                  accessibilityLiveRegion="assertive"
                  style={ink}
                >
                  找不到这个测验
                </Text>
                <Text style={{ color: colors.inkSecondary }}>
                  测验可能已被删除。请返回测验列表重新选择，或从目录创建新的测验任务点。
                </Text>
                <AppButton
                  label="返回测验列表"
                  onPress={() => navigateTo('quizzes')}
                  appearanceStyle={appearanceStyle}
                  motion={motion}
                  colors={colors}
                />
              </View>
            </SurfaceCard>
          ) : route.destination === 'quiz' && activeQuiz ? (
            <NativeQuizSession
              key={activeQuiz.id}
              quiz={activeQuiz}
              projectId={id}
              data={data}
              colors={colors}
              repo={repo}
              refresh={run}
              onClose={() => navigateTo('quizzes')}
            />
          ) : null}
          {route.destination === 'sources' && (
            <>
              {button('导入资料', () =>
                run(async () => {
                  try {
                    await repo.importSource(id, async (key) => {
                      const picked = await material('pick', key);
                      if (!picked) throw new Error('已取消选择');
                      return JSON.parse(picked);
                    });
                  } catch (e) {
                    if (!(e instanceof Error && e.message === '已取消选择')) throw e;
                  }
                }),
              )}
              {data.sources.map((s) => {
                const meta = JSON.parse(s.meta_json || '{}');
                const refs = data.tasks.filter((t) => t.source_id === s.id).map((t) => t.title);
                return (
                  <View key={s.id} style={panel}>
                    {s.thumb_state === 'deleting' && <Text style={ink}>请重试移除</Text>}
                    {s.thumb_state === 'ready' && <Thumbnail id={s.id} video={s.kind === 'video'} />}
                    <Text style={ink}>
                      {s.title}{' '}
                      {meta.pages
                        ? meta.pages + ' 页'
                        : meta.duration
                          ? Number(meta.duration.toFixed(2)) + ' 秒'
                          : meta.author}
                    </Text>
                    {s.thumb_state === 'pending' && <Text style={ink}>正在生成封面…</Text>}
                    {s.thumb_state === 'failed' &&
                      button('重试生成封面', () => run(() => generate(repo, id, s)))}
                    {button(s.kind === 'video' ? '播放' : '阅读', () => setReading(s))}
                    {button('移除', () =>
                      ask({
                        message:
                          '移除「' +
                          s.title +
                          '」、文件、封面、标注和引用任务点？' +
                          (refs.join('、') || '无引用'),
                        action: () => repo.removeSource(id, s.id),
                      }),
                    )}
                  </View>
                );
              })}
            </>
          )}
          {route.destination === 'outline' && (
            <>
              <View style={row}>
                {button('添加章节', () => open(false))}
                {button('添加任务', () => open(true))}
              </View>
              {editor && (
                <View style={panel}>
                  {editor.task && !editor.key && (
                    <View style={row}>
                      {data.sources.length > 0 &&
                        button(
                          '资料任务点',
                          () => edit({ ...editor, taskType: 'material' }),
                          editor.taskType === 'material',
                        )}
                      {button(
                        '牌组任务点',
                        () => edit({ ...editor, taskType: 'deck' }),
                        editor.taskType === 'deck',
                      )}
                      {button(
                        '测验任务点',
                        () => edit({ ...editor, taskType: 'quiz' }),
                        editor.taskType === 'quiz',
                      )}
                    </View>
                  )}
                  {field(!editor.task ? '章节名称'
                    : editor.taskType === 'quiz' ? '测验名称'
                    : editor.taskType === 'deck' ? '牌组名称' : '任务名称', title, label)}
                  <Text style={ink}>所属章节</Text>
                  <View style={row}>
                    {!editor.task && button('顶级章节', () => move(''), !parent)}
                    {data.chapters.map((c) => (
                      <View key={c.id}>
                        {button('　'.repeat(c.depth - 1) + c.title, () => move(c.id), parent === c.id)}
                      </View>
                    ))}
                  </View>
                  {editor.task && editor.taskType === 'material' && (
                    <>
                      <Text style={ink}>引用资料</Text>
                      {data.sources.map((s) => (
                        <View key={s.id}>{button(s.title, () => choose(s.id), s.id === source)}</View>
                      ))}
                      {field(
                        kind === 'video'
                          ? '秒数 0-60 或 90%'
                          : kind === 'book'
                            ? '章节序号，例如 2'
                            : '页码，例如 1-5',
                        range,
                        change,
                      )}
                    </>
                  )}
                  {button('保存', () =>
                    run(async () => {
                      if (editor.task) {
                         if (editor.taskType === 'deck') {
                           await repo.saveDeckTask(id, { chapter: parent, title, id: editor.key });
                         } else if (editor.taskType === 'quiz') {
                           if (editor.key) {
                             const quiz = data.quizzes.find((q) => q.taskPointId === editor.key);
                             if (!quiz) throw new Error('找不到此任务点关联的测验');
                             await repo.updateQuizTask(id, quiz.id, title, parent);
                           } else {
                             await repo.createQuizTask(id, parent, title);
                           }
                         } else {
                          await repo.saveTask(id, { chapter: parent, title, source, range, id: editor.key });
                        }
                      } else {
                        await repo.chapter(id, title, parent || null, editor.key);
                      }
                      edit(undefined);
                    }),
                  )}
                  {button('取消', () => edit(undefined))}
                </View>
              )}
              {data.chapters.map((c) => (
                <View key={c.id} style={[panel, { marginLeft: (c.depth - 1) * 12 }]}>
                  <Text style={ink}>{c.title} · 已完成 {c.done} / {c.total}</Text>
                  {actions(c.id, false)}
                  {data.tasks
                    .filter((t) => t.chapter_id === c.id)
                    .map((t) => {
                      const linkedDeck =
                        t.task_type === 'deck' ? data.decks.find((d) => d.taskPointId === t.id) : undefined;
                      const linkedQuiz =
                        t.task_type === 'quiz' ? data.quizzes.find((q) => q.taskPointId === t.id) : undefined;
                      return (
                        <View key={t.id}>
                          <Text style={ink}>
                            {t.title} ·{' '}
                            {t.task_type === 'deck'
                              ? `牌组 · ${linkedDeck ? deckCards(data.cards, linkedDeck.id).length : 0} 张卡片`
                              : t.task_type === 'quiz'
                                ? linkedQuiz ? quizTaskSummary(linkedQuiz) : '测验'
                                : `${data.sources.find((s) => s.id === t.source_id)?.title ?? ''} · ${goalText(t)}`}
                            {Number(t.completed) ? ' · 已完成' : ''}
                          </Text>
                          {linkedQuiz && quizTaskAction(linkedQuiz)}
                          {actions(t.id, true)}
                        </View>
                      );
                    })}
                </View>
              ))}
            </>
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
            back();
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
