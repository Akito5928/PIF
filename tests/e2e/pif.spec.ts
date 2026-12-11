import { expect, test } from "./fixtures";
import {
  chooseGif, convert, countBytes, downloadPdf, expectedRgba, extractJpegs, fixtureNames, frameNumber, gifPath,
  manifest, pdfBytes, plainPdf, pooledMeanError, readGif, tinyFramesGif,
} from "./helpers";

test.describe("first screen and input", () => {
  test("shows the privacy promise and the drop zone", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("privacy")).toHaveText("Your GIF is processed entirely in this browser. The file is not uploaded to a server.");
    await expect(page.getByTestId("dropzone")).toBeVisible();
    await expect(page.getByTestId("convert-button")).toHaveCount(0);
  });

  test("a chosen GIF is analysed and described", async ({ page }) => {
    await page.goto("/");
    await chooseGif(page, "variable-duration");
    await expect(page.getByTestId("fact-frames")).toHaveText("4");
    await expect(page.getByTestId("fact-canvas")).toContainText("12 x 12");
    await expect(page.getByTestId("fact-total-time")).toHaveText("430 ms");
    await expect(page.getByTestId("fact-pdf-pages")).toHaveText("4");
    await expect(page.getByTestId("first-frame")).toBeVisible();
    await expect(page.getByTestId("convert-button")).toBeEnabled();
  });

  test("drag and drop works", async ({ page }) => {
    await page.goto("/");
    const bytes = readGif("simple-two-frame").toString("base64");
    await page.evaluate(async (b64) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      dt.items.add(new File([arr], "dropped.gif", { type: "image/gif" }));
      const zone = document.querySelector('[data-testid="dropzone"]')!;
      zone.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
      zone.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, bytes);
    await expect(page.getByTestId("fact-file")).toHaveText("dropped.gif");
    await expect(page.getByTestId("fact-frames")).toHaveText("2");
  });

  test("a non-GIF file is rejected with the specified message", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("file-input").setInputFiles({ name: "fake.gif", mimeType: "image/gif", buffer: Buffer.from("this is not a gif at all") });
    await expect(page.getByTestId("error-message")).toHaveText("Invalid GIF file.");
    await expect(page.getByTestId("convert-button")).toHaveCount(0);
  });

  test("a truncated GIF is never partially converted", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("file-input").setInputFiles(gifPath("malformed-truncated"));
    await expect(page.getByTestId("error-message")).toHaveText("Invalid GIF file.");
    await expect(page.getByTestId("viewer")).toHaveCount(0);
    await expect(page.getByTestId("download-button")).toHaveCount(0);
  });

  test("more than 500 frames is refused", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("file-input").setInputFiles({ name: "many.gif", mimeType: "image/gif", buffer: tinyFramesGif(4, 4, 501) });
    await expect(page.getByTestId("error-message")).toHaveText("The GIF contains more than 500 frames.");
  });

  test("oversized files are refused without being read", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("file-input").setInputFiles({ name: "huge.gif", mimeType: "image/gif", buffer: Buffer.alloc(26 * 1024 * 1024, 1) });
    await expect(page.getByTestId("error-message")).toContainText("25 MB");
  });

  test("a dangerous memory estimate blocks conversion until a smaller width is chosen", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("file-input").setInputFiles({ name: "big-canvas.gif", mimeType: "image/gif", buffer: tinyFramesGif(5000, 5000, 500) });
    await expect(page.getByTestId("error-message")).toHaveText("Estimated memory usage is above the safe limit.");
    await expect(page.getByTestId("convert-button")).toBeDisabled();
    await page.getByTestId("width-select").selectOption("320");
    await expect(page.getByTestId("convert-button")).toBeEnabled();
    await expect(page.getByTestId("error-banner")).toHaveCount(0);
  });

  test("the sample GIF goes through the normal pipeline", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("sample-sample-bounce").click();
    await page.getByTestId("input-info").waitFor();
    await expect(page.getByTestId("fact-frames")).toHaveText("16");
    await convert(page);
    await expect(page.getByTestId("success-message")).toHaveText("Your GIF has successfully become an unreasonable PDF.");
  });
});

