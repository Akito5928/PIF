// Every spec imports `test` and `expect` from here instead of "@playwright/test".
//
// PIF_BROWSER_TRANSPORT=port starts Chromium-family browsers ourselves with --remote-debugging-port and attaches with
// connectOverCDP instead of using Playwright's launch() (which talks over --remote-debugging-pipe).
// The Microsoft Edge job sets it: Edge 152+ crashes natively on downloads over the pipe transport
// (docs/decisions/0015). Every other browser keeps the ordinary launch() path.
import { test as base, expect, type Page } from "@playwright/test";
import { findEdgeExecutable, launchWithDebugPort } from "./cdp-browser";

export const test = base.extend<{ downloadPage: Page }, object>({
  /**
   * Edge's CDP transport must use its existing default context for downloads.
   * Playwright-launched browsers use a dedicated acceptDownloads context as usual.
   */
  downloadPage: async ({ browser, baseURL }, use, testInfo) => {
    const isEdgeCdp = process.env.PIF_BROWSER_TRANSPORT === "port";
    const u = testInfo.project.use;
    const context = isEdgeCdp
      ? browser.contexts()[0]
      : await browser.newContext({
          acceptDownloads: true,
          baseURL,
          userAgent: u.userAgent,
          viewport: u.viewport ?? undefined,
        });

    if (!context) throw new Error("The attached Edge browser did not expose its default context.");

    const page = await context.newPage();
    try {
      await use(page);
    } finally {
      if (isEdgeCdp) {
        await page.close().catch((error: unknown) => console.log("[pif] could not close download page:", error));
      } else {
        await context.close().catch((error: unknown) => console.log("[pif] could not close download context:", error));
      }
    }
  },

  browser: [
    async ({ playwright, browserName, headless, channel, launchOptions }, use) => {
      if (process.env.PIF_BROWSER_TRANSPORT !== "port") {
        const browser = await playwright[browserName].launch({ ...launchOptions, headless, channel });
        await use(browser);
        await browser.close();
        return;
      }

      const running = await launchWithDebugPort(findEdgeExecutable());
      try {
        const browser = await playwright.chromium.connectOverCDP(running.endpoint);
        const t = (): string => new Date().toISOString().slice(11, 23);
        console.log(`[pif ${t()}] attached to ${browser.version()} over ${running.endpoint} (remote-debugging-port transport)`);
        browser.on("disconnected", () => console.log(`[pif ${t()}] DevTools connection closed (browser exited or restarted)`));

        // Timeline of targets: shows whether Edge opens or drops a window/tab around a download, or crashes a target.
        const cdp = await browser.newBrowserCDPSession();
        await cdp.send("Target.setDiscoverTargets", { discover: true });
        const short = (u: string): string => u.slice(0, 70);
        cdp.on("Target.targetCreated", (e) => console.log(`[pif ${t()}] target created: ${e.targetInfo.type} ${short(e.targetInfo.url)}`));
        cdp.on("Target.targetDestroyed", (e) => console.log(`[pif ${t()}] target destroyed: ${e.targetId.slice(0, 8)}`));
        cdp.on("Target.targetCrashed", (e) => console.log(`[pif ${t()}] TARGET CRASHED: ${e.targetId.slice(0, 8)} ${e.status} (${e.errorCode})`));
        await use(browser);
        await browser.close();
      } finally {
        await running.stop();
      }
    },
    { scope: "worker", timeout: 0 },
  ],
});

export { expect };
