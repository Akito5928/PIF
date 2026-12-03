import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.resolve(here, "..", "..", "fixtures");
export const gifPath = (name: string): string => path.join(FIXTURES, "gifs", `${name}.gif`);
export const readGif = (name: string): Buffer => fs.readFileSync(gifPath(name));
export const expectedRgba = (name: string): Buffer => fs.readFileSync(path.join(FIXTURES, "expected", `${name}.rgba`));
export const manifest = (name: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, "expected", `${name}.json`), "utf8"));

export function fixtureNames(): string[] {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES, "manifest.json"), "utf8")).fixtures as string[];
}

/** Count occurrences of an ASCII needle in a binary buffer. */
export function countBytes(hay: Buffer, needle: string): number {
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1) {
    n += 1;
    i = hay.indexOf(needle, i + needle.length);
  }
  return n;
}

/** Tiny GIF with `frames` 1x1 frames on a large canvas: cheap to build, expensive to convert. */
export function tinyFramesGif(width: number, height: number, frames: number): Buffer {
  const head = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, width & 255, width >> 8, height & 255, height >> 8, 0x80, 0, 0, 255, 0, 0, 0, 0, 255]);
  const frame = Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0]);
  return Buffer.concat([head, ...Array.from({ length: frames }, () => frame), Buffer.from([0x3b])]);
}

/** A valid two-page PDF with no PIF metadata at all. */
export function plainPdf(): Buffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export async function chooseGif(page: Page, name: string): Promise<void> {
  await page.getByTestId("file-input").setInputFiles(gifPath(name));
  await page.getByTestId("input-info").waitFor();
}

export async function convert(page: Page): Promise<void> {
  await page.getByTestId("convert-button").click();
  await page.getByTestId("viewer").waitFor({ timeout: 30_000 });
}

export async function downloadPdf(page: Page): Promise<Buffer> {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByTestId("download-button").click()]);
  const p = await dl.path();
  return fs.readFileSync(p);
}

export async function frameNumber(page: Page): Promise<number> {
  const t = (await page.getByTestId("frame-counter").textContent()) ?? "";
  return Number(/Frame (\d+) \//.exec(t)![1]);
}
