export const READER_FONTS = [
  {
    id: 'serif',
    label: '宋体',
    family: '"Songti SC", "SimSun", "Noto Serif CJK SC", "Source Han Serif SC", serif',
  },
  {
    id: 'sans',
    label: '黑体',
    family: '"Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif',
  },
  {
    id: 'kai',
    label: '楷体',
    family: '"Kaiti SC", "KaiTi", "STKaiti", "Noto Serif CJK SC", serif',
  },
  {
    id: 'system',
    label: '系统默认',
    family: '"Segoe UI", "Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", sans-serif',
  },
] as const;

export const READER_LAYOUTS = [
  ['single', '单栏'],
  ['double', '双栏'],
  ['scroll', '滚动'],
] as const;

export const READER_THEMES = [
  ['auto', '跟随外观'],
  ['light', '浅色'],
  ['sepia', '米黄'],
  ['green', '护眼'],
  ['dark', '深色'],
] as const;

export const READER_TEXT_ALIGNS = [
  ['justify', '两端对齐'],
  ['start', '左对齐'],
] as const;

export const READER_PAGE_ANIMATIONS = [
  ['slide', '平滑滑动'],
  ['none', '无动画'],
] as const;

export const READER_FONT_SIZE = { min: 14, max: 32, step: 1, default: 18 } as const;
export const READER_LINE_HEIGHT = { min: 1.2, max: 2.4, step: 0.1, default: 1.75 } as const;
export const READER_PARAGRAPH_SPACING = { min: 0, max: 2, step: 0.1, default: 0.6 } as const;
export const READER_LETTER_SPACING = { min: 0, max: 0.08, step: 0.005, default: 0 } as const;
export const READER_MARGIN = { min: 16, max: 96, step: 4, default: 48 } as const;
export const READER_PAGE_WIDTH = { min: 480, max: 1000, step: 20, default: 720 } as const;
export const READER_COLUMN_GAP = { min: 2, max: 12, step: 1, default: 6 } as const;

export type ReaderFontFamily = (typeof READER_FONTS)[number]['id'];
export type ReaderLayout = (typeof READER_LAYOUTS)[number][0];
export type ReaderTheme = (typeof READER_THEMES)[number][0];
export type ReaderTextAlign = (typeof READER_TEXT_ALIGNS)[number][0];
export type ReaderPageAnimation = (typeof READER_PAGE_ANIMATIONS)[number][0];
export type PdfMode = 'continuous' | 'single';
export type PdfFit = 'width' | 'page';

export interface ReaderPreferences {
  fontFamily: ReaderFontFamily;
  fontSize: number;
  layout: ReaderLayout;
  theme: ReaderTheme;
  lineHeight: number;
  paragraphSpacing: number;
  letterSpacing: number;
  margin: number;
  pageWidth: number;
  columnGap: number;
  textAlign: ReaderTextAlign;
  pageAnimation: ReaderPageAnimation;
}

export interface PdfReaderSettings {
  mode: PdfMode;
  fit: PdfFit;
}

export interface ReaderUiState {
  navPinned: boolean;
  settingsPinned: boolean;
  navTab: string;
  settingsTab: string;
}

export interface ReaderPreferencesStore {
  global: ReaderPreferences;
  perResource: Record<string, ReaderPreferences>;
  pdf: PdfReaderSettings;
  perResourcePdf: Record<string, PdfReaderSettings>;
  ui: ReaderUiState;
}

export interface ReaderThemePalette {
  paper: string;
  ink: string;
  link: string;
  selectionBg: string;
  selectionInk: string;
  colorScheme: 'light' | 'dark';
}

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = {
  fontFamily: 'serif',
  fontSize: READER_FONT_SIZE.default,
  layout: 'single',
  theme: 'auto',
  lineHeight: READER_LINE_HEIGHT.default,
  paragraphSpacing: READER_PARAGRAPH_SPACING.default,
  letterSpacing: READER_LETTER_SPACING.default,
  margin: READER_MARGIN.default,
  pageWidth: READER_PAGE_WIDTH.default,
  columnGap: READER_COLUMN_GAP.default,
  textAlign: 'justify',
  pageAnimation: 'slide',
};

