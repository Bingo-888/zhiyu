import { space, styleTokens, type DesignStyle } from '@zhiyu/design';

export type SettingsCategoryPresentation = {
  readonly radius: number;
  readonly paddingHorizontal: number;
  readonly paddingVertical: number;
  readonly gap: number;
  readonly inlineIndicator: 'none';
};






export function settingsCategoryPresentation(style: DesignStyle): SettingsCategoryPresentation {
  return {
    radius: styleTokens[style].radii.control,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xxs,
    inlineIndicator: 'none',
  };
}
