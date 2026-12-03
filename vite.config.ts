import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// GitHub Pages serves the site from /<repository>/. The deploy workflow sets PIF_BASE
// to that path; a relative base keeps local builds and previews working anywhere.
export default defineConfig({
  root: "web/pif-web",
  base: process.env.PIF_BASE ?? "./",
  plugins: [react()],
  build: {
    outDir: "../../dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  worker: { format: "es" },
  test: {
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
  },
});