export const DEFAULT_PDF_SETTINGS: PdfReaderSettings = {
  mode: 'continuous',
  fit: 'width',
};

export const DEFAULT_READER_UI: ReaderUiState = {
  navPinned: false,
  settingsPinned: false,
  navTab: 'toc',
  settingsTab: 'theme',
};

export const READER_THEME_PALETTES: Record<Exclude<ReaderTheme, 'auto'>, ReaderThemePalette> = {
  light: {
    paper: '#ffffff',
    ink: '#1a1a1a',
    link: '#005fb8',
    selectionBg: 'rgba(0, 95, 184, .22)',
    selectionInk: '#1a1a1a',
    colorScheme: 'light',
  },
  sepia: {
    paper: '#f4ecd8',
    ink: '#4a3b2a',
    link: '#8a5a2b',
    selectionBg: 'rgba(138, 90, 43, .24)',
    selectionInk: '#4a3b2a',
    colorScheme: 'light',
  },
  green: {
    paper: '#e6f0e0',
    ink: '#26332a',
    link: '#2f6d4f',
    selectionBg: 'rgba(47, 109, 79, .24)',
    selectionInk: '#26332a',
    colorScheme: 'light',
  },
  dark: {
    paper: '#1d1b20',
    ink: '#e6e0e9',
    link: '#d0bcff',
    selectionBg: 'rgba(208, 188, 255, .28)',
    selectionInk: '#e6e0e9',
    colorScheme: 'dark',
  },
};

