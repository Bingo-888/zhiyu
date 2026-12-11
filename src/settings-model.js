/**
 * 设置页纯逻辑模型（DOM-free，可在 Node 中单元测试）。
 *
 * 负责定义五大设置分类、子路由规范化、响应式 Master-Detail / Hub-and-Spoke
 * 解析、一级分类入口摘要以及本地存储分段占比计算。
 */

import { formatSize } from './resource-state.js';
import {
  READER_THEMES,
  normalizeReaderStore,
  readerFont,
} from './reader-preferences.js';

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.5.1';
export const DEFAULT_SETTINGS_CATEGORY = 'appearance';

export const SETTINGS_CATEGORIES = Object.freeze([
  Object.freeze({
    id: 'appearance',
    title: '外观',
    description: '浅色、深色、跟随系统与界面动效设置',
    glyph: 'palette',
  }),
  Object.freeze({
    id: 'reading',
    title: '阅读偏好',
    description: '字体、主题、排版间距与 PDF 默认设置',
    glyph: 'book',
  }),
  Object.freeze({
    id: 'models',
    title: '模型接口',
    description: '连接大模型与视频转写服务',
    glyph: 'ai',
  }),
  Object.freeze({
    id: 'storage',
    title: '本地存储',
    description: '本地资料、缓存占用与残留清理',
    glyph: 'storage',
  }),
  Object.freeze({
    id: 'about',
    title: '关于与许可',
    description: '应用版本与开源许可证',
    glyph: 'info',
  }),
]);

const CATEGORY_MAP = new Map(SETTINGS_CATEGORIES.map(category => [category.id, category]));

export function getSettingsCategory(id) {
  if (typeof id !== 'string') return null;
  return CATEGORY_MAP.get(id.trim()) ?? null;
}

export function normalizeSettingsCategory(rawCategory) {
  if (typeof rawCategory !== 'string') return '';
  const candidate = rawCategory.trim();
  return CATEGORY_MAP.has(candidate) ? candidate : '';
}

export function settingsCategoryHref(id) {
  const normalized = normalizeSettingsCategory(id) || DEFAULT_SETTINGS_CATEGORY;
  return '#settings/' + normalized;
}

export function resolveSettingsRoute(rawCategory, { wide = false } = {}) {
  const normalized = normalizeSettingsCategory(rawCategory);
  if (wide) {
    return {
      mode: 'master-detail',
      category: normalized || DEFAULT_SETTINGS_CATEGORY,
      isDefault: !normalized,
    };
  }
  if (normalized) {
    return {
      mode: 'detail',
      category: normalized,
      isDefault: false,
    };
  }
  return {
    mode: 'hub',
    category: '',
    isDefault: true,
  };
}

const THEME_LABELS = new Map(READER_THEMES);

export function formatStorageBytes(bytes) {
  return Number(bytes) > 0 ? formatSize(bytes) : '0 B';
}

function appearanceSummary(preference, resolvedMode, resolvedMotion = 'standard') {
  const current = resolvedMode === 'dark' ? '深色' : '浅色';
  const base = preference === 'light'
    ? '始终浅色'
    : preference === 'dark'
      ? '始终深色'
      : '跟随系统（当前' + current + '）';
  return resolvedMotion === 'reduce' ? base + ' · 减弱动效' : base;
}

function readingSummary(reader) {
  const global = normalizeReaderStore(reader).global;
  const fontLabel = readerFont(global).label;
  const themeLabel = THEME_LABELS.get(global.theme) || '跟随外观';
  return fontLabel + ' · ' + global.fontSize + ' px · ' + themeLabel;
}

function modelsSummary(profiles) {
  const count = Array.isArray(profiles) ? profiles.length : 0;
  return count > 0 ? '已配置 ' + count + ' 个接口' : '尚未配置模型接口';
}

function storageEntrySummary(storage) {
  if (!storage) return '正在统计…';
  if (storage.error) return '无法读取用量';
  const total = formatStorageBytes(storage.usageBytes);
  const orphanCount = Number(storage.orphans?.total) || 0;
  return orphanCount > 0 ? total + ' · 发现 ' + orphanCount + ' 项残留' : total;
}

export function settingsCategorySummaries({
  appearancePreference = 'auto',
  resolvedMode = 'light',
  motionPreference = 'auto',
  resolvedMotion = 'standard',
  reader = null,
  profiles = [],
  storage = null,
  version = APP_VERSION,
} = {}) {
  const effectiveMotion = resolvedMotion === 'reduce' || motionPreference === 'reduce'
    ? 'reduce'
    : 'standard';
  return {
    appearance: appearanceSummary(appearancePreference, resolvedMode, effectiveMotion),
    reading: readingSummary(reader),
    models: modelsSummary(profiles),
    storage: storageEntrySummary(storage),
    about: 'v' + (version || APP_VERSION) + ' · 开源许可证',
  };
}

function nonNegativeBytes(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function roundPercent(part, total) {
  if (total <= 0 || part <= 0) return 0;
  return Math.min(100, Math.max(0, Number(((part / total) * 100).toFixed(1))));
}

export function storageBreakdown(summary = {}) {
  const sourcesBytes = nonNegativeBytes(summary?.files?.sources?.bytes);
  const coversBytes = nonNegativeBytes(summary?.files?.covers?.bytes);
  const rawUsage = nonNegativeBytes(summary?.usageBytes);
  const totalBytes = Math.max(rawUsage, sourcesBytes + coversBytes);
  const otherBytes = Math.max(0, totalBytes - sourcesBytes - coversBytes);
  const quotaBytes = nonNegativeBytes(summary?.quotaBytes);
  const overQuota = quotaBytes > 0 && rawUsage > quotaBytes;
  const quotaPercent = quotaBytes > 0
    ? Math.min(100, Number(((rawUsage / quotaBytes) * 100).toFixed(1)))
    : 0;

  return {
    totalBytes,
    quotaBytes,
    quotaPercent,
    overQuota,
    empty: totalBytes === 0,
    segments: [
      { id: 'sources', label: '项目资料', bytes: sourcesBytes, percent: roundPercent(sourcesBytes, totalBytes) },
      { id: 'covers', label: '封面缩略图', bytes: coversBytes, percent: roundPercent(coversBytes, totalBytes) },
      { id: 'other', label: '其他数据', bytes: otherBytes, percent: roundPercent(otherBytes, totalBytes) },
    ],
  };
}
