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





export function parseSearchArrivalParam(value: unknown): SearchArrival | null {

  return typeof value === 'string' ? parseSearchArrival(value) : null;
}

export function searchArrivalFitsDestination(
  arrival: SearchArrival | null | undefined,
  destination: ProjectDestination,
): arrival is SearchArrival {
  return Boolean(arrival) && searchArrivalDestination(arrival as SearchArrival) === destination;
}


export function arrivalForDestination(
  value: unknown,
  destination: ProjectDestination,
): SearchArrival | null {
  const arrival = parseSearchArrivalParam(value);
  return arrival && searchArrivalFitsDestination(arrival, destination) ? arrival : null;
}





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


type OutlineChapter = {
  id: string;
  parent_id?: string | null;
  parentId?: string | null;
};
type OutlineTask = { id: string; chapter_id?: string | null; chapterId?: string | null };

function outlineParentId(chapter: OutlineChapter): string | null {
  return chapter.parent_id ?? chapter.parentId ?? null;
}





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
