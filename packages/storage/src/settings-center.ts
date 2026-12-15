import {
  AI_PROVIDER_KIND_LABELS,
  activeAiProvider,
  type AiProvider,
  type AiSettings,
} from './ai-settings.js';
import { formatStorageBytes } from './format.js';
import {
  normalizeReaderStore,
  readerFont,
  type ReaderPreferencesStore,
  type ReaderTheme,
} from './reader-preferences.js';
import type { StorageSummary } from './types.js';

export const SETTINGS_CATEGORY_IDS = [
  'appearance',
  'reading',
  'models',
  'storage',
  'about',
] as const;

export type SettingsCategoryId = (typeof SETTINGS_CATEGORY_IDS)[number];
export type SettingsCategoryGlyph = 'appearance' | 'reading' | 'models' | 'storage' | 'about';

export interface SettingsCategory {
  id: SettingsCategoryId;
  title: string;
  description: string;
  glyph: SettingsCategoryGlyph;
}

export const SETTINGS_CATEGORIES: readonly SettingsCategory[] = [
  {
    id: 'appearance',
    title: '外观',
    description: '主题、界面风格与动效',
    glyph: 'appearance',
  },
  {
    id: 'reading',
    title: '阅读偏好',
    description: '字体、排版间距与 PDF 默认设置',
    glyph: 'reading',
  },
  {
    id: 'models',
    title: '模型接口',
    description: '多厂商模型、请求方式与视频转写状态',
    glyph: 'models',
  },
  {
    id: 'storage',
    title: '本地存储',
    description: '已用空间、数据分解与残留清理',
    glyph: 'storage',
  },
  {
    id: 'about',
    title: '关于与许可',
    description: '应用版本、本地离线说明与开源许可证',
    glyph: 'about',
  },
] as const;

export const DEFAULT_SETTINGS_CATEGORY: SettingsCategoryId = 'appearance';
export const SETTINGS_WIDE_BREAKPOINT = 960;

export function normalizeSettingsCategory(raw: unknown): SettingsCategoryId | '' {
  if (typeof raw !== 'string') return '';
  const candidate = raw.trim();
  return (SETTINGS_CATEGORY_IDS as readonly string[]).includes(candidate)
    ? candidate as SettingsCategoryId
    : '';
}

export function settingsPathForCategory(raw: unknown): string {
  const category = normalizeSettingsCategory(raw);
  return category ? `/settings/${category}` : '/settings';
}

