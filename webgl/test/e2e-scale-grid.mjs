import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { addLayer, selectLayer } from "./gui.mjs";
import { installHelpers } from "./layerhelp.mjs";
import { extendedBreaks } from "../src/ticks.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const dir = mkdtempSync(join(tmpdir(), "tt-grid-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
const newick = generate("random", 150, 7);
await page.evaluate((t) => window.taijitree.load(t), newick);
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});
const frames = async () => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // The old frame fades out on layout and collapse switches; compare pixels after the animation ends.
  await page.waitForFunction(() => !window.taijitree.ghostImage || !(window.taijitree.ghostAlpha > 0), null, { timeout: 5000 });
};
const app = (fn, arg) => page.evaluate(fn, arg);
const POLAR = ["circular", "fan", "radial", "inward_circular"];
const LAYOUTS = ["rectangular", "slanted", "dendrogram", ...POLAR];

// ---- Add: below the tree, settings area appears, default settings ----
const gridId = await addLayer(page, "scale_grid");
assert.deepEqual(await app(() => window.taijitree.layers.map((l) => l.type)), ["scale_grid", "tree", "tip_labels"], "参考网格默认位于树和注释之下");
assert.equal(await page.locator("#grp-scaleGrid").isVisible(), true);
assert.equal(await page.locator("#layerAdd optgroup[label='坐标参考网格']").count(), 1, "添加菜单中有“坐标参考网格”分类");
const defaults = await app(() => window.taijitree.layers[0].params);
assert.deepEqual([defaults.position, defaults.labels, defaults.extent, defaults.color, defaults.linewidth, defaults.linetype, defaults.alpha], [null, true, "tree", "#CCCCCC", 0.5, "dashed", 0.8]);

