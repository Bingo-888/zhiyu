export const appearanceOptions = {
  style: { label: '界面风格', values: { md3: '圆润', winui: '紧凑' } },
  theme: { label: '主题', values: { system: '跟随系统', light: '浅色', dark: '深色' } },
  motion: { label: '动效', values: { auto: '跟随系统', standard: '标准动效', reduced: '减弱动效' } },
} as const;

export type Appearance = {
  [Key in keyof typeof appearanceOptions]: keyof (typeof appearanceOptions)[Key]['values'];
};

export type AppearanceMotion = Appearance['motion'];
export type EffectiveMotion = 'standard' | 'reduced';
export type EffectiveTheme = 'light' | 'dark';

export const appearanceKeys = ['style', 'theme', 'motion'] as const satisfies readonly (keyof Appearance)[];
export const appearanceStorageKey = 'zhiyu:appearance';
/**
 * Version 2 records carry an explicit motion choice. Version 1 always wrote
 * the default `standard` back to storage whenever style/theme changed, so a
 * legacy `standard` cannot prove the user chose it and migrates to `auto`.
 */
export const appearanceVersion = 2;

export function defaultAppearance(style: Appearance['style']): Appearance {
  return { style, theme: 'system', motion: 'auto' };
}

export function appearanceValue<Key extends keyof Appearance>(key: Key, value: unknown): value is Appearance[Key] {
  return typeof value === 'string' && Object.hasOwn(appearanceOptions[key].values, value);
}

function legacyMotion(value: unknown, fallback: AppearanceMotion): AppearanceMotion {
  if (value === 'reduced') return 'reduced';
  if (value === 'standard' || value === 'auto') return 'auto';
  return fallback;
}

/**
 * Reads a stored appearance record with migration from version 1:
 * - legacy `reduced` is preserved;
 * - legacy `standard` (and any legacy record implying standard) becomes `auto`;
 * - only a version 2 record that explicitly saved `standard` keeps it.
 */
export function readAppearance(raw: string | null, defaults: Appearance): Appearance {
  try {
    const saved: unknown = JSON.parse(raw ?? 'null');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...defaults };
    const record = saved as Record<string, unknown>;
    const fresh = record.version === appearanceVersion;
    const motion = fresh
      ? appearanceValue('motion', record.motion) ? record.motion : defaults.motion
      : legacyMotion(record.motion, defaults.motion);
    return {
      style: appearanceValue('style', record.style) ? record.style : defaults.style,
      theme: appearanceValue('theme', record.theme) ? record.theme : defaults.theme,
      motion,
    };
  } catch {
    return { ...defaults };
  }
}

export function serializeAppearance(appearance: Appearance): string {
  return JSON.stringify({
    version: appearanceVersion,
    style: appearance.style,
    theme: appearance.theme,
    motion: appearance.motion,
  });
}

export function withAppearanceValue<Key extends keyof Appearance>(
  appearance: Appearance,
  key: Key,
  value: unknown,
): Appearance {
  if (!appearanceValue(key, value)) return appearance;
  return { ...appearance, [key]: value };
}

export type SystemPreferences = {
  readonly colorScheme: EffectiveTheme;
  readonly reducedMotion: boolean;
};

export type EffectiveAppearance = {
  readonly style: Appearance['style'];
  readonly theme: EffectiveTheme;
  /** Effective motion after applying the truth table. */
  readonly motion: EffectiveMotion;
  readonly reducedMotion: boolean;
  readonly themePreference: Appearance['theme'];
  readonly motionPreference: AppearanceMotion;
};

/** Explicit reduced always wins; explicit saved standard always wins; auto follows the system. */
export function resolveMotion(motion: AppearanceMotion, systemReducedMotion: boolean): EffectiveMotion {
  if (motion === 'reduced') return 'reduced';
  if (motion === 'standard') return 'standard';
  return systemReducedMotion ? 'reduced' : 'standard';
}

export function resolveTheme(theme: Appearance['theme'], systemColorScheme: EffectiveTheme): EffectiveTheme {
  return theme === 'system' ? systemColorScheme : theme;
}

