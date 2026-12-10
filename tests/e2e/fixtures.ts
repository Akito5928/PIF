// Every spec imports `test` and `expect` from here instead of "@playwright/test".
//
// PIF_BROWSER_TRANSPORT=port starts the browser ourselves with --remote-debugging-port and attaches with
// connectOverCDP instead of using Playwright's launch() (which talks over --remote-debugging-pipe).
// The Microsoft Edge job sets it: Edge 152+ crashes natively on downloads over the pipe transport
// (docs/decisions/0015). Every other browser keeps the ordinary launch() path.
import { test as base, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { findEdgeExecutable, launchWithDebugPort } from "./cdp-browser";

export const test = base.extend<{ downloadPage: Page }, object>({
  /**
   * A page for tests whose subject is a real browser download. Over the port transport it gets its OWN Edge instance:
   * Edge 152+ is documented to crash on downloads after the first in a browser (microsoft/playwright#42506), so each
   * real-download test starts from a fresh browser instead of depending on how many downloads ran before it.
   * With every other browser (and on the default transport) it is simply the ordinary `page`.
   */
  downloadPage: async ({ page, playwright, baseURL }, use, testInfo) => {
    if (process.env.PIF_BROWSER_TRANSPORT !== "port") {
      await use(page);
      return;
    }

    const running = await launchWithDebugPort(findEdgeExecutable());
    let browser: Browser | undefined;
    let context: BrowserContext | undefined;
    let tracingStarted = false;

    try {
      browser = await playwright.chromium.connectOverCDP(running.endpoint);
      browser.on("disconnected", () => {
        console.log("[pif] isolated download browser disconnected");
      });

      const u = testInfo.project.use;
      context = await browser.newContext({
        acceptDownloads: true,
        baseURL,
        userAgent: u.userAgent,
        viewport: u.viewport ?? undefined,
      });

      await context.tracing.start({ screenshots: true, snapshots: true });
      tracingStarted = true;
      const isolated = await context.newPage();
      await use(isolated);
    } finally {
      // Fixture teardown must run even when the test body throws or Edge disconnects. In the old flow,
      // an exception from use(isolated) skipped tracing.stop() and browser.close(), leaving teardown to
      // taskkill alone and potentially obscuring the original failure with a locked profile directory.
      const failed = testInfo.status !== testInfo.expectedStatus;
      if (context && tracingStarted) {
        await context.tracing
          .stop(failed ? { path: testInfo.outputPath("isolated-browser-trace.zip") } : undefined)
          .catch((error: unknown) => console.log("[pif] could not stop isolated trace:", error));
      }
      if (context) {
        await context.close().catch((error: unknown) => console.log("[pif] could not close isolated context:", error));
      }
      if (browser) {
        await browser.close().catch((error: unknown) => console.log("[pif] could not close isolated browser:", error));
      }
      await running.stop();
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
