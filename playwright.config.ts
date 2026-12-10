import { defineConfig, devices } from "@playwright/test";

// PIF_E2E_BROWSERS=chromium,firefox,webkit   (default: chromium)
// PIF_E2E_EDGE=1 additionally runs the real Microsoft Edge channel.
const wanted = (process.env.PIF_E2E_BROWSERS ?? "chromium").split(",").map((s) => s.trim());
const all = {
  chromium: { name: "chromium", use: { ...devices["Desktop Chrome"] } },
  firefox: { name: "firefox", use: { ...devices["Desktop Firefox"] } },
  webkit: { name: "webkit", use: { ...devices["Desktop Safari"] } },
} as const;

const projects = wanted
  .filter((n): n is keyof typeof all => n in all)
  .map((n) => all[n]);

if (process.env.PIF_E2E_EDGE === "1") {
  // Keep ordinary Edge coverage on the worker-scoped browser, but run real-download tests in a separate
  // project. Those tests use only the standalone downloadPage fixture.
  const downloadTests =
    /converts, reports the result and downloads a valid multi-page PDF|the downloaded file has a sensible name/;
  projects.push({
    name: "edge",
    use: { ...devices["Desktop Edge"], channel: "msedge" },
    grepInvert: downloadTests,
  } as never);
  projects.push({
    name: "edge-downloads",
    use: { ...devices["Desktop Edge"], channel: "msedge" },
    grep: downloadTests,
  } as never);
}

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: "http://localhost:4173", trace: "retain-on-failure" },
  // Playwright schedules projects concurrently by default. The Edge job has two projects and must
  // never launch their worker browsers at the same time (the Windows runner has shown both Edge
  // processes exiting when that happens). Keep the normal multi-worker behaviour for other browsers.
  workers: process.env.PIF_E2E_EDGE === "1" ? 1 : undefined,
  projects,
  webServer: {
    command: "npm run preview",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
