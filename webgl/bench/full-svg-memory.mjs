import { attachBench } from "./common.mjs";
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, cpus, totalmem, release, tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { LAYOUTS } from "../src/scene.js";

// Peak memory of the full tree SVG export. Linux only: before each run every Chromium process gets
// `5 > /proc/<pid>/clear_refs`, which resets its peak resident set (VmHWM) to the current RSS; after the run
// VmHWM - RSS(before) is the real peak increase of that process, including memory freed again before the run
// ended. Renderer = the page (V8 heap, strings, Blob data before transfer); browser = Blob storage and file
// writes. Pages are served over http://127.0.0.1 so the origin-private file system is available.
//
// FORMAT=pdf measures the full tree PDF (MODES=single,multi, A4) instead of the SVG.
// BUNDLE=<path to app.js> replaces dist/app.js (A/B against an earlier build); OUT=<report name>;
// SINKS=blob,opfs; SIZES=1000,10000,100000; BIG=1000000; LAYOUTS; POLICIES=auto,all; REPEAT=3.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const format = process.env.FORMAT || "svg";
const bundle = process.env.BUNDLE;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path === "/dist/app.js" && bundle ? bundle : path.startsWith("/img/") ? join(root, "..", path) : join(root, path);
  if (!file.startsWith(join(root, "..")) && file !== bundle) return res.writeHead(403).end();
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": types[extname(file)] || "application/octet-stream" }).end(readFileSync(file));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));

const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const executablePath = process.env.CHROME || exe;
// A persistent profile keeps the origin-private file system on disk, as for a file chosen in the save dialog;
// the default incognito-like context would hold it in browser memory.
const profile = mkdtempSync(join(tmpdir(), "tt-svg-mem-"));
const browser = await chromium.launchPersistentContext(profile, {
  executablePath,
  viewport: { width: 1360, height: 820 },
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc --max-old-space-size=8192"],
});
const url = `http://127.0.0.1:${server.address().port}/index.html`;
let page = null;

function procs() {
  const out = [];
  for (const d of readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const cmd = readFileSync(`/proc/${d}/cmdline`, "utf8");
      if (!cmd.startsWith(executablePath)) continue;
      const type = /--type=(\S+)/.exec(cmd)?.[1] ?? "browser";
      out.push({ pid: +d, type });
    } catch {}
  }
  return out;
}
const status = (pid) => {
  const s = readFileSync(`/proc/${pid}/status`, "utf8");
  const kb = (k) => Number(new RegExp(`${k}:\\s+(\\d+)`).exec(s)?.[1] ?? NaN);
  return { rss: kb("VmRSS"), hwm: kb("VmHWM") };
};
const MB = (kb) => kb / 1024;

// Each run gets a fresh page (and renderer process) with the tree loaded and laid out, so memory freed by an
// earlier export cannot hide part of this one's peak.
async function measure(n, layout, policy, sink, withHash, mode) {
  for (const p of browser.pages()) await p.close();
  page = await browser.newPage();
  await page.goto(url);
  await attachBench(page);
  await page.waitForFunction(() => window.taijitree?.tree && window.ttBench);
  await page.evaluate(
    async ([n, l]) => {
      const a = window.taijitree;
      await a.loadRandom(n, 1);
      a.setLayout(l);
      a.fit();
      a.renderNow(true);
    },
    [n, layout]
  );
  await new Promise((r) => setTimeout(r, 1000));
  await page.evaluate(() => window.gc?.());
  const ps = procs();
  for (const p of ps) writeFileSync(`/proc/${p.pid}/clear_refs`, "5");
  const before = new Map(ps.map((p) => [p.pid, status(p.pid)]));
  const viewBefore = await page.evaluate(() => JSON.stringify(window.taijitree.view));
  const r =
    format === "pdf"
      ? await page.evaluate(([p, o, s]) => window.ttBench.fullPdf(p, o, s), [policy, { mode, size: "A4", orientation: "auto" }, sink])
      : await page.evaluate(([p, s]) => window.ttBench.fullSvg(p, s), [policy, sink]);
  if (r.skipped) return r;
  const peak = { renderer: 0, browser: 0, other: 0 };
  const kept = { renderer: 0, browser: 0, other: 0 };
  let rendererPeakMB = 0;
  let rendererBaseMB = 0;
  const kind = (p) => (p.type === "renderer" || p.type === "browser" ? p.type : "other");
  for (const p of ps) {
    const a = status(p.pid);
    peak[kind(p)] += MB(a.hwm - before.get(p.pid).rss);
    if (p.type === "renderer" && MB(a.hwm) > rendererPeakMB) {
      rendererPeakMB = MB(a.hwm);
      rendererBaseMB = MB(before.get(p.pid).rss);
    }
  }
  if ((await page.evaluate(() => JSON.stringify(window.taijitree.view))) !== viewBefore) throw new Error(`view changed: ${layout} ${n}`);
  const sha = withHash ? await hash() : null;
  await page.evaluate(() => {
    window.ttBench.lastOut = null;
    window.gc?.();
  });
  await new Promise((r) => setTimeout(r, 500));
  for (const p of ps) {
    try {
      kept[kind(p)] += MB(status(p.pid).rss - before.get(p.pid).rss);
    } catch {}
  }
  return { ...r, rendererPeakDeltaMB: peak.renderer, browserPeakDeltaMB: peak.browser, otherPeakDeltaMB: peak.other, rendererPeakMB, rendererBaseMB, rendererKeptMB: kept.renderer, browserKeptMB: kept.browser, sha };
}

