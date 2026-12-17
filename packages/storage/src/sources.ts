import { formatStorageBytes, parseJsonObject } from './format.js';
import type { Workspace } from './workspace.js';

export type ProjectSourceCoverState = 'pending' | 'ready' | 'failed' | 'deleting';
export type SourceCoverImageError = 'load-error' | 'decode-error';

export type ProjectSourceItem = {
  id: string;
  title: string;
  kind: string;
  kindLabel: 'PDF' | '电子书' | '视频' | '资料';
  initial: string;
  coverState: ProjectSourceCoverState;
  metaLabel: string;
  sizeBytes: number;
  progressPercent: number;
  progressLabel: string;
  openLabel: '阅读' | '播放';
  taskPointTitles: string[];
};

export type ProjectSources = {
  items: ProjectSourceItem[];
  count: number;
  empty: boolean;
};

export type ProjectSourceDeletionSummary = {
  id: string;
  title: string;
  kindLabel: ProjectSourceItem['kindLabel'];
  taskPointTitles: string[];
  lines: string[];
};

export function sourceKindLabel(kind: string): ProjectSourceItem['kindLabel'] {
  if (kind === 'pdf') return 'PDF';
  if (kind === 'book') return '电子书';
  if (kind === 'video') return '视频';
  return '资料';
}

/**
 * A stored ready cover can still be missing or undecodable. In that case the
 * only recovery that can produce new bytes is regeneration, so both clients
 * present the same action and failure copy.
 */
export function sourceCoverImageError(error: SourceCoverImageError): {
  message: string;
  actionLabel: '重新生成封面';
} {
  return {
    message: error === 'load-error' ? '封面加载失败' : '封面无法显示',
    actionLabel: '重新生成封面',
  };
}

function coverState(value: string): ProjectSourceCoverState {
  if (value === 'ready' || value === 'failed' || value === 'deleting') return value;
  return 'pending';
}

function durationLabel(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours) return `${hours} 小时 ${minutes} 分`;
  if (minutes) return `${minutes} 分 ${rest} 秒`;
  return `${rest} 秒`;
}

function metaLabel(meta: Record<string, unknown>, sizeBytes: number) {
  const parts: string[] = [];
  const pages = Number(meta.pages);
  const chapters = Number(meta.chapters);
  const duration = Number(meta.duration);
  if (Number.isFinite(pages) && pages > 0) parts.push(`${Math.round(pages)} 页`);
  else if (Number.isFinite(chapters) && chapters > 0) parts.push(`${Math.round(chapters)} 章`);
  else if (Number.isFinite(duration) && duration > 0) parts.push(durationLabel(duration));
  if (typeof meta.author === 'string' && meta.author.trim()) parts.push(meta.author.trim());
  if (sizeBytes > 0) parts.push(formatStorageBytes(sizeBytes));
  return parts.join(' · ') || '暂无大小与页数信息';
}

function progressPercent(value: unknown) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, Math.round(percent)));
}

function progressLabel(percent: number) {
  if (percent <= 0) return '尚未开始';
  if (percent >= 100) return '已学完';
  return `学习进度 ${percent}%`;
}

/**
 * 资料清单的唯一读取模型。它只整理现有 workspace，不新增数据表或写入。
 */
export function buildProjectSources(view: Workspace): ProjectSources {
  const items = view.sources.map((source): ProjectSourceItem => {
    const meta = parseJsonObject(source.meta_json);
    const kind = sourceKindLabel(source.kind);
    const sizeBytes = Math.max(0, Number(source.size_bytes) || 0);
    const percent = progressPercent(source.percent);
    const title = source.title.trim() || source.filename.trim() || '未命名资料';
    return {
      id: source.id,
      title,
      kind: source.kind,
      kindLabel: kind,
      initial: Array.from(title.trim())[0]?.toUpperCase() || '资',
      coverState: coverState(source.thumb_state),
      metaLabel: metaLabel(meta, sizeBytes),
      sizeBytes,
      progressPercent: percent,
      progressLabel: progressLabel(percent),
      openLabel: source.kind === 'video' ? '播放' : '阅读',
      taskPointTitles: view.tasks
        .filter((task) => task.source_id === source.id)
        .map((task) => task.title),
    };
  });
  return { items, count: items.length, empty: items.length === 0 };
}

/**
 * 移除确认的后果来自当前 workspace：本地文件、封面、标注、资料专属偏好
 * 与引用该资料的全部任务点会一并清理，章节和其他资料保持不变。
 */
export function sourceDeletionSummary(
  view: Workspace,
  sourceId: string,
): ProjectSourceDeletionSummary | null {
  const source = view.sources.find((item) => item.id === sourceId);
  if (!source) return null;
  const title = source.title.trim() || source.filename.trim() || '未命名资料';
  const taskPointTitles = view.tasks
    .filter((task) => task.source_id === sourceId)
    .map((task) => task.title);
  return {
    id: source.id,
    title,
    kindLabel: sourceKindLabel(source.kind),
    taskPointTitles,
    lines: [
      `移除《${title}》会从本机永久删除本地文件、封面和标注。`,
      taskPointTitles.length
        ? `同时移除 ${taskPointTitles.length} 个关联任务点：${taskPointTitles.join('、')}。`
        : '没有关联任务点会被移除。',
      '只属于这份资料的阅读器偏好也会清理；章节和其他资料不受影响。',
    ],
  };
}