const fontIds = new Set<string>(READER_FONTS.map((f) => f.id));
const layoutIds = new Set<string>(READER_LAYOUTS.map(([id]) => id));
const themeIds = new Set<string>(READER_THEMES.map(([id]) => id));
const alignIds = new Set<string>(READER_TEXT_ALIGNS.map(([id]) => id));
const pageAnimationIds = new Set<string>(READER_PAGE_ANIMATIONS.map(([id]) => id));
const pdfModeIds = new Set<string>(['continuous', 'single']);
const pdfFitIds = new Set<string>(['width', 'page']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

interface NumericRange {
  min: number;
  max: number;
  step: number;
  default: number;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function roundNumber(value: number): number {
  return Number(value.toFixed(3));
}

function numericField(value: unknown, fallback: unknown, range: NumericRange): number {
  const requested = toNumber(value);
  if (requested !== null) {
    const clamped = Math.min(range.max, Math.max(range.min, requested));
    if (roundNumber(clamped) === range.default) return range.default;
    const snapped = range.min + Math.round((clamped - range.min) / range.step) * range.step;
    return roundNumber(Math.min(range.max, Math.max(range.min, snapped)));
  }
  const inherited = toNumber(fallback);
  if (inherited !== null) return roundNumber(Math.min(range.max, Math.max(range.min, inherited)));
  return range.default;
}

function choiceField<T extends string>(value: unknown, fallback: unknown, ids: Set<string>, defaultValue: T): T {
  if (typeof value === 'string' && ids.has(value)) return value as T;
  if (typeof fallback === 'string' && ids.has(fallback)) return fallback as T;
  return defaultValue;
}

function legacyLayout(value: unknown): ReaderLayout | null {
  if (typeof value !== 'string') return null;
  if (layoutIds.has(value)) return value as ReaderLayout;
  if (value === 'paginated') return 'single';
  return null;
}

export function normalizeReaderPreferences(
  input: unknown,
  fallback: Partial<ReaderPreferences> & { mode?: unknown } = DEFAULT_READER_PREFERENCES,
): ReaderPreferences {
  const base = (isRecord(fallback) ? fallback : DEFAULT_READER_PREFERENCES) as unknown as Record<string, unknown>;
  const value: Record<string, unknown> = isRecord(input) ? input : {};
  const layout =
    legacyLayout(value.layout)
    ?? legacyLayout(value.mode)
    ?? legacyLayout(base.layout)
    ?? legacyLayout(base.mode)
    ?? DEFAULT_READER_PREFERENCES.layout;

  return {
    fontFamily: choiceField(value.fontFamily, base.fontFamily, fontIds, DEFAULT_READER_PREFERENCES.fontFamily),
    fontSize: numericField(value.fontSize, base.fontSize, READER_FONT_SIZE),
    layout,
    theme: choiceField(value.theme, base.theme, themeIds, DEFAULT_READER_PREFERENCES.theme),
    lineHeight: numericField(value.lineHeight, base.lineHeight, READER_LINE_HEIGHT),
    paragraphSpacing: numericField(value.paragraphSpacing, base.paragraphSpacing, READER_PARAGRAPH_SPACING),
    letterSpacing: numericField(value.letterSpacing, base.letterSpacing, READER_LETTER_SPACING),
    margin: numericField(value.margin, base.margin, READER_MARGIN),
    pageWidth: numericField(value.pageWidth, base.pageWidth, READER_PAGE_WIDTH),
    columnGap: numericField(value.columnGap, base.columnGap, READER_COLUMN_GAP),
    textAlign: choiceField(value.textAlign, base.textAlign, alignIds, DEFAULT_READER_PREFERENCES.textAlign),
    pageAnimation: choiceField(
      value.pageAnimation,
      base.pageAnimation,
      pageAnimationIds,
      DEFAULT_READER_PREFERENCES.pageAnimation,
    ),
  };
}

export function resolveReaderPageAnimation(
  preferences: unknown,
  options: { reducedMotion?: boolean } = {},
): ReaderPageAnimation {
  if (options.reducedMotion) return 'none';
  return normalizeReaderPreferences(preferences).pageAnimation;
}

function normalizePdfSettings(input: unknown): PdfReaderSettings {
  const value = isRecord(input) ? input : {};
  return {
    mode: choiceField(value.mode, undefined, pdfModeIds, DEFAULT_PDF_SETTINGS.mode),
    fit: choiceField(value.fit, undefined, pdfFitIds, DEFAULT_PDF_SETTINGS.fit),
  };
}

function normalizeReaderUi(input: unknown): ReaderUiState {
  const value = isRecord(input) ? input : {};
  const text = (candidate: unknown, fallback: string) =>
    typeof candidate === 'string' && candidate.trim() ? candidate.trim().slice(0, 40) : fallback;
  return {
    navPinned: typeof value.navPinned === 'boolean' ? value.navPinned : DEFAULT_READER_UI.navPinned,
    settingsPinned: typeof value.settingsPinned === 'boolean'
      ? value.settingsPinned
      : DEFAULT_READER_UI.settingsPinned,
    navTab: text(value.navTab, DEFAULT_READER_UI.navTab),
    settingsTab: text(value.settingsTab, DEFAULT_READER_UI.settingsTab),
  };
}

export function normalizeReaderStore(input: unknown): ReaderPreferencesStore {
  const value = isRecord(input) ? input : {};
  const global = normalizeReaderPreferences(value.global);
  const pdf = normalizePdfSettings(value.pdf);
  const perResource: Record<string, ReaderPreferences> = {};
  if (isRecord(value.perResource)) {
    for (const [id, prefs] of Object.entries(value.perResource)) {
      if (id && isRecord(prefs)) perResource[id] = normalizeReaderPreferences(prefs, global);
    }
  }
  const perResourcePdf: Record<string, PdfReaderSettings> = {};
  if (isRecord(value.perResourcePdf)) {
    for (const [id, settings] of Object.entries(value.perResourcePdf)) {
      if (id && isRecord(settings)) perResourcePdf[id] = normalizePdfSettings({ ...pdf, ...settings });
    }
  }
  return {
    global,
    perResource,
    pdf,
    perResourcePdf,
    ui: normalizeReaderUi(value.ui),
  };
}

export function readerSettingsFor(store: unknown, resourceId: string): ReaderPreferences {
  const normalized = normalizeReaderStore(store);
  return normalized.perResource[resourceId] ?? normalized.global;
}

export function pdfSettingsFor(store: unknown, resourceId: string): PdfReaderSettings {
  const normalized = normalizeReaderStore(store);
  return normalized.perResourcePdf[resourceId] ?? normalized.pdf;
}

export function hasResourceReaderSettings(store: unknown, resourceId: string): boolean {
  const normalized = normalizeReaderStore(store);
  return Boolean(normalized.perResource[resourceId] || normalized.perResourcePdf[resourceId]);
}

export function withGlobalReaderSettings(
  store: unknown,
  preferences: Partial<ReaderPreferences>,
): ReaderPreferencesStore {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    global: normalizeReaderPreferences({ ...normalized.global, ...preferences }, normalized.global),
  };
}

export function withResourceReaderSettings(
  store: unknown,
  resourceId: string,
  preferences: Partial<ReaderPreferences>,
): ReaderPreferencesStore {
  const normalized = normalizeReaderStore(store);
  const current = normalized.perResource[resourceId] ?? normalized.global;
  return {
    ...normalized,
    perResource: {
      ...normalized.perResource,
      [resourceId]: normalizeReaderPreferences({ ...current, ...preferences }, normalized.global),
    },
  };
}

export function withoutResourceReaderSettings(store: unknown, resourceId: string): ReaderPreferencesStore {
  const normalized = normalizeReaderStore(store);
  const perResource = { ...normalized.perResource };
  const perResourcePdf = { ...normalized.perResourcePdf };
  delete perResource[resourceId];
  delete perResourcePdf[resourceId];
  return { ...normalized, perResource, perResourcePdf };
}

export function withResourcePdfSettings(
  store: unknown,
  resourceId: string,
  settings: Partial<PdfReaderSettings>,
): ReaderPreferencesStore {
  const normalized = normalizeReaderStore(store);
  const current = normalized.perResourcePdf[resourceId] ?? normalized.pdf;
  return {
    ...normalized,
    perResourcePdf: {
      ...normalized.perResourcePdf,
      [resourceId]: normalizePdfSettings({ ...current, ...(isRecord(settings) ? settings : {}) }),
    },
  };
}

export function withPdfReaderSettings(
  store: unknown,
  settings: Partial<PdfReaderSettings>,
): ReaderPreferencesStore {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    pdf: normalizePdfSettings({ ...normalized.pdf, ...(isRecord(settings) ? settings : {}) }),
  };
}