// ---- Screen pixels: the grid appears only on the expected geometry and does not cover the tree ----
// vals: distance values; returns the number of pixels differing from the "grid hidden" frame that deviate from the expected geometry, and the number covering tree pixels.
const measure = (arg) =>
  page.evaluate(({ id, vals, layout }) => {
    const a = window.taijitree;
    const v = a.view;
    const ratio = a.canvas.width / v.w;
    const grab = () => {
      a.renderNow(true);
      const { canvas, g } = window.tt.composite();
      return g.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    a.setLayerVisible(id, false);
    const T = grab();
    a.setLayerVisible(id, true);
    const G = grab();
    const W = a.canvas.width;
    const X = (wx) => ((wx - v.cx) * v.sx + v.w / 2) * ratio;
    const Y = (wy) => v.screenY(wy) * ratio;
    const depth = a.tree.maxX[a.tree.root];
    const polar = ["circular", "fan", "radial", "inward_circular"].includes(layout);
    const rin = layout === "inward_circular" ? 1.25 * depth : 0;
    const cx = X(0);
    const cy = Y(0);
    const radii = vals.map((d) => (rin ? rin - d : d) * v.sx * ratio).filter((r) => r > 0);
    const open = layout === "fan" && a.layers.find((l) => l.id === id).params.extent !== "panel" ? (a.openAngle * Math.PI) / 180 : 0;
    const dist = (px, py) => {
      if (layout === "dendrogram") return Math.min(...vals.map((d) => Math.abs(py - Y(d))));
      if (!polar) return Math.min(...vals.map((d) => Math.abs(px - X(d))));
      const r = Math.hypot(px - cx, py - cy);
      return Math.min(...radii.map((q) => Math.abs(r - q)));
    };
    let diff = 0;
    let bad = 0;
    let covered = 0;
    let inGap = 0;
    const reach = (a.layers.find((l) => l.id === id).params.linewidth * 2.845 / 2 + 1.5) * ratio;
    for (let i = 0; i < G.length; i += 4) {
      const dr = Math.abs(G[i] - T[i]) + Math.abs(G[i + 1] - T[i + 1]) + Math.abs(G[i + 2] - T[i + 2]);
      const luma = 0.299 * T[i] + 0.587 * T[i + 1] + 0.114 * T[i + 2];
      const p = i / 4;
      const px = p % W;
      const py = (p - px) / W;
      // A dark tree pixel is covered when it changes where the grid is drawn; elsewhere a change is not the grid's.
      if (dr > 30 && luma < 60 && dist(px, py) <= reach) covered++;
      // With the grid on, the whole frame is composited through the overlay and the 8-bit double rounding of translucent
      // text strokes makes gray antialiased pixels differ by about 10 gray levels; the grid is coloured and unaffected.
      if (dr <= 36) continue;
      diff++;
      if (dist(px, py) > reach) bad++;
      if (open > 0) {
        const th = ((Math.atan2(-(py - cy), px - cx) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (th < open / 2 - 0.02 || th > 2 * Math.PI - open / 2 + 0.02) inGap++;
      }
    }
    return { diff, bad, covered, inGap };
  }, arg);

const style = (patch) => app(({ id, patch }) => window.taijitree.setLayerParams(id, patch), { id: gridId, patch });
const depthNow = () => app(() => window.taijitree.tree.maxX[window.taijitree.tree.root]);
const lineStyle = { labels: false, linetype: "solid", linewidth: 1.2, alpha: 1, color: "#FF0000", colorRgba: [255, 0, 0, 255] };

async function expectGrid(layout, vals, what) {
  const r = await measure({ id: gridId, vals, layout });
  assert.ok(r.diff > 30, `${layout} ${what}: 网格应可见（差异像素 ${r.diff}）`);
  assert.equal(r.bad, 0, `${layout} ${what}: 网格像素偏离期望几何`);
  assert.equal(r.covered, 0, `${layout} ${what}: 网格不得覆盖树`);
  assert.equal(r.inGap, 0, `${layout} ${what}: fan 的网格不得出现在开口处`);
}

for (const layout of LAYOUTS) {
  await app((l) => window.taijitree.setLayout(l), layout);
  const depth = await depthNow();
  const manual = [0.25, 0.5, 0.8].map((f) => depth * f);
  await style({ ...lineStyle, position: manual });
  await frames();
  await expectGrid(layout, manual, "手动刻度");
  // Zoom and pan
  await app(() => {
    const a = window.taijitree;
    a.view.zoomAt(a.view.w * 0.4, a.view.h * 0.6, 1.8, 1.8);
    a.view.pan(35, -20);
    a.renderNow(true);
  });
  await expectGrid(layout, manual, "缩放平移后");
  await app(() => {
    const a = window.taijitree;
    a.scene.fit(a.view, a.extraOuter);
    a.renderNow(true);
  });
  // After collapsing a branch the grid still corresponds to the same scale
  const cv = await app(() => {
    const a = window.taijitree;
    const t = a.tree;
    for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] >= 6 && t.tipCount[v] <= 14) return v;
    return -1;
  });
  // The grid lies below the tree: a light fixed fill keeps the wedge from counting as a dark tree pixel.
  await app((v) => window.taijitree.setWedgeStyle({ fill: "#D9D9D9" }));
  await app((v) => window.taijitree.toggleCollapse(v), cv);
  await frames();
  await expectGrid(layout, manual, "折叠后");
  await app((v) => window.taijitree.toggleCollapse(v), cv);
  await frames();
  // Automatic ticks
  await style({ position: null });
  const auto = extendedBreaks(0, depth, 5).filter((b) => b >= 0 && b <= depth);
  await frames();
  await expectGrid(layout, auto, "自动刻度");
}

// ---- Switching branch length data: ticks are regenerated ----
for (const layout of ["rectangular", "circular", "inward_circular"]) {
  await app((l) => window.taijitree.setLayout(l), layout);
  await style({ position: null });
  for (const [mode, value] of [["none", null], ["fixed", 7], ["tree", null]]) {
    await app(([m, x]) => window.taijitree.setBranchMode(m, x), [mode, value]);
    await frames();
    const depth = await depthNow();
    if (mode === "none") assert.ok(Number.isInteger(depth) && depth > 1, "cladogram 的深度为边数");
    if (mode === "fixed") assert.equal(depth % 7, 0);
    const vals = extendedBreaks(0, depth, 5).filter((b) => b >= 0 && b <= depth);
    await expectGrid(layout, vals, `分支长度 ${mode}`);
  }
}

// ---- Hide, delete, layer order ----
await app(() => window.taijitree.setLayout("rectangular"));
await style({ position: [1, 2] });
await app((id) => window.taijitree.setLayerVisible(id, false), gridId);
await frames();
assert.equal(/add_scale_grid/.test(await page.textContent("#codeText")), false, "隐藏的网格不写入 R 代码");
await app((id) => window.taijitree.setLayerVisible(id, true), gridId);

// ---- GUI settings -> layer parameters -> R code ----
await selectLayer(page, gridId);
const set = async (id, value, event = "change") => {
  await page.fill(id, value);
  await page.dispatchEvent(id, event);
};
const params = () => app(() => window.taijitree.layers.find((l) => l.type === "scale_grid").params);
const codeLine = async () => {
  await frames();
  return ((await page.textContent("#codeText")).match(/add_scale_grid\([^\n]*?\)(?= \|>|\n|$)/) ?? [])[0];
};
await set("#scaleGrid-position", "3, 1.5 ,1.5; 0.5");
assert.deepEqual((await params()).position, [0.5, 1.5, 3], "手动刻度：排序去重");
await set("#scaleGrid-position", "a, b");
assert.deepEqual((await params()).position, [0.5, 1.5, 3], "无效输入被拒绝");
assert.equal(await page.inputValue("#scaleGrid-position"), "0.5, 1.5, 3");
await set("#scaleGrid-interval", "2");
assert.equal((await params()).interval, 2, "自动分段刻度");
assert.match(await codeLine(), /position = c\(0\.5, 1\.5, 3\), interval = 2[,)]/);
await set("#scaleGrid-interval", "0");
assert.equal((await params()).interval, 2, "非正间隔被拒绝");
await set("#scaleGrid-interval", "");
assert.equal((await params()).interval, null, "留空关闭自动分段");
await page.setChecked("#scaleGrid-labels", true);
await page.selectOption("#scaleGrid-extent", "panel");
await set("#scaleGrid-linewidth", "1");
await page.selectOption("#scaleGrid-linetype", "dotted");
await set("#scaleGrid-alpha", "0.4");
await page.fill("#scaleGrid-color", "#336699");
await page.dispatchEvent("#scaleGrid-color", "input");
await page.selectOption("#scaleGrid-labelPosition", "top");
await set("#scaleGrid-fontsize", "8");
await page.fill("#scaleGrid-labelColor", "#112233");
await page.dispatchEvent("#scaleGrid-labelColor", "input");
const p = await params();
assert.deepEqual([p.extent, p.linewidth, p.linetype, p.alpha, p.color, p.colorRgba, p.labelPosition, p.fontsize, p.labelColor], ["panel", 1, "dotted", 0.4, "#336699", [51, 102, 153, 255], "top", 8, "#112233"]);
const line = await codeLine();
assert.equal(line, 'add_scale_grid(position = c(0.5, 1.5, 3), extent = "panel", color = "#336699", linewidth = 1, linetype = "dotted", alpha = 0.4, label_position = "top", fontsize = 8, label_color = "#112233")');
assert.equal(await page.$eval("#scaleGrid-labelPosition option[value=\'left\']", (o) => o.disabled), true, "矩形布局不支持左侧标签");
assert.equal(await page.$eval("#scaleGrid-labelPosition option[value=\'bottom\']", (o) => o.disabled), false);

