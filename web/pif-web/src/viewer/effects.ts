// Flipbook effects (spec 14). Pure style maths: the PDF is never modified, effects only
// move two already-rendered bitmaps around inside the Viewer.

export type EffectId = "flip" | "fade" | "slide" | "page-flip";

export const EFFECTS: { id: EffectId; label: string; hint: string }[] = [
  { id: "flip", label: "Flip", hint: "The old frame flips up like a notepad page" },
  { id: "fade", label: "Fade", hint: "The old frame dissolves into the next one" },
  { id: "slide", label: "Slide", hint: "The next frame slides in from the right" },
  { id: "page-flip", label: "Page Flip", hint: "The old frame turns like a book page" },
];

export const DEFAULT_EFFECT: EffectId = "flip";

export interface LayerStyle {
  opacity: number;
  transform: string;
  transformOrigin: string;
  filter: string;
}

export interface EffectFrame {
  /** The incoming frame (below). */
  base: LayerStyle;
  /** The outgoing frame (on top). */
  top: LayerStyle;
  /** Opacity of the shadow overlay placed between the two (Page Flip only). */
  shade: number;
}

const rest: LayerStyle = { opacity: 1, transform: "none", transformOrigin: "50% 50%", filter: "none" };

export function easeOutQuad(p: number): number {
  const c = Math.min(1, Math.max(0, p));
  return 1 - (1 - c) * (1 - c);
}

export function easeInOutQuad(p: number): number {
  const c = Math.min(1, Math.max(0, p));
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

export interface EffectOptions {
  /** Small screens / weak GPUs: 3D effects degrade to a cross fade (spec 14.2). */
  simplify3d: boolean;
}

function fadeFrame(p: number): EffectFrame {
  // The incoming frame stays fully opaque below; only the outgoing one fades, so no
  // white or black flash can appear between two frames (spec 14.2 Fade).
  return { base: { ...rest }, top: { ...rest, opacity: 1 - easeInOutQuad(p) }, shade: 0 };
}

/**
 * @param p transition progress, 0 (old frame fully visible) .. 1 (new frame fully visible)
 */
export function effectFrame(effect: EffectId, p: number, opts: EffectOptions): EffectFrame {
  const c = Math.min(1, Math.max(0, p));
  switch (effect) {
    case "fade":
      return fadeFrame(c);
    case "slide": {
      const e = easeOutQuad(c);
      return {
        base: { ...rest, transform: `translate3d(${(1 - e) * 100}%,0,0)` },
        top: { ...rest, transform: `translate3d(${-e * 100}%,0,0)` },
        shade: 0,
      };
    }
    case "flip": {
      if (opts.simplify3d) return fadeFrame(c);
      const e = easeOutQuad(c);
      return {
        base: { ...rest },
        top: {
          opacity: 1,
          transform: `perspective(900px) rotateX(${-e * 100}deg)`,
          transformOrigin: "50% 0%",
          filter: `brightness(${1 - 0.3 * e})`,
        },
        shade: 0,
      };
    }
    case "page-flip": {
      if (opts.simplify3d) return fadeFrame(c);
      const e = easeInOutQuad(c);
      return {
        base: { ...rest },
        top: {
          opacity: 1,
          transform: `perspective(1400px) rotateY(${-e * 110}deg)`,
          transformOrigin: "0% 50%",
          filter: `brightness(${1 - 0.22 * e})`,
        },
        shade: 0.38 * (1 - e),
      };
    }
  }
}

/** Progress of the transition for a frame: 0..1 while running, 1 once finished. */
export function transitionProgress(offsetInFrame: number, effectiveMs: number): number {
  if (effectiveMs <= 0) return 1;
  return Math.min(1, Math.max(0, offsetInFrame / effectiveMs));
}

export const IDENTITY_FRAME: EffectFrame = { base: rest, top: { ...rest, opacity: 0 }, shade: 0 };
