import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { installHelpers } from "./layerhelp.mjs";

import { openTreeFile } from "./gui.mjs";
// Visual regression: after real UI operations (fixed plot area, number fields, canvas wheel with various modifier keys, window resizing, layout switching),
// the exported PNG and SVG must be pixel-wise close to the plot area in the preview; a valid file and plausible width and height numbers are not enough.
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
await installHelpers(page);
await openTreeFile(page, { name: "r.nwk", mimeType: "text/plain", buffer: Buffer.from(generate("random", 300, 11)) });
await page.waitForFunction(() => window.taijitree.source.name === "r.nwk");
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of [...a.layers]) if (l.type !== "tree") a.setLayerVisible(l.id, false);
});
const dir = mkdtempSync(join(tmpdir(), "tt-visual-"));

const download = async (menuId) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(menuId)]);
  const file = join(dir, `${Math.random().toString(36).slice(2)}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  return readFileSync(file);
};

// Decode the image to a fixed-size grayscale array in the page; the preview takes the plot area of the current canvas (GL + overlay).
const grayOf = (source, w, h) =>
  page.evaluate(
    async ({ source, w, h }) => {
      const a = window.taijitree;
      let img;
      if (source.kind === "preview") {
        a.renderNow(true);
        const { canvas } = window.tt.composite();
        const f = a.view.frame();
        const k = canvas.width / a.view.w;
        const crop = document.createElement("canvas");
        crop.width = Math.round(f.w * k);
        crop.height = Math.round(f.h * k);
        const g = crop.getContext("2d");
        g.fillStyle = a.theme.bgcolor === "transparent" ? "#fff" : a.theme.bgcolor;
        g.fillRect(0, 0, crop.width, crop.height);
        g.drawImage(canvas, Math.round(f.x * k), Math.round(f.y * k), crop.width, crop.height, 0, 0, crop.width, crop.height);
        img = crop;
      } else {
        img = await new Promise((resolve, reject) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => reject(new Error("image decode"));
          im.src = source.url;
        });
      }
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true });
      g.fillStyle = "#fff";
      g.fillRect(0, 0, w, h);
      g.drawImage(img, 0, 0, w, h);
      const d = g.getImageData(0, 0, w, h).data;
      const out = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) out[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
      return Array.from(out);
    },
    { source, w, h }
  );

const dimsOf = (png) => ({ w: png.readUInt32BE(16), h: png.readUInt32BE(20) });
// Mean gray level of 24 x 24 pixel blocks: compares structure rather than single antialiased pixels (the pixel grids of preview and export can differ by about 1%).
const blocks = (gray, w, h) => {
  const bw = Math.ceil(w / 24);
  const bh = Math.ceil(h / 24);
  const sum = new Float64Array(bw * bh);
  const cnt = new Float64Array(bw * bh);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = Math.floor(y / 24) * bw + Math.floor(x / 24);
      sum[k] += gray[y * w + x];
      cnt[k]++;
    }
  return Array.from(sum, (v, i) => v / cnt[i]);
};
// Centroid and standard deviation of the ink (normalised by image width and height): insensitive to isolated thin lines and antialiasing, changes clearly when squeezed or shifted.
const moments = (blockGray, w, h) => {
  const bw = Math.ceil(w / 24);
  const bh = Math.ceil(h / 24);
  let total = 0, mx = 0, my = 0;
  const ink = blockGray.map((v) => 255 - v);
  ink.forEach((v, i) => {
    total += v;
    mx += v * ((i % bw) + 0.5);
    my += v * (Math.floor(i / bw) + 0.5);
  });
  mx /= total;
  my /= total;
  let vx = 0, vy = 0;
  ink.forEach((v, i) => {
    vx += v * ((i % bw) + 0.5 - mx) ** 2;
    vy += v * (Math.floor(i / bw) + 0.5 - my) ** 2;
  });
  return [mx / bw, my / bh, Math.sqrt(vx / total) / bw, Math.sqrt(vy / total) / bh];
};

// Total variation distance of the ink distribution (0 = identical, 1 = disjoint): line width and antialiasing change the total ink but the distribution should agree.
const inkDistance = (a, b) => {
  const ink = (g) => g.map((v) => 255 - v);
  const x = ink(a);
  const y = ink(b);
  const sx = x.reduce((p, v) => p + v, 0) || 1;
  const sy = y.reduce((p, v) => p + v, 0) || 1;
  let d = 0;
  for (let i = 0; i < x.length; i++) d += Math.abs(x[i] / sx - y[i] / sy);
  return d / 2;
};

// Ink bounding box (normalised by image width and height): corresponds to the position of the outermost nodes and labels; squeezing, shifting or cropping all change it.
const extent = (gray, w, h) => {
  const px = new Float64Array(w);
  const py = new Float64Array(h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = 255 - gray[y * w + x];
      px[x] += v;
      py[y] += v;
    }
  const q = (m, p) => {
    const total = m.reduce((a, v) => a + v, 0);
    let c = 0;
    for (let i = 0; i < m.length; i++) if ((c += m[i]) >= total * p) return (i + 0.5) / m.length;
    return 1;
  };
  return [q(px, 0.01), q(py, 0.01), q(px, 0.99), q(py, 0.99)];
};

// check: "line" a rectangular tree must not be squeezed into a line; "round" an unscaled circular layout should have similar horizontal and vertical pixel spread (equal aspect).
const compare = async (tag, check = null) => {
  const png = await download("#exportPng");
  const { w, h } = dimsOf(png);
  const cw = Math.min(w, 600);
  const ch = Math.max(1, Math.round((cw * h) / w));
  const preview = await grayOf({ kind: "preview" }, cw, ch);
  const fromPng = await grayOf({ kind: "url", url: `data:image/png;base64,${png.toString("base64")}` }, cw, ch);
  const svg = (await download("#exportSvg")).toString("utf8");
  const fromSvg = await grayOf({ kind: "url", url: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` }, cw, ch);
  if (process.env.DUMP) {
    const fs = await import("node:fs");
    const pgm = (g) => Buffer.concat([Buffer.from(`P5 ${cw} ${ch} 255\n`), Buffer.from(g)]);
    const n = tag.replace(/[^a-z0-9]/gi, "_");
    fs.writeFileSync(`${process.env.DUMP}/${n}-preview.pgm`, pgm(preview));
    fs.writeFileSync(`${process.env.DUMP}/${n}-png.pgm`, pgm(fromPng));
    fs.writeFileSync(`${process.env.DUMP}/${n}-svg.pgm`, pgm(fromSvg));
  }
  assert.ok(preview.some((v) => v < 250), `${tag}: 预览为空`);
  const bp = moments(blocks(preview, cw, ch), cw, ch);
  if (check === "line") assert.ok(bp[2] > 0.03 && bp[3] > 0.03, `${tag}: 预览中的树被压成线（水平 / 垂直离散度 ${bp[2].toFixed(3)} / ${bp[3].toFixed(3)}）`);
  if (check === "round") {
    const ratio = (bp[2] * cw) / (bp[3] * ch);
    assert.ok(ratio > 0.75 && ratio < 1.33, `${tag}: 圆形树不等比例（像素离散度之比 ${ratio.toFixed(2)}）`);
    const png = moments(blocks(fromPng, cw, ch), cw, ch);
    const pr = (png[2] * cw) / (png[3] * ch);
    assert.ok(pr > 0.75 && pr < 1.33, `${tag}: 导出的圆形树不等比例（${pr.toFixed(2)}）`);
  }
  for (const [name, gray] of [["PNG", fromPng], ["SVG", fromSvg]]) {
    const b = moments(blocks(gray, cw, ch), cw, ch);
    b.forEach((v, i) => assert.ok(Math.abs(v - bp[i]) <= 0.03, `${tag} ${name} 墨迹质心与离散度[${i}] ${v.toFixed(3)} 与预览 ${bp[i].toFixed(3)} 不一致`));
    const eg = extent(gray, cw, ch);
    const ep = extent(preview, cw, ch);
    eg.forEach((v, i) => assert.ok(Math.abs(v - ep[i]) <= 0.05, `${tag} ${name} 墨迹外接框[${i}] ${v.toFixed(3)} 与预览 ${ep[i].toFixed(3)} 不一致`));
    const d = inkDistance(blocks(gray, cw, ch), blocks(preview, cw, ch));
    assert.ok(d < (name === "SVG" ? 0.2 : 0.15), `${tag} ${name} 与预览墨迹分布距离 ${d.toFixed(4)}`);
  }
};

