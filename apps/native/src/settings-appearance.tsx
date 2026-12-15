import { StyleSheet, Text, View, type ViewStyle } from 'react-native';
import {
  appearanceEffectiveOutcome,
  appearanceMotionSummary,
  appearanceOptions,
  appearanceThemeSummary,
  effectiveMotionLabels,
  effectiveThemeLabels,
  type Appearance,
  type EffectiveMotion,
  type EffectiveTheme,
} from '@zhiyu/appearance';
import { colors as designColors, shape, space, type ColorScheme } from '@zhiyu/design';
import { FeedbackPressable } from './feedback';
import { nativeStyles as styles, type ThemeColors } from './theme';
import { SurfaceCard } from './ui';

const themeCards: ReadonlyArray<{ value: Appearance['theme']; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

function ThemeMiniature({ scheme }: { scheme: ColorScheme }) {
  const palette = designColors[scheme];
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        localStyles.miniature,
        { backgroundColor: palette.canvas, borderColor: palette.line },
      ]}
    >
      <View style={[localStyles.miniatureNav, { backgroundColor: palette.nav, borderRightColor: palette.line }]}>
        <View style={[localStyles.miniatureMark, { backgroundColor: palette.accent }]} />
        <View style={[localStyles.miniatureNavLine, { backgroundColor: palette.inkSecondary }]} />
      </View>
      <View style={localStyles.miniatureBody}>
        <View style={[localStyles.miniatureCard, { backgroundColor: palette.surface, borderColor: palette.line }]}>
          <View style={[localStyles.miniatureTitle, { backgroundColor: palette.ink }]} />
          <View style={[localStyles.miniatureLine, { backgroundColor: palette.inkSecondary }]} />
          <View style={[localStyles.miniatureAction, { backgroundColor: palette.accent }]} />
        </View>
      </View>
    </View>
  );
}

