import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type AccessibilityActionEvent,
  type GestureResponderEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { shape, space, styleTokens, type DesignMotion, type DesignStyle } from '@zhiyu/design';
import {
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
  READER_THEME_LABELS,
  normalizeReaderStore,
  applyReaderPreferenceEdits,
  mergeReaderPreferenceEdits,
  readerThemePalette,
  resolveReaderPageAnimation,
  type PdfReaderSettings,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferenceEditPatch,
  type ReaderPreferences,
  type ReaderPreferencesStore,
} from '@zhiyu/storage';
import { FeedbackPressable } from './feedback';
import { nativeStyles as styles, type ThemeColors } from './theme';
import {
  AppButton,
  AppModal,
  ErrorState,
  LoadingState,
  SurfaceCard,
} from './ui';

type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';
let detachedNativeSaveTail: Promise<void> = Promise.resolve();
type NumericReaderKey =
  | 'fontSize'
  | 'lineHeight'
  | 'paragraphSpacing'
  | 'letterSpacing'
  | 'margin'
  | 'pageWidth'
  | 'columnGap';
interface NumericReaderField {
  key: NumericReaderKey;
  label: string;
  range: { min: number; max: number; step: number };
  format: (value: number) => string;
}

const NUMERIC_READER_FIELDS: readonly NumericReaderField[] = [
  { key: 'lineHeight', label: '默认行高', range: READER_LINE_HEIGHT, format: (value) => String(value) },
  { key: 'paragraphSpacing', label: '默认段间距', range: READER_PARAGRAPH_SPACING, format: (value) => `${value} em` },
  { key: 'letterSpacing', label: '默认字间距', range: READER_LETTER_SPACING, format: (value) => `${value} em` },
  { key: 'margin', label: '默认页边距', range: READER_MARGIN, format: (value) => `${value} px` },
  { key: 'pageWidth', label: '默认版心宽度', range: READER_PAGE_WIDTH, format: (value) => `${value} px` },
  { key: 'columnGap', label: '默认栏间距', range: READER_COLUMN_GAP, format: (value) => `${value}%` },
];

function nativeFontFamily(font: ReaderPreferences['fontFamily']): string | undefined {
  if (font === 'system') return undefined;
  if (Platform.OS === 'android') return font === 'sans' ? 'sans-serif' : 'serif';
  if (font === 'sans') return 'Segoe UI';
  if (font === 'kai') return 'KaiTi';
  return 'Georgia';
}

