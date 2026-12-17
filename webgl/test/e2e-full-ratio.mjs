import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

import { openTreeFile } from "./gui.mjs";
// Page aspect ratio of the exported full SVG / PDF: exactly the configured ratio when the plot area is fixed; when not fixed the tree keeps the shape of the preview (including after wheel zoom).
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["1217", "1208"]
  .map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await openTreeFile(page, { name: "r.nwk", mimeType: "text/plain", buffer: Buffer.from(generate("random", 400, 7)) });
await page.waitForFunction(() => window.taijitree.source.name === "r.nwk");
await page.evaluate(() => {
  const a = window.taijitree;
  a.setTheme({ bgcolor: "#ffc0c0" });
});
const dir = mkdtempSync(join(tmpdir(), "tt-full-ratio-"));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

const setup = (cfg) =>
  page.evaluate((cfg) => {
    const a = window.taijitree;
    a.setLayout(cfg.layout);
    a.setPanel(cfg.panel);
    a.fit();
    if (cfg.zoom) {
      // Wheel zoom: different horizontal and vertical zoom amounts.
      a.view.zoomAt(a.view.w / 2, a.view.h / 2, Math.sqrt(2.2), 2.2);
    }
    a.renderNow(true);
    const e = a.tree;
    return { sx: a.view.sx, sy: a.view.sy, depth: e.maxX[e.root], rows: a.lay.rows, iso: a.scene.iso };
  }, cfg);

const fullSvg = async (labels = "off") => {
  await page.click("#exportMenu");
  await page.click("#exportSvgFull");
  await page.selectOption("#exportLabels", labels);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvgFullRun")]);
  const file = join(dir, `${Math.random().toString(36).slice(2)}.svg`);
  await dl.saveAs(file);
  await page.waitForFunction(() => document.getElementById("sBusy").hidden);
  return readFileSync(file, "utf8");
};
const fullPdf = async (labels = "off") => {
  if (await page.locator("#pdfDlg").isVisible()) await page.keyboard.press("Escape");
  await page.click("#exportMenu");
  await page.click("#exportPdfFull");
  await page.selectOption("#exportLabels", labels);
  await page.click("#exportPdfFullRun");
  await page.waitForSelector("#pdfDlg", { state: "visible" });
  await page.click('#pdfMode button[data-value="single"]');
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#pdfRun")]);
  const file = join(dir, `${Math.random().toString(36).slice(2)}.pdf`);
  await dl.saveAs(file);
  await page.waitForFunction(() => document.getElementById("sBusy").hidden);
  return file;
};
// Bounding box of the background colour on the page = the export page scaled proportionally.
const pageRatio = (file) => {
  const base = file.replace(/\.pdf$/, "");
  execFileSync("pdftoppm", ["-r", "60", "-singlefile", file, base]);
  const out = readFileSync(`${base}.ppm`);
  const m = out.subarray(0, 20).toString("latin1").match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
  const [W, H] = [Number(m[1]), Number(m[2])];
  const d = out.subarray(m[0].length);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (d[i] > 240 && d[i + 1] > 170 && d[i + 1] < 215 && d[i + 2] > 170 && d[i + 2] < 215) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  return { ratio: (x1 - x0 + 1) / (y1 - y0 + 1), w: x1 - x0 + 1 };
};

for (const layout of ["rectangular", "circular"]) {
  for (const zoom of [false, true]) {
    for (const [w, h, u] of [[50, 50, "mm"], [100, 50, "mm"], [50, 100, "mm"]]) {
      const tag = `${layout} ${w}x${h}${u}${zoom ? " zoom" : ""}`;
      await setup({ layout, zoom, panel: { width: w, height: h, unit: u } });
      for (const labels of ["off", "all"]) {
        const svg = await fullSvg(labels);
        const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
        near(vb[0] / vb[1], w / h, 1e-3 * (w / h), `${tag} ${labels} 完整 SVG 宽高比`);
      }
      const pdf = await fullPdf("all");
      const pr = pageRatio(pdf);
      near(pr.ratio, w / h, 0.03 * (w / h), `${tag} 完整 PDF 页面宽高比`);
    }
  }
}

// Not fixed: the tree shape under wheel zoom (different horizontal and vertical zoom) agrees with the preview.
for (const zoom of [false, true]) {
  const v = await setup({ layout: "rectangular", zoom, panel: null });
  const svg = await fullSvg("off");
  const vb = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number);
  const preview = (v.depth * v.sx) / ((v.rows - 1) * v.sy);
  const exported = (vb[0] - 40) / (vb[1] - 40);
  near(exported / preview, 1, 0.06, `未固定${zoom ? " 缩放" : ""} 完整 SVG 树体形状与预览一致 (${exported} vs ${preview})`);
}

assert.deepEqual(errors, []);
await browser.close();
console.log("full-ratio OK");
