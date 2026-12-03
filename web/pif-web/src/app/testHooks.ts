// Installed only when the page is opened with ?pifTest. Lets the browser tests render a PDF
// page with the same PDF.js build the Viewer uses, for pixel comparison with the fixtures.
import { getDocument } from "pdfjs-dist";
import "../viewer/pdfSession"; // configures the PDF.js worker

declare global {
  interface Window {
    __pif?: {
      renderPageRGBA(base64: string, pageIndex: number, scale: number): Promise<{ width: number; height: number; data: number[]; pageCount: number }>;
    };
  }
}

window.__pif = {
  async renderPageRGBA(base64, pageIndex, scale) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const doc = await getDocument({ data: bytes, isEvalSupported: false }).promise;
    const page = await doc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d")!;
    await page.render({ canvasContext: ctx, viewport, background: "rgb(255,255,255)" }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const out = { width: canvas.width, height: canvas.height, data: Array.from(img.data), pageCount: doc.numPages };
    await doc.destroy();
    return out;
  },
};
