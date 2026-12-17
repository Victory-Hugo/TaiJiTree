import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { addLayer, selectLayer } from "./gui.mjs";
import { installHelpers } from "./layerhelp.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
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
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), generate("random", 120, 7));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const types = () => page.evaluate(() => window.taijitree.layers.map((l) => l.type));
const rows = () => page.evaluate(() => [...document.querySelectorAll("#layerList li")].map((li) => li.dataset.id));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
const calls = (src) => [...src.matchAll(/\n\s+(add_\w+)\(/g)].map((m) => m[1]);

// Initial: tree + tip labels; the list runs top to bottom, opposite to the drawing order.
assert.deepEqual(await types(), ["tree", "tip_labels"]);
assert.deepEqual(await page.evaluate(() => window.taijitree.layers.map((l) => l.id)), (await rows()).reverse());

// Several independent layers of the same type can be added.
const p1 = await addLayer(page, "tip_points");
await page.fill("#tipPointsSize", "1");
await page.dispatchEvent("#tipPointsSize", "change");
const p2 = await addLayer(page, "tip_points");
await page.fill("#tipPointsSize", "3");
await page.dispatchEvent("#tipPointsSize", "change");
await page.selectOption("#tipPointsShape", "15");
assert.deepEqual(await types(), ["tree", "tip_labels", "tip_points", "tip_points"]);
let params = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "tip_points").map((l) => [l.params.size, l.params.shape]));
assert.deepEqual(params, [[1, 16], [3, 15]], "两个点图层参数互相独立");
await selectLayer(page, p1);
assert.equal(await page.inputValue("#tipPointsSize"), "1", "选中图层后面板显示该图层的参数");
assert.equal(await page.locator("#grp-tipLabels").isHidden(), true, "只显示所选图层类型的参数");

// Node layers: one node can have several highlights, each independent.
const node = await page.evaluate(() => {
  const t = window.taijitree.tree;
  for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] > 8 && t.tipCount[v] < 40) return v;
});
await page.evaluate((v) => window.taijitree.select(v), node);
await page.waitForSelector("#props:not([hidden])");
await page.click("#propsHighlight");
await page.click("#propsHighlight");
assert.equal((await types()).filter((t) => t === "highlight").length, 2, "同一节点添加两个高亮图层");
const h2 = await page.evaluate(() => window.taijitree.activeLayer);
await page.evaluate(() => {
  const el = document.getElementById("highlightMore-fill");
  el.value = "#ff0000";
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const fills = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "highlight").map((l) => l.params.fill));
assert.deepEqual(fills, ["steelblue", "#FF0000"], "侧栏只改动当前图层");

// Reordering: move up / down only changes the model order; non-highlight layers cannot be moved below the tree.
const order = () => page.evaluate(() => window.taijitree.layers.map((l) => l.id));
const before = await order();
const idx = before.indexOf(p1);
await page.evaluate((id) => window.taijitree.moveLayer(id, 1), p1);
const moved = await order();
assert.equal(moved.indexOf(p1), idx + 1);
await page.evaluate((id) => { for (let i = 0; i < 10; i++) window.taijitree.moveLayer(id, -1); }, p1);
const lowest = await order();
assert.equal(lowest.indexOf(p1), 1, "点图层最低只能在树图层之上");
await page.evaluate((id) => { for (let i = 0; i < 10; i++) window.taijitree.moveLayer(id, -1); }, h2);
assert.equal((await order()).indexOf(h2), 0, "高亮可以移到树图层之下");

// The R code follows the layer order strictly.
let src = await code();
assert.ok(src.includes("to_bottom = TRUE"), "树下方的高亮写作 to_bottom = TRUE");
const expected = await page.evaluate(() => {
  const L = window.taijitree.layers;
  const t = L.findIndex((l) => l.type === "tree");
  const fn = { highlight: "add_highlight", tip_points: "add_tip_points", tip_labels: "add_tip_labels" };
  return ["add_rectangular_tree", ...L.slice(0, t).reverse().map((l) => fn[l.type]), ...L.slice(t + 1).map((l) => fn[l.type])];
});
assert.deepEqual(calls(src), expected);

// Hidden: not drawn and no code generated, the layer remains in the list.
await page.click(`#layerList li[data-id="${p2}"] button[aria-pressed]`);
await frames();
assert.equal(await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).visible, p2), false);
assert.equal(calls(await code()).filter((c) => c === "add_tip_points").length, 1);
assert.equal(await page.locator(`#layerList li[data-id="${p2}"]`).count(), 1);
await page.click(`#layerList li[data-id="${p2}"] button[aria-pressed]`);
assert.equal(calls(await code()).filter((c) => c === "add_tip_points").length, 2);

// Delete
await page.click(`#layerList li[data-id="${h2}"] button[aria-label="${await page.evaluate(() => (document.documentElement.lang === "zh-CN" ? "删除图层" : "Delete layer"))}"]`);
assert.equal((await types()).filter((t) => t === "highlight").length, 1);
assert.equal(await page.locator('#layerList li[data-id="tree"] button[aria-label="删除图层"]').count(), 0, "树图层不可删除");

