// Every spec imports `test` and `expect` from here instead of "@playwright/test".
//
// PIF_BROWSER_TRANSPORT=port starts Chromium-family browsers ourselves with --remote-debugging-port and attaches with
// connectOverCDP instead of using Playwright's launch() (which talks over --remote-debugging-pipe).
// The Microsoft Edge job sets it: Edge 152+ crashes natively on downloads over the pipe transport
// (docs/decisions/0015). Every other browser keeps the ordinary launch() path.
import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { findEdgeExecutable, launchWithDebugPort } from "./cdp-browser";

export const test = base.extend<{ downloadPage: Page }, object>({
  /**
   * An isolated context for real-download tests, sharing the project's worker browser.
   *
   * Do not launch a second Edge process here. The previous fixture started a standalone Edge while the worker
   * browser had already been torn down; on the Windows runner that fresh process exited immediately after
   * announcing its DevTools endpoint. Reusing the worker browser avoids a second native Edge startup entirely,
   * while a separate context still enables acceptDownloads without changing the ordinary page fixture.
   *
   * The Edge projects are serialized (workers: 1 in playwright.config.ts), so this context cannot overlap
   * another project's worker browser.
   */
  downloadPage: async ({ browser, baseURL }, use, testInfo) => {
    let context: BrowserContext | undefined;

    try {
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
      if (context) {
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
