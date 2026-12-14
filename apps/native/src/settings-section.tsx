import { useState } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import {
  appearanceKeys,
  appearanceOptions,
  effectiveMotionLabels,
  effectiveThemeLabels,
  type Appearance,
  type EffectiveMotion,
  type EffectiveTheme,
} from '@zhiyu/appearance';
import {
  type AiSettings,
  formatStorageBytes,
  normalizeReaderStore,
  ORPHAN_CATEGORY_LABELS,
  READER_COLUMN_GAP,
  READER_FONTS,
  READER_FONT_SIZE,
  READER_LAYOUTS,
  READER_LETTER_SPACING,
  READER_LINE_HEIGHT,
  READER_MARGIN,
  READER_PAGE_ANIMATIONS,
  READER_PAGE_WIDTH,
  READER_PARAGRAPH_SPACING,
  READER_TEXT_ALIGNS,
  READER_THEMES,
  readerThemePalette,
  resolveReaderPageAnimation,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type StorageSummary,
} from '@zhiyu/storage';
import { AiSettingsSection } from './ai-settings-section';
import { FeedbackPressable } from './feedback';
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
  aiSettings: AiSettings | null;
  readerPreferences: ReaderPreferencesStore | null;
  reducedMotion: boolean;
  effectiveTheme: EffectiveTheme;
  effectiveMotion: EffectiveMotion;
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
  onAiSettingsSaved: (settings: AiSettings) => void;
  onRefreshStorage: () => void;
  onSetCleanupDialogOpen: (open: boolean) => void;
  onConfirmCleanup: () => void;
}

