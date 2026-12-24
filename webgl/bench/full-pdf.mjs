import { attachBench } from "./common.mjs";
import { chromium } from "playwright-core";
import { existsSync, writeFileSync } from "node:fs";
import { homedir, cpus, totalmem } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LAYOUTS } from "../src/scene.js";

// Timings of the full tree PDF per layout, label policy and page mode (A4, automatic orientation), output to a
// Blob; SIZES=1000,10000,100000 REPEAT=3 LAYOUTS=... OUT=<report name>.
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
const layouts = process.env.LAYOUTS?.split(",") ?? LAYOUTS;
const REPEAT = Number(process.env.REPEAT || 3);
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const rows = [];
for (const n of sizes) {
  await page.evaluate((n) => window.taijitree.loadRandom(n, 1), n);
  for (const layout of layouts) {
    await page.evaluate((l) => {
      const a = window.taijitree;
      a.setLayout(l);
      a.fit();
      a.renderNow(true);
    }, layout);
    const viewBefore = await page.evaluate(() => JSON.stringify(window.taijitree.view));
    for (const policy of ["auto", "all"]) {
      for (const mode of ["single", "multi"]) {
        const runs = [];
        const options = { mode, size: "A4", orientation: "auto" };
        for (let i = 0; i < REPEAT; i++) {
          runs.push(await page.evaluate(([p, o]) => window.ttBench.fullPdf(p, o), [policy, options]));
          if (runs[0].skipped) break;
        }
        const r = runs[0];
        const pick = (k) => median(runs.map((x) => x[k]));
        rows.push(
          r.skipped
            ? { tips: n, layout, policy, mode, skipped: r.skipped, pages: r.pages }
            : { tips: n, layout, policy, mode, pages: r.pages, collectMs: pick("collectMs"), writeMs: pick("writeMs"), totalMs: median(runs.map((x) => x.collectMs + x.writeMs)), maxBlockMs: pick("maxBlockMs"), heapDeltaMB: pick("heapDeltaMB"), bytes: r.bytes, fontPt: r.fontPt, branches: r.branches, segments: r.segments, marks: r.marks, texts: r.texts, labelsShown: r.labels.shown, labelsDrawn: r.labels.drawn }
        );
        console.log(JSON.stringify(rows.at(-1)));
      }
    }
    if ((await page.evaluate(() => JSON.stringify(window.taijitree.view))) !== viewBefore) throw new Error(`view changed: ${layout} ${n}`);
  }
}
const out = {
  method: `bench/full-pdf.mjs: random tree randomNewick(n, 1), default styles (tip labels on, auto font), no collapse; A4, automatic orientation; collectMs = fullTreeView + collectVector + bounds; writeMs = fullPdfBlob (page buckets, content, deflate, Blob parts); maxBlockMs = longest event-loop gap of a 5 ms timer during writeMs (collect is synchronous and not counted); median of ${REPEAT} runs in one page; heapDeltaMB = usedJSHeapSize after minus before with output kept; rows with skipped = pages exceed the limit, nothing written; Chromium headless with SwiftShader (export is CPU-only)`,
  cpu: cpus()[0].model,
  cores: cpus().length,
  memoryGB: +(totalmem() / 2 ** 30).toFixed(1),
  userAgent: await page.evaluate(() => navigator.userAgent),
  rows,
};
writeFileSync(join(root, "bench/reports", `${process.env.OUT || "full-pdf"}.json`), JSON.stringify(out, null, 1));
await browser.close();