test.describe("conversion", () => {
  test("converts, reports the result and downloads a valid multi-page PDF", async ({ downloadPage: page, baseURL }) => {
    await page.goto(new URL("/", baseURL).toString());
    await chooseGif(page, "variable-duration");
    await convert(page);
    await expect(page.getByTestId("out-pages")).toHaveText("4");
    await expect(page.getByTestId("native-note")).toContainText("not guaranteed in ordinary PDF viewers");
    const pdf = await downloadPdf(page);
    expect(pdf.subarray(0, 8).toString()).toBe("%PDF-1.4");
    expect(countBytes(pdf, "/Type /Page /Parent")).toBe(4);
    expect(countBytes(pdf, "/Dur 0.05 ")).toBe(1);
    expect(countBytes(pdf, "/Trans << /Type /Trans /S /R >>")).toBe(4);
    expect(countBytes(pdf, "/JavaScript")).toBe(0);
    expect(countBytes(pdf, "/Movie")).toBe(0);
    const text = pdf.toString("latin1");
    expect(text).toContain("<pif:originalFileName>variable-duration.gif</pif:originalFileName>");
    expect(text).not.toMatch(/[A-Za-z]:\\|\/home\/|\/mnt\//);
  });

  test("the downloaded file has a sensible name", async ({ downloadPage: page, baseURL }) => {
    await page.goto(new URL("/", baseURL).toString());
    await chooseGif(page, "simple-two-frame");
    await convert(page);
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-button").click()]);
    expect(dl.suggestedFilename()).toBe("simple-two-frame.pif.pdf");
  });

  test("output width and background settings are honoured", async ({ page }) => {
    await page.goto("/?pifTest=1");
    await chooseGif(page, "unusual-aspect");
    await page.getByTestId("width-select").selectOption("320");
    await expect(page.getByTestId("fact-page-image")).toContainText("200 x 20"); // never enlarged
    await page.getByTestId("background-select").selectOption("white");
    await convert(page);
    const pdf = await pdfBytes(page);
    expect(countBytes(pdf, "/SMask")).toBe(0);
  });

  test("transparency is preserved by default", async ({ page }) => {
    await page.goto("/?pifTest=1");
    await chooseGif(page, "transparent");
    await convert(page);
    await expect(page.getByTestId("out-transparent-pages")).toHaveText("2");
    const pdf = await pdfBytes(page);
    expect(countBytes(pdf, "/SMask ")).toBe(2);
  });

  test("zero-delay frames are fixed and reported", async ({ page }) => {
    await page.goto("/?pifTest=1");
    await chooseGif(page, "zero-delay");
    await expect(page.getByTestId("warnings")).toContainText("zero or invalid delay");
    await convert(page);
    const pdf = await pdfBytes(page);
    expect(countBytes(pdf, "/Dur 0.1 ")).toBe(2);
  });

  test("cancel stops the conversion and keeps nothing", async ({ page }) => {
    await page.goto("/?pifTestStepDelayMs=60");
    await chooseGif(page, "high-frame-count");
    await page.getByTestId("convert-button").click();
    await expect(page.getByTestId("progress")).toBeVisible();
    await page.getByTestId("cancel-button").click();
    await expect(page.getByTestId("info-message")).toContainText("cancelled");
    await expect(page.getByTestId("viewer")).toHaveCount(0);
    await expect(page.getByTestId("download-button")).toHaveCount(0);
    // and the app is usable again
    await expect(page.getByTestId("convert-button")).toBeEnabled();
  });

  test("start over clears everything", async ({ page }) => {
    await page.goto("/");
    await chooseGif(page, "simple-two-frame");
    await convert(page);
    await page.getByTestId("reset-button").click();
    await expect(page.getByTestId("viewer")).toHaveCount(0);
    await expect(page.getByTestId("input-info")).toHaveCount(0);
    await expect(page.getByTestId("dropzone")).toBeVisible();
    await chooseGif(page, "single-frame");
    await expect(page.getByTestId("fact-frames")).toHaveText("1");
  });

  test("choosing a file straight after Start over keeps that file (no lost selection)", async ({ page }) => {
    // Regression: Start over used to finish asynchronously (PDF.js teardown) and wiped a file chosen in the meantime.
    await page.goto("/");
    for (const name of ["simple-two-frame", "single-frame", "variable-duration"]) {
      await page.getByTestId("file-input").setInputFiles(gifPath(name));
      await page.getByTestId("input-info").waitFor();
      await convert(page);
      await page.getByTestId("reset-button").click();
    }
    await page.getByTestId("file-input").setInputFiles(gifPath("zero-delay")); // immediately after the last reset
    await expect(page.getByTestId("fact-frames")).toHaveText("3");
    await expect(page.getByTestId("convert-button")).toBeEnabled();
  });

  test("a single-frame GIF becomes a one-page PDF", async ({ page }) => {
    await page.goto("/?pifTest=1");
    await chooseGif(page, "single-frame");
    await convert(page);
    expect(countBytes(await pdfBytes(page), "/Type /Page /Parent")).toBe(1);
  });
});

test.describe("viewer", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await chooseGif(page, "variable-duration");
    await convert(page);
  });

  test("reads PIF metadata back from the PDF it just made", async ({ page }) => {
    await expect(page.getByTestId("viewer-notices")).toHaveCount(0);
    await expect(page.getByTestId("frame-duration")).toHaveText("50 ms");
    await page.getByTestId("next-button").click();
    await expect(page.getByTestId("frame-duration")).toHaveText("100 ms");
    await page.getByTestId("next-button").click();
    await expect(page.getByTestId("frame-duration")).toHaveText("30 ms");
  });

  test("play, pause, previous, next and restart", async ({ page }) => {
    expect(await frameNumber(page)).toBe(1);
    await page.getByTestId("next-button").click();
    expect(await frameNumber(page)).toBe(2);
    await page.getByTestId("prev-button").click();
    await page.getByTestId("prev-button").click();
    expect(await frameNumber(page)).toBe(4); // wraps
    await page.getByTestId("play-button").click();
    await expect(page.getByTestId("play-button")).toHaveText("Pause");
    await page.getByTestId("play-button").click();
    await expect(page.getByTestId("play-button")).toHaveText("Play");
    const paused = await frameNumber(page);
    await page.waitForTimeout(500);
    expect(await frameNumber(page)).toBe(paused); // a paused viewer does not advance
    await page.getByTestId("restart-button").click();
    await expect(page.getByTestId("play-button")).toHaveText("Pause");
  });

  test("playing once stops on the last frame", async ({ page }) => {
    await page.getByTestId("loop-select").selectOption("once");
    await page.getByTestId("restart-button").click();
    await expect(page.getByTestId("play-button")).toHaveText("Play", { timeout: 5000 });
    expect(await frameNumber(page)).toBe(4);
  });

  test("looping forever keeps playing", async ({ page }) => {
    await page.getByTestId("loop-select").selectOption("forever");
    await page.getByTestId("speed-select").selectOption("2");
    await page.getByTestId("restart-button").click();
    await page.waitForTimeout(1500);
    await expect(page.getByTestId("play-button")).toHaveText("Pause");
  });

  test("Scroll is the default mode and Instant remains available", async ({ page }) => {
    await expect(page.getByTestId("mode-scroll")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("scroll-view")).toBeVisible();
    await expect(page.getByTestId("mode-instant")).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("mode-instant").click();
    await expect(page.getByTestId("stage")).toBeVisible();
    await page.getByTestId("mode-scroll").click();
    await expect(page.getByTestId("scroll-view")).toBeVisible();
    await expect(page.getByTestId("playback-state")).toContainText("actual PDF pages");
  });

  test("manual scrolling pauses playback and Play resumes from the selected position", async ({ page }) => {
    await page.getByTestId("loop-select").selectOption("forever");
    await page.getByTestId("play-button").click();
    await expect(page.getByTestId("play-button")).toHaveText("Pause");
    await page.getByTestId("scroll-document").evaluate(el => { el.scrollTop = 180; el.dispatchEvent(new Event("scroll")); });
    await expect(page.getByTestId("play-button")).toHaveText("Play");
    const before = await page.getByTestId("scroll-document").evaluate(el => el.scrollTop);
    await page.getByTestId("play-button").click();
    await expect(page.getByTestId("play-button")).toHaveText("Pause");
    await page.waitForTimeout(80);
    const after = await page.getByTestId("scroll-document").evaluate(el => el.scrollTop);
    expect(after).toBeGreaterThanOrEqual(before - 2);
  });

  test("the pages list shows every page and selecting one opens it", async ({ page }) => {
    await page.getByTestId("tab-pages").click();
    await expect(page.getByTestId("pages-view")).toBeVisible();
    await expect(page.getByTestId("page-item")).toHaveCount(4);
    await page.locator('[data-page="3"]').click();
    await expect(page.getByTestId("scroll-document")).toBeVisible();
    await expect(page.getByTestId("frame-counter")).toContainText("Frame 3 / 4");
    expect(await frameNumber(page)).toBe(3);
  });

  test("keyboard: space toggles playback, arrows step", async ({ page }) => {
    await page.getByTestId("scroll-document").focus();
    await page.keyboard.press("ArrowRight");
    expect(await frameNumber(page)).toBe(2);
    await page.keyboard.press("Space");
    await expect(page.getByTestId("play-button")).toHaveText("Pause");
    await page.keyboard.press("Space");
    await expect(page.getByTestId("play-button")).toHaveText("Play");
  });

  test("the preview background for transparent areas can be changed", async ({ page }) => {
    await page.getByTestId("preview-bg").selectOption("black");
    await expect(page.getByTestId("scroll-document")).toHaveClass(/bg-black/);
  });
});

