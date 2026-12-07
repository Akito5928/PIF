// Installed only when the page is opened with ?pifTest. Gives the browser tests access to pixels and to the
// PDF the app is showing, with the same PDF.js build the Viewer uses.
//
// Why the PDF bytes are read from the page instead of through a browser download: Edge 152+ crashes natively
// on CDP-driven downloads (docs/decisions/0015), so only the tests whose subject IS the download use one.
import { getDocument } from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import "../viewer/pdfSession"; // configures the PDF.js worker

export interface RgbaImage {
  width: number;
  height: number;
  /** base64 of the RGBA bytes (a number[] over the DevTools protocol is ~4x larger) */
  rgbaBase64: string;
}

declare global {
  interface Window {
    __pif?: {
      currentPdfBase64(): Promise<string>;
      loadPdf(base64: string): Promise<number>;
      renderPage(pageIndex: number, scale: number): Promise<RgbaImage>;
      decodeJpeg(base64: string): Promise<RgbaImage>;
    };
    __pifPdfBlob?: () => Blob | null;
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

let loaded: { task: PDFDocumentLoadingTask; doc: PDFDocumentProxy } | null = null;

async function closeLoaded(): Promise<void> {
  const l = loaded;
  loaded = null;
  if (l) await l.task.destroy().catch(() => undefined);
}

window.__pif = {
  async currentPdfBase64() {
    const blob = window.__pifPdfBlob?.();
    if (!blob) throw new Error("no PDF is open in the app");
    return toBase64(new Uint8Array(await blob.arrayBuffer()));
  },

  /** Opens a PDF once; pages are then rendered from the same document (no worker per page). */
  async loadPdf(base64) {
    await closeLoaded();
    const task = getDocument({ data: fromBase64(base64), isEvalSupported: false });
    const doc = await task.promise;
    loaded = { task, doc };
    return doc.numPages;
  },

  async renderPage(pageIndex, scale) {
    if (!loaded) throw new Error("loadPdf() first");
    const page = await loaded.doc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d")!;
    await page.render({ canvasContext: ctx, viewport, background: "rgb(255,255,255)" }).promise;
    page.cleanup();
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    return { width: img.width, height: img.height, rgbaBase64: toBase64(new Uint8Array(img.data.buffer)) };
  },

  /** The browser's own JPEG decoder on a raw DCT stream: separates "PDF.js render" from "encoder quality". */
  async decodeJpeg(base64) {
    const bmp = await createImageBitmap(new Blob([fromBase64(base64) as BlobPart], { type: "image/jpeg" }));
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: img.width, height: img.height, rgbaBase64: toBase64(new Uint8Array(img.data.buffer)) };
  },
};