// Stacking across renderers: the order of highlight (WebGL) and tip labels (Canvas) decides occlusion; screen, SVG and PDF agree.
await page.evaluate((t) => window.taijitree.load(t), generate("random", 40, 3));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
  a.fit();
});
const setup = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  let v = -1;
  for (let u = t.n + 1; u < t.N; u++) if (t.tipCount[u] >= 8 && t.tipCount[u] <= 14) { v = u; break; }
  const h = a.addHighlight(v, { fill: "#FFCC00", fillRgba: [255, 204, 0, 255], alpha: 1, extend: t.maxX[t.root] });
  return { node: v, id: h.id };
});
const darkInHighlight = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    a.renderNow(true);
    const verts = window.tt.draws().find((d) => !d.lines).verts;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < verts.length; i += 2) {
      const px = (verts[i] - a.view.cx) * a.view.sx + a.view.w / 2;
      const py = a.view.screenY(verts[i + 1]);
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    const dpr = a.canvas.width / a.view.w;
    const { g } = window.tt.composite();
    // Count only the area beyond the right edge of the tree inside the highlight, where there are only tip labels.
    const tipX = (a.tree.maxX[a.tree.root] - a.view.cx) * a.view.sx + a.view.w / 2;
    const left = Math.max(x0, tipX * 0.55 + x0 * 0.45), right = Math.min(x1, a.view.w) - 2;
    const d = g.getImageData(Math.round(left * dpr), Math.round(y0 * dpr), Math.max(1, Math.round((right - left) * dpr)), Math.max(1, Math.round((y1 - y0) * dpr))).data;
    let dark = 0, fill = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
      if (Math.abs(d[i] - 255) < 8 && Math.abs(d[i + 1] - 204) < 8 && d[i + 2] < 8) fill++;
    }
    return { dark, fill, composed: a.composed, order: a.layers.map((l) => l.type) };
  });
const above = await darkInHighlight();
assert.deepEqual(above.order, ["tree", "tip_labels", "highlight"], "新图层位于最上层");
assert.equal(above.composed, true, "GL 图层在 Canvas 图层之上：图层交错，按顺序合成");
assert.ok(above.fill > 200 && above.dark === 0, `不透明高亮在标签之上，遮住标签 ${JSON.stringify(above)}`);
await page.evaluate((id) => window.taijitree.moveLayer(id, -1), setup.id);
const below = await darkInHighlight();
assert.deepEqual(below.order, ["tree", "highlight", "tip_labels"]);
assert.equal(below.composed, false, "GL 图层都在 Canvas 图层之下：直接叠放");
assert.ok(below.dark > 20, `高亮在标签之下，标签清晰可见 ${JSON.stringify(below)}`);

// Translucent: with the highlight above the labels the label and highlight colours blend.
await page.evaluate((id) => {
  const a = window.taijitree;
  a.setLayerParams(id, { alpha: 0.5 });
  a.moveLayer(id, 1);
}, setup.id);
const mixed = await page.evaluate(() => {
  const a = window.taijitree;
  a.renderNow(true);
  const { canvas: c, g } = window.tt.composite();
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let blend = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 2] < 60 && d[i] < 200) blend++;
  return blend;
});
assert.ok(mixed > 20, `半透明高亮与其下的标签混合（黄色叠在黑字上，蓝通道远低于单独的半透明黄 127）：${mixed}`);
await page.evaluate((id) => window.taijitree.setLayerParams(id, { alpha: 1 }), setup.id);

// SVG and PDF are written in the same order.
const dir = mkdtempSync(join(tmpdir(), "tt-layers-"));
const saved = async (button) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
};
const svgOrder = async () => {
  const svg = readFileSync(await saved("#exportSvg"), "utf8");
  const fill = svg.indexOf('fill="#ffcc00"');
  assert.ok(fill > 0 && svg.includes("<text"), "SVG 含高亮填充与文字");
  return { fill, firstText: svg.indexOf("<text"), lastText: svg.lastIndexOf("<text") };
};
const svgAbove = await svgOrder();
assert.ok(svgAbove.fill > svgAbove.lastText, "高亮在标签之上：SVG 中填充晚于全部文字");
await page.evaluate((id) => window.taijitree.moveLayer(id, -1), setup.id);
const svgBelow = await svgOrder();
assert.ok(svgBelow.fill < svgBelow.firstText, "高亮在标签之下：SVG 中填充早于全部文字");
const rasterDark = (file) => {
  const out = join(dir, "page.png");
  execFileSync("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-r72", "-sDEVICE=png16m", `-sOutputFile=${out}`, file]);
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) dark++;
    return dark;
  }, readFileSync(out).toString("base64"));
};
const pdfBelow = await rasterDark(await saved("#exportPdf"));
await page.evaluate((id) => window.taijitree.moveLayer(id, 1), setup.id);
const pdfAbove = await rasterDark(await saved("#exportPdf"));
assert.ok(pdfBelow > pdfAbove + 30, `PDF：高亮在标签之上时遮住标签（深色像素 ${pdfBelow} → ${pdfAbove}）`);
await page.evaluate((id) => window.taijitree.removeLayer(id), setup.id);

// The config round trip keeps layer id, order and visibility.
const ids = await order();
const round = await page.evaluate(() => {
  const a = window.taijitree;
  const cfg = JSON.parse(JSON.stringify(a.exportConfig()));
  a.importConfig(cfg);
  return { ids: a.layers.map((l) => l.id), version: cfg.version, cfgIds: cfg.layers.map((l) => l.id) };
});
assert.equal(round.version, 5);
assert.deepEqual(round.cfgIds, ids);
assert.deepEqual(round.ids, ids);
assert.deepEqual(errors, []);
console.log("e2e-layers ok");
await browser.close();
