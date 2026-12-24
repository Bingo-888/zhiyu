




import type { UnifiedSearchResult } from '@zhiyu/storage';

export type NativeSearchQuery = {
  query: string;
  scopeProjectId: string | null;
};

export type NativeSearchSession = NativeSearchQuery & {

  resultKey: string;

  scrollY: number;
};


export type NativeSearchOrigin = {
  projectId: string;
  session: NativeSearchSession;
};

export type NativeSearchRestore = {
  resultKey: string;
  scrollY: number;
};

export function emptySearchQuery(): NativeSearchQuery {
  return { query: '', scopeProjectId: null };
}


export function createSearchSession(input: {
  query: string;
  scopeProjectId: string | null;
  resultKey: string;
  scrollY: number;
}): NativeSearchSession | null {
  if (!input.resultKey) return null;
  const scrollY = Number.isFinite(input.scrollY)
    ? Math.max(0, Math.round(input.scrollY))
    : 0;
  return {
    query: input.query,
    scopeProjectId:
      input.scopeProjectId && input.scopeProjectId.length > 0
        ? input.scopeProjectId
        : null,
    resultKey: input.resultKey,
    scrollY,
  };
}

export function createSearchOrigin(
  projectId: string,
  session: NativeSearchSession | null,
): NativeSearchOrigin | null {
  if (!projectId || !session) return null;
  return { projectId, session };
}


export function workspaceBackTarget(
  origin: NativeSearchOrigin | null,
  projectId: string | null | undefined,
): 'search' | 'list' {
  return origin && projectId && origin.projectId === projectId ? 'search' : 'list';
}


export function searchReturnState(origin: NativeSearchOrigin): {
  query: string;
  scopeProjectId: string | null;
  restore: NativeSearchRestore;
} {
  return {
    query: origin.session.query,
    scopeProjectId: origin.session.scopeProjectId,
    restore: {
      resultKey: origin.session.resultKey,
      scrollY: origin.session.scrollY,
    },
  };
}


export function restoredSearchResultKey(
  items: readonly Pick<UnifiedSearchResult, 'key'>[],
  resultKey: string,
): string | null {
  return resultKey && items.some((item) => item.key === resultKey)
    ? resultKey
    : null;
}
