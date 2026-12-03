import type { PifError } from "./types";

/** Copy for every error the core or the host can raise (spec 18.1) plus the next step. */
const COPY: Record<string, { message: string; next: string }> = {
  invalid_gif: {
    message: "Invalid GIF file.",
    next: "Choose a different file. PIF reads .gif files only, and a damaged GIF is never converted partially.",
  },
  no_frames: {
    message: "The GIF contains no decodable frames.",
    next: "Open the file in an image viewer to check that it really is an animated or still GIF.",
  },
  dimensions_too_large: {
    message: "The GIF dimensions are too large.",
    next: "Shrink the GIF to 5,000 x 5,000 pixels or fewer (25 megapixels) and try again.",
  },
  too_many_frames: {
    message: "The GIF contains more than 500 frames.",
    next: "Trim the animation to 500 frames or fewer and try again.",
  },
  file_too_large: {
    message: "The file is larger than the 25 MB input limit.",
    next: "Use a smaller GIF. The limit protects your browser from running out of memory.",
  },
  memory_limit: {
    message: "Estimated memory usage is above the safe limit.",
    next: "Pick a smaller output width in the settings, or use a GIF with fewer frames.",
  },
  allocation_failed: {
    message: "This browser could not allocate enough memory.",
    next: "Close other tabs, choose a smaller output width and try again.",
  },
  pdf_generation_failed: {
    message: "PDF generation failed.",
    next: "Try again. If it keeps failing, try a smaller output width.",
  },
  pdf_validation_failed: {
    message: "The generated PDF failed validation.",
    next: "No file was produced. Try again, or report the GIF that causes this.",
  },
  metadata_invalid: {
    message: "PIF metadata is invalid. The PDF can still be viewed as ordinary pages.",
    next: "Pages mode shows every frame as a normal PDF page.",
  },
  cancelled: {
    message: "The conversion was cancelled.",
    next: "Nothing was kept. Press Convert to start again.",
  },
  unsupported_browser: {
    message: "This browser does not support a required feature.",
    next: "Use a current version of Chrome, Edge, Firefox or Safari.",
  },
  invalid_options: {
    message: "The conversion options are invalid.",
    next: "Reset the page and try again.",
  },
  pdf_open_failed: {
    message: "The PDF could not be opened.",
    next: "Choose a different file. The Viewer opens standard PDFs only.",
  },
  file_read_failed: {
    message: "The file could not be read.",
    next: "Pick the file again. If it lives on a network drive, copy it to your computer first.",
  },
  unknown: {
    message: "Something went wrong.",
    next: "Reset the page and try again.",
  },
};

export function describeError(e: PifError): { message: string; next: string; detail: string } {
  const c = COPY[e.code] ?? COPY["unknown"]!;
  return { message: c.message, next: c.next, detail: e.detail };
}

/** Normalises whatever was thrown (JSON string from Rust, WASM trap, DOM error). */
export function toPifError(thrown: unknown): PifError {
  if (typeof thrown === "string") {
    try {
      const v = JSON.parse(thrown) as Partial<PifError>;
      if (typeof v.code === "string") {
        return { code: v.code, message: v.message ?? "", detail: v.detail ?? "" };
      }
    } catch {
      /* not JSON */
    }
    return { code: "unknown", message: "", detail: thrown.slice(0, 300) };
  }
  if (thrown instanceof Error) {
    const msg = thrown.message ?? "";
    const oom =
      thrown instanceof RangeError ||
      /memory|allocation|out of bounds|unreachable|OOM/i.test(msg) ||
      thrown.name === "RuntimeError";
    if (oom) return { code: "allocation_failed", message: "", detail: `${thrown.name}: ${msg}`.slice(0, 300) };
    if (/WebAssembly|wasm|Worker|module/i.test(msg)) {
      return { code: "unsupported_browser", message: "", detail: msg.slice(0, 300) };
    }
    return { code: "unknown", message: "", detail: msg.slice(0, 300) };
  }
  return { code: "unknown", message: "", detail: "" };
}
