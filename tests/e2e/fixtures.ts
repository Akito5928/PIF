// Every spec imports `test` and `expect` from here instead of "@playwright/test".
//
// PIF_BROWSER_TRANSPORT=port starts Chromium-family browsers ourselves with --remote-debugging-port and attaches with
// connectOverCDP instead of using Playwright's launch() (which talks over --remote-debugging-pipe).
// The Microsoft Edge job sets it: Edge 152+ crashes natively on downloads over the pipe transport
// (docs/decisions/0015). Every other browser keeps the ordinary launch() path.
import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { findEdgeExecutable, launchWithDebugPort } from "./cdp-browser";

export const test = base.extend<{ downloadPage: Page }, object>({
  /**
   * A completely independent page for real-download tests.
   *
   * Important: this fixture intentionally does NOT depend on Playwright's `page` fixture. On Edge, that
   * fixture belongs to the worker-scoped browser below. Starting another Edge here while the worker Edge is
   * alive caused both browser processes to exit with code 1 in CI. The Edge download tests run in their own
   * project, so they only start this one browser and never overlap a worker-scoped Edge instance.
   */
  downloadPage: async ({ playwright, browserName, headless, channel, launchOptions, baseURL }, use, testInfo) => {
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let running: Awaited<ReturnType<typeof launchWithDebugPort>> | undefined;

    try {
      if (process.env.PIF_BROWSER_TRANSPORT === "port") {
        running = await launchWithDebugPort(findEdgeExecutable());
        browser = await playwright.chromium.connectOverCDP(running.endpoint);
      } else {
        browser = await playwright[browserName].launch({ ...launchOptions, headless, channel });
      }

      const u = testInfo.project.use;
      context = await browser.newContext({
        acceptDownloads: true,
        baseURL,
        userAgent: u.userAgent,
        viewport: u.viewport ?? undefined,
      });
      const isolated = await context.newPage();
      await use(isolated);
    } finally {
      // Always release the isolated context and browser, including when the test body fails or Edge disconnects.
      if (context) {
        await context.close().catch((error: unknown) => console.log("[pif] could not close download context:", error));
      }
      if (browser) {
        await browser.close().catch((error: unknown) => console.log("[pif] could not close download browser:", error));
      }
      if (running) await running.stop();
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
