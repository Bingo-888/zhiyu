export const READER_FONTS = Object.freeze([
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
]);

export const READER_LAYOUTS = Object.freeze([
  ['single', '单栏'],
  ['double', '双栏'],
  ['scroll', '滚动'],
]);

export const READER_THEMES = Object.freeze([
  ['auto', '跟随外观'],
  ['light', '浅色'],
  ['sepia', '米黄'],
  ['green', '护眼'],
  ['dark', '深色'],
]);

export const READER_TEXT_ALIGNS = Object.freeze([
  ['justify', '两端对齐'],
  ['start', '左对齐'],
]);

export const READER_PAGE_ANIMATIONS = Object.freeze([
  ['slide', '平滑滑动'],
  ['none', '无动画'],
]);

export const READER_FONT_SIZE = Object.freeze({ min: 14, max: 32, step: 1, default: 18 });
export const READER_LINE_HEIGHT = Object.freeze({ min: 1.2, max: 2.4, step: 0.1, default: 1.75 });
export const READER_PARAGRAPH_SPACING = Object.freeze({ min: 0, max: 2, step: 0.1, default: 0.6 });
export const READER_LETTER_SPACING = Object.freeze({ min: 0, max: 0.08, step: 0.005, default: 0 });
export const READER_MARGIN = Object.freeze({ min: 16, max: 96, step: 4, default: 48 });
export const READER_PAGE_WIDTH = Object.freeze({ min: 480, max: 1000, step: 20, default: 720 });
export const READER_COLUMN_GAP = Object.freeze({ min: 2, max: 12, step: 1, default: 6 });

export const DEFAULT_READER_PREFERENCES = Object.freeze({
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
});

export const DEFAULT_PDF_SETTINGS = Object.freeze({
  mode: 'continuous',
  fit: 'width',
});

export const DEFAULT_READER_UI = Object.freeze({
  navPinned: false,
  settingsPinned: false,
  navTab: 'toc',
  settingsTab: 'theme',
});

export const READER_THEME_PALETTES = Object.freeze({
  light: Object.freeze({
    paper: '#ffffff',
    ink: '#1a1a1a',
    link: '#005fb8',
    selectionBg: 'rgba(0, 95, 184, .22)',
    selectionInk: '#1a1a1a',
    colorScheme: 'light',
  }),
  sepia: Object.freeze({
    paper: '#f4ecd8',
    ink: '#4a3b2a',
    link: '#8a5a2b',
    selectionBg: 'rgba(138, 90, 43, .24)',
    selectionInk: '#4a3b2a',
    colorScheme: 'light',
  }),
  green: Object.freeze({
    paper: '#e6f0e0',
    ink: '#26332a',
    link: '#2f6d4f',
    selectionBg: 'rgba(47, 109, 79, .24)',
    selectionInk: '#26332a',
    colorScheme: 'light',
  }),
  dark: Object.freeze({
    paper: '#1d1b20',
    ink: '#e6e0e9',
    link: '#d0bcff',
    selectionBg: 'rgba(208, 188, 255, .28)',
    selectionInk: '#e6e0e9',
    colorScheme: 'dark',
  }),
});

const fontIds = new Set(READER_FONTS.map(font => font.id));
const layoutIds = new Set(READER_LAYOUTS.map(([id]) => id));
const themeIds = new Set(READER_THEMES.map(([id]) => id));
const alignIds = new Set(READER_TEXT_ALIGNS.map(([id]) => id));
const pageAnimationIds = new Set(READER_PAGE_ANIMATIONS.map(([id]) => id));
const pdfModeIds = new Set(['continuous', 'single']);
const pdfFitIds = new Set(['width', 'page']);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
let channel;

function settingsChannel() {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('zhiyu-reader-settings') : null;
  return channel;
}

function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim()) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function roundNumber(value) {
  return Number(value.toFixed(3));
}

