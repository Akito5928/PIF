// Draws the current / outgoing bitmaps into two stacked canvases and applies effect styles.

import { IDENTITY_FRAME, effectFrame, type EffectId, type EffectOptions, type LayerStyle } from "./effects";

function applyStyle(el: HTMLElement, s: LayerStyle): void {
  el.style.opacity = String(s.opacity);
  el.style.transform = s.transform;
  el.style.transformOrigin = s.transformOrigin;
  el.style.filter = s.filter;
}

export class StageRenderer {
  readonly base: HTMLCanvasElement;
  readonly top: HTMLCanvasElement;
  readonly shade: HTMLDivElement;
  private baseBmp: ImageBitmap | null = null;
  private topBmp: ImageBitmap | null = null;

  constructor(host: HTMLElement) {
    host.textContent = "";
    this.base = document.createElement("canvas");
    this.top = document.createElement("canvas");
    this.shade = document.createElement("div");
    this.base.className = "layer layer-base";
    this.top.className = "layer layer-top";
    this.shade.className = "layer layer-shade";
    this.base.setAttribute("aria-hidden", "true");
    this.top.setAttribute("aria-hidden", "true");
    host.append(this.base, this.shade, this.top);
    this.hideTop();
  }

  private draw(canvas: HTMLCanvasElement, bmp: ImageBitmap): void {
    if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
      canvas.width = bmp.width;
      canvas.height = bmp.height;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
  }

  private hideTop(): void {
    this.top.style.visibility = "hidden";
    this.shade.style.opacity = "0";
    applyStyle(this.base, IDENTITY_FRAME.base);
  }

  /** Shows `cur` with no effect. */
  showStill(cur: ImageBitmap): void {
    if (this.baseBmp !== cur) {
      this.draw(this.base, cur);
      this.baseBmp = cur;
    }
    this.topBmp = null;
    this.hideTop();
  }

  /** Shows a transition at progress `p` (0..1) between `prev` (outgoing) and `cur`. */
  showTransition(cur: ImageBitmap, prev: ImageBitmap, effect: EffectId, p: number, opts: EffectOptions): void {
    if (this.baseBmp !== cur) {
      this.draw(this.base, cur);
      this.baseBmp = cur;
    }
    if (this.topBmp !== prev) {
      this.draw(this.top, prev);
      this.topBmp = prev;
    }
    const f = effectFrame(effect, p, opts);
    this.top.style.visibility = "visible";
    applyStyle(this.base, f.base);
    applyStyle(this.top, f.top);
    this.shade.style.opacity = String(f.shade);
  }

  /** The bitmaps are owned by the FrameStore; the renderer only forgets them. */
  forget(): void {
    this.baseBmp = null;
    this.topBmp = null;
  }

  dispose(): void {
    this.forget();
    this.base.width = 0;
    this.top.width = 0;
    this.base.remove();
    this.top.remove();
    this.shade.remove();
  }
}