export function SettingsSection({
  appearance,
  saveError,
  repo,
  aiSettings,
  readerPreferences,
  reducedMotion,
  effectiveTheme,
  effectiveMotion,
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
  onAiSettingsSaved,
  onRefreshStorage,
  onSetCleanupDialogOpen,
  onConfirmCleanup,
}: SettingsSectionProps) {
  const ink = { color: colors.ink };
  const muted = { color: colors.muted };
  const [confirmReset, setConfirmReset] = useState(false);
  const store = readerPreferences ?? normalizeReaderStore(null);
  const prefs = store.global;
  const pdf = store.pdf;
  const effectiveAnim = resolveReaderPageAnimation(prefs, { reducedMotion });
  const previewPalette = readerThemePalette(prefs.theme) ?? {
    paper: colors.surface,
    ink: colors.ink,
  };
  const orphanItems = storageSummary
    ? ORPHAN_CATEGORY_LABELS.filter(([key]) => storageSummary.orphans.counts[key] > 0)
    : [];

  function stepperRow(
    label: string,
    display: string,
    decLabel: string,
    incLabel: string,
    canDec: boolean,
    canInc: boolean,
    onDec: () => void,
    onInc: () => void,
  ) {
    return (
      <View style={styles.field}>
        <Text style={muted}>{label}：{display}</Text>
        <View style={styles.choices}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={decLabel}
            disabled={!canDec}
            onPress={onDec}
            onAccessibilityTap={onDec}
            style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
          >
            <Text style={[styles.controlText, ink]}>−</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={incLabel}
            disabled={!canInc}
            onPress={onInc}
            onAccessibilityTap={onInc}
            style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
          >
            <Text style={[styles.controlText, ink]}>＋</Text>
          </Pressable>
        </View>
      </View>
    );
  }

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
                  <FeedbackPressable
                    key={value}
                    feedbackStyle={appearance.style}
                    motion={effectiveMotion}
                    rippleColor={colors.ripple}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateAppearance(key, value)}
                    onAccessibilityTap={() => onUpdateAppearance(key, value)}
                    style={[
                      styles.control,
                      styles.option,
                      controlRadius,
                      { borderColor: checked ? colors.accent : colors.controlBorder },
                      checked && { backgroundColor: colors.selected },
                    ]}
                    contentStyle={{ alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Text style={[styles.controlText, checked ? { color: colors.accent } : ink]}>{label}</Text>
                  </FeedbackPressable>
                );
              })}
            </View>
            {key === 'theme' && (
              <Text accessibilityLiveRegion="polite" style={muted}>
                当前生效：{effectiveThemeLabels[effectiveTheme]}
              </Text>
            )}
            {key === 'motion' && (
              <Text accessibilityLiveRegion="polite" style={muted}>
                当前生效：{effectiveMotionLabels[effectiveMotion]}
              </Text>
            )}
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
              onPress={() => setConfirmReset(true)}
              onAccessibilityTap={() => setConfirmReset(true)}
              style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
            >
              <Text style={[styles.controlText, ink]}>恢复默认偏好</Text>
            </Pressable>
          </View>

          {confirmReset && (
            <View style={[styles.residueBox, controlRadius, { borderColor: colors.line, backgroundColor: colors.surface }]}>
              <Text style={ink}>确定恢复全局与 PDF 默认阅读偏好吗？单文件独立设置不受影响。</Text>
              <View style={styles.choices}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="取消恢复偏好"
                  onPress={() => setConfirmReset(false)}
                  onAccessibilityTap={() => setConfirmReset(false)}
                  style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
                >
                  <Text style={[styles.controlText, ink]}>取消</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="确认恢复偏好"
                  onPress={() => {
                    onUpdateReaderPreferences({ scope: 'resetGlobalDefaults' });
                    setConfirmReset(false);
                  }}
                  onAccessibilityTap={() => {
                    onUpdateReaderPreferences({ scope: 'resetGlobalDefaults' });
                    setConfirmReset(false);
                  }}
                  style={[styles.control, styles.option, controlRadius, { borderColor: colors.accent, backgroundColor: colors.selected }]}
                >
                  <Text style={[styles.controlText, { color: colors.accent, fontWeight: '600' }]}>确认恢复</Text>
                </Pressable>
              </View>
            </View>
          )}

          <View
            accessibilityLabel="阅读排版预览"
            style={[
              styles.surface,
              controlRadius,
              { backgroundColor: previewPalette.paper, borderColor: colors.line, padding: 14 },
            ]}
          >
            <Text
              style={{
                color: previewPalette.ink,
                fontSize: prefs.fontSize,
                lineHeight: Math.round(prefs.fontSize * prefs.lineHeight),
                letterSpacing: prefs.fontSize * prefs.letterSpacing,
                textAlign: prefs.textAlign === 'justify' ? 'justify' : 'left',
              }}
            >
              知屿本地学习：在离线环境下按项目组织资料、目录、抽认卡与测验。
            </Text>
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
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
              >
                <Text style={[styles.controlText, ink]}>A−</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="增大默认字号"
                disabled={prefs.fontSize >= READER_FONT_SIZE.max}
                onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontSize: prefs.fontSize + 1 } })}
                onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { fontSize: prefs.fontSize + 1 } })}
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
              >
                <Text style={[styles.controlText, ink]}>A＋</Text>
              </Pressable>
            </View>
          </View>

          {stepperRow(
            '默认行高',
            String(prefs.lineHeight),
            '减小默认行高',
            '增大默认行高',
            prefs.lineHeight > READER_LINE_HEIGHT.min,
            prefs.lineHeight < READER_LINE_HEIGHT.max,
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { lineHeight: Number((prefs.lineHeight - READER_LINE_HEIGHT.step).toFixed(1)) } }),
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { lineHeight: Number((prefs.lineHeight + READER_LINE_HEIGHT.step).toFixed(1)) } }),
          )}
          {stepperRow(
            '默认段间距',
            `${prefs.paragraphSpacing} em`,
            '减小默认段间距',
            '增大默认段间距',
            prefs.paragraphSpacing > READER_PARAGRAPH_SPACING.min,
            prefs.paragraphSpacing < READER_PARAGRAPH_SPACING.max,
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { paragraphSpacing: Number((prefs.paragraphSpacing - READER_PARAGRAPH_SPACING.step).toFixed(1)) } }),
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { paragraphSpacing: Number((prefs.paragraphSpacing + READER_PARAGRAPH_SPACING.step).toFixed(1)) } }),
          )}
          {stepperRow(
            '默认字间距',
            `${prefs.letterSpacing} em`,
            '减小默认字间距',
            '增大默认字间距',
            prefs.letterSpacing > READER_LETTER_SPACING.min,
            prefs.letterSpacing < READER_LETTER_SPACING.max,
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { letterSpacing: Number((prefs.letterSpacing - READER_LETTER_SPACING.step).toFixed(3)) } }),
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { letterSpacing: Number((prefs.letterSpacing + READER_LETTER_SPACING.step).toFixed(3)) } }),
          )}
          {stepperRow(
            '默认页边距',
            `${prefs.margin} px`,
            '减小默认页边距',
            '增大默认页边距',
            prefs.margin > READER_MARGIN.min,
            prefs.margin < READER_MARGIN.max,
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { margin: prefs.margin - READER_MARGIN.step } }),
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { margin: prefs.margin + READER_MARGIN.step } }),
          )}
          {stepperRow(
            '默认版心宽度',
            `${prefs.pageWidth} px`,
            '减小默认版心宽度',
            '增大默认版心宽度',
            prefs.pageWidth > READER_PAGE_WIDTH.min,
            prefs.pageWidth < READER_PAGE_WIDTH.max,
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { pageWidth: prefs.pageWidth - READER_PAGE_WIDTH.step } }),
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { pageWidth: prefs.pageWidth + READER_PAGE_WIDTH.step } }),
          )}
          {stepperRow(
            '默认栏间距',
            `${prefs.columnGap}%`,
            '减小默认栏间距',
            '增大默认栏间距',
            prefs.columnGap > READER_COLUMN_GAP.min,
            prefs.columnGap < READER_COLUMN_GAP.max,
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { columnGap: prefs.columnGap - READER_COLUMN_GAP.step } }),
            () => onUpdateReaderPreferences({ scope: 'global', preferences: { columnGap: prefs.columnGap + READER_COLUMN_GAP.step } }),
          )}

          <View style={styles.field}>
            <Text style={muted}>默认对齐方式</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="默认对齐方式" style={styles.choices}>
              {READER_TEXT_ALIGNS.map(([value, label]) => {
                const checked = prefs.textAlign === value;
                return (
                  <Pressable
                    key={value}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    accessibilityState={{ checked }}
                    onPress={() => onUpdateReaderPreferences({ scope: 'global', preferences: { textAlign: value } })}
                    onAccessibilityTap={() => onUpdateReaderPreferences({ scope: 'global', preferences: { textAlign: value } })}
                    style={[
                      styles.control,
                      styles.option,
                      controlRadius,
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
                      { borderColor: checked ? colors.accent : colors.controlBorder },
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
        <AiSettingsSection
          settings={aiSettings}
          repo={repo}
          colors={colors}
          surface={surface}
          controlRadius={controlRadius}
          onSaved={onAiSettingsSaved}
        />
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
              style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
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
                style={[styles.control, styles.option, controlRadius, { borderColor: colors.controlBorder }]}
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
