// Everything that touches PDF.js lives here (and in frameStore.ts), so the rest of the
// viewer stays testable without a browser PDF engine. PDF.js is bundled locally; no CDN.

import { GlobalWorkerOptions, getDocument } from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  DEFAULT_FRAME_MS,
  fallbackTiming,
  parseAndValidatePifXmp,
  scanXmpFromBytes,
  type LoopModel,
  type MetaResult,
} from "./pifMetadata";

GlobalWorkerOptions.workerSrc = workerUrl;

export type TimingSource = "pif" | "default";

export interface PdfSession {
  doc: PDFDocumentProxy;
  /** Destroying the loading task releases the document in every PDF.js version (doc.destroy() is gone in 6.x). */
  task: PDFDocumentLoadingTask;
  blob: Blob;
  pageCount: number;
  /** Intrinsic page size in PDF points of page 1 (all PIF pages share it). */
  pageWidthPt: number;
  pageHeightPt: number;
  durationsMs: number[];
  loop: LoopModel;
  timingSource: TimingSource;
  metaResult: MetaResult;
  fileName?: string;
}

export async function openPdfSession(bytes: Uint8Array): Promise<PdfSession> {
  // The Blob (used for the download) is made first: PDF.js takes ownership of `bytes`.
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const tail = bytes.byteLength > 0 ? bytes.slice(Math.max(0, bytes.byteLength - 1024 * 1024)) : bytes;
  const task = getDocument({ data: bytes, isEvalSupported: false, enableXfa: false });
  const doc = await task.promise;
  const pageCount = doc.numPages;

  let xmp: string | null = null;
  try {
    const md = await doc.getMetadata();
    const raw = (md.metadata as unknown as { getRaw?: () => string } | null)?.getRaw?.();
    if (typeof raw === "string" && raw.length > 0) xmp = raw;
  } catch {
    xmp = null;
  }
  if (xmp === null || !xmp.includes("akitopdf.dev/ns/pif")) {
    xmp = scanXmpFromBytes(tail) ?? xmp;
  }
  const metaResult = parseAndValidatePifXmp(xmp, pageCount);

  const first = await doc.getPage(1);
  const vp = first.getViewport({ scale: 1 });
  first.cleanup();

  let durationsMs: number[];
  let loop: LoopModel;
  let timingSource: TimingSource;
  if (metaResult.kind === "pif") {
    durationsMs = metaResult.meta.durationsMs;
    loop = metaResult.meta.loop;
    timingSource = "pif";
  } else {
    const fb = fallbackTiming(pageCount);
    durationsMs = fb.durationsMs.map(() => DEFAULT_FRAME_MS);
    loop = fb.loop;
    timingSource = "default";
  }
  return {
    doc,
    task,
    blob,
    pageCount,
    pageWidthPt: vp.width,
    pageHeightPt: vp.height,
    durationsMs,
    loop,
    timingSource,
    metaResult,
    fileName: metaResult.kind === "pif" ? metaResult.meta.originalFileName : undefined,
  };
}

export async function closePdfSession(s: PdfSession | null): Promise<void> {
  if (!s) return;
  try {
    await s.task.destroy();
  } catch {
    /* already destroyed */
  }
}
