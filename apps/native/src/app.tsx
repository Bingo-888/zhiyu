import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  appearanceKeys,
  appearanceOptions,
  appearanceValue,
  defaultAppearance,
  readAppearance,
  type Appearance,
} from '@zhiyu/appearance';
import {
  formatStorageBytes,
  MAX_PROJECT_TITLE_LENGTH,
  validateProjectTitle,
  type Project,
  type ProjectDeletionSummary,
  type ProjectRepository,
  type StorageOrphans,
  type StorageSummary,
} from '@zhiyu/storage';
import NativeAppearance from '../specs/NativeZhiyuAppearance';
import { Insets } from './insets';
import { getNativeStorage } from './storage';
import { useSystemTheme } from './system-theme';

const defaults = defaultAppearance(Platform.OS === 'android' ? 'md3' : 'winui');
const pages = ['项目', '设置'] as const;

const PERMISSION_LABELS: Record<Project['permissionMode'], string> = {
  confirm: '逐次确认',
  review: '自动审核',
  trust: '完全信任',
};

const ORPHAN_LABELS: ReadonlyArray<readonly [keyof StorageOrphans['counts'], string]> = [
  ['sources', '资料'],
  ['chapters', '章节'],
  ['taskPoints', '任务点'],
  ['decks', '牌组'],
  ['cards', '卡片'],
  ['quizzes', '测验'],
  ['quizQuestions', '题目'],
  ['quizSubmissions', '作答记录'],
  ['conversations', '对话'],
  ['messages', '消息'],
  ['annotations', '标注'],
  ['files', '文件'],
];

const palettes = {
  md3: {
    light: {
      canvas: '#f5fbf5',
      nav: '#e9f1e8',
      surface: '#ffffff',
      ink: '#1b271e',
      muted: '#47584b',
      line: '#d6e2d7',
      selected: '#c8ead0',
      accent: '#285e39',
      danger: '#ba1a1a',
      dangerBg: '#ffdad6',
    },
    dark: {
      canvas: '#101510',
      nav: '#1e2920',
      surface: '#1c231d',
      ink: '#e0eadf',
      muted: '#b7cbbb',
      line: '#405044',
      selected: '#284a32',
      accent: '#9ad5aa',
      danger: '#ffb4ab',
      dangerBg: '#690005',
    },
  },
  winui: {
    light: {
      canvas: '#f3f3f3',
      nav: '#ededed',
      surface: '#ffffff',
      ink: '#202020',
      muted: '#575757',
      line: '#dddddd',
      selected: '#e3effb',
      accent: '#005fb8',
      danger: '#c42b1c',
      dangerBg: '#fde7e9',
    },
    dark: {
      canvas: '#202020',
      nav: '#292929',
      surface: '#2d2d2d',
      ink: '#fafafa',
      muted: '#c9c9c9',
      line: '#494949',
      selected: '#203e4c',
      accent: '#60cdff',
      danger: '#ff8f85',
      dangerBg: '#4a1e1c',
    },
  },
};

type ProjectDialogState =
  | { kind: 'closed' }
  | { kind: 'create'; title: string; error: string }
  | { kind: 'rename'; project: Project; title: string; error: string }
  | { kind: 'delete'; summary: ProjectDeletionSummary; acknowledged: boolean; error: string };

function formatDeletionLines(summary: ProjectDeletionSummary): string[] {
  const { counts } = summary;
  return [
    counts.sources ? `资料 ${counts.sources} 份（含本地文件与封面）` : '',
    counts.chapters || counts.taskPoints ? `章节 ${counts.chapters} 个 · 任务点 ${counts.taskPoints} 个` : '',
    counts.decks || counts.cards ? `牌组 ${counts.decks} 个 · 卡片 ${counts.cards} 张` : '',
    counts.quizzes || counts.questions || counts.attempts
      ? `测验 ${counts.quizzes} 个 · 题目 ${counts.questions} 道 · 作答 ${counts.attempts} 次`
      : '',
    counts.conversations || counts.messages ? `对话 ${counts.conversations} 条 · 消息 ${counts.messages} 条` : '',
    counts.annotations ? `标注 ${counts.annotations} 条` : '',
  ].filter(Boolean);
}