// Switching layouts: label position options update; an unsupported direction falls back to the default and the code does not write it
await app(() => window.taijitree.setLayout("dendrogram"));
await frames();
assert.equal(await page.$eval("#scaleGrid-labelPosition option[value=\'left\']", (o) => o.disabled), false);
assert.equal(await page.$eval("#scaleGrid-labelPosition option[value=\'top\']", (o) => o.disabled), true);
assert.doesNotMatch(await codeLine(), /label_position/);
await app(() => window.taijitree.setLayout("fan"));
await frames();
assert.match(await codeLine(), /label_position = "top"/, "fan 的默认方向为 right，top 须写出");
await page.selectOption("#scaleGrid-labelPosition", "");
assert.equal((await params()).labelPosition, null);
await page.setChecked("#scaleGrid-labels", false);
assert.equal((await params()).labels, false);
assert.match(await codeLine(), /labels = FALSE/);
assert.equal(await page.locator("#scaleGrid-fontsize").isVisible(), false, "关闭标签后标签设置隐藏");
await page.setChecked("#scaleGrid-labels", true);

// Unrooted layouts: a hint, nothing drawn, the code gives a note
await app(() => window.taijitree.setLayout("ape"));
await frames();
assert.equal(await page.locator("#grp-scaleGrid .hint").first().isVisible(), true, "ape 布局显示不支持提示");
assert.equal(/add_scale_grid/.test(await page.textContent("#codeText")), false, "ape 布局不写入网格代码");
await app(() => window.taijitree.setLayout("rectangular"));
await frames();