const setPanelByUi = async (w, h, unit = "mm") => {
  if ((await page.getAttribute("#gh-figure", "aria-expanded")) !== "true") await page.click("#gh-figure");
  if (!(await page.isChecked("#panelOn"))) await page.locator("label:has(#panelOn)").click();
  await page.selectOption("#panelUnit", unit);
  await page.fill("#panelWidth", String(w));
  await page.locator("#panelWidth").dispatchEvent("change");
  await page.fill("#panelHeight", String(h));
  await page.locator("#panelHeight").dispatchEvent("change");
};
const clearPanelByUi = async () => {
  if ((await page.getAttribute("#gh-figure", "aria-expanded")) !== "true") await page.click("#gh-figure");
  if (await page.isChecked("#panelOn")) await page.locator("label:has(#panelOn)").click();
};
const wheel = async (deltaY, mods = []) => {
  const box = await page.locator("#labels").boundingBox();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.5);
  // mouse.wheel() does not wait for the page to handle the event: count the events the page has received.
  await page.evaluate(() => {
    if (window.__wheels === undefined) window.addEventListener("wheel", () => window.__wheels++, { capture: true, passive: true });
    window.__wheels = 0;
  });
  for (const m of mods) await page.keyboard.down(m);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, deltaY);
  await page.waitForFunction(() => window.__wheels >= 3);
  for (const m of mods) await page.keyboard.up(m);
  await page.waitForFunction(() => !window.taijitree.anim);
  await page.evaluate(() => window.taijitree.renderNow(true));
};