export function settingsCategoryFromPath(rawPath: unknown): SettingsCategoryId | '' {
  if (typeof rawPath !== 'string') return '';
  const pathname = rawPath.split(/[?#]/, 1)[0].replace(/\/+$/, '') || '/';
  if (pathname === '/settings') return '';
  const match = /^\/settings\/([^/]+)$/.exec(pathname);
  if (!match) return '';
  try {
    return normalizeSettingsCategory(decodeURIComponent(match[1]));
  } catch {
    return '';
  }
}

export type SettingsLayoutMode = 'master-detail' | 'hub' | 'spoke';

export interface SettingsView {
  layout: SettingsLayoutMode;
  selectedCategory: SettingsCategoryId | '';
  activeCategory: SettingsCategoryId | '';
  isWide: boolean;
}

/** 宽屏始终左右分栏；窄屏无分类为 Hub，有分类为带返回的 Spoke。 */
export function resolveSettingsView(
  viewportWidth: number,
  selectedCategory: unknown,
): SettingsView {
  const selected = normalizeSettingsCategory(selectedCategory);
  const width = Number.isFinite(viewportWidth) ? Math.max(0, Number(viewportWidth)) : 0;
  if (width >= SETTINGS_WIDE_BREAKPOINT) {
    return {
      layout: 'master-detail',
      selectedCategory: selected,
      activeCategory: selected || DEFAULT_SETTINGS_CATEGORY,
      isWide: true,
    };
  }
  if (selected) {
    return {
      layout: 'spoke',
      selectedCategory: selected,
      activeCategory: selected,
      isWide: false,
    };
  }
  return {
    layout: 'hub',
    selectedCategory: '',
    activeCategory: '',
    isWide: false,
  };
}

export type SettingsTransitionDirection = 'none' | 'forward' | 'back';

export function settingsTransitionDirection(
  previousCategory: unknown,
  nextCategory: unknown,
): SettingsTransitionDirection {
  const previous = normalizeSettingsCategory(previousCategory);
  const next = normalizeSettingsCategory(nextCategory);
  if (previous === next) return 'none';
  if (!next) return 'back';
  if (!previous) return 'forward';
  return SETTINGS_CATEGORY_IDS.indexOf(next) >= SETTINGS_CATEGORY_IDS.indexOf(previous)
    ? 'forward'
    : 'back';
}

/** 原生窄屏二级分类返回 Hub；Hub 与宽屏双栏把返回交还系统。 */
export function settingsBackAction(
  viewportWidth: number,
  selectedCategory: unknown,
): 'hub' | 'exit' {
  return resolveSettingsView(viewportWidth, selectedCategory).layout === 'spoke' ? 'hub' : 'exit';
}

export const READER_THEME_LABELS: Readonly<Record<ReaderTheme, string>> = {
  auto: '跟随外观',
  light: '纸白',
  sepia: '米黄',
  green: '护眼',
  dark: '夜间',
};

export function describeReaderSettings(store: ReaderPreferencesStore | null | undefined): string {
  const normalized = normalizeReaderStore(store);
  const prefs = normalized.global;
  return [
    readerFont(prefs).label,
    `${prefs.fontSize} px`,
    READER_THEME_LABELS[prefs.theme],
  ].join(' · ');
}

export type SettingsLoadState = 'ready' | 'loading' | 'error';

export function describeAiSettings(
  settings: AiSettings | null | undefined,
  state: SettingsLoadState = settings ? 'ready' : 'loading',
): string {
  if (state === 'error') return '无法读取模型接口';
  if (!settings) return '正在读取模型接口…';
  const count = settings.providers.length;
  if (count === 0) return '尚未配置模型接口';
  const active = activeAiProvider(settings);
  return active
    ? `已配置 ${count} 个接口 · 当前 ${active.name}`
    : `已配置 ${count} 个接口`;
}

export function describeStorageUsage(
  summary: StorageSummary | null | undefined,
  state: SettingsLoadState = summary ? 'ready' : 'loading',
): string {
  if (state === 'error') return '无法读取用量';
  if (!summary) return '正在统计…';
  const total = formatStorageBytes(summary.usageBytes);
  return summary.orphans.total > 0
    ? `${total} · 发现 ${summary.orphans.total} 项残留`
    : `${total} · 无残留`;
}

export function normalizeAppVersion(raw: unknown): string {
  if (typeof raw !== 'string') return '0.0.0';
  const candidate = raw.trim().replace(/^v/i, '');
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(candidate)
    ? candidate
    : '0.0.0';
}

export function describeAboutSettings(version: unknown): string {
  return `v${normalizeAppVersion(version)} · 本地离线`;
}

export interface AiProviderDisplay {
  protocolLabel: string;
  modelLabel: string;
  keySaved: boolean;
  keyLabel: string;
  videoTranscriptionLabel: string;
}

/**
 * 0.6.1 只读取已导入的 SRT/VTT 字幕或逐字稿，不新增自动转写协议；
 * 因此每个模型条目都如实显示视频转写尚未启用。
 */
export function describeAiProvider(provider: AiProvider): AiProviderDisplay {
  const keySaved = Boolean(provider.apiKey.trim());
  return {
    protocolLabel: AI_PROVIDER_KIND_LABELS[provider.kind],
    modelLabel: `模型：${provider.model}`,
    keySaved,
    keyLabel: keySaved ? '密钥已保存' : '未保存密钥',
    videoTranscriptionLabel: '视频转写：未启用（使用已导入字幕）',
  };
}

export type StorageBreakdownSegmentId = 'sources' | 'covers' | 'other';

export interface StorageBreakdownSegment {
  id: StorageBreakdownSegmentId;
  label: '资料' | '封面' | '其他数据';
  bytes: number;
  percent: number;
  count: number | null;
}

export interface StorageBreakdown {
  totalBytes: number;
  quotaBytes: number;
  quotaPercent: number;
  remainingBytes: number;
  overQuota: boolean;
  empty: boolean;
  segments: StorageBreakdownSegment[];
}

function nonNegativeBytes(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function roundPercent(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0;
  return Math.min(100, Number(((part / total) * 100).toFixed(1)));
}

/**
 * 将浏览器估算用量、资料、封面与其他数据（数据库及运行数据）整理为
 * 可读的分段条；分段之和始终等于“已用空间”。
 */
export function storageBreakdown(summary: StorageSummary | null | undefined): StorageBreakdown {
  const sourcesBytes = nonNegativeBytes(summary?.files?.sources?.bytes);
  const coversBytes = nonNegativeBytes(summary?.files?.covers?.bytes);
  const rawUsage = nonNegativeBytes(summary?.usageBytes);
  const measured = nonNegativeBytes(summary?.measuredBytes);
  const totalBytes = Math.max(rawUsage, measured, sourcesBytes + coversBytes);
  const otherBytes = Math.max(0, totalBytes - sourcesBytes - coversBytes);
  const quotaBytes = nonNegativeBytes(summary?.quotaBytes);
  const quotaPercent = quotaBytes > 0 ? roundPercent(totalBytes, quotaBytes) : 0;
  const overQuota = quotaBytes > 0 && totalBytes > quotaBytes;

  return {
    totalBytes,
    quotaBytes,
    quotaPercent,
    remainingBytes: quotaBytes > 0 ? Math.max(0, quotaBytes - totalBytes) : 0,
    overQuota,
    empty: totalBytes === 0,
    segments: [
      {
        id: 'sources',
        label: '资料',
        bytes: sourcesBytes,
        percent: roundPercent(sourcesBytes, totalBytes),
        count: Number(summary?.files?.sources?.count) || 0,
      },
      {
        id: 'covers',
        label: '封面',
        bytes: coversBytes,
        percent: roundPercent(coversBytes, totalBytes),
        count: Number(summary?.files?.covers?.count) || 0,
      },
      {
        id: 'other',
        label: '其他数据',
        bytes: otherBytes,
        percent: roundPercent(otherBytes, totalBytes),
        count: null,
      },
    ],
  };
}