function SegmentedChoice<T extends string>({
  name,
  label,
  value,
  options,
  disabled,
  appearanceStyle,
  motion,
  colors,
  controlRadius,
  onChange,
}: {
  name: string;
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  disabled: boolean;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  colors: ThemeColors;
  controlRadius: ViewStyle;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={{ color: colors.inkSecondary }}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.choices}>
        {options.map(([option, optionLabel]) => {
          const checked = value === option;
          return (
            <FeedbackPressable
              key={`${name}-${option}`}
              feedbackStyle={appearanceStyle}
              motion={motion}
              rippleColor={colors.ripple}
              accessibilityRole="radio"
              accessibilityLabel={optionLabel}
              accessibilityState={{ checked, disabled }}
              disabled={disabled}
              onPress={() => onChange(option)}
              onAccessibilityTap={() => onChange(option)}
              style={[
                styles.control,
                styles.option,
                controlRadius,
                {
                  borderColor: checked ? colors.accent : colors.controlBorder,
                  backgroundColor: checked ? colors.selected : colors.surface,
                  opacity: disabled ? 0.55 : 1,
                },
              ]}
              contentStyle={{ alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={[styles.controlText, checked ? { color: colors.accent, fontWeight: '600' } : { color: colors.ink }]}>
                {optionLabel}
              </Text>
            </FeedbackPressable>
          );
        })}
      </View>
    </View>
  );
}

function NativeSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  disabled = false,
  appearanceStyle,
  colors,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  disabled?: boolean;
  appearanceStyle: DesignStyle;
  colors: ThemeColors;
  onChange: (value: number) => void;
}) {
  const tokens = styleTokens[appearanceStyle];
  const widthRef = useRef(1);
  // Fabric reads accessibility ranges as integers. Keep thousandths (including
  // the off-step default 1.75) and announce the original formatted value.
  const scale = step < 1 || !Number.isInteger(value) ? 1000 : 1;
  const percent = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;

  function snap(raw: number): number {
    const clamped = Math.min(max, Math.max(min, raw));
    const snapped = min + Math.round((clamped - min) / step) * step;
    return Number(Math.min(max, Math.max(min, snapped)).toFixed(3));
  }

  function updateAt(x: number) {
    if (disabled) return;
    const ratio = Math.min(1, Math.max(0, x / Math.max(1, widthRef.current)));
    const next = snap(min + ratio * (max - min));
    if (next !== value) onChange(next);
  }

  function onResponder(event: GestureResponderEvent) {
    updateAt(event.nativeEvent.locationX);
  }

  function onAccessibilityAction(event: AccessibilityActionEvent) {
    if (disabled) return;
    if (event.nativeEvent.actionName === 'increment') {
      const next = snap(value + step);
      if (next !== value) onChange(next);
    } else if (event.nativeEvent.actionName === 'decrement') {
      const next = snap(value - step);
      if (next !== value) onChange(next);
    }
  }

  return (
    <View style={styles.field}>
      <View style={localStyles.sliderHead}>
        <Text style={{ color: colors.inkSecondary }}>{label}</Text>
        <Text style={{ color: colors.accent, fontWeight: '600' }}>{display}</Text>
      </View>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{
          min: Math.round(min * scale),
          max: Math.round(max * scale),
          now: Math.round(value * scale),
          text: display,
        }}
        accessibilityState={{ disabled }}
        accessibilityActions={[
          { name: 'increment', label: '增大' },
          { name: 'decrement', label: '减小' },
        ]}
        onAccessibilityAction={onAccessibilityAction}
        onStartShouldSetResponder={() => !disabled}
        onMoveShouldSetResponder={() => !disabled}
        onResponderGrant={onResponder}
        onResponderMove={onResponder}
        onLayout={(event) => {
          widthRef.current = Math.max(1, event.nativeEvent.layout.width);
        }}
        style={[localStyles.sliderHit, { opacity: disabled ? 0.55 : 1, minHeight: tokens.density.minTarget }]}
      >
        <View
          style={[
            localStyles.sliderTrack,
            {
              backgroundColor: colors.inset,
              borderColor: colors.line,
              borderRadius: tokens.radii.pill,
            },
          ]}
        >
          <View
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              bottom: 0,
              width: `${percent}%`,
              backgroundColor: colors.accent,
              borderRadius: tokens.radii.pill,
            }}
          />
          <View
            accessible={false}
            style={[
              localStyles.sliderThumb,
              {
                left: `${percent}%`,
                backgroundColor: colors.surface,
                borderColor: colors.accent,
                borderRadius: shape.circle,
              },
            ]}
          />
        </View>
      </View>
    </View>
  );
}

