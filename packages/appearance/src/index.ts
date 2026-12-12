export const appearanceOptions = {
  style: { label: '界面风格', values: { md3: 'MD3', winui: 'WinUI' } },
  theme: { label: '主题', values: { system: '跟随系统', light: '浅色', dark: '深色' } },
  motion: { label: '动效', values: { standard: '标准动效', reduced: '减弱动效' } },
} as const;

export type Appearance = {
  [Key in keyof typeof appearanceOptions]: keyof (typeof appearanceOptions)[Key]['values'];
};

export const appearanceKeys = ['style', 'theme', 'motion'] as const satisfies readonly (keyof Appearance)[];
export const appearanceStorageKey = 'zhiyu:appearance';

export function defaultAppearance(style: Appearance['style']): Appearance {
  return { style, theme: 'system', motion: 'standard' };
}

export function appearanceValue<Key extends keyof Appearance>(key: Key, value: unknown): value is Appearance[Key] {
  return typeof value === 'string' && Object.hasOwn(appearanceOptions[key].values, value);
}

export function readAppearance(raw: string | null, defaults: Appearance): Appearance {
  try {
    const saved = JSON.parse(raw ?? 'null');
    if (!saved || typeof saved !== 'object') return defaults;
    return {
      style: appearanceValue('style', saved.style) ? saved.style : defaults.style,
      theme: appearanceValue('theme', saved.theme) ? saved.theme : defaults.theme,
      motion: appearanceValue('motion', saved.motion) ? saved.motion : defaults.motion,
    };
  } catch {
    return defaults;
  }
}
