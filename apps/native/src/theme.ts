import { StyleSheet } from 'react-native';
import {
  colors as designColors,
  layout,
  motionTokens,
  resolveDesignTokens,
  space,
  styleTokens,
  typography,
  type ColorScheme,
  type ColorTokens,
  type DesignMotion,
  type DesignStyle,
  type EffectiveMotion,
  type ResolvedDesign,
  type StyleTokens,
} from '@zhiyu/design';

/** Legacy-compatible palette shape consumed by existing native components. */
export type NativePalette = ColorTokens & {
  /** Old alias for inkSecondary. */
  muted: string;
  /** Old alias for accentSoft. */
  selected: string;
  /** Old alias for dangerSoft. */
  dangerBg: string;
  focus: string;
};

function nativePalette(scheme: ColorScheme): NativePalette {
  const palette = designColors[scheme];
  return {
    ...palette,
    muted: palette.inkSecondary,
    selected: palette.accentSoft,
    dangerBg: palette.dangerSoft,
    focus: palette.accent,
  };
}

const light = nativePalette('light');
const dark = nativePalette('dark');

/**
 * The style key (`md3` / `winui`) still exists for compatibility; the 「屿线」
 * palette is shared by both visual styles and only shape/density/motion differ.
 */
export const palettes = {
  md3: { light, dark },
  winui: { light, dark },
} as const;

export type ThemeColors = NativePalette;

export function nativeColors(style: DesignStyle, scheme: ColorScheme): ThemeColors {
  return palettes[style][scheme];
}

export function nativeDesign(style: DesignStyle, scheme: ColorScheme, motion: DesignMotion): ResolvedDesign {
  return resolveDesignTokens(style, scheme, motion);
}

export function nativeMotion(style: DesignStyle, motion: DesignMotion): EffectiveMotion {
  return motionTokens(style, motion);
}

export function styleShape(style: DesignStyle): StyleTokens {
  return styleTokens[style];
}

export const nativeStyles = StyleSheet.create({
  fill: { flex: 1 },
  horizontal: { flexDirection: 'row' },
  navigation: { padding: space.sm, gap: space.xxs },
  rail: { width: layout.navigation.android.railWidth, borderRightWidth: StyleSheet.hairlineWidth },
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  barItem: { flex: 1, alignItems: 'center' },
  brand: {
    fontSize: typography.cardTitle.size,
    lineHeight: typography.cardTitle.lineHeight,
    fontWeight: '600',
    margin: space.sm,
    marginBottom: space.lg,
  },
  page: { padding: space.lg },
  widePage: { padding: space.xxl },
  content: { width: '100%', maxWidth: layout.contentMaxWidth, alignSelf: 'center', gap: space.xl },
  assistantLayout: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  assistantMain: { flex: 1, minWidth: 0 },
  pageHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm },
  title: {
    fontSize: typography.pageTitle.size,
    lineHeight: typography.pageTitle.lineHeight,
    fontWeight: '600',
  },
  heading: {
    fontSize: typography.section.size,
    lineHeight: typography.section.lineHeight,
    fontWeight: '600',
  },
  surface: { borderWidth: StyleSheet.hairlineWidth, padding: space.lg },
  empty: { minHeight: 200, alignItems: 'center', justifyContent: 'center', gap: space.xs },
  hint: { fontSize: typography.label.size, lineHeight: typography.label.lineHeight, textAlign: 'center' },
  banner: { borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.sm, paddingVertical: space.xs },
  list: { gap: space.md },
  projectCard: { gap: space.md },
  projectInfo: { gap: space.xxs },
  settings: { gap: space.lg },
  field: { gap: space.xs },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  control: { minHeight: layout.navigation.androidMinTarget, justifyContent: 'center', paddingHorizontal: space.sm },
  controlText: {
    fontSize: typography.body.size,
    lineHeight: typography.body.lineHeight,
  },
  option: { borderWidth: 1 },
  residueBox: { borderWidth: 1, padding: space.md, gap: space.xs },
  modalBackdrop: { flex: 1, backgroundColor: designColors.dark.scrim, padding: space.lg },
  modalScroll: { flexGrow: 1, justifyContent: 'center' },
  modalCard: { width: '100%', maxWidth: 460, alignSelf: 'center', gap: space.md },
  input: { minHeight: layout.navigation.androidMinTarget, borderWidth: 1, paddingHorizontal: space.sm, fontSize: typography.body.size },
  checkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', paddingHorizontal: 0, gap: space.xs },
  checkboxBox: { width: 20, height: 20, borderRadius: 4, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: space.xs },
});
