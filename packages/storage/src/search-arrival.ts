



export const SEARCH_ARRIVAL_KINDS = [
  'chapter',
  'task',
  'deck',
  'card',
  'quiz',
  'question',
  'source',
  'excerpt',
] as const;

export type SearchArrivalKind = (typeof SEARCH_ARRIVAL_KINDS)[number];
export type SearchArrivalDestination =
  | 'outline'
  | 'cards'
  | 'quizzes'
  | 'sources'
  | 'excerpts';





export type SearchArrival =
  | { kind: Exclude<SearchArrivalKind, 'question'>; id: string; parentId?: never }
  | { kind: 'question'; id: string; parentId: string };

export const SEARCH_ARRIVAL_LABELS: Readonly<Record<SearchArrivalKind, string>> = {
  chapter: '章节',
  task: '任务点',
  deck: '牌组',
  card: '卡片',
  quiz: '测验',
  question: '题目',
  source: '资料',
  excerpt: '摘录',
};

export const SEARCH_ARRIVAL_ACTIONS: Readonly<Record<SearchArrivalKind, string>> = {
  chapter: '定位到章节',
  task: '定位到任务点',
  deck: '定位到牌组',
  card: '定位到卡片',
  quiz: '定位到测验',
  question: '定位到题目',
  source: '定位到资料',
  excerpt: '定位到摘录',
};

export const SEARCH_ARRIVAL_DESTINATIONS: Readonly<
  Record<SearchArrivalKind, SearchArrivalDestination>
> = {
  chapter: 'outline',
  task: 'outline',
  deck: 'cards',
  card: 'cards',
  quiz: 'quizzes',
  question: 'quizzes',
  source: 'sources',
  excerpt: 'excerpts',
};

const MAX_SEARCH_ARRIVAL_TOKEN = 256;





const MAX_SEARCH_ARRIVAL_RAW_LENGTH = 8192;

function isArrivalKind(value: unknown): value is SearchArrivalKind {
  return typeof value === 'string' && (SEARCH_ARRIVAL_KINDS as readonly string[]).includes(value);
}

function validToken(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  const length = Array.from(value).length;
  return length <= MAX_SEARCH_ARRIVAL_TOKEN && !/[\u0000-\u001f\u007f]/.test(value);
}

function decodeToken(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value);
    return validToken(decoded) ? decoded : null;
  } catch {
    return null;
  }
}

export function searchArrivalDestination(arrival: SearchArrival): SearchArrivalDestination {
  return SEARCH_ARRIVAL_DESTINATIONS[arrival.kind];
}

export function searchArrivalLabel(arrival: Pick<SearchArrival, 'kind'>): string {
  return SEARCH_ARRIVAL_LABELS[arrival.kind];
}


export function searchArrivalActionLabel(arrival: Pick<SearchArrival, 'kind'>): string {
  return SEARCH_ARRIVAL_ACTIONS[arrival.kind];
}


export function searchArrivalSuccessMessage(arrival: Pick<SearchArrival, 'kind'>): string {
  return `已定位到${searchArrivalLabel(arrival)}`;
}

export function searchArrivalMissingMessage(arrival: Pick<SearchArrival, 'kind'>): string {
  return `未找到这条${searchArrivalLabel(arrival)}，可能已被删除或修改。`;
}

export function searchArrivalMissingAnnouncement(
  arrival: Pick<SearchArrival, 'kind'>,
): string {
  return `未找到这条${searchArrivalLabel(arrival)}，可能已被删除或修改，已回到页面标题。`;
}





export function serializeSearchArrival(value: SearchArrival | null | undefined): string | null {
  if (!value || !isArrivalKind(value.kind) || !validToken(value.id)) return null;
  if (value.kind === 'question') {
    if (!validToken(value.parentId)) return null;
    return `${value.kind}:${encodeURIComponent(value.parentId)}:${encodeURIComponent(value.id)}`;
  }
  if (value.parentId !== undefined) return null;
  return `${value.kind}:${encodeURIComponent(value.id)}`;
}


export function parseSearchArrival(raw: unknown): SearchArrival | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_SEARCH_ARRIVAL_RAW_LENGTH) {
    return null;
  }
  if (raw !== raw.trim()) return null;
  const parts = raw.split(':');
  if (!isArrivalKind(parts[0])) return null;
  const kind = parts[0];
  if (kind === 'question') {
    if (parts.length !== 3) return null;
    const parentId = decodeToken(parts[1]);
    const id = decodeToken(parts[2]);
    return parentId && id ? { kind, id, parentId } : null;
  }
  if (parts.length !== 2) return null;
  const id = decodeToken(parts[1]);
  return id ? { kind, id } : null;
}
