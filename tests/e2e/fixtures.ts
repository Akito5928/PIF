// Every spec imports `test` and `expect` from here instead of "@playwright/test".
//
// PIF_BROWSER_TRANSPORT=port starts the browser ourselves with --remote-debugging-port and attaches with
// connectOverCDP instead of using Playwright's launch() (which talks over --remote-debugging-pipe).
// The Microsoft Edge job sets it: Edge 152+ crashes natively on downloads over the pipe transport
// (docs/decisions/0015). Every other browser keeps the ordinary launch() path.
import { test as base, expect } from "@playwright/test";
import { findEdgeExecutable, launchWithDebugPort } from "./cdp-browser";

export const test = base.extend<object, object>({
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
        console.log(`[pif] attached to ${browser.version()} over ${running.endpoint} (remote-debugging-port transport)`);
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
