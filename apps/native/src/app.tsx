import { cloneElement, isValidElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import {
  AccessibilityInfo,
  Platform,
  ScrollView,
  StatusBar,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  defaultAppearance,
  readAppearance,
  resolveAppearance,
  serializeAppearance,
  withAppearanceValue,
  type Appearance,
} from '@zhiyu/appearance';
import {
  assistantLayout,
  navigationLayout,
  type NavigationPlatform,
} from '@zhiyu/design';
import {
  applyReaderPrefPatch,
  emptyProjectOverview,
  validateProjectTitle,
  type AiSettings,
  type Project,
  type ProjectOverview,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type StorageSummary,
} from '@zhiyu/storage';
import NativeAppearance from '../specs/NativeZhiyuAppearance';
import NativeZhiyuReader from '../specs/NativeZhiyuReader';
import nativePackage from '../package.json';
import { Insets } from './insets';
import { AssistantPanel } from './assistant-panel';
import { Center } from './workspace';
import { ProjectsSection, type ProjectDialogState } from './projects-section';
import { SettingsSection } from './settings-section';
import { getNativeStorage } from './storage';
import { useSystemTheme } from './system-theme';
import { NativeBrand, NativeNavigation } from './navigation';
import { nativeDesign, nativeStyles as styles, palettes } from './theme';
import type { NativeReaderAppearance } from './reader-bridge';
import { AppButton, Toast, useToast } from './ui';

const defaults = defaultAppearance(Platform.OS === 'android' ? 'md3' : 'winui');
const pages = ['项目', '设置'] as const;

export function App() {
  const [appearance, setAppearance] = useState(() => readAppearance(NativeAppearance.getAppearance(), defaults));
  const [page, setPage] = useState<(typeof pages)[number]>('项目');
  // Start at standard until the asynchronous system query resolves; a failed
  // query must not leave `auto` permanently stuck in reduced motion.
  const [systemReduced, setSystemReduced] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const [repo, setRepo] = useState<ProjectRepository | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageUnavailableReason, setStorageUnavailableReason] = useState('');
  const [active,open]=useState<Project>();
  const workspaceScrollRef = useRef<ScrollView>(null);
  const workspaceScrollY = useRef(0);
  const [reader, showReader] = useState<React.ReactElement>();
  const [overviews, setOverviews] = useState<ProjectOverview[]>([]);
  const [projectsStatus, setProjectsStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [projectsError, setProjectsError] = useState('');
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [readerPreferences, setReaderPreferences] = useState<ReaderPreferencesStore | null>(null);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [storageMessage, setStorageMessage] = useState('');
  const [storageError, setStorageError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ProjectDialogState>({ kind: 'closed' });
  const [dialogOpen, setDialogOpen] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const auxRequestRef = useRef(0);
  const dialogReturnFocusRef = useRef<View | null>(null);
  const dialogOpenRef = useRef(false);
  const createButtonRef = useRef<View | null>(null);
  const pageHeadingRef = useRef<View>(null);
  const { toast, show: showToast } = useToast();
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDrafts, setAssistantDrafts] = useState<Record<string, string>>({});
  const assistantReturnRef = useRef<View>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const restoreWorkspaceScroll = useCallback((offset: number) => {
    requestAnimationFrame(() => {
      workspaceScrollRef.current?.scrollTo({
        y: Math.max(0, offset),
        animated: false,
      });
    });
  }, []);

  const systemTheme = useSystemTheme();
  const { width, height } = useWindowDimensions();
  const wide = width >= 600;
  const platform: NavigationPlatform = Platform.OS === 'android' ? 'android' : Platform.OS === 'windows' ? 'windows' : 'web';
  const navLayout = navigationLayout(platform, width);
  const resolved = resolveAppearance(appearance, { colorScheme: systemTheme, reducedMotion: systemReduced });
  const style = resolved.style;
  const theme = resolved.theme;
  const motion = resolved.motion;
  const reducedMotion = resolved.reducedMotion;
  const assistantViewport = assistantLayout(platform, width, style, navLayout.width);
  const assistantDocked = assistantViewport.surface === 'docked';
  const colors = palettes[style][theme];
  const tokens = nativeDesign(style, theme, motion);
  const duration = tokens.motion.durations.state;
  const readerAppearance = useMemo<NativeReaderAppearance>(
    () => ({ style, theme, reducedMotion }),
    [style, theme, reducedMotion],
  );

  useEffect(() => {
    try {
      const raw = NativeAppearance.getAppearance();
      const parsed = readAppearance(raw, defaults);
      const serialized = serializeAppearance(parsed);
      if (raw && raw !== serialized) NativeAppearance.setAppearance(serialized);
    } catch {
      // keep the in-memory defaults when the native preference store is unavailable
    }
  }, []);

  useEffect(() => {
    let active = true;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setSystemReduced);
    AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      if (active) setSystemReduced(reduced);
    }).catch(() => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  const refreshAux = useCallback(async (targetRepo: ProjectRepository) => {
    const request = ++auxRequestRef.current;
    const [nextSummary, nextPrefs, nextAi] = await Promise.all([
      targetRepo.getStorageSummary(),
      targetRepo.getReaderPreferences(),
      targetRepo.getAiSettings(),
    ]);
    if (!mountedRef.current || request !== auxRequestRef.current) return;
    setStorageSummary(nextSummary);
    setReaderPreferences(nextPrefs);
    setAiSettings(nextAi);
    setStorageError('');
  }, []);

  const loadProjectOverviews = useCallback(
    async (targetRepo: ProjectRepository, mode: 'initial' | 'refresh') => {
      if (mode === 'initial') {
        setProjectsStatus('loading');
        setProjectsError('');
      }
      try {
        const list = await targetRepo.listProjectOverviews();
        setOverviews(list);
        setProjectsError('');
        setProjectsStatus('ready');
      } catch (error) {
        setProjectsError(error instanceof Error ? error.message : '无法加载本地项目');
        if (mode === 'initial') setProjectsStatus('error');
      }
    },
    [],
  );

  const bootStorage = useCallback(async () => {
    setProjectsStatus('loading');
    setProjectsError('');
    try {
      const handle = await getNativeStorage();
      if (!mountedRef.current) return;
      if (!handle.available) {
        setStorageUnavailableReason(handle.reason);
        setRepo(null);
        setStorageReady(true);
        setProjectsStatus('ready');
        return;
      }
      setRepo(handle.repo);
      const [auxResult] = await Promise.allSettled([
        refreshAux(handle.repo),
        loadProjectOverviews(handle.repo, 'initial'),
      ]);
      if (auxResult.status === 'rejected' && mountedRef.current) {
        setStorageError(
          auxResult.reason instanceof Error ? auxResult.reason.message : '无法读取本地设置',
        );
      }
      if (mountedRef.current) setStorageReady(true);
    } catch (error) {
      if (!mountedRef.current) return;
      const message = error instanceof Error ? error.message : '无法打开本地数据库';
      setStorageError(message);
      setProjectsError(message);
      setProjectsStatus('error');
      setStorageReady(true);
    }
  }, [loadProjectOverviews, refreshAux]);

  useEffect(() => {
    mountedRef.current = true;
    void bootStorage();
    return () => {
      mountedRef.current = false;
    };
  }, [bootStorage]);

  async function openAssistantExcerpt(projectId: string, draft: string) {
    showReader(undefined);
    if (!repo) return;
    try {
      const owner = await repo.getProject(projectId);
      if (!owner) throw new Error('这份资料所属的项目已不存在');
      setAssistantDrafts((current) => ({
        ...current,
        [projectId]: current[projectId]?.trim() ? `${current[projectId]}\n\n${draft}` : draft,
      }));
      setStorageError('');
      open(owner);
      setPage('项目');
      setAssistantOpen(true);
      setRefreshToken((current) => current + 1);
    } catch (error) {
      setPage('项目');
      setStorageError(error instanceof Error ? error.message : '无法打开资料所属的项目');
    }
  }

  function changeAssistantInput(projectId: string, update: (current: string) => string) {
    setAssistantDrafts((current) => ({ ...current, [projectId]: update(current[projectId] ?? '') }));
  }

  function navigate(next: typeof page) {
    if (next === page) return;
    setPage(next);
    if (next === '设置' && repo) {
      setStorageMessage('');
      void Promise.all([repo.getStorageSummary(), repo.getReaderPreferences(), repo.getAiSettings()])
        .then(([summary, prefs, ai]) => {
          setStorageSummary(summary);
          setReaderPreferences(prefs);
          setAiSettings(ai);
        })
        .catch(() => {});
    }
    if (next === '项目' && repo) {
      void loadProjectOverviews(repo, 'refresh');
    }
  }

  function update(key: keyof Appearance, value: string) {
    const next = withAppearanceValue(appearance, key, value);
    if (next === appearance) return;
    setAppearance(next);
    try {
      setSaveError(!NativeAppearance.setAppearance(serializeAppearance(next)));
    } catch {
      setSaveError(true);
    }
  }

  // Effective appearance is pushed to an already-open independent Windows reader
  // window; Android gets the same values through Reader's live appearance prop.
  useEffect(() => {
    if (Platform.OS !== 'windows' || !NativeZhiyuReader || !reader) return;
    NativeZhiyuReader.postMessage(JSON.stringify({
      type: 'appearance',
      appearance: readerAppearance,
    }));
  }, [reader, readerAppearance]);

  async function updateReaderPreferences(patch: ReaderPrefPatch) {
    if (!repo) throw new Error('本地存储尚未就绪');
    const saved = await applyReaderPrefPatch(repo, patch);
    if (mountedRef.current) setReaderPreferences(saved);
    return saved;
  }

  function openCreateDialog(trigger: View | null) {
    dialogReturnFocusRef.current = trigger;
    dialogOpenRef.current = true;
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'create', title: '', error: '' });
    setDialogOpen(true);
  }

  function openRenameDialog(project: Project, trigger: View | null) {
    dialogReturnFocusRef.current = trigger;
    dialogOpenRef.current = true;
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'rename', project, title: project.title, error: '' });
    setDialogOpen(true);
  }

  async function openDeleteDialog(project: Project, trigger: View | null) {
    if (!repo) return;
    dialogReturnFocusRef.current = trigger;
    try {
      const summary = await repo.getProjectDeletionSummary(project.id);
      dialogOpenRef.current = true;
      busyRef.current = false;
      setBusy(false);
      setDialog({ kind: 'delete', summary, acknowledged: false, error: '' });
      setDialogOpen(true);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : '无法读取项目关联数据');
    }
  }

  function closeDialog() {
    if (busyRef.current) return;
    dialogOpenRef.current = false;
    setDialogOpen(false);
  }

  function handleDialogClosed() {
    busyRef.current = false;
    setBusy(false);
    setDialog({ kind: 'closed' });
    dialogReturnFocusRef.current = null;
    dialogOpenRef.current = false;
  }

  function retryProjects() {
    if (repo) void loadProjectOverviews(repo, 'initial');
    else void bootStorage();
  }

  async function submitDialog() {
    if (!repo || dialog.kind === 'closed' || busyRef.current || !dialogOpenRef.current) return;

    if (dialog.kind === 'create' || dialog.kind === 'rename') {
      const checked = validateProjectTitle(dialog.title);
      if (!checked.ok) {
        setDialog({ ...dialog, error: checked.error });
        return;
      }
      const current = dialog;
      setDialog({ ...current, error: '' });
      busyRef.current = true;
      setBusy(true);
      let succeeded = false;
      try {
        if (current.kind === 'create') {
          const saved = await repo.createProject({ title: checked.title });
          setOverviews((list) => [emptyProjectOverview(saved), ...list]);
          showToast('已创建项目');
        } else {
          const saved = await repo.renameProject(current.project.id, checked.title);
          setOverviews((list) =>
            list.map((row) => (row.project.id === saved.id ? { ...row, project: saved } : row)),
          );
          showToast('已重命名项目');
        }
        setDialogOpen(false);
        dialogOpenRef.current = false;
        succeeded = true;
        void loadProjectOverviews(repo, 'refresh');
      } catch (error) {
        setDialog({ ...current, error: error instanceof Error ? error.message : '保存项目失败' });
      } finally {
        if (!succeeded) {
          busyRef.current = false;
          setBusy(false);
        }
      }
      return;
    }

    if (dialog.kind === 'delete') {
      if (!dialog.acknowledged) {
        setDialog({ ...dialog, error: '请先勾选「我已知晓，删除后无法恢复」' });
        return;
      }
      const current = dialog;
      setDialog({ ...current, error: '' });
      busyRef.current = true;
      setBusy(true);
      let succeeded = false;
      try {
        await repo.deleteProject(current.summary.project.id);
        setOverviews((list) => list.filter((row) => row.project.id !== current.summary.project.id));
        if (dialogReturnFocusRef.current) dialogReturnFocusRef.current = pageHeadingRef.current;
        setDialogOpen(false);
        dialogOpenRef.current = false;
        succeeded = true;
        showToast('已删除项目');
        void loadProjectOverviews(repo, 'refresh');
      } catch (error) {
        setDialog({ ...current, error: error instanceof Error ? error.message : '删除项目失败' });
      } finally {
        if (!succeeded) {
          busyRef.current = false;
          setBusy(false);
        }
      }
    }
  }

  async function handleCleanupOrphans(): Promise<{ ok: boolean; error?: string }> {
    if (!repo) return { ok: false, error: '本地存储尚未就绪' };
    if (busy) return { ok: false, error: '正在处理其他操作' };
    setBusy(true);
    setStorageError('');
    setStorageMessage('');
    try {
      const result = await repo.cleanupOrphans();
      setCleanupDialogOpen(false);
      setStorageMessage(`已清理 ${result.orphans.total} 项残留数据`);
      try {
        await refreshAux(repo);
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : '清理后刷新统计失败');
      }
      void loadProjectOverviews(repo, 'refresh');
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : '清理残留数据失败';
      setStorageError(message);
      return { ok: false, error: message };
    } finally {
      setBusy(false);
    }
  }

  const surface = { backgroundColor: colors.surface, borderColor: colors.line, borderRadius: tokens.radii.card, padding: tokens.density.cardPadding };
  const controlRadius = { borderRadius: tokens.radii.control };
  const ink = { color: colors.ink };
  const activeReader = reader && isValidElement(reader)
    ? cloneElement(reader as ReactElement<{ appearance?: NativeReaderAppearance }>, { appearance: readerAppearance })
    : reader;
  const isBottom = navLayout.skeleton === 'bottom';

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      {Platform.OS === 'android' && <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} backgroundColor={colors.canvas} />}
      <Insets>
        <View style={[styles.fill, { flexDirection: 'column' }]}>
          {isBottom && (
            <NativeBrand
              appearanceStyle={style}
              motion={motion}
              colors={colors}
              variant="bar"
              onPress={() => navigate('项目')}
            />
          )}
          <View style={[styles.fill, !isBottom && styles.horizontal]}>
            {!isBottom && (
              <NativeNavigation
                page={page}
                onNavigate={navigate}
                appearanceStyle={style}
                motion={motion}
                colors={colors}
                width={width}
                platform={platform}
              />
            )}
          <View style={styles.fill}>
            <View
              style={[
                styles.fill,
                assistantDocked && { flexDirection: 'row', alignItems: 'stretch' },
              ]}
            >
              <View style={styles.assistantMain}>
                <ScrollView
                  ref={workspaceScrollRef}
                  style={styles.fill}
                  contentContainerStyle={[
                    styles.page,
                    wide && styles.widePage,
                    assistantDocked && {
                      paddingHorizontal: assistantViewport.pageInset,
                      paddingVertical: tokens.space.xl,
                    },
                  ]}
                  scrollEventThrottle={16}
                  onScroll={(event) => {
                    workspaceScrollY.current = event.nativeEvent.contentOffset.y;
                  }}
                >
            <View style={[
              styles.content,
            ]}>
              {!(page === '项目' && active) && (
                <View style={styles.pageHeader}>
                  <View ref={pageHeadingRef} accessible accessibilityRole="header" accessibilityLabel={page}>
                    <Text accessible={false} importantForAccessibility="no" style={[styles.title, ink]}>
                      {page}
                    </Text>
                  </View>
                  {page === '项目' &&
                    repo &&
                    projectsStatus === 'ready' &&
                    overviews.length > 0 && (
                      <AppButton
                        ref={createButtonRef}
                        label="新建项目"
                        variant="primary"
                        appearanceStyle={style}
                        motion={motion}
                        colors={colors}
                        onPress={() => openCreateDialog(createButtonRef.current)}
                      />
                  )}
                </View>
              )}

              {page === '项目' && Boolean(storageError) && (
                <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{storageError}</Text>
              )}

              {page === '项目' ? (
                active && repo ? (
                  <Center
                    key={active.id}
                    project={active}
                    repo={repo}
                    colors={colors}
                    appearance={readerAppearance}
                    readerPreferences={readerPreferences}
                    onPreferencesSynced={setReaderPreferences}
                    showReader={showReader}
                    back={() => {
                      setAssistantOpen(false);
                      open(undefined);
                      void loadProjectOverviews(repo, 'refresh');
                    }}
                    assistantOpen={assistantOpen}
                    assistantReturnRef={assistantReturnRef}
                    onToggleAssistant={() => setAssistantOpen((current) => !current)}
                    onAssistantExcerpt={(projectId, draft) => void openAssistantExcerpt(projectId, draft)}
                    onNotify={showToast}
                    windowWidth={width}
                    windowHeight={height}
                    readWorkspaceScroll={() => workspaceScrollY.current}
                    restoreWorkspaceScroll={restoreWorkspaceScroll}
                    onProjectChanged={(saved) => {
                      open((current) => current?.id === saved.id ? saved : current);
                      setOverviews((current) =>
                        current.map((row) =>
                          row.project.id === saved.id ? { ...row, project: saved } : row,
                        ),
                      );
                    }}
                    refreshToken={refreshToken}
                  />
                ) : <ProjectsSection
                  repo={repo}
                  unavailableReason={storageUnavailableReason}
                  status={storageReady ? projectsStatus : 'loading'}
                  overviews={overviews}
                  loadError={projectsError}
                  onRetryLoad={retryProjects}
                  dialog={dialog}
                  dialogOpen={dialogOpen}
                  busy={busy}
                  appearanceStyle={style}
                  motion={motion}
                  theme={theme}
                  colors={colors}
                  windowWidth={width}
                  windowHeight={height}
                  returnFocusRef={dialogReturnFocusRef}
                  onOpen={open}
                  onCreate={openCreateDialog}
                  onRename={openRenameDialog}
                  onDelete={(project, trigger) => void openDeleteDialog(project, trigger)}
                  onCloseDialog={closeDialog}
                  onDialogClosed={handleDialogClosed}
                  onDialogChange={setDialog}
                  onSubmitDialog={() => void submitDialog()}
                />
              ) : (
                <SettingsSection
                  appearance={appearance}
                  saveError={saveError}
                  repo={repo}
                  windowWidth={width}
                  windowHeight={height}
                  version={nativePackage.version}
                  aiSettings={aiSettings}
                  readerPreferences={readerPreferences}
                  effectiveTheme={theme}
                  effectiveMotion={motion}
                  storageSummary={storageSummary}
                  storageMessage={storageMessage}
                  storageError={storageError}
                  cleanupDialogOpen={cleanupDialogOpen}
                  busy={busy}
                  colors={colors}
                  surface={surface}
                  controlRadius={controlRadius}
                  onUpdateAppearance={update}
                  onUpdateReaderPreferences={updateReaderPreferences}
                  onReaderPreferencesLoaded={setReaderPreferences}
                  onAiSettingsSaved={setAiSettings}
                  onRefreshStorage={async () => {
                    if (repo) await refreshAux(repo);
                  }}
                  onSetCleanupDialogOpen={setCleanupDialogOpen}
                  onConfirmCleanup={handleCleanupOrphans}
                  readScrollY={() => workspaceScrollY.current}
                  restoreScrollY={restoreWorkspaceScroll}
                />
              )}
            </View>
          </ScrollView>
              </View>
              {assistantDocked && active && repo && (
                <AssistantPanel
                  key={`docked-${active.id}`}
                  open={assistantOpen}
                  surface="docked"
                  project={active}
                  repo={repo}
                  colors={colors}
                  appearanceStyle={style}
                  motion={motion}
                  theme={theme}
                  windowWidth={width}
                  windowHeight={height}
                  returnFocusRef={assistantReturnRef}
                  input={assistantDrafts[active.id] ?? ''}
                  updateInput={(update) => changeAssistantInput(active.id, update)}
                  close={() => setAssistantOpen(false)}
                  onChanged={() => setRefreshToken((current) => current + 1)}
                />
              )}
            </View>
            {isBottom && (
              <NativeNavigation
                page={page}
                onNavigate={navigate}
                appearanceStyle={style}
                motion={motion}
                colors={colors}
                width={width}
                platform={platform}
              />
            )}
          </View>
        </View>
        </View>
      </Insets>
      {activeReader}
      {page === '项目' && active && repo && !assistantDocked && (
        <AssistantPanel
          key={`modal-${active.id}-${assistantViewport.surface}`}
          open={assistantOpen}
          surface={assistantViewport.surface}
          project={active}
          repo={repo}
          colors={colors}
          appearanceStyle={style}
          motion={motion}
          theme={theme}
          windowWidth={width}
          windowHeight={height}
          returnFocusRef={assistantReturnRef}
          input={assistantDrafts[active.id] ?? ''}
          updateInput={(update) => changeAssistantInput(active.id, update)}
          close={() => setAssistantOpen(false)}
          onChanged={() => setRefreshToken((current) => current + 1)}
        />
      )}
      <Toast
        toast={toast}
        appearanceStyle={style}
        motion={motion}
        theme={theme}
        colors={colors}
        bottom={isBottom ? 80 : 24}
      />
    </View>
  );
}
