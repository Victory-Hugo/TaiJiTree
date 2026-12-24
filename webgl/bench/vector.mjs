import { attachBench } from "./common.mjs";
import { chromium } from "playwright-core";
import { existsSync, writeFileSync } from "node:fs";
import { homedir, cpus } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc"],
});
const page = await browser.newPage({ viewport: { width: 1360, height: 820 } });
await page.goto(pathToFileURL(join(root, "index.html")).href);
await attachBench(page);
await page.waitForFunction(() => window.taijitree?.tree && window.ttBench);
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const REPEAT = 5;
const rows = [];
for (const n of [1000, 10000, 100000]) {
  await page.evaluate((n) => window.taijitree.loadRandom(n, 1), n);
  for (const layout of ["rectangular", "circular"]) {
    for (const [points, labels] of [[false, false], [true, false], [false, true]]) {
      await page.evaluate(([layout, points]) => {
        const a = window.taijitree;
        a.setLayout(layout);
        a.setStyle("tipPoints", { on: points });
        a.fit();
        a.renderNow(true);
      }, [layout, points]);
      if (labels) await page.evaluate(() => {
        const a = window.taijitree;
        a.setStyle("tipLabels", { on: true });
        a.view.sy = a.view.h / 110;
        a.view.cy = a.lay.rows / 2;
        a.renderNow(true);
      });
      for (const kind of ["svg", "pdf"]) {
        const runs = [];
        for (let i = 0; i < REPEAT; i++) runs.push(await page.evaluate((k) => window.ttBench.vector(k), kind));
        const pick = (k) => median(runs.map((r) => r[k]));
        rows.push({ tips: n, layout, tipPoints: points, zoomedLabels: labels, kind, collectMs: pick("collectMs"), writeMs: pick("writeMs"), textMs: pick("textMs"), totalMs: median(runs.map((r) => r.collectMs + r.writeMs)), bytes: runs[0].bytes, heapDeltaMB: pick("heapDeltaMB"), segments: runs[0].segments, marks: runs[0].marks, texts: runs[0].texts });
      }
    }
  }
}
const out = {
  method: `bench/vector.mjs: random tree randomNewick(n, 1), fit view (or, for zoomedLabels, about 110 rows) 1360x820 viewport, default tip labels, median of ${REPEAT} runs; textMs = write time minus the write time of the same figure without text items, measured in the same run; heapDeltaMB = performance.memory.usedJSHeapSize after export minus before (gc() first), output kept alive`,
  cpu: cpus()[0].model,
  renderer: await page.evaluate(() => window.taijitree.renderer.info()),
  userAgent: await page.evaluate(() => navigator.userAgent),
  rows,
};
const file = join(root, "bench/reports/vector-export.json");
writeFileSync(file, JSON.stringify(out, null, 1));
console.table(rows.map((r) => ({ ...r, collectMs: +r.collectMs.toFixed(1), writeMs: +r.writeMs.toFixed(1), textMs: +r.textMs.toFixed(1), totalMs: +r.totalMs.toFixed(1), MB: +(r.bytes / 1048576).toFixed(2), heapDeltaMB: +r.heapDeltaMB.toFixed(1), bytes: undefined })));
await browser.close();
