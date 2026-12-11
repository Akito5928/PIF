// Playback scheduler (spec 13.5). Time source and frame callback are injected so the
// logic is unit-testable without a browser.

import { type Position, type Timeline, type LoopSetting, type LoopSource, positionAt, resolvePlays } from "./timeline";

export interface PlayerEnv {
  now(): number;
  raf(cb: (t: number) => void): number;
  caf(id: number): void;
}

export const browserEnv: PlayerEnv = {
  now: () => performance.now(),
  raf: (cb) => requestAnimationFrame(cb),
  caf: (id) => cancelAnimationFrame(id),
};

export interface Snapshot extends Position {
  playing: boolean;
  elapsed: number;
  /** Frame shown before `frame` in playback order, or null at the very start. */
  prevFrame: number | null;
  frameCount: number;
  now: number;
}

export class PlaybackController {
  private tl: Timeline;
  private source: LoopSource;
  private setting: LoopSetting = "follow";
  private speed = 1;
  private playing = false;
  /** Timeline time at the last anchor, and the clock time of that anchor. */
  private base = 0;
  private anchor = 0;
  private rafId: number | null = null;
  private last: Snapshot | null = null;
  private disposed = false;

  constructor(
    timeline: Timeline,
    source: LoopSource,
    private readonly env: PlayerEnv,
    private readonly onUpdate: (s: Snapshot) => void,
  ) {
    this.tl = timeline;
    this.source = source;
    this.emit();
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get snapshot(): Snapshot {
    return this.last ?? this.compute();
  }

  private plays(): number {
    return resolvePlays(this.setting, this.source);
  }

  private elapsedNow(): number {
    if (!this.playing) return this.base;
    return this.base + (this.env.now() - this.anchor) * this.speed;
  }

  private compute(): Snapshot {
    const now = this.env.now();
    const elapsed = this.elapsedNow();
    const pos = positionAt(this.tl, elapsed, this.plays());
    const n = this.tl.durations.length;
    let prev: number | null;
    if (pos.frame > 0) prev = pos.frame - 1;
    else prev = pos.playIndex > 0 ? n - 1 : null;
    return { ...pos, playing: this.playing, elapsed, prevFrame: prev, frameCount: n, now };
  }

  private emit(): void {
    if (this.disposed) return;
    this.last = this.compute();
    this.onUpdate(this.last);
  }

  private tick = (): void => {
    this.rafId = null;
    if (!this.playing || this.disposed) return;
    const s = this.compute();
    if (s.finished) {
      // Play once / finite loops end on the last frame and stay there.
      this.base = this.tl.starts[s.frame]! + this.tl.durations[s.frame]! + (s.playIndex * this.tl.total);
      this.playing = false;
      this.last = { ...s, playing: false };
      this.onUpdate(this.last);
      return;
    }
    this.last = s;
    this.onUpdate(s);
    this.schedule();
  };

  private schedule(): void {
    if (this.rafId === null && this.playing && !this.disposed) {
      this.rafId = this.env.raf(this.tick);
    }
  }

  play(): void {
    if (this.playing || this.disposed) return;
    const atEnd = positionAt(this.tl, this.base, this.plays()).finished;
    if (atEnd) this.base = 0; // pressing Play after the end restarts
    this.anchor = this.env.now(); // paused time is never added to the timeline
    this.playing = true;
    this.emit();
    this.schedule();
  }

  pause(): void {
    if (!this.playing) return;
    this.base = this.elapsedNow();
    this.playing = false;
    if (this.rafId !== null) {
      this.env.caf(this.rafId);
      this.rafId = null;
    }
    this.emit();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Jumps to the start of a frame of the first play. Keeps the play/pause state. */
  seekFrame(index: number): void {
    const n = this.tl.durations.length;
    const f = Math.min(n - 1, Math.max(0, index));
    this.base = this.tl.starts[f]!;
    this.anchor = this.env.now();
    this.emit();
  }

  next(): void {
    const cur = this.snapshot.frame;
    this.seekFrame((cur + 1) % this.tl.durations.length);
  }

  previous(): void {
    const n = this.tl.durations.length;
    this.seekFrame((this.snapshot.frame - 1 + n) % n);
  }

  restart(): void {
    this.seekFrame(0);
    if (!this.playing) this.play();
  }

  setSpeed(speed: number): void {
    this.base = this.elapsedNow();
    this.anchor = this.env.now();
    this.speed = speed;
    this.emit();
  }

  setLoop(setting: LoopSetting): void {
    // keep the current frame on screen when the loop rule changes
    const cur = this.snapshot.frame;
    this.setting = setting;
    this.base = this.tl.starts[cur]! + Math.min(this.snapshot.offsetInFrame, this.tl.durations[cur]! - 1e-6);
    this.anchor = this.env.now();
    this.emit();
    if (this.playing) this.schedule();
  }

  /** Seeks to an absolute timeline position without changing the play/pause state. */
  seekElapsed(elapsed: number): void {
    const max = this.tl.total * (Number.isFinite(this.plays()) ? this.plays() : 1);
    this.base = Math.max(0, Math.min(Number.isFinite(max) ? max : this.tl.total, elapsed));
    this.anchor = this.env.now();
    this.emit();
  }

  /** Re-emits the current state (used after resize / asset loads). */
  refresh(): void {
    this.emit();
  }

  dispose(): void {
    this.disposed = true;
    this.playing = false;
    if (this.rafId !== null) this.env.caf(this.rafId);
    this.rafId = null;
  }
}
