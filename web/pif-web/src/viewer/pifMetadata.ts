// Viewer-side PIF metadata handling (spec 12.6 / 12.7). The Viewer never trusts the
// metadata: it is validated against the real page count and every failure falls back
// to "ordinary PDF" behaviour instead of throwing.

export const PIF_NS = "https://akitopdf.dev/ns/pif/1.0/";
const RDF_NS = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
export const FORMAT_ID = "AkitoPDF/PIF";
export const SUPPORTED_VERSION = "1.0";
export const MAX_XMP_CHARS = 256 * 1024;
export const MAX_FRAMES = 10_000;
export const MAX_DURATION_MS = 3_600_000;
export const MAX_CANVAS = 16_384;
export const DEFAULT_FRAME_MS = 100;

export type LoopModel = { mode: "infinite" } | { mode: "finite"; totalPlays: number };

export interface PifMeta {
  version: string;
  frameCount: number;
  canvasWidth: number;
  canvasHeight: number;
  loop: LoopModel;
  durationsMs: number[];
  imageFormats: string[];
  originalFileName?: string;
}

export type MetaResult =
  | { kind: "pif"; meta: PifMeta }
  | { kind: "missing" }
  | { kind: "invalid"; reason: string };

function bad(reason: string): MetaResult {
  return { kind: "invalid", reason };
}

function text(doc: Document, name: string): string | null {
  const el = doc.getElementsByTagNameNS(PIF_NS, name)[0];
  if (el && el.textContent !== null) return el.textContent.trim();
  // attribute-style serialisation of rdf:Description is also valid XMP
  const desc = doc.getElementsByTagNameNS(RDF_NS, "Description")[0];
  const attr = desc?.getAttributeNS(PIF_NS, name);
  return attr ? attr.trim() : null;
}

function seq(doc: Document, name: string): string[] | null {
  const el = doc.getElementsByTagNameNS(PIF_NS, name)[0];
  if (!el) return null;
  const items = el.getElementsByTagNameNS(RDF_NS, "li");
  if (items.length > MAX_FRAMES) return null;
  const out: string[] = [];
  for (let i = 0; i < items.length; i += 1) out.push((items[i]!.textContent ?? "").trim());
  return out;
}

function positiveInt(s: string | null, max: number): number | null {
  if (s === null || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) && n >= 1 && n <= max ? n : null;
}

/**
 * @param xmp raw XMP packet, or null when the PDF has none
 * @param pageCount real number of pages of the PDF
 */
export function parseAndValidatePifXmp(xmp: string | null, pageCount: number): MetaResult {
  if (xmp === null || xmp.trim() === "") return { kind: "missing" };
  if (!xmp.includes(PIF_NS)) return { kind: "missing" }; // an XMP packet that is not PIF's
  if (xmp.length > MAX_XMP_CHARS) return bad("The XMP packet is too large.");
  if (/<!DOCTYPE|<!ENTITY/i.test(xmp)) return bad("DTD declarations are not allowed.");

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(xmp, "application/xml");
  } catch {
    return bad("The XMP packet is not well-formed XML.");
  }
  if (doc.getElementsByTagName("parsererror").length > 0) {
    return bad("The XMP packet is not well-formed XML.");
  }

  if (text(doc, "format") !== FORMAT_ID) return bad("pif:format is missing or unknown.");
  const version = text(doc, "version");
  if (version !== SUPPORTED_VERSION) return bad(`Unsupported PIF version ${version ?? "(none)"}.`);

  const frameCount = positiveInt(text(doc, "frameCount"), MAX_FRAMES);
  if (frameCount === null) return bad("pif:frameCount is invalid.");
  if (frameCount !== pageCount) return bad("pif:frameCount does not match the number of PDF pages.");

  const canvasWidth = positiveInt(text(doc, "canvasWidth"), MAX_CANVAS);
  const canvasHeight = positiveInt(text(doc, "canvasHeight"), MAX_CANVAS);
  if (canvasWidth === null || canvasHeight === null) return bad("The canvas size is invalid.");

  const rawDurations = seq(doc, "durationsMs");
  if (rawDurations === null) return bad("pif:durationsMs is missing.");
  if (rawDurations.length !== frameCount) return bad("pif:durationsMs does not have one entry per frame.");
  const durationsMs: number[] = [];
  for (const d of rawDurations) {
    const n = Number(d);
    if (!/^\d+(\.\d+)?$/.test(d) || !Number.isFinite(n) || n <= 0 || n > MAX_DURATION_MS) {
      return bad("A frame duration is out of range.");
    }
    durationsMs.push(n);
  }

  let loop: LoopModel;
  const mode = text(doc, "loopMode");
  if (mode === "infinite") loop = { mode: "infinite" };
  else if (mode === "finite") {
    const plays = positiveInt(text(doc, "loopTotalPlays"), 1_000_000);
    if (plays === null) return bad("pif:loopTotalPlays is invalid.");
    loop = { mode: "finite", totalPlays: plays };
  } else return bad("pif:loopMode is missing or invalid.");

  const formats = seq(doc, "imageFormats") ?? [];
  if (formats.length !== 0 && formats.length !== frameCount) return bad("pif:imageFormats does not match frameCount.");

  const name = text(doc, "originalFileName");
  return {
    kind: "pif",
    meta: {
      version,
      frameCount,
      canvasWidth,
      canvasHeight,
      loop,
      durationsMs,
      imageFormats: formats,
      originalFileName: name ?? undefined,
    },
  };
}

/** Timing used when no valid PIF metadata exists (spec 12.7). */
export function fallbackTiming(pageCount: number): { durationsMs: number[]; loop: LoopModel } {
  return { durationsMs: new Array<number>(pageCount).fill(DEFAULT_FRAME_MS), loop: { mode: "infinite" } };
}

/**
 * Last-resort XMP extraction for files whose metadata stream is stored uncompressed
 * (which PIF always does). Looks only at the tail of the file.
 */
export function scanXmpFromBytes(bytes: Uint8Array): string | null {
  const tailStart = Math.max(0, bytes.length - 1024 * 1024);
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(tailStart));
  const start = text.lastIndexOf("<x:xmpmeta");
  if (start < 0) return null;
  const endTag = "</x:xmpmeta>";
  const end = text.indexOf(endTag, start);
  if (end < 0) return null;
  return text.slice(start, end + endTag.length);
}
