export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "-";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "-";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 2 : 1)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}

export function formatFps(fps: number): string {
  return Number.isFinite(fps) && fps > 0 ? `${fps.toFixed(fps < 10 ? 1 : 0)} fps` : "-";
}

export function formatLoop(l: { mode: "infinite" } | { mode: "finite"; totalPlays: number }): string {
  if (l.mode === "infinite") return "Loops forever";
  return l.totalPlays === 1 ? "Plays once" : `Plays ${l.totalPlays} times`;
}

/** "cat.GIF" -> "cat"; never returns a path. */
export function fileStem(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const stem = base.replace(/\.gif$/i, "").replace(/[\u0000-\u001f<>:"|?*]/g, "_").trim();
  return stem.length > 0 ? stem.slice(0, 120) : "animation";
}

export function pdfDownloadName(sourceName: string): string {
  return `${fileStem(sourceName)}.pif.pdf`;
}

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
