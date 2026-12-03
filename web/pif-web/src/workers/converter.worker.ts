// Runs every heavy step (decode, composite, resize, encode, PDF build) off the UI thread.
// The Rust converter is stepwise: one frame per step(). Between frames this worker yields
// to its event loop so "cancel" messages are observed even though WASM cannot be interrupted.

import init, { analyze_gif, PifConversion } from "../wasm/pkg/pif_wasm.js";
import type { PifSummary } from "../converter/types";
import { toPifError } from "../converter/errors";
import type { WorkerRequest, WorkerResponse } from "../converter/protocol";

interface WorkerScope {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
}
const ctx = self as unknown as WorkerScope;
let ready: Promise<unknown> | null = null;
const cancelled = new Set<string>();

function ensureWasm(): Promise<unknown> {
  ready ??= init();
  return ready;
}

function post(msg: WorkerResponse, transfer: Transferable[] = []): void {
  ctx.postMessage(msg, transfer);
}

const channel = new MessageChannel();
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(0);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function optionsJson(o: WorkerRequest & { type: "analyze" | "convert" }): string {
  return JSON.stringify({
    maxWidth: o.options.maxWidth,
    background: o.options.background,
    originalFileName: o.options.originalFileName,
    createdUnixMs: o.options.createdUnixMs,
  });
}

async function handleAnalyze(msg: WorkerRequest & { type: "analyze" }): Promise<void> {
  try {
    await ensureWasm();
    const json = analyze_gif(new Uint8Array(msg.fileBytes), optionsJson(msg));
    post({ type: "analysis", jobId: msg.jobId, result: JSON.parse(json) });
  } catch (e) {
    post({ type: "error", jobId: msg.jobId, error: toPifError(e) });
  }
}

async function handleConvert(msg: WorkerRequest & { type: "convert" }): Promise<void> {
  const { jobId } = msg;
  let conv: PifConversion | null = null;
  try {
    post({ type: "progress", jobId, stage: "validating", completed: 0, total: 1 });
    await ensureWasm();
    conv = new PifConversion(new Uint8Array(msg.fileBytes), optionsJson(msg));
    const total = conv.totalFrames();
    post({ type: "progress", jobId, stage: "decoding", completed: 0, total });
    let done = false;
    while (!done) {
      await yieldToEventLoop();
      if (cancelled.has(jobId)) {
        conv.dispose();
        conv.free();
        conv = null;
        cancelled.delete(jobId);
        post({ type: "cancelled", jobId });
        return;
      }
      done = conv.step();
      post({ type: "progress", jobId, stage: "encoding", completed: conv.completedFrames(), total });
      if (msg.stepDelayMs && msg.stepDelayMs > 0) await sleep(msg.stepDelayMs);
    }
    post({ type: "progress", jobId, stage: "building", completed: total, total });
    await yieldToEventLoop();
    if (cancelled.has(jobId)) {
      conv.dispose();
      conv.free();
      conv = null;
      cancelled.delete(jobId);
      post({ type: "cancelled", jobId });
      return;
    }
    const result = conv.finish();
    post({ type: "progress", jobId, stage: "validating-pdf", completed: total, total });
    const summary = JSON.parse(result.summaryJson()) as PifSummary;
    const pdf = result.takePdf();
    result.free();
    conv.free();
    conv = null;
    const exact = pdf.byteOffset === 0 && pdf.byteLength === pdf.buffer.byteLength;
    const buffer = (exact ? pdf.buffer : pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength)) as ArrayBuffer;
    post({ type: "result", jobId, pdfBytes: buffer, metadata: summary }, [buffer]);
  } catch (e) {
    try {
      conv?.free();
    } catch {
      /* already freed */
    }
    post({ type: "error", jobId, error: toPifError(e) });
  } finally {
    cancelled.delete(jobId);
  }
}

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  switch (msg.type) {
    case "cancel":
      cancelled.add(msg.jobId);
      break;
    case "analyze":
      void handleAnalyze(msg);
      break;
    case "convert":
      void handleConvert(msg);
      break;
  }
};
