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

export const READER_MODES = Object.freeze([
  ['paginated', '分页阅读'],
  ['scroll', '滚动阅读'],
]);

export const READER_FONT_SIZE = Object.freeze({ min: 14, max: 32, step: 1, default: 18 });

export const DEFAULT_READER_PREFERENCES = Object.freeze({
  fontFamily: 'serif',
  fontSize: READER_FONT_SIZE.default,
  mode: 'paginated',
});

const fontIds = new Set(READER_FONTS.map(font => font.id));
const modeIds = new Set(READER_MODES.map(([id]) => id));
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
let channel;

function settingsChannel() {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('zhiyu-reader-settings') : null;
  return channel;
}

export function normalizeReaderPreferences(input, fallback = DEFAULT_READER_PREFERENCES) {
  const base = isRecord(fallback) ? fallback : DEFAULT_READER_PREFERENCES;
  const value = isRecord(input) ? input : {};
  const requestedSize = Number(value.fontSize ?? base.fontSize);
  const fontSize = Number.isFinite(requestedSize)
    ? Math.min(READER_FONT_SIZE.max, Math.max(READER_FONT_SIZE.min,
      Math.round(requestedSize / READER_FONT_SIZE.step) * READER_FONT_SIZE.step))
    : base.fontSize;
  return {
    fontFamily: fontIds.has(value.fontFamily) ? value.fontFamily : base.fontFamily,
    fontSize,
    mode: modeIds.has(value.mode) ? value.mode : base.mode,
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
  return { global, perResource };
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
    global: normalizeReaderPreferences(preferences, normalized.global),
    perResource: normalized.perResource,
  };
}

export function withResourceReaderSettings(store, resourceId, preferences) {
  const normalized = normalizeReaderStore(store);
  return {
    global: normalized.global,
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
  return { global: normalized.global, perResource };
}

export function readerFont(preferences) {
  const normalized = normalizeReaderPreferences(preferences);
  return READER_FONTS.find(font => font.id === normalized.fontFamily) ?? READER_FONTS[0];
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
    'body { font-family: ' + family + ' !important; }',
    'body :where(p, li, blockquote, dd, dt, h1, h2, h3, h4, h5, h6, figcaption, td, th) '
      + '{ font-family: ' + family + ' !important; }',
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
