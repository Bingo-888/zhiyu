import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  Easing,
  findNodeHandle,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import {
  appearanceMotionSummary,
  appearanceThemeSummary,
  type Appearance,
  type EffectiveMotion,
  type EffectiveTheme,
} from '@zhiyu/appearance';
import { motionTokens, space, styleTokens, type DesignMotion, type DesignStyle } from '@zhiyu/design';
import {
  DEFAULT_SETTINGS_CATEGORY,
  SETTINGS_CATEGORIES,
  describeAboutSettings,
  describeAiSettings,
  describeReaderSettings,
  describeStorageUsage,
  normalizeSettingsCategory,
  resolveSettingsView,
  settingsBackAction,
  settingsTransitionDirection,
  type AiSettings,
  type ProjectRepository,
  type ReaderPrefPatch,
  type ReaderPreferencesStore,
  type SettingsCategoryId,
  type SettingsTransitionDirection,
  type StorageSummary,
} from '@zhiyu/storage';
import { AiSettingsSection } from './ai-settings-section';
import { FeedbackPressable } from './feedback';
import { AppearancePanel } from './settings-appearance';
import { AboutSettingsPanel } from './settings-about';
import { ReadingSettingsPanel } from './settings-reading';
import { StorageSettingsPanel } from './settings-storage';
import { nativeStyles as styles, type ThemeColors } from './theme';
import { AppButton } from './ui';

interface SettingsSectionProps {
  appearance: Appearance;
  saveError: boolean;
  repo: ProjectRepository | null;
  windowWidth: number;
  windowHeight: number;
  version: string;
  aiSettings: AiSettings | null;
  readerPreferences: ReaderPreferencesStore | null;
  effectiveTheme: EffectiveTheme;
  effectiveMotion: EffectiveMotion;
  storageSummary: StorageSummary | null;
  storageMessage: string;
  storageError: string;
  cleanupDialogOpen: boolean;
  busy: boolean;
  colors: ThemeColors;
  surface: ViewStyle;
  controlRadius: ViewStyle;
  onUpdateAppearance: (key: keyof Appearance, value: string) => void;
  onUpdateReaderPreferences: (patch: ReaderPrefPatch) => Promise<ReaderPreferencesStore>;
  onReaderPreferencesLoaded: (store: ReaderPreferencesStore) => void;
  onAiSettingsSaved: (settings: AiSettings) => void;
  onRefreshStorage: () => Promise<void>;
  onSetCleanupDialogOpen: (open: boolean) => void;
  onConfirmCleanup: () => Promise<{ ok: boolean; error?: string }>;
  readScrollY: () => number;
  restoreScrollY: (offset: number) => void;
}

