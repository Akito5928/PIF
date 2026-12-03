import { describe, expect, it } from "vitest";
import { describeError, toPifError } from "../src/converter/errors";
import { DEFAULT_SETTINGS, type GifAnalysis } from "../src/converter/types";
import { canConvert, initialState, reducer, type AppState } from "../src/state/appState";
import { fileStem, formatBytes, formatDuration, formatFps, formatLoop, hexToRgb, pdfDownloadName } from "../src/utils/format";
import { computeRenderWidth, rangeIndices, virtualRange } from "../src/viewer/layout";
import { retainWindow } from "../src/viewer/frameStore";

const analysis = (exceeds = false): GifAnalysis => ({
  fileSize: 1000,
  canvasWidth: 10,
  canvasHeight: 10,
  frameCount: 2,
  totalDurationMs: 200,
  averageFps: 10,
  loop: { mode: "infinite" },
  zeroDelayFrames: 0,
  shortDelayFrames: 0,
  outOfBoundsFrames: 0,
  hasTransparencyHint: false,
  estimatedPages: 2,
  outputWidth: 10,
  outputHeight: 10,
  memory: {
    inputBytes: 1, decodeBytes: 1, resizeBytes: 1, encodeBytes: 1, pdfBytes: 1, viewerBytes: 1,
    wasmTotalBytes: 1, totalBytes: 6, limitBytes: 1000, exceedsLimit: exceeds,
  },
  warnings: [],
});

const src = { name: "a.gif", size: 1, blob: new Blob() };

describe("error copy", () => {
  it("uses the exact messages of the specification", () => {
    const m = (code: string) => describeError({ code, message: "", detail: "" }).message;
    expect(m("invalid_gif")).toBe("Invalid GIF file.");
    expect(m("too_many_frames")).toBe("The GIF contains more than 500 frames.");
    expect(m("memory_limit")).toBe("Estimated memory usage is above the safe limit.");
    expect(m("pdf_generation_failed")).toBe("PDF generation failed.");
    expect(m("metadata_invalid")).toBe("PIF metadata is invalid. The PDF can still be viewed as ordinary pages.");
    expect(m("cancelled")).toBe("The conversion was cancelled.");
    expect(m("something_new")).toBe("Something went wrong.");
  });

  it("normalises what the worker can throw", () => {
    expect(toPifError(JSON.stringify({ code: "invalid_gif", message: "m", detail: "d" })).code).toBe("invalid_gif");
    expect(toPifError("plain text").code).toBe("unknown");
    expect(toPifError(new RangeError("Array buffer allocation failed")).code).toBe("allocation_failed");
    const trap = new Error("unreachable");
    trap.name = "RuntimeError";
    expect(toPifError(trap).code).toBe("allocation_failed");
    expect(toPifError(new Error("WebAssembly is not defined")).code).toBe("unsupported_browser");
    expect(toPifError(42).code).toBe("unknown");
  });

  it("never leaks a stack trace into the detail", () => {
    const e = new Error("boom");
    e.stack = "Error: boom\n    at secret (/home/user/file.ts:1:1)";
    expect(toPifError(e).detail).not.toContain("/home/user");
  });
});

