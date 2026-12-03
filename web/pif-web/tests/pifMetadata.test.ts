import { describe, expect, it } from "vitest";
import {
  DEFAULT_FRAME_MS,
  PIF_NS,
  fallbackTiming,
  parseAndValidatePifXmp,
  scanXmpFromBytes,
} from "../src/viewer/pifMetadata";

interface Opts {
  frameCount?: number;
  durations?: string[];
  loop?: "infinite" | "finite" | "weird";
  plays?: string;
  version?: string;
  format?: string;
  formats?: string[];
  canvasWidth?: string;
  extra?: string;
}

// Same shape as pif-core's PifMetadata::to_xmp.
function xmp(o: Opts = {}): string {
  const n = o.frameCount ?? 3;
  const durations = o.durations ?? ["100", "80", "120"].slice(0, n);
  const loop = o.loop ?? "infinite";
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:pif="${PIF_NS}" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
   <pif:format>${o.format ?? "AkitoPDF/PIF"}</pif:format>
   <pif:version>${o.version ?? "1.0"}</pif:version>
   <pif:frameCount>${n}</pif:frameCount>
   <pif:canvasWidth>${o.canvasWidth ?? "640"}</pif:canvasWidth>
   <pif:canvasHeight>360</pif:canvasHeight>
   <pif:loopMode>${loop}</pif:loopMode>
   ${loop === "finite" ? `<pif:loopTotalPlays>${o.plays ?? "3"}</pif:loopTotalPlays>` : ""}
   <pif:originalFileName>a &amp; b.gif</pif:originalFileName>
   <pif:durationsMs><rdf:Seq>${durations.map((d) => `<rdf:li>${d}</rdf:li>`).join("")}</rdf:Seq></pif:durationsMs>
   <pif:imageFormats><rdf:Seq>${(o.formats ?? ["png", "jpeg", "png"].slice(0, n)).map((d) => `<rdf:li>${d}</rdf:li>`).join("")}</rdf:Seq></pif:imageFormats>
   ${o.extra ?? ""}
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
}

describe("PIF metadata (viewer side)", () => {
  it("accepts well-formed metadata", () => {
    const r = parseAndValidatePifXmp(xmp(), 3);
    expect(r.kind).toBe("pif");
    if (r.kind !== "pif") return;
    expect(r.meta.durationsMs).toEqual([100, 80, 120]);
    expect(r.meta.loop).toEqual({ mode: "infinite" });
    expect(r.meta.canvasWidth).toBe(640);
    expect(r.meta.originalFileName).toBe("a & b.gif");
    expect(r.meta.imageFormats).toEqual(["png", "jpeg", "png"]);
  });

  it("reads a finite loop", () => {
    const r = parseAndValidatePifXmp(xmp({ loop: "finite", plays: "2" }), 3);
    expect(r.kind === "pif" && r.meta.loop).toEqual({ mode: "finite", totalPlays: 2 });
  });

  it("reports missing metadata as missing, never as an error", () => {
    expect(parseAndValidatePifXmp(null, 3).kind).toBe("missing");
    expect(parseAndValidatePifXmp("", 3).kind).toBe("missing");
    expect(parseAndValidatePifXmp("<x:xmpmeta>no pif here</x:xmpmeta>", 3).kind).toBe("missing");
  });

  it("rejects a frame count that differs from the real page count", () => {
    const r = parseAndValidatePifXmp(xmp({ frameCount: 3 }), 4);
    expect(r.kind).toBe("invalid");
  });

  it("rejects wrong versions and formats", () => {
    expect(parseAndValidatePifXmp(xmp({ version: "2.0" }), 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp({ format: "Other" }), 3).kind).toBe("invalid");
  });

  it("rejects bad durations", () => {
    for (const bad of ["0", "-5", "abc", "3600001", ""]) {
      const r = parseAndValidatePifXmp(xmp({ durations: ["100", bad, "100"] }), 3);
      expect(r.kind, `duration ${JSON.stringify(bad)}`).toBe("invalid");
    }
    expect(parseAndValidatePifXmp(xmp({ durations: ["100", "100"] }), 3).kind).toBe("invalid");
  });

  it("rejects bad canvas sizes, loops and image format lists", () => {
    expect(parseAndValidatePifXmp(xmp({ canvasWidth: "0" }), 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp({ canvasWidth: "99999" }), 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp({ loop: "weird" }), 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp({ loop: "finite", plays: "0" }), 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp({ formats: ["png"] }), 3).kind).toBe("invalid");
  });

  it("refuses DTD / entity declarations (XXE) and oversized packets", () => {
    const hostile = `<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>${xmp()}`;
    expect(parseAndValidatePifXmp(hostile, 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp({ extra: "<!ENTITY y 'z'>" }), 3).kind).toBe("invalid");
    expect(parseAndValidatePifXmp(xmp() + " ".repeat(300 * 1024), 3).kind).toBe("invalid");
  });

  it("falls back on broken XML", () => {
    const broken = xmp().replace("</rdf:RDF>", "");
    expect(parseAndValidatePifXmp(broken, 3).kind).toBe("invalid");
  });

  it("uses 100 ms and an endless loop when no valid metadata exists", () => {
    const fb = fallbackTiming(4);
    expect(fb.durationsMs).toEqual([100, 100, 100, 100]);
    expect(fb.loop).toEqual({ mode: "infinite" });
    expect(DEFAULT_FRAME_MS).toBe(100);
  });

  it("finds an uncompressed XMP packet near the end of a PDF", () => {
    const body = xmp();
    const bytes = new TextEncoder().encode("%PDF-1.4\n" + "x".repeat(5000) + "stream\n" + body + "\nendstream\n%%EOF");
    expect(scanXmpFromBytes(bytes)).toContain("<pif:frameCount>3</pif:frameCount>");
    expect(scanXmpFromBytes(new TextEncoder().encode("%PDF-1.4 nothing"))).toBeNull();
  });
});
