import type { BackgroundSetting, GifAnalysis, PifError, PifSummary } from "./types";

export interface WorkerOptions {
  maxWidth: number;
  background: BackgroundSetting;
  originalFileName?: string;
  createdUnixMs?: number;
}

export type WorkerRequest =
  | { type: "analyze"; jobId: string; fileBytes: ArrayBuffer; options: WorkerOptions }
  | { type: "convert"; jobId: string; fileBytes: ArrayBuffer; options: WorkerOptions; stepDelayMs?: number }
  | { type: "cancel"; jobId: string };

export type WorkerResponse =
  | { type: "analysis"; jobId: string; result: GifAnalysis }
  | { type: "progress"; jobId: string; stage: ProgressStage; completed: number; total: number }
  | { type: "result"; jobId: string; pdfBytes: ArrayBuffer; metadata: PifSummary }
  | { type: "error"; jobId: string; error: PifError }
  | { type: "cancelled"; jobId: string };

export type ProgressStage =
  | "validating"
  | "decoding"
  | "encoding"
  | "building"
  | "validating-pdf";

export const STAGE_LABELS: Record<ProgressStage, string> = {
  validating: "Validating input",
  decoding: "Decoding GIF and compositing frames",
  encoding: "Resizing and encoding images",
  building: "Building PDF",
  "validating-pdf": "Validating PDF",
};