export function ReadingSettingsPanel({
  repo,
  readerPreferences,
  appearanceStyle,
  motion,
  theme,
  colors,
  surface,
  controlRadius,
  windowWidth,
  windowHeight,
  onPreferencesSaved,
  onSavePatch,
}: {
  repo: ProjectRepository | null;
  readerPreferences: ReaderPreferencesStore | null;
  appearanceStyle: DesignStyle;
  motion: DesignMotion;
  theme: 'light' | 'dark';
  colors: ThemeColors;
  surface: ViewStyle;
  controlRadius: ViewStyle;
  windowWidth: number;
  windowHeight: number;
  onPreferencesSaved: (store: ReaderPreferencesStore) => void;
  onSavePatch: (patch: ReaderPrefPatch) => Promise<ReaderPreferencesStore>;
}) {
  const initialStore = readerPreferences ?? normalizeReaderStore(null);
  const [store, setStore] = useState<ReaderPreferencesStore>(initialStore);
  const storeRef = useRef<ReaderPreferencesStore>(initialStore);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    readerPreferences ? 'ready' : 'loading',
  );
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [resetOpen, setResetOpen] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState('');
  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingOpsRef = useRef<ReaderPreferenceEditPatch[]>([]);
  const savingRef = useRef(false);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const saveMessageRef = useRef('已保存阅读偏好');
  const onPreferencesSavedRef = useRef(onPreferencesSaved);
  onPreferencesSavedRef.current = onPreferencesSaved;
  const onSavePatchRef = useRef(onSavePatch);
  onSavePatchRef.current = onSavePatch;

  useEffect(() => {
    if (
      readerPreferences
      && !savingRef.current
      && pendingOpsRef.current.length === 0
    ) {
      storeRef.current = readerPreferences;
      setStore(readerPreferences);
      setLoadState('ready');
    }
  }, [readerPreferences]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const inFlight = inFlightRef.current;
      const pending = pendingOpsRef.current.splice(0);
      if (inFlight || pending.length > 0) {
        detachedNativeSaveTail = detachedNativeSaveTail
          .catch(() => {})
          .then(async () => {
            if (inFlight) await inFlight.catch(() => {});
            const queue = [...pendingOpsRef.current.splice(0), ...pending];
            for (const op of queue) {
              await onSavePatchRef.current(op);
            }
          })
          .catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    if (readerPreferences || !repo) return;
    let active = true;
    setLoadState('loading');
    setLoadError('');
    repo.getReaderPreferences()
      .then((loaded) => {
        if (!active) return;
        storeRef.current = loaded;
        setStore(loaded);
        setLoadState('ready');
        onPreferencesSavedRef.current(loaded);
      })
      .catch((error) => {
        if (!active) return;
        setLoadError(error instanceof Error ? error.message : '无法读取阅读偏好');
        setLoadState('error');
      });
    return () => {
      active = false;
    };
  }, [loadAttempt, readerPreferences, repo]);

  function updateLocal(ops: ReaderPreferenceEditPatch[]) {
    const next = applyReaderPreferenceEdits(storeRef.current, ops);
    storeRef.current = next;
    setStore(next);
  }

  function mergePending(ops: ReaderPreferenceEditPatch[]) {
    pendingOpsRef.current = mergeReaderPreferenceEdits(pendingOpsRef.current, ops);
  }

  async function flushQueue(): Promise<void> {
    if (savingRef.current || !mountedRef.current || pendingOpsRef.current.length === 0) return;
    savingRef.current = true;
    setSaveState('saving');
    setSaveError('');
    const batch = pendingOpsRef.current.splice(0);
    let failed = false;
    const promise = (async () => {
      try {
        let saved: ReaderPreferencesStore | null = null;
        for (const op of batch) {
          saved = await onSavePatchRef.current(op);
        }
        if (!mountedRef.current) return;
        if (pendingOpsRef.current.length === 0) {
          if (saved) {
            storeRef.current = saved;
            setStore(saved);
            onPreferencesSavedRef.current(saved);
          }
          setSaveState('saved');
          setSaveMessage(saveMessageRef.current);
          setSaveError('');
        }
      } catch (error) {
        failed = true;
        pendingOpsRef.current = [...batch, ...pendingOpsRef.current];
        if (!mountedRef.current) return;
        setSaveState('error');
        setSaveError(error instanceof Error ? error.message : '保存阅读偏好失败');
      } finally {
        savingRef.current = false;
        inFlightRef.current = null;
        if (mountedRef.current && !failed && pendingOpsRef.current.length > 0) {
          void flushQueue();
        }
      }
    })();
    inFlightRef.current = promise;
    await promise;
  }

  function enqueueSave(ops: ReaderPreferenceEditPatch[], message: string, debounce: boolean) {
    updateLocal(ops);
    mergePending(ops);
    saveMessageRef.current = message;
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setSaveError('');
    if (debounce) {
      setSaveState('pending');
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void flushQueue();
      }, 220);
    } else {
      setSaveState('saving');
      void flushQueue();
    }
  }

  function saveGlobal(patch: Partial<ReaderPreferences>, immediate: boolean) {
    enqueueSave(
      [{ scope: 'global', preferences: patch }],
      '已保存全局阅读偏好',
      !immediate,
    );
  }

  function savePdf(patch: Partial<PdfReaderSettings>) {
    enqueueSave(
      [{ scope: 'pdf', pdfSettings: patch }],
      '已保存 PDF 默认设置',
      false,
    );
  }

  function retrySave() {
    if (savingRef.current || pendingOpsRef.current.length === 0) return;
    setSaveError('');
    setSaveState('saving');
    void flushQueue();
  }

  async function restoreDefaults() {
    if (resetBusy) return;
    setResetBusy(true);
    setResetError('');
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingOpsRef.current = [];
    try {
      if (inFlightRef.current) await inFlightRef.current;
      const saved = await onSavePatchRef.current({ scope: 'resetGlobalDefaults' });
      if (!mountedRef.current) return;
      pendingOpsRef.current = [];
      storeRef.current = saved;
      setStore(saved);
      onPreferencesSavedRef.current(saved);
      saveMessageRef.current = '已恢复默认阅读偏好';
      setSaveState('saved');
      setSaveMessage('已恢复默认阅读偏好');
      setSaveError('');
      setResetOpen(false);
    } catch (error) {
      if (!mountedRef.current) return;
      setResetError(error instanceof Error ? error.message : '恢复默认偏好失败');
    } finally {
      if (mountedRef.current) setResetBusy(false);
    }
  }

  if (loadState === 'loading') {
    return <LoadingState label="正在读取阅读偏好…" appearanceStyle={appearanceStyle} theme={theme} colors={colors} />;
  }
  if (loadState === 'error') {
    return (
      <ErrorState
        title="无法读取阅读偏好"
        message={loadError}
        onRetry={() => setLoadAttempt((current) => current + 1)}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
      />
    );
  }

  const prefs = store.global;
  const pdf = store.pdf;
  const reducedMotion = motion === 'reduced';
  const effectiveAnimation = resolveReaderPageAnimation(prefs, { reducedMotion });
  const palette = readerThemePalette(prefs.theme) ?? readerThemePalette(theme) ?? readerThemePalette('light')!;
  const selectedAnimation =
    READER_PAGE_ANIMATIONS.find(([value]) => value === prefs.pageAnimation)?.[1] ?? prefs.pageAnimation;
  const effectiveAnimationLabel = effectiveAnimation === 'slide' ? '平滑滑动' : '无动画';
  const animationDegraded = reducedMotion && prefs.pageAnimation === 'slide';
  const previewText: TextStyle = {
    color: palette.ink,
    fontFamily: nativeFontFamily(prefs.fontFamily),
    fontSize: prefs.fontSize,
    lineHeight: Math.round(prefs.fontSize * prefs.lineHeight),
    letterSpacing: prefs.fontSize * prefs.letterSpacing,
    textAlign: prefs.textAlign === 'justify' ? 'justify' : 'left',
  };
  const twoColumns = prefs.layout === 'double' && windowWidth >= 600;

  return (
    <View style={styles.list}>
      <SurfaceCard
        appearanceStyle={appearanceStyle}
        theme={theme}
        colors={colors}
        style={styles.settings}
      >
        <View style={styles.pageHeader}>
          <View style={{ flex: 1, minWidth: 0, gap: space.xxs }}>
            <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
              实时预览
            </Text>
            <Text style={{ color: colors.inkSecondary }}>
              用于所有未单独覆盖设置的电子书与 PDF；单本资料可在阅读器内独立调整。
            </Text>
          </View>
          <AppButton
            label="恢复默认偏好"
            variant="secondary"
            appearanceStyle={appearanceStyle}
            motion={motion}
            colors={colors}
            onPress={() => {
              setResetError('');
              setResetOpen(true);
            }}
          />
        </View>
        <View
          accessible
          accessibilityLabel="阅读排版预览"
          style={[
            controlRadius,
            {
              backgroundColor: palette.paper,
              padding: space.md,
              gap: twoColumns ? prefs.columnGap : undefined,
              flexDirection: twoColumns ? 'row' : 'column',
            },
          ]}
        >
          <Text style={[previewText, { flex: 1, marginBottom: twoColumns ? 0 : Math.round(prefs.fontSize * prefs.paragraphSpacing) }]}>
            知屿把资料、目录、卡片与测验收在同一个离线学习空间中。
          </Text>
          <Text style={[previewText, { flex: 1 }]}>
            晨光落在书页上，间隔重复与主动回忆帮助我们把知识一点点连成自己的岛屿。
          </Text>
        </View>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.inkSecondary }}>
          翻页动画已选择：{selectedAnimation} · 当前生效：{effectiveAnimationLabel}
          {animationDegraded ? '（全局减弱动效下自动降级，原选择保留）' : ''}
        </Text>
        {saveState === 'pending' && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.inkSecondary }}>
            调整已即时预览，停止操作后将自动保存。
          </Text>
        )}
        {saveState === 'saving' && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.inkSecondary }}>
            正在保存…
          </Text>
        )}
        {saveState === 'saved' && Boolean(saveMessage) && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontWeight: '600' }}>
            {saveMessage}
          </Text>
        )}
        {saveState === 'error' && (
          <View style={styles.choices}>
            <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger, flexBasis: '100%' }}>
              {saveError || '保存阅读偏好失败'}
            </Text>
            <AppButton
              label="重试保存"
              variant="secondary"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={retrySave}
            />
          </View>
        )}
      </SurfaceCard>

      <View style={[styles.surface, styles.settings, surface]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
          字体与字号
        </Text>
        <SegmentedChoice
          name="readerFont"
          label="默认字体"
          value={prefs.fontFamily}
          options={READER_FONTS.map((font) => [font.id, font.label] as const)}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(fontFamily) => saveGlobal({ fontFamily }, true)}
        />
        <View style={styles.field}>
          <NativeSlider
            label="默认字号"
            value={prefs.fontSize}
            min={READER_FONT_SIZE.min}
            max={READER_FONT_SIZE.max}
            step={READER_FONT_SIZE.step}
            display={`${prefs.fontSize} px`}
            appearanceStyle={appearanceStyle}
            colors={colors}
            onChange={(fontSize) => saveGlobal({ fontSize }, false)}
          />
        </View>
      </View>

      <View style={[styles.surface, styles.settings, surface]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
          间距与版心
        </Text>
        {NUMERIC_READER_FIELDS.map((field) => {
          const current = prefs[field.key];
          return (
            <NativeSlider
              key={field.key}
              label={field.label}
              value={current}
              min={field.range.min}
              max={field.range.max}
              step={field.range.step}
              display={field.format(current)}
              appearanceStyle={appearanceStyle}
              colors={colors}
              onChange={(next) => saveGlobal({ [field.key]: next }, false)}
            />
          );
        })}
      </View>

      <View style={[styles.surface, styles.settings, surface]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
          主题、对齐与布局
        </Text>
        <SegmentedChoice
          name="readerTheme"
          label="默认背景主题"
          value={prefs.theme}
          options={READER_THEMES.map(([value]) => [value, READER_THEME_LABELS[value]] as const)}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(nextTheme) => saveGlobal({ theme: nextTheme }, true)}
        />
        <SegmentedChoice
          name="readerAlign"
          label="默认对齐方式"
          value={prefs.textAlign}
          options={READER_TEXT_ALIGNS}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(textAlign) => saveGlobal({ textAlign }, true)}
        />
        <SegmentedChoice
          name="readerLayout"
          label="默认电子书布局"
          value={prefs.layout}
          options={READER_LAYOUTS}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(layout) => saveGlobal({ layout }, true)}
        />
      </View>

      <View style={[styles.surface, styles.settings, surface]}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.ink }]}>
          翻页与 PDF 默认
        </Text>
        <SegmentedChoice
          name="readerPageAnim"
          label="翻页动画"
          value={prefs.pageAnimation}
          options={READER_PAGE_ANIMATIONS}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(pageAnimation) => saveGlobal({ pageAnimation }, true)}
        />
        <SegmentedChoice
          name="pdfMode"
          label="PDF 默认模式"
          value={pdf.mode}
          options={[['continuous', '连续滚动'], ['single', '单页']] as const}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(mode) => savePdf({ mode })}
        />
        <SegmentedChoice
          name="pdfFit"
          label="PDF 默认适配"
          value={pdf.fit}
          options={[['width', '适宽'], ['page', '适页']] as const}
          disabled={false}
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          controlRadius={controlRadius}
          onChange={(fit) => savePdf({ fit })}
        />
      </View>

      <AppModal
        visible={resetOpen}
        title="恢复默认偏好"
        busy={resetBusy}
        onRequestClose={() => {
          if (!resetBusy) {
            setResetOpen(false);
            setResetError('');
          }
        }}
        appearanceStyle={appearanceStyle}
        motion={motion}
        theme={theme}
        colors={colors}
        windowWidth={windowWidth}
        windowHeight={windowHeight}
        actions={
          <>
            <AppButton
              label="取消"
              variant="secondary"
              disabled={resetBusy}
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => {
                setResetOpen(false);
                setResetError('');
              }}
            />
            <AppButton
              label={resetError ? '重试恢复' : '确认恢复默认'}
              variant="danger"
              busy={resetBusy}
              busyLabel="正在恢复…"
              appearanceStyle={appearanceStyle}
              motion={motion}
              colors={colors}
              onPress={() => void restoreDefaults()}
            />
          </>
        }
      >
        <ScrollView style={{ maxHeight: Math.max(180, windowHeight * 0.45) }}>
          <View style={{ gap: space.xs }}>
            <Text style={{ color: colors.ink }}>
              将全局电子书排版与 PDF 默认模式、适配恢复为默认值。
            </Text>
            <Text style={{ color: colors.inkSecondary }}>
              单本资料已经保存的独立阅读设置不会被修改或删除，学习记录与标注不受影响。
            </Text>
            {Boolean(resetError) && (
              <Text accessibilityLiveRegion="assertive" style={{ color: colors.danger }}>
                {resetError}
              </Text>
            )}
          </View>
        </ScrollView>
      </AppModal>
    </View>
  );
}

const localStyles = StyleSheet.create({
  sliderHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: space.xs,
  },
  sliderHit: {
    width: '100%',
    justifyContent: 'center',
  },
  sliderTrack: {
    height: 8,
    borderWidth: StyleSheet.hairlineWidth,
    position: 'relative',
    justifyContent: 'center',
  },
  sliderThumb: {
    position: 'absolute',
    width: 20,
    height: 20,
    marginLeft: -10,
    top: -6,
    borderWidth: 2,
  },
});