test.describe("viewer with a long PDF", () => {
  test("500 pages open virtualised and responsive", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("file-input").setInputFiles({ name: "limit.gif", mimeType: "image/gif", buffer: tinyFramesGif(8, 8, 500) });
    await page.getByTestId("input-info").waitFor();
    await expect(page.getByTestId("warnings")).toContainText("large number of pages");
    await convert(page);
    await page.getByTestId("tab-pages").click();
    const rendered = await page.getByTestId("page-item").count();
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(40); // not 500 DOM nodes
  });
});

test.describe("fallbacks", () => {
  test("a PDF without PIF metadata still opens as ordinary pages", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("pdf-input").setInputFiles({ name: "plain.pdf", mimeType: "application/pdf", buffer: plainPdf() });
    await page.getByTestId("viewer").waitFor();
    await expect(page.getByTestId("viewer-notices")).toContainText("PIF metadata was not found. A default preview timing is being used.");
    await expect(page.getByTestId("frame-duration")).toHaveText("100 ms");
    await page.getByTestId("tab-pages").click();
    await expect(page.getByTestId("page-item")).toHaveCount(2);
  });

  test("a file that is not a PDF is reported, not crashed on", async ({ page }) => {
    await page.goto("/");
    await page.getByTestId("pdf-input").setInputFiles({ name: "bad.pdf", mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
    await expect(page.getByTestId("error-message")).toHaveText("The PDF could not be opened.");
  });

  test("prefers-reduced-motion starts in Instant mode and says so", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await chooseGif(page, "simple-two-frame");
    await convert(page);
    await expect(page.getByTestId("mode-instant")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("viewer-notices")).toContainText("Automatic scrolling was reduced");
    await page.getByTestId("mode-scroll").click(); // an explicit choice is honoured
    await expect(page.getByTestId("mode-scroll")).toHaveAttribute("aria-pressed", "true");
  });
});

