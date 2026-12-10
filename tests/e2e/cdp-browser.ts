// Starts a Chromium-family browser ourselves with --remote-debugging-port and hands out its endpoint.
//
// Why: Edge 152+ and Chrome/Chromium 153 crash natively (0xC0000005, use-after-free in the browser process) when
// a download is handled over the --remote-debugging-pipe transport that Playwright uses for launch().
// Attaching over --remote-debugging-port (connectOverCDP) does not hit it. Evidence and links: docs/decisions/0015.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface RunningBrowser {
  endpoint: string;
  stop(): Promise<void>;
  /** Last lines of stderr, printed when something goes wrong. */
  log(): string;
}

/**
 * The command line Playwright itself gives a headless Chromium-family browser, copied from playwright-core's
 * `chromiumSwitches` + `_innerDefaultArgs` (checked against 1.63; the pinned 1.49.1 passes a subset, and a current Edge
 * matches the newer list better). Only the transport differs from launch(): --remote-debugging-port instead of -pipe.
 *
 * Why every flag matters here: our first version of this file used a shorter hand-written list and the two download tests
 * then failed with TargetClosedError. Playwright documents one of the missing flags like this:
 *   "--edge-skip-compat-layer-relaunch: Edge can potentially restart on Windows (msRelaunchNoCompatLayer) which loses its
 *    file descriptors (stdout/stderr) and CDP. Disable until fixed upstream."
 * A relaunched Edge drops the DevTools connection, which Playwright reports as "Target page, context or browser has been
 * closed". Others disable Edge-only startup features (forced sign-in, updater, optimisation hints). See docs/decisions/0016.
 */
const DISABLED_FEATURES = [
  "AvoidUnnecessaryBeforeUnloadCheckSync",
  "DestroyProfileOnBrowserClose",
  "DialMediaRouteProvider",
  "GlobalMediaControls",
  "HttpsUpgrades",
  "LensOverlay",
  "MediaRouter",
  "PaintHolding",
  "ThirdPartyStoragePartitioning",
  "BlockOriginHeaderModificationOnRedirect",
  "Translate",
  "AutoDeElevate",
  "OptimizationHints",
  "msForceBrowserSignIn",
  "msEdgeUpdateLaunchServicesPreferredVersion",
];

export const PLAYWRIGHT_CHROMIUM_ARGS = [
  "--disable-field-trial-config",
  "--disable-background-networking",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-back-forward-cache",
  "--disable-breakpad",
  "--disable-client-side-phishing-detection",
  "--disable-component-extensions-with-background-pages",
  "--disable-component-update",
  "--no-default-browser-check",
  "--disable-default-apps",
  "--disable-dev-shm-usage",
  "--disable-edgeupdater",
  "--disable-extensions",
  `--disable-features=${DISABLED_FEATURES.join(",")}`,
  "--allow-pre-commit-input",
  "--disable-hang-monitor",
  "--disable-ipc-flooding-protection",
  "--disable-popup-blocking",
  "--disable-prompt-on-repost",
  "--disable-renderer-backgrounding",
  "--disable-updater-scheduler",
  "--force-color-profile=srgb",
  "--metrics-recording-only",
  "--no-first-run",
  // Playwright <= 1.59 (including the pinned 1.49.1) always passed this flag; 1.60 removed it. Without it Edge on Windows
  // closes pages/the browser unexpectedly (microsoft/playwright#42379: "adding --enable-automation fixes regression"). Our run
  // 48164328766 without it: Edge exited by itself (code 1) or died (0xC0000005) right after the first download click.
  "--enable-automation",
  "--password-store=basic",
  "--use-mock-keychain",
  "--no-service-autorun",
  "--export-tagged-pdf",
  "--disable-search-engine-choice-screen",
  "--unsafely-disable-devtools-self-xss-warnings",
  "--edge-skip-compat-layer-relaunch",
  "--disable-infobars",
  "--disable-sync",
  // _innerDefaultArgs for headless, and the sandbox default (chromiumSandbox is off in Playwright by default)
  "--enable-unsafe-swiftshader",
  "--headless",
  "--hide-scrollbars",
  "--mute-audio",
  "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4",
  "--no-sandbox",
];

