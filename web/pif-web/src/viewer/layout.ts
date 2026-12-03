// Small pure helpers for sizing and virtualisation (unit-tested).

/** Pixel width to render PDF pages at: sharp on the screen, never wasteful. */
export function computeRenderWidth(cssWidth: number, dpr: number, nativePx: number): number {
  const wanted = Math.ceil(cssWidth * Math.max(1, dpr));
  const cap = Math.ceil(nativePx * Math.max(1, Math.min(dpr, 2)));
  const w = Math.min(wanted, cap, 1920);
  // A floor keeps tiny stages legible, but never above the native size: a 32 px GIF is
  // rendered 1:1 instead of being resampled.
  return Math.max(Math.min(64, cap), w);
}

export interface VirtualRange {
  start: number;
  end: number; // exclusive
}

/** Items [start, end) that must exist in the DOM for a vertical list of equal rows. */
export function virtualRange(
  scrollTop: number,
  viewportHeight: number,
  itemHeight: number,
  count: number,
  overscan = 2,
): VirtualRange {
  if (count <= 0 || itemHeight <= 0) return { start: 0, end: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / itemHeight);
  const last = Math.ceil((Math.max(0, scrollTop) + Math.max(0, viewportHeight)) / itemHeight);
  return {
    start: Math.max(0, first - overscan),
    end: Math.min(count, Math.max(first + 1, last) + overscan),
  };
}

export function rangeIndices(r: VirtualRange): number[] {
  const out: number[] = [];
  for (let i = r.start; i < r.end; i += 1) out.push(i);
  return out;
}
