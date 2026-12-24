import {
  parseSearchArrival,
  searchArrivalDestination,
  serializeSearchArrival,
  type SearchArrival,
} from '@zhiyu/storage';
import {
  projectPath,
  type ProjectDestination,
} from './project-route.ts';

/**
 * 统一检索抵达的 Web 纯辅助。URL 是唯一真值：这里只负责把共享协议编成
 * 项目地址、再从地址/Next searchParams 里严格还原，不读写页面存储。
 */
export function parseSearchArrivalParam(value: unknown): SearchArrival | null {
  // Next 的 searchParams 同一键可能重复为数组；非单个字符串一律忽略。
  return typeof value === 'string' ? parseSearchArrival(value) : null;
}

export function searchArrivalFitsDestination(
  arrival: SearchArrival | null | undefined,
  destination: ProjectDestination,
): arrival is SearchArrival {
  return Boolean(arrival) && searchArrivalDestination(arrival as SearchArrival) === destination;
}

/** 只有抵达目标与当前项目页面一致时才生效，否则走普通页面。 */
export function arrivalForDestination(
  value: unknown,
  destination: ProjectDestination,
): SearchArrival | null {
  const arrival = parseSearchArrivalParam(value);
  return arrival && searchArrivalFitsDestination(arrival, destination) ? arrival : null;
}

/**
 * 客户端 popstate 时读取 `window.location.search`。与 Next searchParams 的
 * 服务端规则一致：重复 focus（数组）视为无效，不取第一个猜目标。
 */
export function arrivalFromSearchString(
  search: string,
  destination: ProjectDestination,
): SearchArrival | null {
  try {
    const values = new URLSearchParams(search).getAll('focus');
    if (values.length !== 1) return null;
    return arrivalForDestination(values[0], destination);
  } catch {
    return null;
  }
}

/**
 * 生成可刷新、可分享、可在新标签打开的条目地址。
 * 目标与页签不匹配或无法编码时只返回干净项目地址，不制造无用 focus。
 */
export function projectArrivalPath(
  projectId: string,
  destination: ProjectDestination,
  arrival: SearchArrival | null | undefined,
): string {
  const base = projectPath(projectId, destination);
  if (!arrival || !searchArrivalFitsDestination(arrival, destination)) return base;
  const serialized = serializeSearchArrival(arrival);
  return serialized ? `${base}?focus=${encodeURIComponent(serialized)}` : base;
}

// 原始 Workspace 行沿用 SQL 的 snake_case；同时接受驼峰对象，便于 UI/单测复用。
type OutlineChapter = {
  id: string;
  parent_id?: string | null;
  parentId?: string | null;
};
type OutlineTask = { id: string; chapter_id?: string | null; chapterId?: string | null };

function outlineParentId(chapter: OutlineChapter): string | null {
  return chapter.parent_id ?? chapter.parentId ?? null;
}

/**
 * 定位目录条目时需要清出折叠集合的章节：任务要露出所在章节及其父链，
 * 章节只需露出父链（章节行本身不受自己的折叠影响）。遇到坏数据成环即停止。
 */
export function arrivalOutlineChapterIds(
  chapters: readonly OutlineChapter[],
  tasks: readonly OutlineTask[],
  arrival: SearchArrival,
): string[] {
  if (arrival.kind !== 'chapter' && arrival.kind !== 'task') return [];
  const byId = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  let startId: string | null = null;
  if (arrival.kind === 'chapter') startId = arrival.id;
  else {
    const task = tasks.find((candidate) => candidate.id === arrival.id);
    startId = task ? task.chapter_id ?? task.chapterId ?? null : null;
  }
  if (!startId) return [];
  const start = byId.get(startId);
  if (!start) return [];
  const ids: string[] = [];
  if (arrival.kind === 'task') ids.push(start.id);
  const seen = new Set<string>([start.id]);
  let parentId = outlineParentId(start);
  while (parentId && !seen.has(parentId)) {
    const parent = byId.get(parentId);
    if (!parent) break;
    seen.add(parent.id);
    ids.push(parent.id);
    parentId = outlineParentId(parent);
  }
  return ids;
}