test.describe("responsive layout", () => {
  test("no horizontal scrolling on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await chooseGif(page, "partial-frame");
    await convert(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByTestId("play-button")).toBeVisible();
  });
});

// Pixel comparison with the independent reference compositor (spec 20.4, visual regression).
test.describe("visual regression against the reference frames", () => {
  const names = [
    "transparent", "partial-frame", "disposal-previous", "disposal-background", "variable-duration",
    "repeated-frames", "offset-frame", "interlaced", "high-frame-count", "single-frame",
    "unusual-aspect", "photo-jpeg",
  ];
  for (const name of names) {
    test(`${name}: every PDF page matches the expected frame`, async ({ page }) => {
      test.setTimeout(120_000);
      const m = manifest(name);
      await page.goto("/?pifTest=1");
      await chooseGif(page, name);
      await convert(page);
      const pdf = await pdfBytes(page);
      const pageCount = await page.evaluate((b) => window.__pif!.loadPdf(b), pdf.toString("base64"));
      expect(pageCount).toBe(m.frameCount);
      const want = expectedRgba(name);
      const w: number = m.width;
      const h: number = m.height;
      const frameBytes = w * h * 4;
      // JPEG is lossy, so it gets its own threshold (spec 20.4); lossless pages are held to the strict one
      const lossy = Boolean(m.expectJpeg);
      const step = name === "high-frame-count" ? 7 : 1; // sample every 7th page of the long one
      for (let i = 0; i < m.frameCount; i += step) {
        const r = await page.evaluate(([idx, scale]) => window.__pif!.renderPage(idx as number, scale as number), [i, 4 / 3] as const);
        const px = Buffer.from(r.rgbaBase64, "base64");
        expect([r.width, r.height]).toEqual([w, h]);
        if (lossy) {
          // JPEG pages are judged in three separately named steps so a failure points at the right layer
          // (spec 20.4: lossy pages have their own threshold; none of these thresholds is loosened to make a run pass).
          const overWhite = (p: number, c: number): number => {
            const al = want[i * frameBytes + p * 4 + 3] / 255;
            return want[i * frameBytes + p * 4 + c] * al + 255 * (1 - al);
          };
          const rendered = (p: number, c: number): number => px[p * 4 + c];
          const jpegs = extractJpegs(pdf);
          expect(jpegs.length, `${name}: the PDF must contain DCT streams`).toBeGreaterThan(0);
          const nat = await page.evaluate((d) => window.__pif!.decodeJpeg(d), jpegs[Math.min(i, jpegs.length - 1)].toString("base64"));
          const natPx = Buffer.from(nat.rgbaBase64, "base64");
          const native = (p: number, c: number): number => natPx[p * 4 + c];
          // 1. ENCODER FIDELITY: the browser's own decode of the JPEG bytes vs the source frame
          expect(pooledMeanError(w, h, native, overWhite), `${name} page ${i + 1}: ENCODER FIDELITY (browser decode vs source, pooled mean error)`).toBeLessThanOrEqual(4);
          // 2. RENDERER: PDF.js output vs the browser's decode of the very same bytes. PDF.js decodes JPEG itself, so the two
          //    differ pixel-wise; measured 1.26 (PDF.js 6.2.108, Chromium 157, libjpeg-quality file). Independent of the encoder threshold.
          expect(pooledMeanError(w, h, rendered, native), `${name} page ${i + 1}: RENDERER (PDF.js render vs browser decode of the same JPEG)`).toBeLessThanOrEqual(2);
          // 3. END TO END (spec 20.4 JPEG threshold, unchanged): PDF.js render vs source
          expect(pooledMeanError(w, h, rendered, overWhite), `${name} page ${i + 1}: END TO END (PDF.js render vs source, pooled mean error)`).toBeLessThanOrEqual(4);
          continue;
        }
        let within = 0;
        let sum = 0;
        for (let p = 0; p < w * h; p += 1) {
          const a = want[i * frameBytes + p * 4 + 3] / 255;
          let worst = 0;
          for (let c = 0; c < 3; c += 1) {
            const exp = want[i * frameBytes + p * 4 + c] * a + 255 * (1 - a); // expected, shown over white
            const d = Math.abs(exp - px[p * 4 + c]);
            worst = Math.max(worst, d);
            sum += d;
          }
          if (worst <= 12) within += 1;
        }
        const fraction = within / (w * h);
        const mean = sum / (w * h * 3);
        expect(fraction, `${name} page ${i + 1}: share of pixels within tolerance`).toBeGreaterThanOrEqual(0.98);
        expect(mean, `${name} page ${i + 1}: mean error`).toBeLessThanOrEqual(3);
      }
    });
  }
});

test.describe("every decodable fixture converts end to end", () => {
  // One short test per fixture instead of one 17-conversion loop: a failure names its fixture, runs are isolated,
  // and no browser has to survive 17 conversions and downloads in a row.
  for (const name of fixtureNames()) {
    const m = manifest(name);
    if (m.expectError) continue;
    test(name, async ({ page }) => {
      await page.goto("/?pifTest=1");
      await chooseGif(page, name);
      await convert(page);
      const pdf = await pdfBytes(page);
      expect(countBytes(pdf, "/Type /Page /Parent")).toBe(m.frameCount);
      expect(pdf.subarray(0, 8).toString()).toBe("%PDF-1.4");
    });
  }
});
