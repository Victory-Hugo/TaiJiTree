// Time, file size, memory and main-thread blocking of project export / import at 1,000, 10,000 and 100,000 tips (Chromium, SwiftShader).
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, cpus, totalmem } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-pbench-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const sizes = (process.env.SIZES ?? "1000,10000,100000").split(",").map(Number);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-precise-memory-info", "--js-flags=--expose-gc"],
});
const out = { env: { cpu: cpus()[0].model, cores: cpus().length, memGB: Math.round(totalmem() / 2 ** 30), browser: browser.version(), renderer: "SwiftShader (software)" }, runs: [] };
for (const n of sizes) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  await page.waitForFunction(() => window.taijitree?.tree);
  await page.evaluate((k) => window.taijitree.loadRandom(k, 3), n);
  // Annotation data: one row per tip, with missing values, mapped to colour.
  const csv = ["label,group,score"];
  const labels = await page.evaluate(() => Array.from({ length: window.taijitree.tree.n }, (_, i) => window.taijitree.tree.labelText.slice(window.taijitree.tree.labelOff[i], window.taijitree.tree.labelOff[i + 1])));
  labels.forEach((l, i) => csv.push(`${l},${["A", "B", "C", "D"][i % 4]},${i % 7 === 0 ? "" : (i * 0.37).toFixed(4)}`));
  writeFileSync(join(dir, `m${n}.csv`), csv.join("\n"));
  await page.setInputFiles("#dvImportFile", join(dir, `m${n}.csv`));
  await page.waitForFunction(() => window.taijitree.extraData.size > 0, null, { timeout: 120000 });
  await page.evaluate(() => {
    const a = window.taijitree;
    a.setLayout("circular");
    a.addLayer("tip_points", { size: 1 });
    a.setColorBy(a.layers.at(-1).id, { field: "group" });
    a.addLayer("scale_grid", { time: "branch", reverse: true });
    for (let v = a.tree.n, k = 0; v < a.tree.N && k < 20; v += Math.max(1, Math.floor(a.tree.N / 400)), k++) if (v !== a.tree.root) a.toggleCollapse(v);
  });
  const run = { tips: n, nodes: await page.evaluate(() => window.taijitree.tree.N) };
  // Main-thread blocking: largest requestAnimationFrame interval during the operation.
  const gapProbe = `window.__gaps = []; (() => { let last = performance.now(); const tick = () => { const now = performance.now(); window.__gaps.push(now - last); last = now; if (!window.__stop) requestAnimationFrame(tick); }; window.__stop = false; requestAnimationFrame(tick); })()`;
  const heap = () => page.evaluate(() => { window.gc?.(); return performance.memory.usedJSHeapSize / 2 ** 20; });
  run.heapBeforeMB = await heap();
  await page.evaluate(gapProbe);
  const t0 = Date.now();
  await page.click("#exportMenu");
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 600000 }), page.click("#exportProject")]);
  const path = join(dir, `p${n}.taijitree.gz`);
  await download.saveAs(path);
  run.exportMs = Date.now() - t0;
  const gaps = await page.evaluate(() => { window.__stop = true; return window.__gaps; });
  run.exportMaxFrameGapMs = Math.round(Math.max(...gaps));
  const { size } = await import("node:fs").then((fs) => fs.statSync(path));
  run.fileBytes = size;
  run.jsonBytes = await page.evaluate(() => window.taijitreeGui.projectJson().length);
  await page.evaluate(() => window.taijitree.loadRandom(50, 1));
  await page.evaluate(gapProbe);
  const t1 = Date.now();
  await page.setInputFiles("#projectFile", path);
  await page.waitForSelector("#projectDlg:not([hidden])");
  await page.click("#projectDlgDiscard");
  await page.waitForFunction((k) => window.taijitree.tree.n === k, n, { timeout: 600000 });
  await page.waitForFunction(() => !document.getElementById("sBusy") || document.getElementById("sBusy").hidden);
  run.importMs = Date.now() - t1;
  const gaps2 = await page.evaluate(() => { window.__stop = true; return window.__gaps; });
  run.importMaxFrameGapMs = Math.round(Math.max(...gaps2));
  run.heapAfterMB = await heap();
  out.runs.push(run);
  console.log(JSON.stringify(run));
  await page.close();
}
await browser.close();
const report = join(root, "bench", "reports", "project-io.json");
writeFileSync(report, JSON.stringify(out, null, 2) + "\n");
console.log(JSON.stringify(out, null, 2));
