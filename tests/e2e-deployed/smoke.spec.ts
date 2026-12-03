import { expect, test } from "@playwright/test";

test("deployed site: top page, WASM load, sample conversion, no third-party requests", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const foreign: string[] = [];
  page.on("request", (r) => {
    const u = r.url();
    if (u.startsWith("data:") || u.startsWith("blob:")) return;
    if (new URL(u).origin !== origin) foreign.push(u);
  });
  const failed: string[] = [];
  page.on("response", (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
  });

  await page.goto("./");
  await expect(page.getByTestId("privacy")).toHaveText("Your GIF is processed entirely in this browser. The file is not uploaded to a server.");

  // Opening a sample goes through the normal pipeline: this loads and runs the WASM module.
  await page.getByTestId("sample-sample-bounce").click();
  await expect(page.getByTestId("fact-frames")).toHaveText("16", { timeout: 30_000 });
  await page.getByTestId("convert-button").click();
  await expect(page.getByTestId("viewer")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("success-message")).toHaveText("Your GIF has successfully become an unreasonable PDF.");

  expect(failed, "no asset may fail to load").toEqual([]);
  expect(foreign, "the app must not talk to any other origin").toEqual([]);
});
