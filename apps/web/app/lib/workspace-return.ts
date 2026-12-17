/**
 * Persistent project-workspace return metadata.
 *
 * Next.js App Router replaces `history.state` for the current entry during a
 * document reload, erasing the custom `__zhiyu*` markers used for in-app
 * back navigation. These small, session-scoped records preserve only the
 * parent scroll position and focus target so reloading a child route can still
 * return to its actual parent entry instead of replacing the URL in place.
 */

export type ReturnSnapshot = {
  scrollY: number;
  focusSelector?: string;
  focusText?: string;
  focusTag?: string;
};

export type StoredReturnEdge = {
  projectId: string;
  /** The child route that was pushed on top of `fromPath`. */
  path: string;
  /** The route that was current before the push. */
  fromPath: string;
  /** Expected parent route for the child entry, when it has one. */
  parentPath: string | null;
  /** UI scroll/focus state of `fromPath` when the child entry was opened. */
  snapshot: ReturnSnapshot;
};

export type PendingBackTarget = {
  projectId: string;
  fromPath: string;
  toPath: string;
  snapshot: ReturnSnapshot;
};

export type PersistedPendingReturn = PendingBackTarget & {
  createdAt: number;
};

export type BackNavigationDecision =
  | { mode: 'pop'; snapshot: ReturnSnapshot | null }
  | { mode: 'replace'; snapshot: null };

const RETURN_EDGE_PREFIX = 'zhiyu:workspace-return:';
const PENDING_RETURN_PREFIX = 'zhiyu:workspace-pending-return:';
export const PENDING_RETURN_TTL_MS = 15_000;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function normalizeReturnSnapshot(raw: unknown): ReturnSnapshot | null {
  const row = asRecord(raw);
  if (!row) return null;
  if (typeof row.scrollY !== 'number' && typeof row.scrollY !== 'string') return null;
  const scrollY = Number(row.scrollY);
  if (!Number.isFinite(scrollY)) return null;
  const focusSelector = nonEmptyString(row.focusSelector);
  const focusText = nonEmptyString(row.focusText);
  const focusTag = nonEmptyString(row.focusTag);
  return {
    scrollY: Math.max(0, scrollY),
    ...(focusSelector ? { focusSelector } : {}),
    ...(focusText ? { focusText } : {}),
    ...(focusTag ? { focusTag } : {}),
  };
}

export function returnEdgeStorageKey(projectId: string, path: string): string {
  return `${RETURN_EDGE_PREFIX}${encodeURIComponent(projectId)}:${path}`;
}

export function projectReturnEdgePrefix(projectId: string): string {
  return `${RETURN_EDGE_PREFIX}${encodeURIComponent(projectId)}:`;
}

export function pendingReturnStorageKey(projectId: string): string {
  return `${PENDING_RETURN_PREFIX}${encodeURIComponent(projectId)}`;
}

export function serializeStoredReturnEdge(edge: StoredReturnEdge): string {
  return JSON.stringify(edge);
}

export function parseStoredReturnEdge(raw: string | null): StoredReturnEdge | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const row = asRecord(parsed);
  if (!row) return null;
  const projectId = nonEmptyString(row.projectId);
  const path = nonEmptyString(row.path);
  const fromPath = nonEmptyString(row.fromPath);
  const parentPath =
    row.parentPath === null
      ? null
      : nonEmptyString(row.parentPath);
  const snapshot = normalizeReturnSnapshot(row.snapshot);
  if (!projectId || !path || !fromPath || !snapshot) return null;
  if (row.parentPath !== null && !parentPath) return null;
  return { projectId, path, fromPath, parentPath, snapshot };
}

export function resolveBackNavigation({
  projectId,
  currentPath,
  parentPath,
  historyState,
  edge,
}: {
  projectId: string;
  currentPath: string;
  parentPath: string;
  historyState: unknown;
  edge: StoredReturnEdge | null;
}): BackNavigationDecision {
  const matchingEdge =
    edge &&
    edge.projectId === projectId &&
    edge.path === currentPath &&
    edge.fromPath === parentPath &&
    (edge.parentPath === null || edge.parentPath === parentPath)
      ? edge
      : null;
  const state = asRecord(historyState);
  if (state?.__zhiyuWorkspace === true && state.__zhiyuFrom === parentPath) {
    const stateSnapshot = normalizeReturnSnapshot(state.__zhiyuReturn);
    return {
      mode: 'pop',
      snapshot: stateSnapshot ?? matchingEdge?.snapshot ?? null,
    };
  }
  if (matchingEdge) {
    return { mode: 'pop', snapshot: matchingEdge.snapshot };
  }
  return { mode: 'replace', snapshot: null };
}

export function resolvePopReturnSnapshot({
  projectId,
  leavingPath,
  destinationPath,
  eventState,
  edge,
  pending,
}: {
  projectId: string;
  leavingPath: string;
  destinationPath: string;
  eventState: unknown;
  edge: StoredReturnEdge | null;
  pending: PendingBackTarget | null;
}): ReturnSnapshot | null {
  const state = asRecord(eventState);
  const fromEvent = normalizeReturnSnapshot(state?.__zhiyuReturn);
  if (fromEvent) return fromEvent;
  if (
    pending &&
    pending.projectId === projectId &&
    pending.fromPath === leavingPath &&
    pending.toPath === destinationPath
  ) {
    return pending.snapshot;
  }
  if (
    edge &&
    edge.projectId === projectId &&
    edge.path === leavingPath &&
    edge.fromPath === destinationPath
  ) {
    return edge.snapshot;
  }
  return null;
}

export function serializePendingReturn(pending: PersistedPendingReturn): string {
  return JSON.stringify(pending);
}

export function parseStoredPendingReturn(
  raw: string | null,
  now = Date.now(),
): PersistedPendingReturn | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const row = asRecord(parsed);
  if (!row) return null;
  const projectId = nonEmptyString(row.projectId);
  const fromPath = nonEmptyString(row.fromPath);
  const toPath = nonEmptyString(row.toPath);
  const snapshot = normalizeReturnSnapshot(row.snapshot);
  const createdAt = Number(row.createdAt);
  if (!projectId || !fromPath || !toPath || !snapshot || !Number.isFinite(createdAt)) {
    return null;
  }
  const age = now - createdAt;
  if (age < -1000 || age > PENDING_RETURN_TTL_MS) return null;
  return { projectId, fromPath, toPath, snapshot, createdAt };
}

export function pendingReturnTargetForPath(
  raw: string | null,
  {
    projectId,
    currentPath,
    now = Date.now(),
  }: {
    projectId: string;
    currentPath: string;
    now?: number;
  },
): PendingBackTarget | null {
  const pending = parseStoredPendingReturn(raw, now);
  if (!pending || pending.projectId !== projectId || pending.toPath !== currentPath) {
    return null;
  }
  return {
    projectId: pending.projectId,
    fromPath: pending.fromPath,
    toPath: pending.toPath,
    snapshot: pending.snapshot,
  };
}