const hash = () =>
  page.evaluate(async () => {
    const out = window.ttBench.lastOut;
    const d = await crypto.subtle.digest("SHA-256", await out.arrayBuffer());
    window.ttBench.lastOut = null;
    return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
  });

const sizes = (process.env.SIZES ?? "1000,10000,100000").split(",").filter(Boolean).map(Number);
const big = (process.env.BIG ?? "1000000").split(",").filter(Boolean).map(Number);
const sinks = (process.env.SINKS || "blob,opfs").split(",");
const REPEAT = Number(process.env.REPEAT || 3);
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const rows = [];
for (const n of [...sizes, ...big]) {
  for (const layout of process.env.LAYOUTS?.split(",") ?? (big.includes(n) ? ["rectangular", "circular"] : LAYOUTS)) {
    for (const policy of (process.env.POLICIES || "auto,all").split(",")) {
      for (const mode of format === "pdf" ? (process.env.MODES || "single,multi").split(",") : [null]) {
        for (const sink of sinks) {
          const runs = [];
          for (let i = 0; i < REPEAT; i++) {
            runs.push(await measure(n, layout, policy, sink, i === 0, mode));
            if (runs[0].skipped) break;
          }
          const sha = runs[0].sha;
          const pick = (k) => median(runs.map((x) => x[k]));
          const r = runs[0];
          const row = r.skipped
            ? { tips: n, layout, policy, mode, sink, skipped: r.skipped, pages: r.pages }
            : {
                tips: n, layout, policy, mode, sink, pages: r.pages,
                collectMs: pick("collectMs"), writeMs: pick("writeMs") + pick("blobMs"), totalMs: median(runs.map((x) => x.collectMs + x.writeMs + x.blobMs)), maxBlockMs: r.maxBlockMs,
                rendererPeakDeltaMB: pick("rendererPeakDeltaMB"), browserPeakDeltaMB: pick("browserPeakDeltaMB"), otherPeakDeltaMB: pick("otherPeakDeltaMB"), rendererPeakMB: pick("rendererPeakMB"), rendererBaseMB: pick("rendererBaseMB"), rendererKeptMB: pick("rendererKeptMB"), browserKeptMB: pick("browserKeptMB"),
                heapDeltaMB: pick("heapDeltaMB"), runs: runs.map((x) => ({ totalMs: x.collectMs + x.writeMs + x.blobMs, rendererPeakMB: x.rendererPeakMB, rendererPeakDeltaMB: x.rendererPeakDeltaMB, browserPeakDeltaMB: x.browserPeakDeltaMB })),
                bytes: r.bytes, sha, branches: r.branches, segments: r.segments, marks: r.marks, texts: r.texts, labelsShown: r.labels.shown, labelsDrawn: r.labels.drawn,
              };
          rows.push(row);
          console.log(JSON.stringify({ ...row, runs: undefined, sha: sha?.slice(0, 12) }));
        }
      }
    }
  }
}
const out = {
  method: `bench/full-svg-memory.mjs (FORMAT=${format}${format === "pdf" ? ", A4, automatic orientation, mode single = one page / multi = real-size pages" : ""}): randomNewick(n, 1), default styles, fit view, no collapse; ${REPEAT} runs per row, each in a fresh page and renderer process with the tree loaded, medians; totalMs = collect + write (string, Blob or file stream); *PeakDeltaMB = VmHWM after minus VmRSS before per process type (clear_refs 5 before each run, gc() first), not JS-heap differences; rendererPeakMB = absolute renderer VmHWM, rendererBaseMB = its VmRSS before the export; *KeptMB = VmRSS 0.5 s after dropping the output and gc() minus VmRSS before; heapDeltaMB = usedJSHeapSize after minus before with the output kept; sha = SHA-256 of the produced file; bundle = ${bundle ? "BUNDLE override" : "dist/app.js"}; Chromium headless shell + SwiftShader, persistent profile on disk, --max-old-space-size=8192`,
  cpu: cpus()[0].model,
  cores: cpus().length,
  memoryGB: +(totalmem() / 2 ** 30).toFixed(1),
  kernel: release(),
  userAgent: await page.evaluate(() => navigator.userAgent),
  rows,
};
writeFileSync(join(root, "bench/reports", `${process.env.OUT || (format === "pdf" ? "full-pdf-memory" : "full-svg-memory")}.json`), JSON.stringify(out, null, 1));
await browser.close();
rmSync(profile, { recursive: true, force: true });
server.close();