// Grid moved above the tree: the R code writes to_bottom = FALSE
await app((id) => window.taijitree.moveLayer(id, 1), gridId);
assert.deepEqual(await app(() => window.taijitree.layers.map((l) => l.type)), ["tree", "scale_grid", "tip_labels"]);
assert.match(await codeLine(), /to_bottom = FALSE\)$/);
await app((id) => window.taijitree.moveLayer(id, -1), gridId);
assert.doesNotMatch(await codeLine(), /to_bottom/);

// ---- Studio code -> R: parameters reproduced one by one, geometry agrees with Studio ----
const generated = await page.textContent("#codeText");
const treeFile = join(dir, "tree.nwk");
writeFileSync(treeFile, newick);
const rScript = join(dir, "code.R");
const evalCode = generated.replace(/^library\(taijitree\)/m, `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))`).replace(/tree <- ape::read\.tree\(.*\)/, `tree <- ape::read.tree("${treeFile}")`);
writeFileSync(rScript, `${evalCode.replace(/\ntaijitree\(/, "\nx <- taijitree(")}
grid <- x$layers[[1]]
stopifnot(identical(grid$type, "scale_grid"))
p <- grid$params
cat(jsonlite::toJSON(list(position = p$position, extent = p$extent, color = p$color, linewidth = p$linewidth, linetype = p$linetype,
  alpha = p$alpha, label_position = p$label_position, fontsize = p$fontsize, label_color = p$label_color, labels = p$labels, to_bottom = p$to_bottom),
  auto_unbox = TRUE, null = "null"))
`);
const fromR = JSON.parse(execFileSync("Rscript", [rScript], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n").at(-1));
const studio = await params();
assert.deepEqual(fromR.position, studio.position);
assert.equal(fromR.extent, studio.extent);
assert.equal(fromR.color.toUpperCase(), studio.color);
assert.equal(fromR.linewidth, studio.linewidth);
assert.equal(fromR.linetype, studio.linetype);
assert.equal(fromR.alpha, studio.alpha);
assert.equal(fromR.label_position ?? null, studio.labelPosition);
assert.equal(fromR.fontsize, studio.fontsize);
assert.equal(fromR.label_color.toUpperCase(), studio.labelColor);
assert.equal(fromR.labels, studio.labels);
assert.equal(fromR.to_bottom, true);

// ---- Export: SVG / PDF contain the grid, below the tree ----
await style({ position: [1, 2, 3], extent: "tree", linetype: "solid", linewidth: 1, alpha: 1, labelPosition: null, labels: true, color: "#336699", colorRgba: [51, 102, 153, 255] });
await app(() => window.taijitree.setLayout("circular"));
await frames();
const save = async (id) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
};
const svg = readFileSync(await save("#exportSvg"), "utf8");
const gridAt = svg.indexOf('stroke="#336699"');
const treeAt = svg.indexOf('stroke="#000000"');
assert.ok(gridAt > 0, "SVG 含网格线");
assert.ok(treeAt < 0 || gridAt < treeAt, "SVG 中网格先于树绘制");
assert.ok(/<text [^>]*>3<\/text>/.test(svg) || svg.includes(">3<"), "SVG 含刻度标签");
const pdf = await save("#exportPdf");
assert.ok(readFileSync(pdf).length > 1000);
const pngFile = await save("#exportPng");
const bluish = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 51) < 12 && Math.abs(d[i + 1] - 102) < 12 && Math.abs(d[i + 2] - 153) < 12) n++;
  return n;
}, readFileSync(pngFile).toString("base64"));
assert.ok(bluish > 200, `PNG 含网格线颜色（${bluish} 像素）`);
const [codeDl] = await Promise.all([page.waitForEvent("download"), page.click("#codeDownload")]);
const rcode = readFileSync(await codeDl.path(), "utf8");
assert.match(rcode, /add_scale_grid\(position = c\(1, 2, 3\), color = "#336699", linewidth = 1, linetype = "solid", alpha = 1, fontsize = 8, label_color = "#112233"\)/);