export function App() {
  const [appearance, setAppearance] = useState(() => readAppearance(NativeAppearance.getAppearance(), defaults));
  const [page, setPage] = useState<(typeof pages)[number]>('项目');
  const [systemReduced, setSystemReduced] = useState(true);
  const [saveError, setSaveError] = useState(false);

  const [repo, setRepo] = useState<ProjectRepository | null>(null);
  const [storageReady, setStorageReady] = useState(false);
  const [storageUnavailableReason, setStorageUnavailableReason] = useState('');
  const [projects, setProjects] = useState<Project[]>([]);
  const [storageSummary, setStorageSummary] = useState<StorageSummary | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [storageError, setStorageError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<ProjectDialogState>({ kind: 'closed' });
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);

  const opacity = useRef(new Animated.Value(1)).current;
  const systemTheme = useSystemTheme();
  const { width } = useWindowDimensions();
  const wide = width >= 600;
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
    const [nextProjects, nextSummary] = await Promise.all([
      targetRepo.listProjects(),
      targetRepo.getStorageSummary(),
    ]);
    setProjects(nextProjects);
    setStorageSummary(nextSummary);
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

  function navigate(next: typeof page) {
    if (next === page) return;
    setPage(next);
    if (next === '设置' && repo) {
      void repo.getStorageSummary().then(setStorageSummary).catch(() => {});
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
  }

  function openCreateDialog() {
    setStatusMessage('');
    setDialog({ kind: 'create', title: '', error: '' });
  }

  function openRenameDialog(project: Project) {
    setStatusMessage('');
    setDialog({ kind: 'rename', project, title: project.title, error: '' });
  }

  async function openDeleteDialog(project: Project) {
    if (!repo) return;
    setStatusMessage('');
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
          setStatusMessage('已创建项目');
        } else {
          await repo.renameProject(dialog.project.id, checked.title);
          setStatusMessage('已重命名项目');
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
        setStatusMessage('已删除项目');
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
      setStatusMessage(`已清理 ${result.orphans.total} 项残留数据`);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : '清理残留数据失败');
    } finally {
      setBusy(false);
    }
  }

  const surface = { backgroundColor: colors.surface, borderColor: colors.line, borderRadius: md3 ? 24 : 8 };
  const controlRadius = { borderRadius: md3 ? 24 : 6 };
  const ink = { color: colors.ink };
  const muted = { color: colors.muted };
  const deletionLines = dialog.kind === 'delete' ? formatDeletionLines(dialog.summary) : [];
  const orphanItems = storageSummary
    ? ORPHAN_LABELS.filter(([key]) => storageSummary.orphans.counts[key] > 0)
    : [];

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
            <Animated.View style={[styles.content, { opacity }]}>
              <View style={styles.pageHeader}>
                <Text accessibilityRole="header" style={[styles.title, ink]}>{page}</Text>
                {page === '项目' && repo && (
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

              {Boolean(statusMessage) && (
                <View style={[styles.banner, controlRadius, { backgroundColor: colors.selected, borderColor: colors.line }]}>
                  <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>{statusMessage}</Text>
                </View>
              )}

              {Boolean(storageError) && (
                <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{storageError}</Text>
              )}

              {page === '项目' ? (
                !storageReady ? (
                  <View style={[styles.surface, styles.empty, surface]}>
                    <Text style={muted}>正在打开本地数据库…</Text>
                  </View>
                ) : !repo ? (
                  <View style={[styles.surface, styles.empty, surface]}>
                    <Text style={muted}>暂无项目</Text>
                    {Boolean(storageUnavailableReason) && <Text style={[muted, styles.hint]}>{storageUnavailableReason}</Text>}
                  </View>
                ) : projects.length === 0 ? (
                  <View style={[styles.surface, styles.empty, surface]}>
                    <Text style={muted}>暂无项目</Text>
                  </View>
                ) : (
                  <View style={styles.list}>
                    {projects.map((project) => (
                      <View key={project.id} style={[styles.surface, styles.projectCard, surface]}>
                        <View style={styles.projectInfo}>
                          <Text accessibilityRole="header" style={[styles.heading, ink]}>{project.title}</Text>
                          <Text style={muted}>AI 权限模式：{PERMISSION_LABELS[project.permissionMode]}</Text>
                        </View>
                        <View style={styles.choices}>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`重命名 ${project.title}`}
                            onPress={() => openRenameDialog(project)}
                            onAccessibilityTap={() => openRenameDialog(project)}
                            style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
                          >
                            <Text style={[styles.controlText, ink]}>重命名</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`删除 ${project.title}`}
                            onPress={() => void openDeleteDialog(project)}
                            onAccessibilityTap={() => void openDeleteDialog(project)}
                            style={[styles.control, styles.option, controlRadius, { borderColor: colors.danger }]}
                          >
                            <Text style={[styles.controlText, { color: colors.danger }]}>删除</Text>
                          </Pressable>
                        </View>
                      </View>
                    ))}
                  </View>
                )
              ) : (
                <View style={styles.list}>
                  <View style={[styles.surface, styles.settings, surface]}>
                    <Text accessibilityRole="header" style={[styles.heading, ink]}>外观</Text>
                    {appearanceKeys.map((key) => (
                      <View key={key} style={styles.field}>
                        <Text style={muted}>{appearanceOptions[key].label}</Text>
                        <View accessibilityRole="radiogroup" accessibilityLabel={appearanceOptions[key].label} style={styles.choices}>
                          {Object.entries(appearanceOptions[key].values).map(([value, label]) => {
                            const checked = appearance[key] === value;
                            return (
                              <Pressable
                                key={value}
                                accessibilityRole="radio"
                                accessibilityLabel={label}
                                accessibilityState={{ checked }}
                                onPress={() => update(key, value)}
                                onAccessibilityTap={() => update(key, value)}
                                style={[
                                  styles.control,
                                  styles.option,
                                  controlRadius,
                                  { borderColor: checked ? colors.accent : colors.line },
                                  checked && { backgroundColor: colors.selected },
                                ]}
                              >
                                <Text style={[styles.controlText, checked ? { color: colors.accent } : ink]}>{label}</Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    ))}
                    {saveError && <Text accessibilityLiveRegion="polite" style={muted}>外观设置无法保存，将在本次使用期间生效。</Text>}
                  </View>

                  {repo && (
                    <View style={[styles.surface, styles.settings, surface]}>
                      <View style={styles.pageHeader}>
                        <Text accessibilityRole="header" style={[styles.heading, ink]}>本地存储</Text>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="刷新统计"
                          onPress={() => void refreshData(repo)}
                          onAccessibilityTap={() => void refreshData(repo)}
                          style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
                        >
                          <Text style={[styles.controlText, ink]}>刷新统计</Text>
                        </Pressable>
                      </View>
                      {!storageSummary ? (
                        <Text style={muted}>正在统计存储用量…</Text>
                      ) : (
                        <>
                          <View style={styles.field}>
                            <Text style={muted}>已用空间：{formatStorageBytes(storageSummary.usageBytes)}</Text>
                            <Text style={muted}>数据库：{formatStorageBytes(storageSummary.databaseBytes)}</Text>
                            <Text style={muted}>
                              学习记录：{storageSummary.counts.projects} 个项目 · {storageSummary.counts.chapters} 个章节 · {storageSummary.counts.taskPoints} 个任务点
                            </Text>
                            <Text style={muted}>
                              练习与对话：{storageSummary.counts.cards} 张卡片 · {storageSummary.counts.quizzes} 个测验 · {storageSummary.counts.conversations} 条对话 · {storageSummary.counts.annotations} 条标注
                            </Text>
                          </View>
                          {storageSummary.orphans.total > 0 ? (
                            <View style={[styles.residueBox, controlRadius, { borderColor: colors.danger, backgroundColor: colors.dangerBg }]}>
                              <Text style={{ color: colors.danger, fontWeight: '600' }}>
                                发现 {storageSummary.orphans.total} 项残留数据
                                {storageSummary.orphans.bytes > 0 ? `，清理后可释放约 ${formatStorageBytes(storageSummary.orphans.bytes)}` : ''}。
                              </Text>
                              {orphanItems.map(([key, label]) => (
                                <Text key={key} style={{ color: colors.danger }}>
                                  {label} {storageSummary.orphans.counts[key]} 项
                                </Text>
                              ))}
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="清理残留"
                                onPress={() => setCleanupDialogOpen(true)}
                                onAccessibilityTap={() => setCleanupDialogOpen(true)}
                                style={[styles.control, styles.option, controlRadius, { borderColor: colors.danger, alignSelf: 'flex-start' }]}
                              >
                                <Text style={[styles.controlText, { color: colors.danger, fontWeight: '600' }]}>清理残留</Text>
                              </Pressable>
                            </View>
                          ) : (
                            <Text style={muted}>没有发现已删除项目遗留的数据。</Text>
                          )}
                        </>
                      )}
                    </View>
                  )}
                </View>
              )}
            </Animated.View>
          </ScrollView>
          {!wide && navigation}
        </View>
      </Insets>

      <Modal
        visible={dialog.kind !== 'closed'}
        transparent
        animationType={duration ? 'fade' : 'none'}
        onRequestClose={() => { if (!busy) setDialog({ kind: 'closed' }); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.surface, styles.modalCard, surface]}>
            {dialog.kind !== 'closed' && (
              <>
                <Text accessibilityRole="header" style={[styles.heading, ink]}>
                  {dialog.kind === 'create' ? '新建项目' : dialog.kind === 'rename' ? '重命名项目' : '删除项目'}
                </Text>

                {dialog.kind === 'create' || dialog.kind === 'rename' ? (
                  <View style={styles.field}>
                    <Text style={muted}>项目名称</Text>
                    <TextInput
                      accessibilityLabel="项目名称"
                      placeholder="例如：线性代数、英语精读"
                      placeholderTextColor={colors.muted}
                      maxLength={MAX_PROJECT_TITLE_LENGTH}
                      value={dialog.title}
                      onChangeText={(text) => setDialog({ ...dialog, title: text, error: '' })}
                      style={[styles.input, controlRadius, { borderColor: colors.line, color: colors.ink, backgroundColor: colors.canvas }]}
                    />
                  </View>
                ) : (
                  <View style={styles.field}>
                    <Text style={ink}>
                      确定删除项目「{dialog.summary.project.title}」吗？该项目下的全部数据会一起从本机删除，且无法恢复。
                    </Text>
                    {deletionLines.length > 0 ? (
                      deletionLines.map((line) => (
                        <Text key={line} style={muted}>{line}</Text>
                      ))
                    ) : (
                      <Text style={muted}>该项目暂无关联学习记录。</Text>
                    )}
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityLabel="我已知晓，删除后无法恢复"
                      accessibilityState={{ checked: dialog.acknowledged }}
                      onPress={() => setDialog({ ...dialog, acknowledged: !dialog.acknowledged, error: '' })}
                      onAccessibilityTap={() => setDialog({ ...dialog, acknowledged: !dialog.acknowledged, error: '' })}
                      style={[styles.control, styles.checkRow]}
                    >
                      <View style={[styles.checkboxBox, { borderColor: dialog.acknowledged ? colors.accent : colors.line, backgroundColor: dialog.acknowledged ? colors.accent : 'transparent' }]}>
                        {dialog.acknowledged && <Text style={{ color: theme === 'dark' ? '#101510' : '#ffffff', fontSize: 12, fontWeight: '700' }}>✓</Text>}
                      </View>
                      <Text style={ink}>我已知晓，删除后无法恢复</Text>
                    </Pressable>
                  </View>
                )}

                {Boolean(dialog.error) && <Text style={{ color: colors.danger }}>{dialog.error}</Text>}

                <View style={styles.modalActions}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="取消"
                    disabled={busy}
                    onPress={() => setDialog({ kind: 'closed' })}
                    onAccessibilityTap={() => setDialog({ kind: 'closed' })}
                    style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
                  >
                    <Text style={[styles.controlText, ink]}>取消</Text>
                  </Pressable>
                  {dialog.kind === 'delete' ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="确认删除"
                      accessibilityState={{ disabled: !dialog.acknowledged || busy }}
                      disabled={!dialog.acknowledged || busy}
                      onPress={() => void submitDialog()}
                      onAccessibilityTap={() => void submitDialog()}
                      style={[
                        styles.control,
                        styles.option,
                        controlRadius,
                        { borderColor: colors.danger, opacity: !dialog.acknowledged || busy ? 0.5 : 1 },
                      ]}
                    >
                      <Text style={[styles.controlText, { color: colors.danger, fontWeight: '600' }]}>确认删除</Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={dialog.kind === 'create' ? '创建' : '保存'}
                      disabled={busy}
                      onPress={() => void submitDialog()}
                      onAccessibilityTap={() => void submitDialog()}
                      style={[styles.control, controlRadius, { backgroundColor: colors.accent }]}
                    >
                      <Text style={[styles.controlText, { color: theme === 'dark' ? '#101510' : '#ffffff', fontWeight: '600' }]}>
                        {dialog.kind === 'create' ? '创建' : '保存'}
                      </Text>
                    </Pressable>
                  )}
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      <Modal
        visible={cleanupDialogOpen}
        transparent
        animationType={duration ? 'fade' : 'none'}
        onRequestClose={() => { if (!busy) setCleanupDialogOpen(false); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.surface, styles.modalCard, surface]}>
            <Text accessibilityRole="header" style={[styles.heading, ink]}>清理存储残留</Text>
            <Text style={ink}>将删除以下不属于任何现存项目的数据：</Text>
            {orphanItems.map(([key, label]) => (
              <Text key={key} style={muted}>{label} {storageSummary?.orphans.counts[key]} 项</Text>
            ))}
            <View style={styles.modalActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="取消"
                disabled={busy}
                onPress={() => setCleanupDialogOpen(false)}
                onAccessibilityTap={() => setCleanupDialogOpen(false)}
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
              >
                <Text style={[styles.controlText, ink]}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清理"
                disabled={busy}
                onPress={() => void handleCleanupOrphans()}
                onAccessibilityTap={() => void handleCleanupOrphans()}
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.danger }]}
              >
                <Text style={[styles.controlText, { color: colors.danger, fontWeight: '600' }]}>清理</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  horizontal: { flexDirection: 'row' },
  navigation: { padding: 12, gap: 4 },
  rail: { width: 184, borderRightWidth: StyleSheet.hairlineWidth },
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  barItem: { flex: 1, alignItems: 'center' },
  brand: { fontSize: 18, fontWeight: '600', margin: 12, marginBottom: 24 },
  page: { padding: 20 },
  widePage: { padding: 44 },
  content: { width: '100%', maxWidth: 800, alignSelf: 'center', gap: 24 },
  pageHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 },
  title: { fontSize: 32, fontWeight: '600' },
  heading: { fontSize: 20, fontWeight: '600' },
  surface: { borderWidth: StyleSheet.hairlineWidth, padding: 20 },
  empty: { minHeight: 200, alignItems: 'center', justifyContent: 'center', gap: 8 },
  hint: { fontSize: 13, textAlign: 'center' },
  banner: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, paddingVertical: 10 },
  list: { gap: 16 },
  projectCard: { gap: 16 },
  projectInfo: { gap: 6 },
  settings: { gap: 24 },
  field: { gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  control: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  controlText: { fontSize: 15 },
  option: { borderWidth: 1 },
  residueBox: { borderWidth: 1, padding: 16, gap: 8 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 },
  modalCard: { width: '100%', maxWidth: 460, alignSelf: 'center', gap: 16 },
  input: { minHeight: 44, borderWidth: 1, paddingHorizontal: 12, fontSize: 15 },
  checkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', paddingHorizontal: 0, gap: 10 },
  checkboxBox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