export function findEdgeExecutable(): string {
  if (process.env.PIF_BROWSER_EXE) return process.env.PIF_BROWSER_EXE;
  const candidates =
    process.platform === "win32"
      ? [
          path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"),
          path.join(process.env.ProgramFiles ?? "C:\\Program Files", "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
      : process.platform === "darwin"
        ? ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
        : ["/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/opt/microsoft/msedge/msedge"];
  const found = candidates.find((c) => fs.existsSync(c));
  if (!found) throw new Error(`Microsoft Edge was not found. Looked in: ${candidates.join(", ")}. Set PIF_BROWSER_EXE to override.`);
  return found;
}

function killTree(proc: ChildProcess): void {
  if (proc.pid === undefined || proc.exitCode !== null) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    else proc.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

function stamp(): string {
  return new Date().toISOString().slice(11, 23);
}

export async function launchWithDebugPort(executable: string, extraArgs: string[] = [], timeoutMs = 60_000): Promise<RunningBrowser> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pif-browser-"));
  const args = [
    ...PLAYWRIGHT_CHROMIUM_ARGS,
    "--remote-debugging-port=0", // the OS picks a free port; the browser reports it in DevToolsActivePort
    `--user-data-dir=${userDataDir}`,
    "--no-startup-window", // as Playwright's own non-persistent launch: contexts and pages are created over CDP
    ...extraArgs,
  ];
  const startedAt = Date.now();
  const proc = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let stderr = "";
  proc.stderr?.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-8000);
  });
  let exited: string | null = null;
  proc.on("exit", (code, signal) => {
    exited = `browser process exited (code ${code}, signal ${signal}) after ${((Date.now() - startedAt) / 1000).toFixed(1)} s`;
    // Logged the moment it happens, not only at teardown: this line tells "Edge died/relaunched" apart from "test bug".
    console.log(`[pif ${stamp()}] ${exited}${code === 3221225477 ? " = 0xC0000005 (access violation: native crash)" : ""}`);
  });
  console.log(`[pif ${stamp()}] started ${path.basename(executable)} pid ${proc.pid} with ${args.length} flags`);

  // The port is read from the line Chromium prints on stderr ("DevTools listening on ws://127.0.0.1:PORT/..."), which is what
  // Playwright's own launcher does. DevToolsActivePort is only a fallback: Edge on Windows keeps that file open while writing it,
  // so reading it directly failed with EBUSY (run 48164328766) and aborted the retries.
  const portFile = path.join(userDataDir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;
  let port = 0;
  while (Date.now() < deadline && !port) {
    if (exited) break;
    const m = /DevTools listening on ws:\/\/[^:\s]+:(\d+)\//.exec(stderr);
    if (m) {
      port = Number(m[1]);
      break;
    }
    try {
      const first = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0] ?? "";
      if (/^\d+$/.test(first)) port = Number(first);
    } catch {
      /* not there yet, or locked while Edge writes it: try again */
    }
    if (!port) await new Promise((r) => setTimeout(r, 100));
  }
  const cleanup = async (): Promise<void> => {
    try {
      const dir = process.env.PIF_BROWSER_LOG_DIR ?? path.join("test-results", "browser-logs");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `browser-${proc.pid}.log`), `${exited ?? "browser process still running at teardown"}\n--- stderr (tail) ---\n${stderr}\n`);
    } catch {
      /* diagnostics must never break a run */
    }
    killTree(proc);
    for (let i = 0; i < 10; i += 1) {
      try {
        fs.rmSync(userDataDir, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 200)); // Windows keeps files locked for a moment
      }
    }
  };
  if (!port) {
    await cleanup();
    throw new Error(`${exited ?? "timed out waiting for DevToolsActivePort"}\n${executable}\n${stderr}`);
  }
  return {
    endpoint: `http://127.0.0.1:${port}`,
    stop: cleanup,
    log: () => stderr,
  };
}
