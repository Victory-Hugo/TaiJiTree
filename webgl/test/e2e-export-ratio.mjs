import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";

// The aspect ratio and physical size of an export must equal the plot area in the preview: with a fixed ratio exactly the configured width and height, with it off the actual canvas ratio;
// independent of layout, zoom and pan, and added layers; PNG, SVG and PDF agree.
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
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
await installHelpers(page);

const MM = 96 / 25.4;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const dir = mkdtempSync(join(tmpdir(), "tt-ratio-"));

const save = async (id) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, `${Math.random().toString(36).slice(2)}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  return readFileSync(file);
};
const pngInfo = (buf) => {
  assert.equal(buf.subarray(1, 4).toString(), "PNG");
  const phys = buf.indexOf("pHYs");
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), ppm: phys > 0 ? buf.readUInt32BE(phys + 4) : null };
};

const exportAll = async (cfg) => {
  const view = await page.evaluate((cfg) => {
    const a = window.taijitree;
    a.setLayout(cfg.layout);
    a.setPanel(cfg.panel);
    a.fit();
    if (cfg.zoom) {
      a.view.zoomAt(a.view.w / 2, a.view.h / 2, 1.7, 1.7);
      a.view.pan(60, -35);
    }
    a.renderNow(true);
    return [a.view.w, a.view.h];
  }, cfg);
  const png = pngInfo(await save("#exportPng"));
  const svg = (await save("#exportSvg")).toString("utf8");
  const pdf = (await save("#exportPdf")).toString("latin1");
  return {
    view,
    png,
    svgW: Number(svg.match(/<svg[^>]* width="([\d.]+)"/)[1]),
    svgH: Number(svg.match(/<svg[^>]* height="([\d.]+)"/)[1]),
    vb: svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).slice(1).map(Number),
    media: pdf.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/).slice(1).map(Number),
  };
};

const cases = [
  [50, 50, "mm"],
  [100, 50, "mm"],
  [50, 100, "mm"],
  [8, 4, "cm"],
  [3, 2, "in"],
];
const unit = { mm: MM, cm: MM * 10, in: 96 };
for (const layout of ["rectangular", "circular"]) {
  for (const zoom of [false, true]) {
    for (const [w, h, u] of cases) {
      const tag = `${layout} ${w}x${h}${u}${zoom ? " zoom" : ""}`;
      const r = await exportAll({ layout, zoom, panel: { width: w, height: h, unit: u } });
      const ratio = w / h;
      near(r.png.w, Math.round(((w * unit[u]) / 96) * 300), 1, `${tag} PNG 像素宽 = 物理宽 × 300 DPI`);
      near(r.png.w / r.png.h, ratio, 1.5 / Math.min(r.png.w, r.png.h), `${tag} PNG 宽高比`);
      near(r.png.ppm, 11811, 1, `${tag} PNG pHYs`);
      near(r.svgW, w * unit[u], 0.01, `${tag} SVG 宽`);
      near(r.svgH, h * unit[u], 0.01, `${tag} SVG 高`);
      near(r.vb[0] / r.vb[1], ratio, 1e-3, `${tag} SVG viewBox 宽高比`);
      near(r.media[0], w * unit[u] * 0.75, 0.01, `${tag} PDF 页宽(pt)`);
      near(r.media[1], h * unit[u] * 0.75, 0.01, `${tag} PDF 页高(pt)`);
    }
  }
}

// Fixed ratio off: the export keeps the actual canvas aspect ratio (legends are inside the canvas as in the preview).
for (const legend of [true, false]) {
  for (const zoom of [false, true]) {
    await page.evaluate((legend) => window.taijitree.setLegend({ position: legend ? "right" : "none" }), legend);
    const r = await exportAll({ layout: "rectangular", zoom, panel: null });
    const tag = `未固定${legend ? "" : "无图例"}${zoom ? " zoom" : ""}`;
    assert.equal(r.png.ppm, null);
    near(r.png.w / r.png.h, r.view[0] / r.view[1], 0.01 * (r.view[0] / r.view[1]), `${tag} PNG 与预览画布宽高比一致`);
    near(r.svgW / r.svgH, r.vb[0] / r.vb[1], 1e-6, `${tag} SVG 宽高比`);
    near(r.media[0] / r.media[1], r.vb[0] / r.vb[1], 1e-3, `${tag} PDF 页面宽高比`);
    near(r.vb[0] / r.vb[1], r.view[0] / r.view[1], 1e-6, `${tag} SVG 与预览画布宽高比一致`);
  }
}
await page.evaluate(() => window.taijitree.setLegend({ position: "right" }));

// Tree geometry is not stretched: in the PNG the ratio of the content bounding box to the image equals the ratio of the content bounding box to the plot area in the preview.
const bbox = (ctxData, W, H) => {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (ctxData[i] + ctxData[i + 1] + ctxData[i + 2] < 600 && ctxData[i + 3] > 128) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
    }
  return [x0 / W, y0 / H, (x1 + 1) / W, (y1 + 1) / H];
};
for (const [w, h] of [[100, 50], [50, 100]]) {
  const got = await page.evaluate(async ([w, h]) => {
    const a = window.taijitree;
    a.setLayout("rectangular");
    a.setPanel({ width: w, height: h, unit: "mm" });
    a.fit();
    a.renderNow(true);
    const f = a.view.frame();
    const grab = (c, x, y, cw, ch) => {
      const g = c.getContext("2d");
      const d = g.getImageData(x, y, cw, ch);
      return { data: Array.from(d.data), w: cw, h: ch };
    };
    const png = a.snapshot(1);
    const a1 = grab(png, 0, 0, png.width, png.height);
    // Preview: redraw the whole canvas at the export ratio, then take the plot area.
    const { canvas: c } = window.tt.composite();
    const k = c.width / a.view.w;
    const a2 = grab(c, Math.round(f.x * k), Math.round(f.y * k), Math.round(f.w * k), Math.round(f.h * k));
    return { a1, a2 };
  }, [w, h]);
  const b1 = bbox(got.a1.data, got.a1.w, got.a1.h);
  const b2 = bbox(got.a2.data, got.a2.w, got.a2.h);
  b1.forEach((v, i) => near(v, b2[i], 0.02, `${w}x${h} 内容外框[${i}] PNG 与预览一致`));
}

assert.deepEqual(errors, []);
await browser.close();
console.log("export-ratio OK");
