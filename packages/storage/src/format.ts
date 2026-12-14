import type { PermissionMode, ProjectDeletionSummary, StorageOrphans } from './types.js';

export const PERMISSION_MODE_LABELS: Readonly<Record<PermissionMode, string>> = {
  confirm: '逐次确认',
  review: '自动审核',
  trust: '完全信任',
};

export const ORPHAN_CATEGORY_LABELS: ReadonlyArray<readonly [keyof StorageOrphans['counts'], string]> = [
  ['sources', '资料'],
  ['chapters', '章节'],
  ['taskPoints', '任务点'],
  ['decks', '牌组'],
  ['cards', '卡片'],
  ['quizzes', '测验'],
  ['quizQuestions', '题目'],
  ['quizSubmissions', '作答记录'],
  ['conversations', '对话'],
  ['messages', '消息'],
  ['annotations', '标注'],
  ['files', '文件'],
];

export function parseJsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'string' || !value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function formatStorageBytes(bytes: number): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let current = value / 1024;
  let unitIndex = 0;
  while (current >= 1024 && unitIndex < units.length - 1) {
    current /= 1024;
    unitIndex += 1;
  }
  const formatted = current >= 100 ? current.toFixed(0) : current.toFixed(1).replace(/\.0$/, '');
  return `${formatted} ${units[unitIndex]}`;
}

export function formatProjectDeletionLines(summary: ProjectDeletionSummary): string[] {
  const { counts } = summary;
  return [
    counts.sources ? `资料 ${counts.sources} 份（含本地文件与封面）` : '',
    counts.chapters || counts.taskPoints ? `章节 ${counts.chapters} 个 · 任务点 ${counts.taskPoints} 个` : '',
    counts.decks || counts.cards ? `牌组 ${counts.decks} 个 · 卡片 ${counts.cards} 张` : '',
    counts.quizzes || counts.questions || counts.attempts
      ? `测验 ${counts.quizzes} 个 · 题目 ${counts.questions} 道 · 作答 ${counts.attempts} 次`
      : '',
    counts.conversations || counts.messages ? `对话 ${counts.conversations} 条 · 消息 ${counts.messages} 条` : '',
    counts.annotations ? `标注 ${counts.annotations} 条` : '',
  ].filter(Boolean);
}
