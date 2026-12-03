import { describe, expect, it } from "vitest";
import {
  TRANSITION_DEFAULT_MS,
  buildTimeline,
  clampTransitionMs,
  effectiveTransitionMs,
  frameAt,
  positionAt,
  resolvePlays,
} from "../src/viewer/timeline";

const tl = buildTimeline([100, 50, 250]);

describe("timeline", () => {
  it("accumulates absolute start times", () => {
    expect(tl.starts).toEqual([0, 100, 150]);
    expect(tl.total).toBe(400);
  });

  it("finds the frame for any time inside one play", () => {
    expect(frameAt(tl, 0)).toBe(0);
    expect(frameAt(tl, 99.9)).toBe(0);
    expect(frameAt(tl, 100)).toBe(1);
    expect(frameAt(tl, 149)).toBe(1);
    expect(frameAt(tl, 150)).toBe(2);
    expect(frameAt(tl, 399)).toBe(2);
    expect(frameAt(tl, 5000)).toBe(2);
  });

  it("maps source loop metadata and the user's override to a play count", () => {
    expect(resolvePlays("follow", { mode: "infinite" })).toBe(Infinity);
    expect(resolvePlays("follow", { mode: "finite", totalPlays: 3 })).toBe(3);
    expect(resolvePlays("follow", { mode: "finite", totalPlays: 1 })).toBe(1);
    expect(resolvePlays("forever", { mode: "finite", totalPlays: 1 })).toBe(Infinity);
    expect(resolvePlays("once", { mode: "infinite" })).toBe(1);
  });

  it("resolves an absolute elapsed time into frame, loop index and offset", () => {
    expect(positionAt(tl, 0, Infinity)).toEqual({ frame: 0, offsetInFrame: 0, playIndex: 0, finished: false });
    expect(positionAt(tl, 120, Infinity)).toEqual({ frame: 1, offsetInFrame: 20, playIndex: 0, finished: false });
    // a long background-tab gap lands on the right frame of the right loop
    const far = positionAt(tl, 400 * 1000 + 160, Infinity);
    expect(far.frame).toBe(2);
    expect(far.playIndex).toBe(1000);
    expect(far.offsetInFrame).toBe(10);
  });

  it("finishes on the last frame after the final play", () => {
    const end = positionAt(tl, 800, 2);
    expect(end.finished).toBe(true);
    expect(end.frame).toBe(2);
    expect(positionAt(tl, 799, 2).finished).toBe(false);
    expect(positionAt(tl, 10_000, 1).finished).toBe(true);
  });

  it("never lets an effect lengthen a frame (spec 14.4)", () => {
    expect(effectiveTransitionMs(150, 400)).toBe(150);
    expect(effectiveTransitionMs(150, 40)).toBe(40);
    expect(effectiveTransitionMs(150, 0)).toBe(0);
  });

  it("clamps the effect length to 50..500 ms in 50 ms steps", () => {
    expect(clampTransitionMs(10)).toBe(50);
    expect(clampTransitionMs(9999)).toBe(500);
    expect(clampTransitionMs(173)).toBe(150);
    expect(TRANSITION_DEFAULT_MS).toBe(150);
  });

  it("copes with an empty timeline", () => {
    const empty = buildTimeline([]);
    expect(positionAt(empty, 100, Infinity).finished).toBe(true);
    expect(frameAt(empty, 5)).toBe(0);
  });
});