export function AppearancePanel({
  appearance,
  saveError,
  effectiveTheme,
  effectiveMotion,
  colors,
  surface,
  controlRadius,
  onUpdate,
}: {
  appearance: Appearance;
  saveError: boolean;
  effectiveTheme: EffectiveTheme;
  effectiveMotion: EffectiveMotion;
  colors: ThemeColors;
  surface: ViewStyle;
  controlRadius: ViewStyle;
  onUpdate: (key: keyof Appearance, value: string) => void;
}) {
  const ink = { color: colors.ink };
  const muted = { color: colors.inkSecondary };
  const outcome = appearanceEffectiveOutcome({
    style: appearance.style,
    theme: effectiveTheme,
    motion: effectiveMotion,
    reducedMotion: effectiveMotion === 'reduced',
    themePreference: appearance.theme,
    motionPreference: appearance.motion,
  });

  function segmented(
    key: 'style' | 'motion',
  ) {
    const group = appearanceOptions[key];
    return (
      <View style={styles.field}>
        <Text style={muted}>{group.label}</Text>
        <View accessibilityRole="radiogroup" accessibilityLabel={group.label} style={styles.choices}>
          {Object.entries(group.values).map(([value, label]) => {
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
                onPress={() => onUpdate(key, value)}
                onAccessibilityTap={() => onUpdate(key, value)}
                style={[
                  styles.control,
                  styles.option,
                  controlRadius,
                  {
                    borderColor: checked ? colors.accent : colors.controlBorder,
                    backgroundColor: checked ? colors.selected : colors.surface,
                  },
                ]}
                contentStyle={localStyles.center}
              >
                <Text style={[styles.controlText, checked ? { color: colors.accent, fontWeight: '600' } : ink]}>
                  {label}
                </Text>
              </FeedbackPressable>
            );
          })}
        </View>
        {key === 'motion' && (
          <>
            <Text accessibilityLiveRegion="polite" style={muted}>
              当前生效：{effectiveMotionLabels[effectiveMotion]}
            </Text>
            <Text style={muted}>
              选择摘要：{appearanceMotionSummary(appearance.motion, effectiveMotion)}
            </Text>
          </>
        )}
      </View>
    );
  }

  return (
    <View style={styles.list}>
      <SurfaceCard
        appearanceStyle={appearance.style}
        theme={effectiveTheme}
        colors={colors}
        style={styles.settings}
      >
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          当前生效结果
        </Text>
        <Text accessibilityLiveRegion="polite" style={[styles.controlText, { color: colors.accent, fontWeight: '600' }]}>
          当前生效：{outcome}
        </Text>
        <Text style={muted}>
          当前选择：{appearanceThemeSummary(appearance.theme, effectiveTheme)} ·{' '}
          {appearanceMotionSummary(appearance.motion, effectiveMotion)}
        </Text>
        {saveError && (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
            外观设置无法保存，仅本次使用期间生效。
          </Text>
        )}
      </SurfaceCard>

      <View style={[styles.surface, styles.settings, surface]}>
        <Text accessibilityRole="header" style={[styles.heading, ink]}>
          主题
        </Text>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="主题"
          style={localStyles.themeGrid}
        >
          {themeCards.map((card) => {
            const checked = appearance.theme === card.value;
            return (
              <FeedbackPressable
                key={card.value}
                feedbackStyle={appearance.style}
                motion={effectiveMotion}
                rippleColor={colors.ripple}
                accessibilityRole="radio"
                accessibilityLabel={card.label}
                accessibilityState={{ checked }}
                onPress={() => onUpdate('theme', card.value)}
                onAccessibilityTap={() => onUpdate('theme', card.value)}
                style={[
                  localStyles.themeCard,
                  controlRadius,
                  {
                    borderColor: checked ? colors.accent : colors.controlBorder,
                    backgroundColor: checked ? colors.selected : colors.surface,
                  },
                ]}
                contentStyle={localStyles.themeCardContent}
              >
                <View style={localStyles.themePreview}>
                  {card.value === 'system' ? (
                    <View style={localStyles.themeSplit}>
                      <View style={localStyles.themeSplitPane}>
                        <ThemeMiniature scheme="light" />
                      </View>
                      <View style={localStyles.themeSplitPane}>
                        <ThemeMiniature scheme="dark" />
                      </View>
                    </View>
                  ) : (
                    <ThemeMiniature scheme={card.value} />
                  )}
                </View>
                <Text style={[styles.controlText, ink, { fontWeight: '600' }]}>{card.label}</Text>
                <Text style={[styles.hint, { color: checked ? colors.accent : colors.muted }]}>
                  {checked ? '已选择' : card.value === 'system' ? '随设备明暗切换' : card.value === 'light' ? '始终明亮' : '始终夜间'}
                </Text>
              </FeedbackPressable>
            );
          })}
        </View>
        <Text accessibilityLiveRegion="polite" style={muted}>
          当前生效：{effectiveThemeLabels[effectiveTheme]}
        </Text>
        <Text style={muted}>选择摘要：{appearanceThemeSummary(appearance.theme, effectiveTheme)}</Text>
      </View>

      <View style={[styles.surface, styles.settings, surface]}>
        {segmented('style')}
        {segmented('motion')}
      </View>
    </View>
  );
}

const localStyles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  themeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  themeCard: {
    flexGrow: 1,
    flexBasis: 140,
    minWidth: 0,
    borderWidth: 1,
    padding: space.sm,
    gap: space.xxs,
  },
  themeCardContent: { alignItems: 'stretch', gap: space.xxs },
  themePreview: { width: '100%' },
  themeSplit: { flexDirection: 'row', gap: space.xxs / 2 },
  themeSplitPane: { flex: 1, minWidth: 0 },
  miniature: {
    width: '100%',
    height: 76,
    flexDirection: 'row',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: shape.checkbox,
  },
  miniatureNav: {
    width: 28,
    padding: space.xxs,
    gap: space.xxs,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  miniatureMark: { width: 10, height: 10, borderRadius: shape.circle },
  miniatureNavLine: { width: '100%', height: 4, borderRadius: shape.circle, opacity: 0.55 },
  miniatureBody: { flex: 1, padding: space.xxs },
  miniatureCard: {
    flex: 1,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: shape.checkbox,
    padding: space.xxs,
    gap: space.xxs,
  },
  miniatureTitle: { width: '56%', height: 4, borderRadius: shape.circle },
  miniatureLine: { width: '82%', height: 3, borderRadius: shape.circle, opacity: 0.55 },
  miniatureAction: { width: '34%', height: 5, borderRadius: shape.circle, marginTop: space.xxs / 2 },
});
