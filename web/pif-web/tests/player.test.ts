import { describe, expect, it } from "vitest";
import { PlaybackController, type PlayerEnv, type Snapshot } from "../src/viewer/player";
import { buildTimeline } from "../src/viewer/timeline";

class FakeEnv implements PlayerEnv {
  t = 0;
  pending: ((t: number) => void) | null = null;
  rafCalls = 0;
  now(): number {
    return this.t;
  }
  raf(cb: (t: number) => void): number {
    this.rafCalls += 1;
    this.pending = cb;
    return this.rafCalls;
  }
  caf(): void {
    this.pending = null;
  }
  advance(ms: number): void {
    this.t += ms;
    const cb = this.pending;
    this.pending = null;
    cb?.(this.t);
  }
}

function setup(durations = [100, 100, 100], source: { mode: "infinite" } | { mode: "finite"; totalPlays: number } = { mode: "infinite" }) {
  const env = new FakeEnv();
  const log: Snapshot[] = [];
  const c = new PlaybackController(buildTimeline(durations), source, env, (s) => log.push(s));
  return { env, c, log };
}

describe("PlaybackController", () => {
  it("starts paused on frame 0 and does not schedule anything", () => {
    const { c, env } = setup();
    expect(c.snapshot.frame).toBe(0);
    expect(c.isPlaying).toBe(false);
    expect(env.rafCalls).toBe(0);
  });

  it("advances by the absolute timeline", () => {
    const { c, env } = setup();
    c.play();
    env.advance(50);
    expect(c.snapshot.frame).toBe(0);
    env.advance(60);
    expect(c.snapshot.frame).toBe(1);
    env.advance(200);
    expect(c.snapshot.frame).toBe(0);
    expect(c.snapshot.playIndex).toBe(1);
  });

  it("never adds paused time to the timeline", () => {
    const { c, env } = setup();
    c.play();
    env.advance(150);
    c.pause();
    expect(c.snapshot.frame).toBe(1);
    env.t += 60_000; // time passes while paused
    c.play();
    env.advance(60);
    expect(c.snapshot.frame).toBe(2); // 150 + 60 = 210 ms
  });

  it("uses a single animation frame request at a time", () => {
    const { c, env } = setup();
    c.play();
    c.play();
    c.play();
    expect(env.rafCalls).toBe(1);
    for (let i = 0; i < 5; i += 1) env.advance(16);
    expect(env.rafCalls).toBe(6);
    c.pause();
    expect(env.pending).toBeNull();
  });

  it("applies the speed multiplier without jumping", () => {
    const { c, env } = setup();
    c.play();
    env.advance(40);
    c.setSpeed(2);
    expect(c.snapshot.frame).toBe(0);
    env.advance(40); // 40 + 2 * 40 = 120 ms
    expect(c.snapshot.frame).toBe(1);
  });

  it("recovers the right frame after a long background gap", () => {
    const { c, env } = setup();
    c.play();
    env.advance(100_000); // one single callback after the tab was hidden
    expect(c.snapshot.frame).toBe(1); // 100000 mod 300 = 100
  });

  it("stops on the last frame when playing once", () => {
    const { c, env } = setup();
    c.setLoop("once");
    c.play();
    env.advance(1000);
    expect(c.isPlaying).toBe(false);
    expect(c.snapshot.frame).toBe(2);
    expect(c.snapshot.finished).toBe(true);
  });

  it("follows a finite loop count from the source", () => {
    const { c, env } = setup([100, 100], { mode: "finite", totalPlays: 2 });
    c.play();
    env.advance(399);
    expect(c.isPlaying).toBe(true);
    env.advance(2);
    expect(c.isPlaying).toBe(false);
    expect(c.snapshot.frame).toBe(1);
  });

  it("restarts when Play is pressed after the end", () => {
    const { c, env } = setup();
    c.setLoop("once");
    c.play();
    env.advance(1000);
    c.play();
    expect(c.isPlaying).toBe(true);
    expect(c.snapshot.frame).toBe(0);
  });

  it("steps and wraps manually", () => {
    const { c } = setup();
    c.next();
    expect(c.snapshot.frame).toBe(1);
    c.next();
    c.next();
    expect(c.snapshot.frame).toBe(0);
    c.previous();
    expect(c.snapshot.frame).toBe(2);
    c.seekFrame(1);
    expect(c.snapshot.frame).toBe(1);
  });

  it("reports the previous frame for transitions", () => {
    const { c, env } = setup();
    expect(c.snapshot.prevFrame).toBeNull();
    c.play();
    env.advance(120);
    expect(c.snapshot.prevFrame).toBe(0);
    env.advance(200); // second play, frame 0 again: previous is the last frame
    expect(c.snapshot.frame).toBe(0);
    expect(c.snapshot.prevFrame).toBe(2);
  });

  it("stops working after dispose", () => {
    const { c, env, log } = setup();
    c.play();
    c.dispose();
    const n = log.length;
    env.advance(50);
    c.play();
    expect(log.length).toBe(n);
  });
});
