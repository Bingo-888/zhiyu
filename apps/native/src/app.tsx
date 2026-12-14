import { cloneElement, isValidElement, useCallback, useEffect, useMemo, useState, type ReactElement } from 'react';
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
import { navigationLayout, type NavigationPlatform } from '@zhiyu/design';
import {
  applyReaderPrefPatch,
  validateProjectTitle,
  type AiSettings,
  type Project,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type StorageSummary,
} from '@zhiyu/storage';
import NativeAppearance from '../specs/NativeZhiyuAppearance';
import NativeZhiyuReader from '../specs/NativeZhiyuReader';
import { Insets } from './insets';
import { AssistantPanel } from './assistant-panel';
import { Center } from './workspace';
import { ProjectsSection, type ProjectDialogState } from './projects-section';
import { SettingsSection } from './settings-section';
import { getNativeStorage } from './storage';
import { useSystemTheme } from './system-theme';
import { FeedbackPressable } from './feedback';
import { NativeBrand, NativeNavigation } from './navigation';
import { nativeDesign, nativeStyles as styles, palettes } from './theme';
import type { NativeReaderAppearance } from './reader-bridge';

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
  const [reader, showReader] = useState<React.ReactElement>();
  const [projects, setProjects] = useState<Project[]>([]);
  const [aiSettings, setAiSettings] = useState<AiSettings | null>(null);
  const [readerPreferences, setReaderPreferences] = useState<ReaderPreferencesStore | null>(null);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [projectMessage, setProjectMessage] = useState('');
  const [storageMessage, setStorageMessage] = useState('');
  const [storageError, setStorageError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ProjectDialogState>({ kind: 'closed' });
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantDrafts, setAssistantDrafts] = useState<Record<string, string>>({});
  const [refreshToken, setRefreshToken] = useState(0);

  const systemTheme = useSystemTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const assistantSidebar = width >= 900;
  const platform: NavigationPlatform = Platform.OS === 'android' ? 'android' : Platform.OS === 'windows' ? 'windows' : 'web';
  const navLayout = navigationLayout(platform, width);
  const resolved = resolveAppearance(appearance, { colorScheme: systemTheme, reducedMotion: systemReduced });
  const style = resolved.style;
  const theme = resolved.theme;
  const motion = resolved.motion;
  const reducedMotion = resolved.reducedMotion;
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

  const refreshData = useCallback(async (targetRepo: ProjectRepository) => {
    const [nextProjects, nextSummary, nextPrefs, nextAi] = await Promise.all([
      targetRepo.listProjects(),
      targetRepo.getStorageSummary(),
      targetRepo.getReaderPreferences(),
      targetRepo.getAiSettings(),
    ]);
    setProjects(nextProjects);
    setStorageSummary(nextSummary);
    setReaderPreferences(nextPrefs);
    setAiSettings(nextAi);
    setStorageError('');
  }, []);

  useEffect(() => {
    let active = true;
    getNativeStorage()
      .then(async (handle) => {
        if (!active) return;
        if (!handle.available) {
          setStorageUnavailableReason(handle.reason);
          setStorageReady(true);
          return;
        }
        setRepo(handle.repo);
        await refreshData(handle.repo);
        if (active) setStorageReady(true);
      })
      .catch((error) => {
        if (!active) return;
        setStorageError(error instanceof Error ? error.message : '无法打开本地数据库');
        setStorageReady(true);
      });
    return () => {
      active = false;
    };
  }, [refreshData]);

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
    if (!repo) return;
    try {
      const saved = await applyReaderPrefPatch(repo, patch);
      setReaderPreferences(saved);
      setStorageError('');
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : '保存阅读偏好失败');
    }
  }

  function openCreateDialog() {
    setProjectMessage('');
    setDialog({ kind: 'create', title: '', error: '' });
  }

  function openRenameDialog(project: Project) {
    setProjectMessage('');
    setDialog({ kind: 'rename', project, title: project.title, error: '' });
  }

  async function openDeleteDialog(project: Project) {
    if (!repo) return;
    setProjectMessage('');
    try {
      const summary = await repo.getProjectDeletionSummary(project.id);
      setDialog({ kind: 'delete', summary, acknowledged: false, error: '' });
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : '无法读取项目关联数据');
    }
  }

  async function submitDialog() {
    if (!repo || dialog.kind === 'closed' || busy) return;

    if (dialog.kind === 'create' || dialog.kind === 'rename') {
      const checked = validateProjectTitle(dialog.title);
      if (!checked.ok) {
        setDialog({ ...dialog, error: checked.error });
        return;
      }
      setBusy(true);
      try {
        if (dialog.kind === 'create') {
          await repo.createProject({ title: checked.title });
          setProjectMessage('已创建项目');
        } else {
          await repo.renameProject(dialog.project.id, checked.title);
          setProjectMessage('已重命名项目');
        }
        await refreshData(repo);
        setDialog({ kind: 'closed' });
      } catch (error) {
        setDialog({ ...dialog, error: error instanceof Error ? error.message : '保存项目失败' });
      } finally {
        setBusy(false);
      }
      return;
    }

    if (dialog.kind === 'delete') {
      if (!dialog.acknowledged) {
        setDialog({ ...dialog, error: '请先勾选「我已知晓，删除后无法恢复」' });
        return;
      }
      setBusy(true);
      try {
        await repo.deleteProject(dialog.summary.project.id);
        await refreshData(repo);
        setProjectMessage('已删除项目');
        setDialog({ kind: 'closed' });
      } catch (error) {
        setDialog({ ...dialog, error: error instanceof Error ? error.message : '删除项目失败' });
      } finally {
        setBusy(false);
      }
    }
  }

  async function handleCleanupOrphans() {
    if (!repo || busy) return;
    setBusy(true);
    try {
      const result = await repo.cleanupOrphans();
      await refreshData(repo);
      setCleanupDialogOpen(false);
      setStorageMessage(`已清理 ${result.orphans.total} 项残留数据`);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : '清理残留数据失败');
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
          <ScrollView style={styles.fill} contentContainerStyle={[styles.page, wide && styles.widePage]}>
            <View style={[
              styles.content,
              page === '项目' && active && assistantOpen && assistantSidebar && { maxWidth: 1240 },
            ]}>
              <View style={styles.pageHeader}>
                <Text accessibilityRole="header" style={[styles.title, ink]}>{page}</Text>
                {page === '项目' && !active && repo && (
                  <FeedbackPressable
                    feedbackStyle={style}
                    motion={motion}
                    rippleColor={colors.ripple}
                    accessibilityRole="button"
                    accessibilityLabel="新建项目"
                    onPress={openCreateDialog}
                    onAccessibilityTap={openCreateDialog}
                    style={[styles.control, controlRadius, { minHeight: tokens.density.controlHeight, backgroundColor: colors.accent }]}
                    contentStyle={{ alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Text style={[styles.controlText, { color: colors.onAccent, fontWeight: '600' }]}>新建项目</Text>
                  </FeedbackPressable>
                )}
              </View>

              {page === '项目' && !active && Boolean(projectMessage) && (
                <View style={[styles.banner, controlRadius, { backgroundColor: colors.selected, borderColor: colors.line }]}>
                  <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>{projectMessage}</Text>
                </View>
              )}

              {page === '项目' && Boolean(storageError) && (
                <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{storageError}</Text>
              )}

              {page === '项目' ? (
                active && repo ? (
                  <View style={assistantOpen && assistantSidebar ? styles.assistantLayout : undefined}>
                    <View style={styles.assistantMain}>
                       <Center
                         key={active.id}
                        project={active}
                        repo={repo}
                        colors={colors}
                        appearance={readerAppearance}
                        readerPreferences={readerPreferences}
                        onPreferencesSynced={setReaderPreferences}
                        showReader={showReader}
                        back={() => { setAssistantOpen(false); open(undefined); void refreshData(repo); }}
                        assistantOpen={assistantOpen}
                         onToggleAssistant={() => setAssistantOpen((current) => !current)}
                         onAssistantExcerpt={(projectId, draft) => void openAssistantExcerpt(projectId, draft)}
                         onProjectChanged={(saved) => {
                           open((current) => current?.id === saved.id ? saved : current);
                           setProjects((current) => current.map((project) => project.id === saved.id ? saved : project));
                         }}
                        refreshToken={refreshToken}
                      />
                    </View>
                    {assistantOpen && assistantSidebar && (
                       <AssistantPanel
                         key={active.id}
                        project={active}
                        repo={repo}
                        colors={colors}
                         variant="sidebar"
                         input={assistantDrafts[active.id] ?? ''}
                         updateInput={(update) => changeAssistantInput(active.id, update)}
                        close={() => setAssistantOpen(false)}
                        onChanged={() => setRefreshToken((current) => current + 1)}
                      />
                    )}
                  </View>
                ) : <ProjectsSection onOpen={open}
                  ready={storageReady}
                  repo={repo}
                  unavailableReason={storageUnavailableReason}
                  projects={projects}
                  dialog={dialog}
                  busy={busy}
                  duration={duration}
                  theme={theme}
                  colors={colors}
                  surface={surface}
                  controlRadius={controlRadius}
                  onRename={openRenameDialog}
                  onDelete={(project) => void openDeleteDialog(project)}
                  onDialogChange={setDialog}
                  onSubmitDialog={() => void submitDialog()}
                />
              ) : (
                <SettingsSection
                  appearance={appearance}
                  saveError={saveError}
                  repo={repo}
                  aiSettings={aiSettings}
                  readerPreferences={readerPreferences}
                  reducedMotion={reducedMotion}
                  effectiveTheme={theme}
                  effectiveMotion={motion}
                  storageSummary={storageSummary}
                  storageMessage={storageMessage}
                  storageError={storageError}
                  cleanupDialogOpen={cleanupDialogOpen}
                  busy={busy}
                  duration={duration}
                  colors={colors}
                  surface={surface}
                  controlRadius={controlRadius}
                  onUpdateAppearance={update}
                  onUpdateReaderPreferences={(patch) => void updateReaderPreferences(patch)}
                  onAiSettingsSaved={setAiSettings}
                  onRefreshStorage={() => {
                    if (repo) void refreshData(repo);
                  }}
                  onSetCleanupDialogOpen={setCleanupDialogOpen}
                  onConfirmCleanup={() => void handleCleanupOrphans()}
                />
              )}
            </View>
          </ScrollView>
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
      </Insets>
      {activeReader}
      {page === '项目' && active && repo && assistantOpen && !assistantSidebar && (
         <AssistantPanel
           key={active.id}
          project={active}
          repo={repo}
          colors={colors}
           variant="modal"
           input={assistantDrafts[active.id] ?? ''}
           updateInput={(update) => changeAssistantInput(active.id, update)}
          close={() => setAssistantOpen(false)}
          onChanged={() => setRefreshToken((current) => current + 1)}
        />
      )}
    </View>
  );
}
