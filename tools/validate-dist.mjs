// Artifact validation for the production build (spec 22.2 step 9).
// Usage: node tools/validate-dist.mjs dist
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve(process.argv[2] ?? "dist");
const problems = [];
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
if (!fs.existsSync(dist)) {
  console.error(`dist directory not found: ${dist}`);
  process.exit(1);
}
const files = walk(dist);
const rel = (f) => path.relative(dist, f).replaceAll("\\", "/");
const names = files.map(rel);
const has = (re, label) => {
  if (!names.some((n) => re.test(n))) problems.push(`missing: ${label}`);
};

has(/^index\.html$/, "index.html");
has(/\.wasm$/, "the pif-core WASM module");
has(/pdf\.worker.*\.m?js$/, "the bundled PDF.js worker");
has(/converter\.worker.*\.js$/, "the converter worker");
for (const s of ["sample-bounce", "transparent", "partial-frame", "variable-duration", "high-frame-count"]) has(new RegExp(`^samples/${s}\\.gif$`), `sample ${s}.gif`);

const wasm = files.find((f) => f.endsWith(".wasm"));
if (wasm) {
  const head = fs.readFileSync(wasm).subarray(0, 4);
  if (Buffer.compare(head, Buffer.from([0x00, 0x61, 0x73, 0x6d])) !== 0) problems.push("the .wasm file has no WebAssembly magic number");
  if (fs.statSync(wasm).size < 50_000) problems.push("the .wasm file is suspiciously small");
}

const html = fs.existsSync(path.join(dist, "index.html")) ? fs.readFileSync(path.join(dist, "index.html"), "utf8") : "";
if (!/Content-Security-Policy/.test(html)) problems.push("index.html has no Content-Security-Policy");
if (/<script[^>]+src=["']https?:/i.test(html) || /<link[^>]+href=["']https?:/i.test(html)) problems.push("index.html loads an external script or stylesheet");

const forbidden = /https?:\/\/(cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|www\.google-analytics\.com|www\.googletagmanager\.com|static\.cloudflareinsights\.com)/;
for (const f of files.filter((f) => /\.(html|js|mjs|css)$/.test(f))) {
  const m = forbidden.exec(fs.readFileSync(f, "utf8"));
  if (m) problems.push(`${rel(f)} references ${m[0]}`);
}
for (const f of files) {
  if (/\.(exe|bat|cmd|sh|msi|dmg)$/i.test(f)) problems.push(`${rel(f)} looks like an executable (no CLI may ship)`);
}

if (problems.length) {
  console.error("Artifact validation FAILED:\n - " + problems.join("\n - "));
  process.exit(1);
}
console.log(`Artifact validation passed (${files.length} files, ${(files.reduce((n, f) => n + fs.statSync(f).size, 0) / 1024 / 1024).toFixed(1)} MB).`);
