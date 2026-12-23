/**
 * 原生「统一检索会话」的纯状态规则：从根项目页打开搜索时查询/范围归零，
 * 点击结果时保存一次回查会话，只有从该结果进入的同一项目在顶层返回时才恢复；
 * 任何显式离开都必须清掉来源，避免普通项目误返搜索。
 */
import type { UnifiedSearchResult } from '@zhiyu/storage';

export type NativeSearchQuery = {
  query: string;
  scopeProjectId: string | null;
};

export type NativeSearchSession = NativeSearchQuery & {
  /** 触发本次进入的结果 key；回到搜索时用它找回原结果按钮。 */
  resultKey: string;
  /** 点击结果时外层 ScrollView 的滚动偏移。 */
  scrollY: number;
};

/** 只有「从检索结果进入的项目」才持有来源；projectId 必须与当前项目一致。 */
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

/** 点击结果时冻结查询、范围、触发结果与滚动偏移；空 key 不构成会话。 */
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

/** 顶层返回的唯一判定：来源存在且属于当前项目才回搜索，否则回项目列表。 */
export function workspaceBackTarget(
  origin: NativeSearchOrigin | null,
  projectId: string | null | undefined,
): 'search' | 'list' {
  return origin && projectId && origin.projectId === projectId ? 'search' : 'list';
}

/** 回到搜索时恢复受控查询/范围，并只取一次性的结果焦点与滚动位置。 */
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

/** 新语料里仍存在原结果时返回原 key，否则 null（落到搜索标题并播报）。 */
export function restoredSearchResultKey(
  items: readonly Pick<UnifiedSearchResult, 'key'>[],
  resultKey: string,
): string | null {
  return resultKey && items.some((item) => item.key === resultKey)
    ? resultKey
    : null;
}
