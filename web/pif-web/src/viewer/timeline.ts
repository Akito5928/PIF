// Pure timeline maths for the PIF playback scheduler (spec 13.5, 14.4, 8.3).
// Everything is expressed in *timeline milliseconds*: the cumulative source durations.

export interface Timeline {
  durations: number[];
  starts: number[];
  total: number;
}

export type LoopSource = { mode: "infinite" } | { mode: "finite"; totalPlays: number };
export type LoopSetting = "follow" | "forever" | "once";

export function buildTimeline(durationsMs: number[]): Timeline {
  const starts: number[] = [];
  let acc = 0;
  for (const d of durationsMs) {
    starts.push(acc);
    acc += d;
  }
  return { durations: durationsMs.slice(), starts, total: acc };
}

/** Index of the frame that is on screen at time `t` within one play (0 <= t < total). */
export function frameAt(tl: Timeline, t: number): number {
  const n = tl.durations.length;
  if (n === 0) return 0;
  if (t <= 0) return 0;
  if (t >= tl.total) return n - 1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tl.starts[mid]! <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Number of complete plays for the chosen loop setting (Infinity = forever). */
export function resolvePlays(setting: LoopSetting, source: LoopSource): number {
  if (setting === "forever") return Infinity;
  if (setting === "once") return 1;
  return source.mode === "infinite" ? Infinity : Math.max(1, source.totalPlays);
}

export interface Position {
  frame: number;
  /** Time spent inside the current frame. */
  offsetInFrame: number;
  /** 0-based index of the current play (loop iteration). */
  playIndex: number;
  finished: boolean;
}

/** Absolute-timeline lookup: skipped frames and background tabs resolve correctly. */
export function positionAt(tl: Timeline, elapsed: number, plays: number): Position {
  const n = tl.durations.length;
  if (n === 0 || tl.total <= 0) return { frame: 0, offsetInFrame: 0, playIndex: 0, finished: true };
  const e = Math.max(0, elapsed);
  const cycle = Math.floor(e / tl.total);
  if (cycle >= plays) {
    return { frame: n - 1, offsetInFrame: tl.durations[n - 1]!, playIndex: plays - 1, finished: true };
  }
  const t = e - cycle * tl.total;
  const frame = frameAt(tl, t);
  return { frame, offsetInFrame: t - tl.starts[frame]!, playIndex: cycle, finished: false };
}

/** Spec 14.4: the effect never lengthens a frame. */
export function effectiveTransitionMs(configuredMs: number, frameDurationMs: number): number {
  return Math.max(0, Math.min(configuredMs, frameDurationMs));
}

export const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;
export type Speed = (typeof SPEEDS)[number];
export const TRANSITION_MIN_MS = 50;
export const TRANSITION_MAX_MS = 500;
export const TRANSITION_STEP_MS = 50;
export const TRANSITION_DEFAULT_MS = 150;

export function clampTransitionMs(ms: number): number {
  const stepped = Math.round(ms / TRANSITION_STEP_MS) * TRANSITION_STEP_MS;
  return Math.min(TRANSITION_MAX_MS, Math.max(TRANSITION_MIN_MS, stepped));
}
