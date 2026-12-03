import { describe, expect, it } from "vitest";
import { EFFECTS, effectFrame, easeInOutQuad, easeOutQuad, transitionProgress } from "../src/viewer/effects";

const full = { simplify3d: false };
const simple = { simplify3d: true };

describe("effects", () => {
  it("offers exactly the four effects of the specification", () => {
    expect(EFFECTS.map((e) => e.id)).toEqual(["flip", "fade", "slide", "page-flip"]);
  });

  it("easing functions are monotonic and hit their end points", () => {
    for (const f of [easeOutQuad, easeInOutQuad]) {
      expect(f(0)).toBe(0);
      expect(f(1)).toBe(1);
      let last = -1;
      for (let i = 0; i <= 20; i += 1) {
        const v = f(i / 20);
        expect(v).toBeGreaterThanOrEqual(last);
        last = v;
      }
    }
  });

  it("fade keeps the incoming frame opaque so nothing flashes", () => {
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const f = effectFrame("fade", p, full);
      expect(f.base.opacity).toBe(1);
      expect(f.top.opacity).toBeLessThanOrEqual(1);
    }
    expect(effectFrame("fade", 0, full).top.opacity).toBe(1);
    expect(effectFrame("fade", 1, full).top.opacity).toBe(0);
  });

  it("slide moves the next frame in from the right and the old one out to the left", () => {
    const start = effectFrame("slide", 0, full);
    const end = effectFrame("slide", 1, full);
    expect(start.base.transform).toContain("translate3d(100%");
    expect(start.top.transform).toContain("translate3d(0%");
    expect(end.base.transform).toContain("translate3d(0%");
    expect(end.top.transform).toContain("translate3d(-100%");
  });

  it("flip hinges at the top edge and never rotates beyond a quarter turn plus a little", () => {
    const mid = effectFrame("flip", 0.5, full);
    expect(mid.top.transformOrigin).toBe("50% 0%");
    expect(mid.top.transform).toContain("rotateX(");
    const end = effectFrame("flip", 1, full);
    const deg = Number(/rotateX\((-?[\d.]+)deg\)/.exec(end.top.transform)![1]);
    expect(Math.abs(deg)).toBeLessThanOrEqual(100);
  });

  it("page flip turns around the left edge and casts a shadow that fades out", () => {
    const start = effectFrame("page-flip", 0, full);
    const end = effectFrame("page-flip", 1, full);
    expect(start.top.transformOrigin).toBe("0% 50%");
    expect(start.shade).toBeGreaterThan(0.2);
    expect(end.shade).toBe(0);
    const deg = Number(/rotateY\((-?[\d.]+)deg\)/.exec(end.top.transform)![1]);
    expect(Math.abs(deg)).toBeLessThanOrEqual(110);
  });

  it("3D effects degrade to a cross fade on small screens", () => {
    for (const id of ["flip", "page-flip"] as const) {
      const f = effectFrame(id, 0.5, simple);
      expect(f.top.transform).toBe("none");
      expect(f.top.opacity).toBeLessThan(1);
      expect(f.shade).toBe(0);
    }
  });

  it("clamps progress outside 0..1", () => {
    expect(effectFrame("fade", -3, full).top.opacity).toBe(1);
    expect(effectFrame("fade", 9, full).top.opacity).toBe(0);
  });

  it("derives progress from the time inside the frame", () => {
    expect(transitionProgress(0, 150)).toBe(0);
    expect(transitionProgress(75, 150)).toBe(0.5);
    expect(transitionProgress(300, 150)).toBe(1);
    expect(transitionProgress(10, 0)).toBe(1);
  });
});