for (const layout of ["rectangular", "circular"]) {
  await page.evaluate((layout) => window.taijitree.setLayout(layout), layout);
  await clearPanelByUi();
  await page.evaluate(() => window.taijitree.fit());
  await compare(`${layout} 未固定`, layout === "rectangular" ? "line" : "round");
  for (const [w, h, unit] of [[50, 50, "mm"], [100, 30, "mm"], [30, 100, "mm"], [6, 4, "cm"]]) {
    await setPanelByUi(w, h, unit);
    await compare(`${layout} ${w}x${h}${unit}`, layout === "rectangular" ? "line" : "round");
    for (const [name, delta, mods] of [["滚轮放大", -120, []], ["滚轮缩小", 120, []], ["Ctrl 滚轮", -60, ["Control"]], ["Shift 滚轮", -120, ["Shift"]], ["Alt 滚轮", -120, ["Alt"]]]) {
      await page.evaluate(() => window.taijitree.fit());
      await wheel(delta, mods);
      await compare(`${layout} ${w}x${h}${unit} ${name}`, layout === "rectangular" && name !== "滚轮缩小" ? "line" : null);
    }
    await page.evaluate(() => window.taijitree.fit());
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.evaluate(() => window.taijitree.resize());
    await compare(`${layout} ${w}x${h}${unit} 窗口缩小`, layout === "rectangular" ? "line" : "round");
    await page.setViewportSize({ width: 1300, height: 900 });
    await page.evaluate(() => window.taijitree.resize());
  }
}

// All other layouts: with tip labels, tip points and node labels, unfixed, fixed at 50 x 50 mm and 100 x 30 mm with wheel zoom, still consistent with the preview.
await page.evaluate(() => {
  window.tt.style("tipLabels", { on: true });
  window.tt.style("tipPoints", { on: true });
  window.tt.style("nodeLabels", { on: true });
});
for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "ape", "inward_circular"]) {
  const known = await page.evaluate((l) => { window.taijitree.setLayout(l); return window.taijitree.layout === l; }, layout);
  assert.ok(known, `布局 ${layout} 不可用`);
  await clearPanelByUi();
  await page.evaluate(() => window.taijitree.fit());
  await compare(`${layout} 全图层 未固定`);
  for (const [w, h] of [[50, 50], [100, 30]]) {
    await setPanelByUi(w, h);
    await compare(`${layout} 全图层 ${w}x${h}mm`);
    await page.evaluate(() => window.taijitree.fit());
    await wheel(-120);
    await compare(`${layout} 全图层 ${w}x${h}mm 滚轮放大`);
  }
}

// After continuous wheel adjustment of the size in the number field, the export agrees with the final preview.
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await setPanelByUi(50, 50);
await page.locator("#panelWidth").focus();
for (let i = 0; i < 5; i++) {
  await page.mouse.wheel(0, -100);
  await page.locator("#panelWidth").dispatchEvent("change");
}
await compare("数值框滚轮调整宽度");

assert.deepEqual(errors, []);
await browser.close();
console.log("export-visual OK");
