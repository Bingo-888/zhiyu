import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  appearanceValue,
  defaultAppearance,
  readAppearance,
  type Appearance,
} from '@zhiyu/appearance';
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
import { nativeStyles as styles, palettes } from './theme';

const defaults = defaultAppearance(Platform.OS === 'android' ? 'md3' : 'winui');
const pages = ['项目', '设置'] as const;

export function App() {
  const [appearance, setAppearance] = useState(() => readAppearance(NativeAppearance.getAppearance(), defaults));
  const [page, setPage] = useState<(typeof pages)[number]>('项目');
  const [systemReduced, setSystemReduced] = useState(true);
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

  const opacity = useRef(new Animated.Value(1)).current;
  const systemTheme = useSystemTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
  const assistantSidebar = width >= 900;
  const theme = appearance.theme === 'system' ? systemTheme : appearance.theme;
  const colors = palettes[appearance.style][theme];
  const md3 = appearance.style === 'md3';
  const duration = appearance.motion === 'reduced' || systemReduced ? 0 : 140;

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

  useEffect(() => {
    if (!duration) opacity.setValue(1);
  }, [duration, opacity]);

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
    if (duration) {
      opacity.setValue(0.65);
      Animated.timing(opacity, { toValue: 1, duration, useNativeDriver: true }).start();
    }
  }

  function update(key: keyof Appearance, value: string) {
    if (!appearanceValue(key, value)) return;
    const next: Appearance = { ...appearance, [key]: value };
    setAppearance(next);
    setSaveError(!NativeAppearance.setAppearance(JSON.stringify(next)));
    if (Platform.OS === 'windows' && NativeZhiyuReader && reader) {
      const nextTheme = next.theme === 'system' ? systemTheme : next.theme;
      const nextReduced = next.motion === 'reduced' || systemReduced;
      NativeZhiyuReader.postMessage(JSON.stringify({
        type: 'appearance',
        appearance: { style: next.style, theme: nextTheme, reducedMotion: nextReduced },
      }));
    }
  }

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

  const surface = { backgroundColor: colors.surface, borderColor: colors.line, borderRadius: md3 ? 24 : 8 };
  const controlRadius = { borderRadius: md3 ? 24 : 6 };
  const ink = { color: colors.ink };

  const navigation = (
    <View style={[
      styles.navigation,
      wide ? styles.rail : styles.bar,
      { backgroundColor: colors.nav, borderColor: colors.line },
    ]}>
      {wide && <Text style={[styles.brand, ink]}>知屿</Text>}
      {pages.map((name) => (
        <Pressable
          key={name}
          accessibilityRole="tab"
          accessibilityLabel={name}
          accessibilityState={{ selected: name === page }}
          onPress={() => navigate(name)}
          onAccessibilityTap={() => navigate(name)}
          style={[styles.control, controlRadius, !wide && styles.barItem, name === page && { backgroundColor: colors.selected }]}
        >
          <Text style={[styles.controlText, name === page ? { color: colors.accent, fontWeight: '600' } : ink]}>{name}</Text>
        </Pressable>
      ))}
    </View>
  );

  return (
    <View style={[styles.fill, { backgroundColor: colors.canvas }]}>
      {Platform.OS === 'android' && <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />}
      <Insets>
        <View style={[styles.fill, wide && styles.horizontal]}>
          {wide && navigation}
          <ScrollView style={styles.fill} contentContainerStyle={[styles.page, wide && styles.widePage]}>
            <Animated.View style={[
              styles.content,
              { opacity },
              page === '项目' && active && assistantOpen && assistantSidebar && { maxWidth: 1240 },
            ]}>
              <View style={styles.pageHeader}>
                <Text accessibilityRole="header" style={[styles.title, ink]}>{page}</Text>
                {page === '项目' && !active && repo && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="新建项目"
                    onPress={openCreateDialog}
                    onAccessibilityTap={openCreateDialog}
                    style={[styles.control, controlRadius, { backgroundColor: colors.accent }]}
                  >
                    <Text style={[styles.controlText, { color: theme === 'dark' ? '#101510' : '#ffffff', fontWeight: '600' }]}>新建项目</Text>
                  </Pressable>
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
                        appearance={{
                          style: appearance.style,
                          theme,
                          reducedMotion: appearance.motion === 'reduced' || systemReduced,
                        }}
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
                  reducedMotion={appearance.motion === 'reduced' || systemReduced}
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
            </Animated.View>
          </ScrollView>
          {!wide && navigation}
        </View>
      </Insets>
      {reader}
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