describe("app state machine", () => {
  it("walks through the happy path", () => {
    let s: AppState = reducer(initialState, { type: "file-selected", source: src });
    expect(s.phase).toBe("analyzing");
    s = reducer(s, { type: "analysis-ok", analysis: analysis() });
    expect(s.phase).toBe("ready");
    expect(canConvert(s)).toBe(true);
    s = reducer(s, { type: "convert-started" });
    expect(s.phase).toBe("converting");
    s = reducer(s, { type: "progress", stage: "encoding", completed: 1, total: 2 });
    expect(s.progress?.completed).toBe(1);
    s = reducer(s, { type: "convert-done", summary: null });
    expect(s.phase).toBe("done");
    expect(s.progress).toBeNull();
  });

  it("blocks conversion when memory use is unsafe", () => {
    let s = reducer(initialState, { type: "file-selected", source: src });
    s = reducer(s, { type: "analysis-ok", analysis: analysis(true) });
    expect(canConvert(s)).toBe(false);
  });

  it("returns to ready, with a message, after a cancel", () => {
    let s = reducer(initialState, { type: "file-selected", source: src });
    s = reducer(s, { type: "analysis-ok", analysis: analysis() });
    s = reducer(s, { type: "convert-started" });
    s = reducer(s, { type: "convert-cancelled" });
    expect(s.phase).toBe("ready");
    expect(s.info).toContain("cancelled");
  });

  it("ignores progress that arrives after the job ended", () => {
    const s = reducer(initialState, { type: "progress", stage: "encoding", completed: 5, total: 9 });
    expect(s).toBe(initialState);
  });

  it("re-analyses when settings change and keeps them across files", () => {
    let s = reducer(initialState, { type: "file-selected", source: src });
    s = reducer(s, { type: "analysis-ok", analysis: analysis() });
    s = reducer(s, { type: "settings", settings: { ...DEFAULT_SETTINGS, maxWidth: 320 } });
    expect(s.phase).toBe("analyzing");
    const next = reducer(s, { type: "file-selected", source: src });
    expect(next.settings.maxWidth).toBe(320);
  });

  it("reset clears the file but keeps the user's settings", () => {
    let s = reducer(initialState, { type: "settings", settings: { ...DEFAULT_SETTINGS, maxWidth: 640 } });
    s = reducer(s, { type: "file-selected", source: src });
    s = reducer(s, { type: "reset" });
    expect(s.phase).toBe("empty");
    expect(s.source).toBeNull();
    expect(s.settings.maxWidth).toBe(640);
  });
});

describe("formatting", () => {
  it("formats sizes, durations and rates", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(25 * 1024 * 1024)).toBe("25.0 MB");
    expect(formatDuration(80)).toBe("80 ms");
    expect(formatDuration(2500)).toBe("2.50 s");
    expect(formatFps(10)).toBe("10 fps");
    expect(formatFps(2.5)).toBe("2.5 fps");
    expect(formatFps(0)).toBe("-");
    expect(formatLoop({ mode: "infinite" })).toBe("Loops forever");
    expect(formatLoop({ mode: "finite", totalPlays: 1 })).toBe("Plays once");
    expect(formatLoop({ mode: "finite", totalPlays: 3 })).toBe("Plays 3 times");
  });

  it("never exposes a local path in names", () => {
    expect(fileStem("C:\\Users\\me\\cat.GIF")).toBe("cat");
    expect(fileStem("/home/me/a<b>.gif")).toBe("a_b_");
    expect(pdfDownloadName("dir/cat.gif")).toBe("cat.pif.pdf");
    expect(fileStem("")).toBe("animation");
  });

  it("parses colours", () => {
    expect(hexToRgb("#ff8000")).toEqual([255, 128, 0]);
    expect(hexToRgb("zzz")).toBeNull();
  });
});

describe("layout", () => {
  it("renders sharp but never wastefully", () => {
    expect(computeRenderWidth(400, 1, 640)).toBe(400);
    expect(computeRenderWidth(800, 2, 640)).toBe(1280);
    expect(computeRenderWidth(2000, 1, 320)).toBe(320);
    expect(computeRenderWidth(10, 1, 640)).toBe(64);
    expect(computeRenderWidth(5000, 3, 5000)).toBe(1920);
  });

  it("virtualises long lists", () => {
    expect(virtualRange(0, 500, 100, 500, 2)).toEqual({ start: 0, end: 7 });
    expect(virtualRange(10_000, 500, 100, 500, 2)).toEqual({ start: 98, end: 107 });
    expect(virtualRange(49_900, 500, 100, 500, 2).end).toBe(500);
    expect(virtualRange(0, 500, 100, 0)).toEqual({ start: 0, end: 0 });
    expect(rangeIndices({ start: 3, end: 6 })).toEqual([3, 4, 5]);
    const r = virtualRange(25_000, 560, 120, 500, 2);
    expect(r.end - r.start).toBeLessThan(15);
  });

  it("keeps a small window of frames around the current one", () => {
    expect(retainWindow(0, 10, 2, 1, true)).toEqual([0, 1, 2, 9]);
    expect(retainWindow(0, 10, 2, 1, false)).toEqual([0, 1, 2]);
    expect(retainWindow(9, 10, 2, 0, true)).toEqual([9, 0, 1]);
    expect(retainWindow(0, 2, 4, 2, true)).toEqual([0, 1]);
    expect(retainWindow(5, 500, 4, 2, true)).toHaveLength(7);
  });
});