export function resolveAppearance(appearance: Appearance, system: SystemPreferences): EffectiveAppearance {
  const motion = resolveMotion(appearance.motion, system.reducedMotion);
  return {
    style: appearance.style,
    theme: resolveTheme(appearance.theme, system.colorScheme),
    motion,
    reducedMotion: motion === 'reduced',
    themePreference: appearance.theme,
    motionPreference: appearance.motion,
  };
}

export const effectiveMotionLabels: Record<EffectiveMotion, string> = {
  standard: '标准动效',
  reduced: '减弱动效',
};

export const effectiveThemeLabels: Record<EffectiveTheme, string> = {
  light: '浅色',
  dark: '深色',
};

/** 当前选择的主题与真实生效主题。 */
export function appearanceThemeSummary(
  preference: Appearance['theme'],
  effectiveTheme: EffectiveTheme,
): string {
  return preference === 'system'
    ? `跟随系统 · 当前${effectiveThemeLabels[effectiveTheme]}`
    : effectiveThemeLabels[preference];
}

/** 当前选择的动效策略与经过系统/显式选择解析后的真实结果。 */
export function appearanceMotionSummary(
  preference: Appearance['motion'],
  effectiveMotion: EffectiveMotion,
): string {
  return preference === 'auto'
    ? `跟随系统 · 当前${effectiveMotionLabels[effectiveMotion]}`
    : effectiveMotionLabels[preference];
}

/** 整个应用此刻实际呈现的风格、明暗与动效。 */
export function appearanceEffectiveOutcome(effective: EffectiveAppearance): string {
  return [
    appearanceOptions.style.values[effective.style],
    effectiveThemeLabels[effective.theme],
    effectiveMotionLabels[effective.motion],
  ].join(' · ');
}

export type BootstrapOptions = {
  readonly defaults?: Appearance;
  readonly storageKey?: string;
};

/**
 * Inline script for <head>. It mirrors `readAppearance` + `resolveAppearance`,
 * applies the effective theme/motion before the first paint, and persists the
 * migrated version 2 record when a legacy record was found.
 */
export function appearanceBootstrapScript(options: BootstrapOptions = {}): string {
  const defaults = options.defaults ?? defaultAppearance('winui');
  const storageKey = options.storageKey ?? appearanceStorageKey;
  return `(function () {
  var defaults = ${JSON.stringify(defaults)};
  var storageKey = ${JSON.stringify(storageKey)};
  var version = ${appearanceVersion};
  var root = document.documentElement;
  var saved = null;
  try { saved = JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch (error) { saved = null; }
  var hasSaved = saved && typeof saved === 'object' && !Array.isArray(saved);
  var style = hasSaved && (saved.style === 'md3' || saved.style === 'winui') ? saved.style : defaults.style;
  var themePref = hasSaved && (saved.theme === 'system' || saved.theme === 'light' || saved.theme === 'dark') ? saved.theme : defaults.theme;
  var fresh = hasSaved && saved.version === version;
  var motionPref;
  if (fresh) {
    motionPref = saved.motion === 'auto' || saved.motion === 'standard' || saved.motion === 'reduced' ? saved.motion : defaults.motion;
  } else if (hasSaved) {
    motionPref = saved.motion === 'reduced' ? 'reduced' : saved.motion === 'standard' || saved.motion === 'auto' ? 'auto' : defaults.motion;
  } else {
    motionPref = defaults.motion;
  }
  var systemDark = false;
  var systemReduced = false;
  try {
    systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    systemReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (error) {}
  var theme = themePref === 'dark' || (themePref === 'system' && systemDark) ? 'dark' : 'light';
  var motion = motionPref === 'reduced' || (motionPref === 'auto' && systemReduced) ? 'reduced' : 'standard';
  root.setAttribute('data-style', style);
  root.setAttribute('data-theme', theme);
  root.setAttribute('data-theme-preference', themePref);
  root.setAttribute('data-motion', motion);
  root.setAttribute('data-motion-preference', motionPref);
  root.style.colorScheme = theme;
  if (hasSaved && (saved.version !== version || saved.style !== style || saved.theme !== themePref || saved.motion !== motionPref)) {
    try { localStorage.setItem(storageKey, JSON.stringify({ version: version, style: style, theme: themePref, motion: motionPref })); } catch (error) {}
  }
})();`;
}
