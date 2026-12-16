export type ViewportSize = {
  readonly width: number;
  readonly height: number;
};

export const VIEWPORT_MEASURE_TOLERANCE_PX = 0.5;

function usable(size: ViewportSize | null | undefined): size is ViewportSize {
  return Boolean(
    size
    && Number.isFinite(size.width)
    && Number.isFinite(size.height)
    && size.width > 0
    && size.height > 0,
  );
}

export function nextMeasuredViewport(
  current: ViewportSize | null,
  candidate: ViewportSize,
): ViewportSize | null {
  if (!usable(candidate)) return current;
  if (
    current
    && Math.abs(current.width - candidate.width) <= VIEWPORT_MEASURE_TOLERANCE_PX
    && Math.abs(current.height - candidate.height) <= VIEWPORT_MEASURE_TOLERANCE_PX
  ) {
    return current;
  }
  return candidate;
}

export function resolveAppViewport(
  platform: 'windows' | 'android' | 'web',
  windowSize: ViewportSize,
  measured: ViewportSize | null,
): ViewportSize {
  if (platform === 'windows' && usable(measured)) return measured;
  return windowSize;
}
