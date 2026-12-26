export const INSIGHTS_RETURN_FOCUS_KEY = 'zhiyu:insights-return-focus';
export const INSIGHTS_RETURN_ENTRY_KEY = 'zhiyu:insights-return';

export type InsightsReturnMarker = {
  key: string;
  scrollY: number;
};

export function serializeInsightsReturnMarker(marker: InsightsReturnMarker): string {
  return JSON.stringify({
    key: marker.key,
    scrollY: Number.isFinite(marker.scrollY) ? Math.max(0, marker.scrollY) : 0,
  });
}

export function parseInsightsReturnMarker(raw: string | null): InsightsReturnMarker | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const row = parsed as Record<string, unknown>;
  if (typeof row.key !== 'string' || row.key.length === 0) return null;
  if (typeof row.scrollY !== 'number' || !Number.isFinite(row.scrollY)) return null;
  return {
    key: row.key,
    scrollY: Math.max(0, row.scrollY),
  };
}

export function insightsMarkerActionForPath(pathname: string): {
  keepFocusMarker: boolean;
  keepReturnMarker: boolean;
  settled: boolean;
} {
  if (pathname === '/insights') {
    return { keepFocusMarker: true, keepReturnMarker: true, settled: false };
  }
  if (pathname === '/') {
    return { keepFocusMarker: true, keepReturnMarker: false, settled: true };
  }
  if (pathname.startsWith('/project/')) {
    return { keepFocusMarker: false, keepReturnMarker: true, settled: true };
  }
  return { keepFocusMarker: false, keepReturnMarker: false, settled: true };
}
