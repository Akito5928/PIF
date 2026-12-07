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

/** Flags that keep a headless automation run deterministic (a subset of what Playwright itself passes). */
const AUTOMATION_ARGS = [
  "--headless=new",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-extensions",
  "--disable-component-update",
  "--disable-default-apps",
  "--disable-sync",
  "--disable-background-networking",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-hang-monitor",
  "--disable-ipc-flooding-protection",
  "--disable-popup-blocking",
  "--disable-prompt-on-repost",
  "--disable-search-engine-choice-screen",
  "--force-color-profile=srgb",
  "--password-store=basic",
  "--use-mock-keychain",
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

export async function launchWithDebugPort(executable: string, extraArgs: string[] = [], timeoutMs = 60_000): Promise<RunningBrowser> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "pif-browser-"));
  const args = [
    "--remote-debugging-port=0", // the OS picks a free port; the browser reports it in DevToolsActivePort
    `--user-data-dir=${userDataDir}`,
    ...AUTOMATION_ARGS,
    ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), // containers that run as root
    ...extraArgs,
    "about:blank",
  ];
  const proc = spawn(executable, args, { stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let stderr = "";
  proc.stderr?.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-4000);
  });
  let exited: string | null = null;
  proc.on("exit", (code, signal) => {
    exited = `browser exited early (code ${code}, signal ${signal})`;
  });

  const portFile = path.join(userDataDir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;
  let port = 0;
  while (Date.now() < deadline) {
    if (exited) break;
    if (fs.existsSync(portFile)) {
      const first = fs.readFileSync(portFile, "utf8").split(/\r?\n/)[0] ?? "";
      if (/^\d+$/.test(first)) {
        port = Number(first);
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  const cleanup = async (): Promise<void> => {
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
