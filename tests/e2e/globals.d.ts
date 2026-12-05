export {};
declare global {
  interface Window {
    __pif?: {
      renderPageRGBA(base64: string, pageIndex: number, scale: number): Promise<{ width: number; height: number; data: number[]; pageCount: number }>;
      decodeJpegRGBA(base64: string): Promise<{ width: number; height: number; data: number[] }>;
    };
  }
}