function numericField(value, fallback, range) {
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

function choiceField(value, fallback, ids, defaultValue) {
  if (ids.has(value)) return value;
  if (ids.has(fallback)) return fallback;
  return defaultValue;
}

// 0.2.0 persisted `mode`; map it to the current layout vocabulary.
function legacyLayout(value) {
  if (layoutIds.has(value)) return value;
  if (value === 'scroll') return 'scroll';
  if (value === 'paginated') return 'single';
  return null;
}

function layoutField(value, base) {
  return legacyLayout(value.layout)
    ?? legacyLayout(value.mode)
    ?? legacyLayout(base.layout)
    ?? legacyLayout(base.mode)
    ?? DEFAULT_READER_PREFERENCES.layout;
}

export function normalizeReaderPreferences(input, fallback = DEFAULT_READER_PREFERENCES) {
  const base = isRecord(fallback) ? fallback : DEFAULT_READER_PREFERENCES;
  const value = isRecord(input) ? input : {};
  const layout = layoutField(value, base);
  const normalized = {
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
  return normalized;
}

export function resolveReaderPageAnimation(preferences, { reducedMotion = false } = {}) {
  if (reducedMotion) return 'none';
  return normalizeReaderPreferences(preferences).pageAnimation;
}

function normalizePdfSettings(input) {
  const value = isRecord(input) ? input : {};
  return {
    mode: choiceField(value.mode, undefined, pdfModeIds, DEFAULT_PDF_SETTINGS.mode),
    fit: choiceField(value.fit, undefined, pdfFitIds, DEFAULT_PDF_SETTINGS.fit),
  };
}

function normalizeReaderUi(input) {
  const value = isRecord(input) ? input : {};
  const text = (candidate, fallback) => typeof candidate === 'string' && candidate.trim()
    ? candidate.trim().slice(0, 40) : fallback;
  return {
    navPinned: typeof value.navPinned === 'boolean' ? value.navPinned : DEFAULT_READER_UI.navPinned,
    settingsPinned: typeof value.settingsPinned === 'boolean'
      ? value.settingsPinned : DEFAULT_READER_UI.settingsPinned,
    navTab: text(value.navTab, DEFAULT_READER_UI.navTab),
    settingsTab: text(value.settingsTab, DEFAULT_READER_UI.settingsTab),
  };
}

export function normalizeReaderStore(input) {
  const value = isRecord(input) ? input : {};
  const global = normalizeReaderPreferences(value.global);
  const perResource = {};
  if (isRecord(value.perResource)) {
    for (const [id, preferences] of Object.entries(value.perResource)) {
      if (id && isRecord(preferences)) perResource[id] = normalizeReaderPreferences(preferences, global);
    }
  }
  return {
    global,
    perResource,
    pdf: normalizePdfSettings(value.pdf),
    ui: normalizeReaderUi(value.ui),
  };
}

export function readerSettingsFor(store, resourceId) {
  const normalized = normalizeReaderStore(store);
  return normalized.perResource[resourceId] ?? normalized.global;
}

export function hasResourceReaderSettings(store, resourceId) {
  const normalized = normalizeReaderStore(store);
  return Boolean(normalized.perResource[resourceId]);
}

export function withGlobalReaderSettings(store, preferences) {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    global: normalizeReaderPreferences(preferences, normalized.global),
  };
}

export function withResourceReaderSettings(store, resourceId, preferences) {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    perResource: {
      ...normalized.perResource,
      [resourceId]: normalizeReaderPreferences(preferences, normalized.global),
    },
  };
}

export function withoutResourceReaderSettings(store, resourceId) {
  const normalized = normalizeReaderStore(store);
  const perResource = { ...normalized.perResource };
  delete perResource[resourceId];
  return { ...normalized, perResource };
}

export function withPdfReaderSettings(store, settings) {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    pdf: normalizePdfSettings({ ...normalized.pdf, ...(isRecord(settings) ? settings : {}) }),
  };
}

export function withReaderUi(store, ui) {
  const normalized = normalizeReaderStore(store);
  return {
    ...normalized,
    ui: normalizeReaderUi({ ...normalized.ui, ...(isRecord(ui) ? ui : {}) }),
  };
}

export function readerFont(preferences) {
  const normalized = normalizeReaderPreferences(preferences);
  return READER_FONTS.find(font => font.id === normalized.fontFamily) ?? READER_FONTS[0];
}

export function readerThemePalette(theme) {
  return READER_THEME_PALETTES[theme] ?? null;
}

function cssColor(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : '';
}

export function readerStyleText(preferences, colors = {}) {
  const normalized = normalizeReaderPreferences(preferences);
  const family = readerFont(normalized).family;
  // Theme colors are opt-in: callers without a palette keep the original typography-only output.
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
    const declarations = [];
    if (paper) declarations.push('background: ' + paper + ' !important');
    if (ink) declarations.push('color: ' + ink + ' !important');
    parts.push('html, body { ' + declarations.join('; ') + '; }');
  }
  if (link) parts.push('a { color: ' + link + ' !important; text-decoration: underline !important; }');
  if (selectionBg || selectionInk) {
    const declarations = [];
    if (selectionBg) declarations.push('background: ' + selectionBg + ' !important');
    if (selectionInk) declarations.push('color: ' + selectionInk + ' !important');
    parts.push('::selection { ' + declarations.join('; ') + '; }');
  }
  return parts.join('\n') + '\n';
}

export function publishReaderSettings(store) {
  settingsChannel()?.postMessage(normalizeReaderStore(store));
}

export function watchReaderSettings(listener) {
  const active = settingsChannel();
  if (!active) return () => {};
  const receive = event => listener(normalizeReaderStore(event.data));
  active.addEventListener('message', receive);
  return () => active.removeEventListener('message', receive);
}
