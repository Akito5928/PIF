export {};
declare global {
  interface Window {
    __pif?: {
      currentPdfBase64(): Promise<string>;
      loadPdf(base64: string): Promise<number>;
      renderPage(pageIndex: number, scale: number): Promise<{ width: number; height: number; rgbaBase64: string }>;
      decodeJpeg(base64: string): Promise<{ width: number; height: number; rgbaBase64: string }>;
    };
  }
}