export function withReaderUi(store: unknown, ui: Partial<ReaderUiState>): ReaderPreferencesStore {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    ui: normalizeReaderUi({ ...normalized.ui, ...(isRecord(ui) ? ui : {}) }),
  };
}

export function readerFont(preferences: unknown) {
  const normalized = normalizeReaderPreferences(preferences);
  return READER_FONTS.find((font) => font.id === normalized.fontFamily) ?? READER_FONTS[0];
}

export function readerThemePalette(theme: string): ReaderThemePalette | null {
  if (theme === 'auto') return null;
  return (READER_THEME_PALETTES as Record<string, ReaderThemePalette | undefined>)[theme] ?? null;
}

function cssColor(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export function readerStyleText(
  preferences: unknown,
  colors: Partial<ReaderThemePalette> = {},
): string {
  const normalized = normalizeReaderPreferences(preferences);
  const family = readerFont(normalized).family;
  const palette = colors && typeof colors === 'object' ? colors : {};
  const paper = cssColor(palette.paper);
  const ink = cssColor(palette.ink);
  const link = cssColor(palette.link);
  const selectionBg = cssColor(palette.selectionBg);
  const selectionInk = cssColor(palette.selectionInk);
  const colorScheme = cssColor(palette.colorScheme);
  const htmlDeclarations = ['font-size: ' + normalized.fontSize + 'px !important'];
  if (colorScheme) htmlDeclarations.push('color-scheme: ' + colorScheme + ' !important');
  const parts = [
    'html { ' + htmlDeclarations.join('; ') + '; }',
    'body { font-family: ' + family + ' !important; line-height: ' + normalized.lineHeight
      + ' !important; letter-spacing: ' + normalized.letterSpacing + 'em !important; text-align: '
      + normalized.textAlign + ' !important; }',
    'body :where(p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, td, th) '
      + '{ font-family: ' + family + ' !important; }',
    'body :where(p, li, blockquote, dd, dt) { line-height: ' + normalized.lineHeight
      + ' !important; text-align: ' + normalized.textAlign + ' !important; }',
    'body :where(p) { margin-block-start: 0 !important; margin-block-end: '
      + normalized.paragraphSpacing + 'em !important; }',
  ];
  if (paper || ink) {
    const declarations: string[] = [];
    if (paper) declarations.push('background: ' + paper + ' !important');
    if (ink) declarations.push('color: ' + ink + ' !important');
    parts.push('html, body { ' + declarations.join('; ') + '; }');
  }
  if (link) parts.push('a { color: ' + link + ' !important; text-decoration: underline !important; }');
  if (selectionBg || selectionInk) {
    const declarations: string[] = [];
    if (selectionBg) declarations.push('background: ' + selectionBg + ' !important');
    if (selectionInk) declarations.push('color: ' + selectionInk + ' !important');
    parts.push('::selection { ' + declarations.join('; ') + '; }');
  }
  return parts.join('\n') + '\n';
}

export type ReaderPrefPatch =
  | { scope: 'resource'; sourceId: string; preferences: Partial<ReaderPreferences> }
  | { scope: 'resourcePdf'; sourceId: string; pdfSettings: Partial<PdfReaderSettings> }
  | { scope: 'global'; preferences: Partial<ReaderPreferences> }
  | { scope: 'resetResource'; sourceId: string }
  | { scope: 'makeGlobal'; sourceId: string; preferences?: Partial<ReaderPreferences>; pdfSettings?: Partial<PdfReaderSettings> }
  | { scope: 'pdf'; pdfSettings: Partial<PdfReaderSettings> }
  | { scope: 'ui'; ui: Partial<ReaderUiState> }
  | { scope: 'resetGlobalDefaults' };

export type ReaderPreferenceEditPatch = Extract<ReaderPrefPatch, { scope: 'global' | 'pdf' }>;

/** 将连续的同作用域编辑合并成更少的保存补丁。 */
export function mergeReaderPreferenceEdits(
  queue: readonly ReaderPreferenceEditPatch[],
  incoming: readonly ReaderPreferenceEditPatch[],
): ReaderPreferenceEditPatch[] {
  const merged: ReaderPreferenceEditPatch[] = queue.map((edit) =>
    edit.scope === 'global'
      ? { scope: 'global', preferences: { ...edit.preferences } }
      : { scope: 'pdf', pdfSettings: { ...edit.pdfSettings } },
  );
  for (const edit of incoming) {
    const last = merged[merged.length - 1];
    if (last?.scope === 'global' && edit.scope === 'global') {
      last.preferences = { ...last.preferences, ...edit.preferences };
    } else if (last?.scope === 'pdf' && edit.scope === 'pdf') {
      last.pdfSettings = { ...last.pdfSettings, ...edit.pdfSettings };
    } else {
      merged.push(
        edit.scope === 'global'
          ? { scope: 'global', preferences: { ...edit.preferences } }
          : { scope: 'pdf', pdfSettings: { ...edit.pdfSettings } },
      );
    }
  }
  return merged;
}

/** 在 UI 中即时应用待保存补丁，保持乐观预览与最终落盘一致。 */
export function applyReaderPreferenceEdits(
  store: unknown,
  edits: readonly ReaderPreferenceEditPatch[],
): ReaderPreferencesStore {
  let next = normalizeReaderStore(store);
  for (const edit of edits) {
    next = edit.scope === 'global'
      ? withGlobalReaderSettings(next, edit.preferences)
      : withPdfReaderSettings(next, edit.pdfSettings);
  }
  return next;
}

export interface ReaderPreferenceStorage {
  getReaderPreferences(): Promise<ReaderPreferencesStore>;
  saveReaderPreferences(input: unknown): Promise<ReaderPreferencesStore>;
}

export async function applyReaderPrefPatch(
  repo: ReaderPreferenceStorage,
  patch: ReaderPrefPatch,
): Promise<ReaderPreferencesStore> {
  let store = await repo.getReaderPreferences();
  if (patch.scope === 'resource') {
    store = withResourceReaderSettings(store, patch.sourceId, patch.preferences);
  } else if (patch.scope === 'resourcePdf') {
    store = withResourcePdfSettings(store, patch.sourceId, patch.pdfSettings);
  } else if (patch.scope === 'global') {
    store = withGlobalReaderSettings(store, patch.preferences);
  } else if (patch.scope === 'resetResource') {
    store = withoutResourceReaderSettings(store, patch.sourceId);
  } else if (patch.scope === 'makeGlobal') {
    const nextPrefs = patch.preferences ?? readerSettingsFor(store, patch.sourceId);
    const nextPdf = patch.pdfSettings ?? pdfSettingsFor(store, patch.sourceId);
    store = withPdfReaderSettings(
      withGlobalReaderSettings(withoutResourceReaderSettings(store, patch.sourceId), nextPrefs),
      nextPdf,
    );
  } else if (patch.scope === 'pdf') {
    store = withPdfReaderSettings(store, patch.pdfSettings);
  } else if (patch.scope === 'ui') {
    store = withReaderUi(store, patch.ui);
  } else if (patch.scope === 'resetGlobalDefaults') {
    store = withPdfReaderSettings(
      withGlobalReaderSettings(store, DEFAULT_READER_PREFERENCES),
      DEFAULT_PDF_SETTINGS,
    );
  }
  return repo.saveReaderPreferences(store);
}

export function resolveReaderStateForSource(store: ReaderPreferencesStore, sourceId: string) {
  return {
    preferences: readerSettingsFor(store, sourceId),
    customized: hasResourceReaderSettings(store, sourceId),
    pdfSettings: pdfSettingsFor(store, sourceId),
    ui: store.ui,
  };
}

export async function pruneSourcePreferences(
  executor: {
    get<T extends Record<string, unknown>>(
      sql: string,
      params?: readonly (string | number | bigint | Uint8Array | ArrayBuffer | null)[],
    ): Promise<T | undefined>;
    run(
      sql: string,
      params?: readonly (string | number | bigint | Uint8Array | ArrayBuffer | null)[],
    ): Promise<unknown>;
  },
  sourceIds: readonly string[],
  timestamp: number,
): Promise<void> {
  if (!sourceIds.length) return;
  const row = await executor.get<{ value_json: string }>(
    'SELECT value_json FROM settings WHERE key = ?',
    ['reader-preferences'],
  );
  if (!row?.value_json) return;
  let store: ReaderPreferencesStore;
  try {
    store = normalizeReaderStore(JSON.parse(row.value_json));
  } catch {
    return;
  }
  let changed = false;
  for (const id of sourceIds) {
    if (Object.hasOwn(store.perResource, id) || Object.hasOwn(store.perResourcePdf, id)) {
      store = withoutResourceReaderSettings(store, id);
      changed = true;
    }
  }
  if (changed) {
    await executor.run(
      'INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at',
      ['reader-preferences', JSON.stringify(store), timestamp],
    );
  }
}

