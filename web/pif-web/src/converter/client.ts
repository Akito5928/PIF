import { toPifError } from "./errors";
import type { WorkerOptions, WorkerRequest, WorkerResponse, ProgressStage } from "./protocol";
import type { GifAnalysis, PifError, PifSummary } from "./types";

export interface ConvertHandle {
  jobId: string;
  promise: Promise<{ pdfBytes: ArrayBuffer; summary: PifSummary }>;
  cancel: () => void;
}

export class ConversionFailed extends Error {
  constructor(public readonly pif: PifError) {
    super(pif.message || pif.code);
  }
}

type Pending = {
  resolve: (r: WorkerResponse) => void;
  onProgress?: (stage: ProgressStage, completed: number, total: number) => void;
};

/** Thin typed wrapper around the converter worker. Terminating it frees all WASM memory. */
export class ConverterClient {
  private worker: Worker | null = null;
  private pending = new Map<string, Pending>();
  private counter = 0;
  /** If a cancelled job does not answer in this time, the worker is terminated (spec 16.2). */
  readonly cancelGraceMs = 1500;

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("../workers/converter.worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      const p = this.pending.get(msg.jobId);
      if (!p) return; // stale job: ignored on purpose
      if (msg.type === "progress") {
        p.onProgress?.(msg.stage, msg.completed, msg.total);
        return;
      }
      this.pending.delete(msg.jobId);
      p.resolve(msg);
    };
    w.onerror = (ev) => {
      const err: PifError = toPifError(new Error(ev.message || "Worker failed to start"));
      for (const [id, p] of this.pending) p.resolve({ type: "error", jobId: id, error: err });
      this.pending.clear();
      this.worker = null;
    };
    this.worker = w;
    return w;
  }

  private nextId(): string {
    this.counter += 1;
    return `job-${this.counter}`;
  }

  private send(req: Exclude<WorkerRequest, { type: "cancel" }>, p: Pending): void {
    this.pending.set(req.jobId, p);
    this.ensure().postMessage(req, [req.fileBytes]);
  }

  analyze(fileBytes: ArrayBuffer, options: WorkerOptions): Promise<GifAnalysis> {
    const jobId = this.nextId();
    return new Promise((resolve, reject) => {
      this.send(
        { type: "analyze", jobId, fileBytes, options },
        {
          resolve: (r) => {
            if (r.type === "analysis") resolve(r.result);
            else if (r.type === "error") reject(new ConversionFailed(r.error));
            else reject(new ConversionFailed(toPifError(new Error("unexpected reply"))));
          },
        },
      );
    });
  }

  convert(
    fileBytes: ArrayBuffer,
    options: WorkerOptions,
    onProgress: (stage: ProgressStage, completed: number, total: number) => void,
    stepDelayMs?: number,
  ): ConvertHandle {
    const jobId = this.nextId();
    let settled = false;
    const promise = new Promise<{ pdfBytes: ArrayBuffer; summary: PifSummary }>((resolve, reject) => {
      this.send(
        { type: "convert", jobId, fileBytes, options, stepDelayMs },
        {
          onProgress,
          resolve: (r) => {
            settled = true;
            if (r.type === "result") resolve({ pdfBytes: r.pdfBytes, summary: r.metadata });
            else if (r.type === "cancelled") reject(new ConversionFailed({ code: "cancelled", message: "", detail: "" }));
            else if (r.type === "error") reject(new ConversionFailed(r.error));
            else reject(new ConversionFailed(toPifError(new Error("unexpected reply"))));
          },
        },
      );
    });
    const cancel = (): void => {
      if (settled || !this.worker) return;
      this.worker.postMessage({ type: "cancel", jobId } satisfies WorkerRequest);
      window.setTimeout(() => {
        if (settled) return;
        // The worker did not acknowledge: terminate it as the last resort.
        const p = this.pending.get(jobId);
        this.terminate();
        p?.resolve({ type: "cancelled", jobId });
      }, this.cancelGraceMs);
    };
    return { jobId, promise, cancel };
  }

  /** Kills the worker (and with it every WASM buffer). A new one starts on demand. */
  terminate(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
