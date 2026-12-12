import { Modal, Pressable, Text, View } from 'react-native';
import {
  appearanceKeys,
  appearanceOptions,
  type Appearance,
} from '@zhiyu/appearance';
import {
  formatStorageBytes,
  ORPHAN_CATEGORY_LABELS,
  type ProjectRepository,
  type StorageSummary,
} from '@zhiyu/storage';
import { nativeStyles as styles, type ThemeColors } from './theme';

interface SettingsSectionProps {
  appearance: Appearance;
  saveError: boolean;
  repo: ProjectRepository | null;
  storageSummary: StorageSummary | null;
  storageMessage: string;
  storageError: string;
  cleanupDialogOpen: boolean;
  busy: boolean;
  duration: number;
  colors: ThemeColors;
  surface: { backgroundColor: string; borderColor: string; borderRadius: number };
  controlRadius: { borderRadius: number };
  onUpdateAppearance: (key: keyof Appearance, value: string) => void;
  onRefreshStorage: () => void;
  onSetCleanupDialogOpen: (open: boolean) => void;
  onConfirmCleanup: () => void;
}

export function SettingsSection({
  appearance,
  saveError,
  repo,
  storageSummary,
  storageMessage,
  storageError,
  cleanupDialogOpen,
  busy,
  duration,
  colors,
  surface,
  controlRadius,
  onUpdateAppearance,
  onRefreshStorage,
  onSetCleanupDialogOpen,
  onConfirmCleanup,
}: SettingsSectionProps) {
  const ink = { color: colors.ink };
  const muted = { color: colors.muted };
  const orphanItems = storageSummary
    ? ORPHAN_CATEGORY_LABELS.filter(([key]) => storageSummary.orphans.counts[key] > 0)
    : [];

  return (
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
                    onPress={() => onUpdateAppearance(key, value)}
                    onAccessibilityTap={() => onUpdateAppearance(key, value)}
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
              onPress={onRefreshStorage}
              onAccessibilityTap={onRefreshStorage}
              style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
            >
              <Text style={[styles.controlText, ink]}>刷新统计</Text>
            </Pressable>
          </View>

          {Boolean(storageMessage) && (
            <View style={[styles.banner, controlRadius, { backgroundColor: colors.selected, borderColor: colors.line }]}>
              <Text accessibilityLiveRegion="polite" style={{ color: colors.accent }}>{storageMessage}</Text>
            </View>
          )}
          {Boolean(storageError) && (
            <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>{storageError}</Text>
          )}

          {!storageSummary ? (
            <Text style={muted}>正在统计存储用量…</Text>
          ) : (
            <>
              <View style={styles.field}>
                <Text style={muted}>已用空间：{formatStorageBytes(storageSummary.usageBytes)}</Text>
                <Text style={muted}>数据库：{formatStorageBytes(storageSummary.databaseBytes)}</Text>
                <Text style={muted}>
                  资料与封面：{storageSummary.files.sources.count} 份资料 · {storageSummary.files.covers.count} 张封面 ·{' '}
                  {formatStorageBytes(storageSummary.files.sources.bytes + storageSummary.files.covers.bytes)}
                </Text>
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
                    onPress={() => onSetCleanupDialogOpen(true)}
                    onAccessibilityTap={() => onSetCleanupDialogOpen(true)}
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

      <Modal
        visible={cleanupDialogOpen}
        transparent
        animationType={duration ? 'fade' : 'none'}
        onRequestClose={() => { if (!busy) onSetCleanupDialogOpen(false); }}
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
                onPress={() => onSetCleanupDialogOpen(false)}
                onAccessibilityTap={() => onSetCleanupDialogOpen(false)}
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
              >
                <Text style={[styles.controlText, ink]}>取消</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清理"
                disabled={busy}
                onPress={onConfirmCleanup}
                onAccessibilityTap={onConfirmCleanup}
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
