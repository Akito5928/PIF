// JSON contracts of the Rust core (camelCase, see crates/pif-core/src/lib.rs).

export type LoopInfo = { mode: "infinite" } | { mode: "finite"; totalPlays: number };

export interface Warning {
  code: string;
  message: string;
  count: number;
}

export interface MemoryEstimate {
  inputBytes: number;
  decodeBytes: number;
  resizeBytes: number;
  encodeBytes: number;
  pdfBytes: number;
  viewerBytes: number;
  wasmTotalBytes: number;
  totalBytes: number;
  limitBytes: number;
  exceedsLimit: boolean;
}

export interface GifAnalysis {
  fileSize: number;
  canvasWidth: number;
  canvasHeight: number;
  frameCount: number;
  totalDurationMs: number;
  averageFps: number;
  loop: LoopInfo;
  zeroDelayFrames: number;
  shortDelayFrames: number;
  outOfBoundsFrames: number;
  hasTransparencyHint: boolean;
  estimatedPages: number;
  outputWidth: number;
  outputHeight: number;
  memory: MemoryEstimate;
  warnings: Warning[];
}

export interface PifSummary {
  frameCount: number;
  totalDurationMs: number;
  canvasWidth: number;
  canvasHeight: number;
  outputWidth: number;
  outputHeight: number;
  pageWidthPt: number;
  pageHeightPt: number;
  loop: LoopInfo;
  outputSizeBytes: number;
  pngFrames: number;
  jpegFrames: number;
  transparentFrames: number;
  warnings: Warning[];
}

export interface PifError {
  code: string;
  message: string;
  detail: string;
}

export type BackgroundSetting =
  | { type: "transparent" }
  | { type: "solid"; color: [number, number, number] };

export type OutputWidth = 0 | 320 | 640 | 960 | 1280;

export interface ConvertSettings {
  maxWidth: OutputWidth;
  background: BackgroundSetting;
}

export const DEFAULT_SETTINGS: ConvertSettings = {
  maxWidth: 0,
  background: { type: "transparent" },
};

/** Fast client-side pre-check only; pif-core enforces the authoritative limits. */
export const CLIENT_MAX_INPUT_BYTES = 25 * 1024 * 1024;
