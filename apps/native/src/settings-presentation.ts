import { space, styleTokens, type DesignStyle } from '@zhiyu/design';

export type SettingsCategoryPresentation = {
  readonly radius: number;
  readonly paddingHorizontal: number;
  readonly paddingVertical: number;
  readonly gap: number;
  readonly inlineIndicator: 'none';
};

/**
 * Settings categories carry a title and a live summary, so they use a bounded
 * control radius and enough horizontal inset for the text to clear the arc.
 * The single-line primary navigation keeps its pill / selection-bar treatment.
 */
export function settingsCategoryPresentation(style: DesignStyle): SettingsCategoryPresentation {
  return {
    radius: styleTokens[style].radii.control,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xxs,
    inlineIndicator: 'none',
  };
}
