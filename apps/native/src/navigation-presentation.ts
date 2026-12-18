import type { ThemeColors } from './theme';

type NavigationInk = Pick<ThemeColors, 'ink' | 'accent'>;

/** Paint the actual glyph instead of tinting a white bitmap at runtime. */
export function navigationGlyphColor(colors: NavigationInk, selected: boolean): string {
  return selected ? colors.accent : colors.ink;
}
