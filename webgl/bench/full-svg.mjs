import { attachBench } from "./common.mjs";
import { chromium } from "playwright-core";
import { existsSync, writeFileSync } from "node:fs";
import { homedir, cpus, totalmem } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LAYOUTS } from "../src/scene.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc --max-old-space-size=8192"],
});
const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
await page.goto(pathToFileURL(join(root, "index.html")).href);
await attachBench(page);
await page.waitForFunction(() => window.taijitree?.tree && window.ttBench);
const sizes = (process.env.SIZES || "1000,10000,100000").split(",").map(Number);
const REPEAT = Number(process.env.REPEAT || 3);
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const rows = [];
for (const n of sizes) {
  await page.evaluate((n) => window.taijitree.loadRandom(n, 1), n);
  for (const layout of LAYOUTS) {
    await page.evaluate((l) => {
      const a = window.taijitree;
      a.setLayout(l);
      a.fit();
      a.renderNow(true);
    }, layout);
    const viewBefore = await page.evaluate(() => JSON.stringify(window.taijitree.view));
    for (const policy of ["auto", "all", "off"]) {
      const runs = [];
      for (let i = 0; i < REPEAT; i++) runs.push(await page.evaluate((p) => window.ttBench.fullSvg(p), policy));
      const pick = (k) => median(runs.map((r) => r[k]));
      const r = runs[0];
      rows.push({ tips: n, layout, policy, collectMs: pick("collectMs"), writeMs: pick("writeMs"), blobMs: pick("blobMs"), totalMs: median(runs.map((x) => x.collectMs + x.writeMs + x.blobMs)), heapDeltaMB: pick("heapDeltaMB"), bytes: r.bytes, width: r.width, height: r.height, branches: r.branches, segments: r.segments, texts: r.texts, labelsShown: r.labels.shown, labelsDrawn: r.labels.drawn, labelStep: r.labels.step });
      console.log(JSON.stringify(rows.at(-1)));
    }
    if ((await page.evaluate(() => JSON.stringify(window.taijitree.view))) !== viewBefore) throw new Error(`view changed: ${layout} ${n}`);
  }
}
const out = {
  method: `bench/full-svg.mjs: random tree randomNewick(n, 1), default styles (tip labels on, auto font), no collapse; collectMs = fullTreeView + collectVector + bounds; writeMs = toSVG string; blobMs = Blob creation; median of ${REPEAT} runs in one page; heapDeltaMB = performance.memory.usedJSHeapSize after minus before (gc() first) with IR, SVG string and Blob alive (not peak); segments counts all stroked segments (branches + wedge edges + annotation lines); Chromium headless with SwiftShader (export is CPU-only)`,
  cpu: cpus()[0].model,
  cores: cpus().length,
  memoryGB: +(totalmem() / 2 ** 30).toFixed(1),
  userAgent: await page.evaluate(() => navigator.userAgent),
  rows,
};
writeFileSync(join(root, "bench/reports", `${process.env.OUT || "full-svg"}.json`), JSON.stringify(out, null, 1));
await browser.close();
