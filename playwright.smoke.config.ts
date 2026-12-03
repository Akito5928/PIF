import { defineConfig, devices } from "@playwright/test";

// Used by .github/workflows/deploy.yml against the live GitHub Pages URL.
const url = process.env.PIF_DEPLOYED_URL;
if (!url) throw new Error("PIF_DEPLOYED_URL is required");

export default defineConfig({
  testDir: "tests/e2e-deployed",
  timeout: 90_000,
  retries: 2, // Pages needs a moment to propagate
  reporter: [["list"]],
  use: { baseURL: url.endsWith("/") ? url : `${url}/` },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
