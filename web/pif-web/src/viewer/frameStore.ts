// Bitmap cache for rendered PDF pages: look-ahead, eviction and render-task cancellation
// (spec 13.6). At most `retain()`-ed pages are kept; everything else is closed.

import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

interface Entry {
  promise: Promise<ImageBitmap | null>;
  task: RenderTask | null;
  cancelled: boolean;
}

export class FrameStore {
  private bitmaps = new Map<number, ImageBitmap>();
  private inflight = new Map<number, Entry>();
  private queue: number[] = [];
  private active = 0;
  private disposed = false;
  private listeners = new Set<(index: number) => void>();

  constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly widthPx: number,
    private readonly concurrency = 2,
  ) {}

  get cachedCount(): number {
    return this.bitmaps.size;
  }

  get pendingCount(): number {
    return this.inflight.size;
  }

  get renderWidth(): number {
    return this.widthPx;
  }

  peek(index: number): ImageBitmap | undefined {
    return this.bitmaps.get(index);
  }

  onReady(cb: (index: number) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  /** Keeps exactly these pages (in priority order); cancels and frees every other one. */
  retain(indices: number[]): void {
    if (this.disposed) return;
    const keep = new Set(indices);
    for (const [i, bmp] of this.bitmaps) {
      if (!keep.has(i)) {
        bmp.close();
        this.bitmaps.delete(i);
      }
    }
    for (const [i, e] of this.inflight) {
      if (!keep.has(i)) {
        e.cancelled = true;
        e.task?.cancel();
        this.inflight.delete(i);
      }
    }
    this.queue = indices.filter((i) => !this.bitmaps.has(i) && !this.inflight.has(i));
    this.pump();
  }

  /** Resolves when page `index` is available (starting a render if needed). */
  load(index: number): Promise<ImageBitmap | null> {
    if (this.disposed) return Promise.resolve(null);
    const have = this.bitmaps.get(index);
    if (have) return Promise.resolve(have);
    const running = this.inflight.get(index);
    if (running) return running.promise;
    return this.start(index);
  }

  private pump(): void {
    while (!this.disposed && this.active < this.concurrency && this.queue.length > 0) {
      const next = this.queue.shift()!;
      if (this.bitmaps.has(next) || this.inflight.has(next)) continue;
      void this.start(next);
    }
  }

  private start(index: number): Promise<ImageBitmap | null> {
    const entry: Entry = { promise: Promise.resolve(null), task: null, cancelled: false };
    this.active += 1;
    entry.promise = this.render(index, entry).finally(() => {
      this.active -= 1;
      if (this.inflight.get(index) === entry) this.inflight.delete(index);
      this.pump();
    });
    this.inflight.set(index, entry);
    return entry.promise;
  }

  private async render(index: number, entry: Entry): Promise<ImageBitmap | null> {
    try {
      const page = await this.doc.getPage(index + 1);
      if (entry.cancelled || this.disposed) {
        page.cleanup();
        return null;
      }
      const base = page.getViewport({ scale: 1 });
      const scale = this.widthPx / base.width;
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d", { alpha: true });
      if (!ctx) throw new Error("2D canvas is not available");
      const task = page.render({ canvasContext: ctx, viewport, background: "rgba(0,0,0,0)" });
      entry.task = task;
      await task.promise;
      page.cleanup();
      if (entry.cancelled || this.disposed) {
        canvas.width = 0;
        return null;
      }
      const bmp = await createImageBitmap(canvas);
      canvas.width = 0;
      canvas.height = 0;
      if (entry.cancelled || this.disposed) {
        bmp.close();
        return null;
      }
      this.bitmaps.set(index, bmp);
      for (const cb of this.listeners) cb(index);
      return bmp;
    } catch (e) {
      if (e && typeof e === "object" && (e as { name?: string }).name === "RenderingCancelledException") return null;
      if (entry.cancelled || this.disposed) return null;
      return null;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const e of this.inflight.values()) {
      e.cancelled = true;
      e.task?.cancel();
    }
    this.inflight.clear();
    for (const b of this.bitmaps.values()) b.close();
    this.bitmaps.clear();
    this.queue = [];
    this.listeners.clear();
  }
}

/** Indices around `center` that are worth keeping: current, look-ahead, a few behind. */
export function retainWindow(center: number, count: number, ahead: number, behind: number, wrap: boolean): number[] {
  const out: number[] = [];
  const push = (i: number): void => {
    let v = i;
    if (wrap) v = ((i % count) + count) % count;
    if (v >= 0 && v < count && !out.includes(v)) out.push(v);
  };
  push(center);
  for (let k = 1; k <= ahead; k += 1) push(center + k);
  for (let k = 1; k <= behind; k += 1) push(center - k);
  return out;
}
