export type NativeInsightsSession = {
  entryKey: string;
  scrollY: number;
};

export type NativeInsightsOrigin = {
  projectId: string;
  session: NativeInsightsSession;
};

export type NativeInsightsRestore = {
  entryKey: string;
  scrollY: number;
};

export function createInsightsSession(input: {
  entryKey: string;
  scrollY: number;
}): NativeInsightsSession | null {
  if (!input.entryKey) return null;
  const scrollY = Number.isFinite(input.scrollY)
    ? Math.max(0, Math.round(input.scrollY))
    : 0;
  return {
    entryKey: input.entryKey,
    scrollY,
  };
}

export function createInsightsOrigin(
  projectId: string,
  session: NativeInsightsSession | null,
): NativeInsightsOrigin | null {
  if (!projectId || !session) return null;
  return { projectId, session };
}

export function insightsBackTarget(
  origin: NativeInsightsOrigin | null,
  projectId: string | null | undefined,
): 'insights' | 'list' {
  return origin && projectId && origin.projectId === projectId ? 'insights' : 'list';
}

export function insightsReturnState(origin: NativeInsightsOrigin): NativeInsightsRestore {
  return {
    entryKey: origin.session.entryKey,
    scrollY: origin.session.scrollY,
  };
}

export function restoredInsightsEntryKey(
  availableKeys: readonly string[],
  entryKey: string,
): string | null {
  return entryKey && availableKeys.includes(entryKey) ? entryKey : null;
}
