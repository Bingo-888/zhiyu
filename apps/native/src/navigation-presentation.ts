import type { ThemeColors } from './theme';

type NavigationInk = Pick<ThemeColors, 'ink' | 'accent'>;


export function navigationGlyphColor(colors: NavigationInk, selected: boolean): string {
  return selected ? colors.accent : colors.ink;
}
