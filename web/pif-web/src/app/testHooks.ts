// Installed only when the page is opened with ?pifTest. Lets the browser tests render a PDF
// page with the same PDF.js build the Viewer uses, for pixel comparison with the fixtures.
import { getDocument } from "pdfjs-dist";
import "../viewer/pdfSession"; // configures the PDF.js worker

declare global {
  interface Window {
    __pif?: {
      renderPageRGBA(base64: string, pageIndex: number, scale: number): Promise<{ width: number; height: number; data: number[]; pageCount: number }>;
      decodeJpegRGBA(base64: string): Promise<{ width: number; height: number; data: number[] }>;
    };
  }
}

window.__pif = {
  async renderPageRGBA(base64, pageIndex, scale) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const task = getDocument({ data: bytes, isEvalSupported: false });
    const doc = await task.promise;
    const page = await doc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d")!;
    await page.render({ canvasContext: ctx, viewport, background: "rgb(255,255,255)" }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = { width: canvas.width, height: canvas.height, data: Array.from(img.data), pageCount: doc.numPages };
    await task.destroy();
    return out;
  },
  /** The browser's own JPEG decoder on a raw DCT stream: separates "PDF.js render" from "encoder quality". */
  async decodeJpegRGBA(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return { width: canvas.width, height: canvas.height, data: Array.from(ctx.getImageData(0, 0, canvas.width, canvas.height).data) };
  },
};