export function SettingsSection({
  appearance,
  saveError,
  repo,
  windowWidth,
  windowHeight,
  version,
  aiSettings,
  readerPreferences,
  effectiveTheme,
  effectiveMotion,
  storageSummary,
  storageMessage,
  storageError,
  cleanupDialogOpen,
  busy,
  colors,
  surface,
  controlRadius,
  onUpdateAppearance,
  onUpdateReaderPreferences,
  onReaderPreferencesLoaded,
  onAiSettingsSaved,
  onRefreshStorage,
  onSetCleanupDialogOpen,
  onConfirmCleanup,
  readScrollY,
  restoreScrollY,
}: SettingsSectionProps) {
  const [category, setCategory] = useState<SettingsCategoryId | ''>('');
  const [direction, setDirection] = useState<SettingsTransitionDirection>('none');
  const appearanceStyle: DesignStyle = appearance.style;
  const motion: DesignMotion = effectiveMotion;
  const reduced = motion === 'reduced';
  const tokens = styleTokens[appearanceStyle];
  const view = resolveSettingsView(windowWidth, category);
  const activeCategory = view.activeCategory || DEFAULT_SETTINGS_CATEGORY;
  const activeMeta = SETTINGS_CATEGORIES.find((item) => item.id === activeCategory) ?? SETTINGS_CATEGORIES[0];
  const translateX = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const hubScrollRef = useRef(0);
  const hubItemRefs = useRef<Partial<Record<SettingsCategoryId, View | null>>>({});
  const pendingHubFocusRef = useRef<SettingsCategoryId | null>(null);
  const pendingSpokeFocusRef = useRef(false);
  const spokeHeadingRef = useRef<View>(null);
  const ink = { color: colors.ink };
  const muted = { color: colors.inkSecondary };

  useEffect(() => {
    if (settingsBackAction(windowWidth, category) !== 'hub') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      returnToHub();
      return true;
    });
    return () => subscription.remove();
  }, [category, windowWidth]);

  useEffect(() => {
    if (category !== '' || view.layout !== 'hub' || !pendingHubFocusRef.current) return;
    const target = pendingHubFocusRef.current;
    pendingHubFocusRef.current = null;
    const frame = requestAnimationFrame(() => {
      const node = hubItemRefs.current[target];
      if (!node) return;
      try {
        const handle = findNodeHandle(node);
        if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
      } catch {
        // Accessibility focus is best-effort across Android and Windows.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [category, view.layout]);

  useEffect(() => {
    if (!category || view.layout !== 'spoke' || !pendingSpokeFocusRef.current) return;
    pendingSpokeFocusRef.current = false;
    const frame = requestAnimationFrame(() => {
      const node = spokeHeadingRef.current;
      if (!node) return;
      try {
        const handle = findNodeHandle(node);
        if (handle) AccessibilityInfo.setAccessibilityFocus(handle);
      } catch {
        // Accessibility focus is best-effort across Android and Windows.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [category, view.layout]);

  useEffect(() => {
    if (reduced || direction === 'none') {
      translateX.stopAnimation();
      opacity.stopAnimation();
      translateX.setValue(0);
      opacity.setValue(1);
      return;
    }
    const effectiveMotion = motionTokens(appearanceStyle, motion);
    const curve = effectiveMotion.curves.decelerate;
    translateX.setValue(direction === 'forward' ? effectiveMotion.offsets.medium : -effectiveMotion.offsets.medium);
    opacity.setValue(0);
    const animation = Animated.parallel([
      Animated.timing(translateX, {
        toValue: 0,
        duration: effectiveMotion.durations.enter,
        easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
        useNativeDriver: true,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: effectiveMotion.durations.enter,
        easing: Easing.bezier(curve[0], curve[1], curve[2], curve[3]),
        useNativeDriver: true,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [appearanceStyle, direction, motion, opacity, reduced, translateX]);

  const summaries: Record<SettingsCategoryId, string> = {
    appearance: `${appearanceThemeSummary(appearance.theme, effectiveTheme)} · ${appearanceMotionSummary(appearance.motion, effectiveMotion)}${saveError ? ' · 仅本次生效' : ''}`,
    reading: readerPreferences ? describeReaderSettings(readerPreferences) : '正在读取阅读偏好…',
    models: describeAiSettings(aiSettings, aiSettings ? 'ready' : 'loading'),
    storage: describeStorageUsage(storageSummary, storageError ? 'error' : storageSummary ? 'ready' : 'loading'),
    about: describeAboutSettings(version),
  };

  function selectCategory(next: SettingsCategoryId) {
    const normalized = normalizeSettingsCategory(next);
    if (!normalized || normalized === category) return;
    if (!category && view.layout === 'hub') {
      hubScrollRef.current = readScrollY();
      pendingSpokeFocusRef.current = true;
      restoreScrollY(0);
    }
    setDirection(settingsTransitionDirection(category, normalized));
    setCategory(normalized);
  }

  function returnToHub() {
    if (category) pendingHubFocusRef.current = category;
    restoreScrollY(hubScrollRef.current);
    setDirection('back');
    setCategory('');
  }

  function renderPanel(id: SettingsCategoryId) {
    switch (id) {
      case 'appearance':
        return (
          <AppearancePanel
            appearance={appearance}
            saveError={saveError}
            effectiveTheme={effectiveTheme}
            effectiveMotion={effectiveMotion}
            colors={colors}
            surface={surface}
            controlRadius={controlRadius}
            onUpdate={onUpdateAppearance}
          />
        );
      case 'reading':
        return (
          <ReadingSettingsPanel
            repo={repo}
            readerPreferences={readerPreferences}
            appearanceStyle={appearanceStyle}
            motion={motion}
            theme={effectiveTheme}
            colors={colors}
            surface={surface}
            controlRadius={controlRadius}
            windowWidth={windowWidth}
            windowHeight={windowHeight}
            onPreferencesSaved={onReaderPreferencesLoaded}
            onSavePatch={onUpdateReaderPreferences}
          />
        );
      case 'models':
        return (
          <AiSettingsSection
            settings={aiSettings}
            repo={repo}
            appearanceStyle={appearanceStyle}
            motion={motion}
            theme={effectiveTheme}
            colors={colors}
            surface={surface}
            windowWidth={windowWidth}
            windowHeight={windowHeight}
            onSaved={onAiSettingsSaved}
          />
        );
      case 'storage':
        return (
          <StorageSettingsPanel
            summary={storageSummary}
            message={storageMessage}
            error={storageError}
            cleanupOpen={cleanupDialogOpen}
            busy={busy}
            appearanceStyle={appearanceStyle}
            motion={motion}
            theme={effectiveTheme}
            colors={colors}
            windowWidth={windowWidth}
            windowHeight={windowHeight}
            onRefreshStorage={onRefreshStorage}
            onSetCleanupOpen={onSetCleanupDialogOpen}
            onConfirmCleanup={onConfirmCleanup}
          />
        );
      case 'about':
        return (
          <AboutSettingsPanel
            version={version}
            appearanceStyle={appearanceStyle}
            motion={motion}
            theme={effectiveTheme}
            colors={colors}
            surface={surface}
            windowWidth={windowWidth}
            windowHeight={windowHeight}
          />
        );
    }
  }

  if (view.layout === 'master-detail') {
    const navWidth = Math.min(220, Math.max(176, windowWidth * 0.22));
    return (
      <View style={[localStyles.master, { gap: space.md }]}>
        <View style={[localStyles.masterNav, { width: navWidth }]}>
          <Text style={[styles.controlText, muted, { fontWeight: '600' }]}>设置分类</Text>
          {SETTINGS_CATEGORIES.map((item) => {
            const active = item.id === activeCategory;
            return (
              <FeedbackPressable
                key={item.id}
              ref={(node) => {
                hubItemRefs.current[item.id] = node;
              }}
                feedbackStyle={appearanceStyle}
                motion={motion}
                rippleColor={colors.ripple}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                accessibilityHint={summaries[item.id]}
                accessibilityState={{ selected: active }}
                onPress={() => selectCategory(item.id)}
                onAccessibilityTap={() => selectCategory(item.id)}
                style={[
                  localStyles.navItem,
                  {
                    borderColor: active ? colors.accent : colors.line,
                    backgroundColor: active ? colors.selected : colors.surface,
                    borderRadius: tokens.radii.navItem,
                    minHeight: tokens.density.minTarget,
                  },
                ]}
                contentStyle={localStyles.navItemContent}
              >
                {active && appearanceStyle === 'winui' && (
                  <View
                    style={[
                      localStyles.navBar,
                      {
                        width: tokens.selection.barWidth,
                        backgroundColor: colors.accent,
                        borderRadius: tokens.radii.pill,
                      },
                    ]}
                  />
                )}
                <Text style={[styles.controlText, active ? { color: colors.accent, fontWeight: '700' } : ink]}>
                  {item.title}
                </Text>
                <Text style={[styles.hint, muted, { textAlign: 'left' }]}>{summaries[item.id]}</Text>
              </FeedbackPressable>
            );
          })}
        </View>
        <View style={localStyles.masterDetail}>
          <View style={localStyles.detailHead}>
            <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={[styles.heading, ink]}>
              {activeMeta.title}
            </Text>
            <Text style={muted}>{activeMeta.description}</Text>
          </View>
          <Animated.View style={{ opacity, transform: [{ translateX }] }}>
            {renderPanel(activeCategory)}
          </Animated.View>
        </View>
      </View>
    );
  }

  if (view.layout === 'hub') {
    return (
      <Animated.View style={[styles.list, { opacity, transform: [{ translateX }] }]}>
        <Text style={[styles.controlText, muted]}>选择一个分类调整设置</Text>
        {SETTINGS_CATEGORIES.map((item) => (
          <FeedbackPressable
            key={item.id}
            feedbackStyle={appearanceStyle}
            motion={motion}
            rippleColor={colors.ripple}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            accessibilityHint={`${item.description}。${summaries[item.id]}`}
            onPress={() => selectCategory(item.id)}
            onAccessibilityTap={() => selectCategory(item.id)}
            style={[
              localStyles.hubItem,
              {
                borderColor: colors.line,
                backgroundColor: colors.surface,
                borderRadius: tokens.radii.card,
                minHeight: tokens.density.minTarget,
              },
            ]}
            contentStyle={localStyles.hubItemContent}
          >
            <View
              style={[
                localStyles.hubGlyph,
                {
                  borderColor: colors.line,
                  backgroundColor: colors.inset,
                  borderRadius: tokens.radii.inset,
                },
              ]}
            >
              <Text style={{ color: colors.accent, fontWeight: '700' }}>{item.title.slice(0, 1)}</Text>
            </View>
            <View style={{ flex: 1, minWidth: 0, gap: space.xxs }}>
              <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>{item.title}</Text>
              <Text style={muted}>{item.description}</Text>
              <Text style={{ color: colors.accent, fontWeight: '600' }}>{summaries[item.id]}</Text>
            </View>
          </FeedbackPressable>
        ))}
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.list, { opacity, transform: [{ translateX }] }]}>
      <View style={localStyles.spokeHead}>
        <AppButton
          label="返回设置分类"
          variant="text"
          appearanceStyle={appearanceStyle}
          motion={motion}
          colors={colors}
          onPress={returnToHub}
          style={{ alignSelf: 'flex-start' }}
        />
        <View
          ref={spokeHeadingRef}
          accessible
          accessibilityRole="header"
          accessibilityLabel={activeMeta.title}
          accessibilityLiveRegion="polite"
        >
          <Text style={[styles.heading, ink]}>{activeMeta.title}</Text>
        </View>
        <Text style={muted}>{activeMeta.description}</Text>
      </View>
      {renderPanel(activeCategory)}
    </Animated.View>
  );
}

const localStyles = StyleSheet.create({
  master: { flexDirection: 'row', alignItems: 'flex-start' },
  masterNav: { gap: space.xs, flexShrink: 0 },
  masterDetail: { flex: 1, minWidth: 0, gap: space.md },
  detailHead: { gap: space.xxs },
  navItem: {
    position: 'relative',
    borderWidth: 1,
    paddingHorizontal: space.xs,
    paddingVertical: space.xs,
    gap: space.xxs / 2,
    overflow: 'hidden',
  },
  navItemContent: { alignItems: 'flex-start', gap: space.xxs / 2 },
  navBar: { position: 'absolute', left: 0, top: space.xs, bottom: space.xs },
  hubItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    padding: space.md,
  },
  hubItemContent: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  hubGlyph: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  spokeHead: { gap: space.xxs },
});