// ---- Polar vjust: offset along the angular direction, mirrored when flipped ----
for (const layout of ["rectangular", "dendrogram", "circular", "fan", "radial", "inward_circular", "ape"]) {
  await app((l) => window.taijitree.setLayout(l), layout);
  await app((id) => window.taijitree.setLayerVisible(id, false), gridId);
  const r = await page.evaluate(async (layout) => {
    const a = window.taijitree;
    const tips = a.layers.find((l) => l.type === "tip_labels");
    a.setLayerParams(tips.id, { fontsize: 7, vjust: 0.5 });
    const rec = [];
    const orig = CanvasRenderingContext2D.prototype.fillText;
    const tipLabel = a.scene.tipLabel;
    let current = -1;
    a.scene.tipLabel = (t, ...rest) => ((current = t), tipLabel(t, ...rest));
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      const m = this.getTransform();
      rec.push({ text, tip: current, phi: a.scene.coords?.phi?.[current], ax: m.e, ay: m.f, px: m.a * x + m.c * y + m.e, py: m.b * x + m.d * y + m.f, size: parseFloat(this.font), fy: [m.c, m.d] });
      return orig.call(this, text, x, y);
    };
    const at = (vj) => {
      rec.length = 0;
      a.setLayerParams(tips.id, { vjust: vj });
      a.renderNow(true);
      return rec.filter((r) => /^t\d+$/.test(r.text)).map((r) => ({ ...r }));
    };
    const v0 = at(0);
    const v1 = at(1);
    CanvasRenderingContext2D.prototype.fillText = orig;
    a.scene.tipLabel = tipLabel;
    const v = a.view;
    const ratio = a.overlay.width / v.w;
    const cx = ((0 - v.cx) * v.sx + v.w / 2) * ratio;
    const cy = v.screenY(0) * ratio;
    return { v0, v1, cx, cy, ratio, iso: a.scene.iso };
  }, layout);
  assert.ok(r.v0.length > 20 && r.v0.length === r.v1.length, `${layout}: 有标签`);
  const bad = [];
  r.v0.forEach((p0, i) => {
    const p1 = r.v1[i];
    const sx = p1.px - p0.px;
    const sy = p1.py - p0.py;
    const k = p0.size * r.ratio;
    if (!r.iso) {
      // Rectangular layouts: +y in the text frame; with dendrogram rotated by 90 degrees it runs along -x on screen; rectangular runs down the screen
      const ok = layout === "rectangular" ? Math.abs(sx) < 1e-6 && Math.abs(sy - k) < 1e-6 * k + 1e-3 : Math.abs(Math.hypot(sx, sy) - k) < 1e-3 * k + 1e-3;
      if (!ok) bad.push([p0.text, sx, sy]);
      return;
    }
    // Polar: the vjust 0 -> 1 displacement runs along the clockwise tangent of that tip axis (screen y down: (-sin phi, cos phi))
    const tx = -Math.sin(p0.phi);
    const ty = Math.cos(p0.phi);
    const along = (sx * tx + sy * ty) / k;
    if (Math.abs(along - 1) > 0.02) bad.push([p0.text, along]);
  });
  assert.equal(bad.length, 0, `${layout}: vjust 位移应沿同一角向 ${JSON.stringify(bad.slice(0, 3))}`);
}

assert.deepEqual(errors, [], "页面无错误");
await browser.close();
console.log("e2e-scale-grid ok");
