import { Modal, Pressable, Text, View } from 'react-native';
import {
  appearanceKeys,
  appearanceOptions,
  type Appearance,
} from '@zhiyu/appearance';
import {
  formatStorageBytes,
  normalizeReaderStore,
  ORPHAN_CATEGORY_LABELS,
  READER_FONTS,
  READER_FONT_SIZE,
  READER_LAYOUTS,
  READER_PAGE_ANIMATIONS,
  READER_THEMES,
  resolveReaderPageAnimation,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type StorageSummary,
} from '@zhiyu/storage';
import { nativeStyles as styles, type ThemeColors } from './theme';

const READER_THEME_DISPLAY: Record<string, string> = {
  auto: '跟随外观',
  light: '纸白',
  sepia: '米黄',
  green: '护眼',
  dark: '夜间',
};

interface SettingsSectionProps {
  appearance: Appearance;
  saveError: boolean;
  repo: ProjectRepository | null;
  readerPreferences: ReaderPreferencesStore | null;
  reducedMotion: boolean;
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
  onUpdateReaderPreferences: (patch: ReaderPrefPatch) => void;
  onRefreshStorage: () => void;
  onSetCleanupDialogOpen: (open: boolean) => void;
  onConfirmCleanup: () => void;
}

export function SettingsSection({
  appearance,
  saveError,
  repo,
  readerPreferences,
  reducedMotion,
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
  onUpdateReaderPreferences,
  onRefreshStorage,
  onSetCleanupDialogOpen,
  onConfirmCleanup,
}: SettingsSectionProps) {
  const ink = { color: colors.ink };
  const muted = { color: colors.muted };
  const store = readerPreferences ?? normalizeReaderStore(null);
  const prefs = store.global;
  const pdf = store.pdf;
  const effectiveAnim = resolveReaderPageAnimation(prefs, { reducedMotion });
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
            <Text accessibilityRole="header" style={[styles.heading, ink]}>阅读偏好</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="恢复默认偏好"
              onPress={() => onUpdateReaderPreferences({ scope: 'resetGlobalDefaults' })}
              onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'resetGlobalDefaults' })}
              style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
            >
              <Text style={[styles.controlText, ink]}>恢复默认偏好</Text>
            </Pressable>
          </View>

          <View style={styles.field}>
            <Text style={muted}>默认字体</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="默认字体" style={styles.choices}>
              {READER_FONTS.map((font) => {
                const checked = prefs.fontFamily === font.id;
                return (
                  <Pressable
                    key={font.id}
                    accessibilityRole="radio"
                    accessibilityLabel={font.label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontFamily: font.id } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontFamily: font.id } })}
                    style={[
                      styles.control,
                      styles.option,
                      controlRadius,
                      { borderColor: checked ? colors.accent : colors.line },
                      checked && { backgroundColor: colors.selected },
                    ]}
                  >
                    <Text style={[styles.controlText, checked ? { color: colors.accent } : ink]}>{font.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.field}>
            <Text style={muted}>默认字号：{prefs.fontSize} px</Text>
            <View style={styles.choices}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="缩小默认字号"
                disabled={prefs.fontSize <= READER_FONT_SIZE.min}
                onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontSize: prefs.fontSize - 1 } })}
                onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontSize: prefs.fontSize - 1 } })}
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
              >
                <Text style={[styles.controlText, ink]}>A−</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="增大默认字号"
                disabled={prefs.fontSize >= READER_FONT_SIZE.max}
                onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontSize: prefs.fontSize + 1 } })}
                onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontSize: prefs.fontSize + 1 } })}
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.line }]}
              >
                <Text style={[styles.controlText, ink]}>A＋</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.field}>
            <Text style={muted}>默认背景主题</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="默认背景主题" style={styles.choices}>
              {READER_THEMES.map(([value]) => {
                const label = READER_THEME_DISPLAY[value] ?? value;
                const checked = prefs.theme === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={`阅读主题 ${label}`}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { theme: value } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { theme: value } })}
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

          <View style={styles.field}>
            <Text style={muted}>默认电子书布局</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="默认电子书布局" style={styles.choices}>
              {READER_LAYOUTS.map(([value, label]) => {
                const checked = prefs.layout === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { layout: value } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { layout: value } })}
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

          <View style={styles.field}>
            <Text style={muted}>翻页动画</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="翻页动画" style={styles.choices}>
              {READER_PAGE_ANIMATIONS.map(([value, label]) => {
                const checked = prefs.pageAnimation === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { pageAnimation: value } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { pageAnimation: value } })}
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
            <Text style={muted}>
              {reducedMotion
                ? '已开启全局减弱动效，翻页动画自动降级为无动画。'
                : `当前生效：${effectiveAnim === 'slide' ? '平滑滑动' : '无动画'}`}
            </Text>
          </View>

          <View style={styles.field}>
            <Text style={muted}>PDF 默认模式与适配</Text>
            <View style={styles.choices}>
              {([['continuous', '连续滚动'], ['single', '单页']] as const).map(([value, label]) => {
                const checked = pdf.mode === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'pdf', pdfSettings: { mode: value } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'pdf', pdfSettings: { mode: value } })}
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
              {([['width', '适宽'], ['page', '适页']] as const).map(([value, label]) => {
                const checked = pdf.fit === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'pdf', pdfSettings: { fit: value } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'pdf', pdfSettings: { fit: value } })}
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
        </View>
      )}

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
