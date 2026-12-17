// Branch gradient e2e: in 8 layouts, the colours of the WebGL picture, the current-view SVG and the PDF at sample points inside each branch
// agree with R's 49-segment gradient formula (gradientStepColor, checked against R by colormap.test.mjs); with the gradient off the child's solid colour is used.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { GRADIENT_STEPS, gradientStepColor, rampColors, paletteColors, DEFAULT_CONTINUOUS } from "../src/colormap.js";
import { LAYOUTS } from "../src/scene.js";
import { openGroups, mapColor, openTreeFile } from "./gui.mjs";
import { generate, rng } from "../tools/trees.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// Balanced tree of 16 tips: branches are long enough to sample inside every segment; random values, about 1/9 missing.
const newick = generate("balanced", 16, 7);
const N = 31;
const dir = mkdtempSync(join(tmpdir(), "tt-gradient-"));
const csv = join(dir, "val.csv");
const r = rng(11);
writeFileSync(csv, ["node,val", ...Array.from({ length: N }, (_, i) => `${i + 1},${i % 9 === 4 ? "NA" : (r() * 10 - 2).toFixed(3)}`)].join("\n"));

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await openGroups(page, "legend", "branches");
await openTreeFile(page, { name: "g.nwk", mimeType: "text/plain", buffer: Buffer.from(newick) });
await page.waitForFunction(() => window.taijitree.source.name === "g.nwk");
await page.setInputFiles("#dvImportFile", csv);
await page.waitForFunction(() => window.taijitree.extraData.has("t1"));
await mapColor(page, "branch", "t1", "val");
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await frames();
assert.equal(await page.isVisible("#branchGradientRow"), true, "数值字段显示沿枝渐变开关");
assert.equal(await page.isChecked("#branchGradient"), true, "默认开启（R continuous = TRUE）");
await page.evaluate(() => {
  const a = window.taijitree;
  window.tt.style("tipLabels", { on: false });
  a.setLegend({ position: "none" });
  a.applyLineWidth(1.5);
});

const save = async (id) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  return file;
};

// For branches longer than 90 px on screen in the viewport take the centres of five segments (4th to 44th).
const samplesOf = async () => {
  const s = await page.evaluate(() => {
    const a = window.taijitree;
    a.renderNow(true);
    const { view, scene } = a;
    const { seg, ids, swap, count } = scene.geom;
    const X = (x) => (x - view.cx) * view.sx + view.w / 2;
    const Y = (y) => view.screenY(y);
    const out = [];
    for (let i = 0; i < count; i++) {
      if (!(ids[i * 2] & (1 << 30))) continue;
      const o = i * 4;
      const ax = X(swap ? seg[o + 1] : seg[o]);
      const ay = Y(swap ? seg[o] : seg[o + 1]);
      const bx = X(swap ? seg[o + 3] : seg[o + 2]);
      const by = Y(swap ? seg[o + 2] : seg[o + 3]);
      const inside = (x, y) => x >= 2 && y >= 2 && x <= view.w - 2 && y <= view.h - 2;
      if (Math.hypot(bx - ax, by - ay) > 90 && inside(ax, ay) && inside(bx, by)) out.push([ids[i * 2] & ((1 << 30) - 1), ax, ay, bx, by]);
    }
    const g = a.branchColor.gradient;
    return { out, values: g ? Array.from(g.values) : null, rgba: Array.from(a.branchColor.rgba), w: view.w, h: view.h };
  });
  return s;
};

const pixelsOf = (pngs, points) =>
  page.evaluate(
    async ([list, points]) => {
      const a = window.taijitree;
      const sources = [a.snapshot(1)];
      for (const b64 of list) {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0);
        sources.push(c);
      }
      return sources.map((c) => {
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        return points.map(([x, y]) => {
          const i = (Math.floor(y) * c.width + Math.floor(x)) * 4;
          return [d[i], d[i + 1], d[i + 2]];
        });
      });
    },
    [pngs, points]
  );

const ramp = rampColors(paletteColors(null, DEFAULT_CONTINUOUS), 256);
// Pixel at the centre of segment k; the segment number is re-determined from the pixel centre's position on the branch. A pixel covers +/- 0.5 px and exported sub-segments overlap by 0.3 px,
// so pixels within 0.85 px of a segment boundary blend the colours of adjacent segments in vector rasterisation and are excluded from the comparison.
const pixelOn = (ax, ay, bx, by, k) => {
  const s = (k + 0.5) / GRADIENT_STEPS;
  const cx = Math.floor(ax + (bx - ax) * s) + 0.5;
  const cy = Math.floor(ay + (by - ay) * s) + 0.5;
  const len = Math.hypot(bx - ax, by - ay);
  const t = (((cx - ax) * (bx - ax) + (cy - ay) * (by - ay)) / (len * len)) * GRADIENT_STEPS;
  const step = Math.floor(t);
  if (Math.min(t - step, step + 1 - t) * (len / GRADIENT_STEPS) < 0.85 || step < 0 || step >= GRADIENT_STEPS) return null;
  return { xy: [cx, cy], k: step };
};
const near = (a, b, tol) => Math.max(...[0, 1, 2].map((k) => Math.abs(a[k] - b[k]))) <= tol;
const STEPS = [4, 14, 24, 34, 44];
const report = [];
for (const layout of LAYOUTS) {
  await page.evaluate((l) => {
    window.taijitree.setLayout(l);
    window.taijitree.fit();
  }, layout);
  await frames();
  const { out, values, w, h } = await samplesOf();
  assert.ok(values, `${layout}: 渐变数据`);
  const g = { values, ramp, na: [127, 127, 127, 255] };
  const points = [];
  const want = [];
  for (const [v, ax, ay, bx, by] of out) {
    for (const k of STEPS) {
      const p = pixelOn(ax, ay, bx, by, k);
      if (!p) continue;
      points.push(p.xy);
      want.push(gradientStepColor(g, v, p.k));
    }
  }
  assert.ok(out.length >= 4 && points.length >= 10, `${layout}: 长枝过少 ${out.length}`);
  const svg = await save("#exportSvg");
  const pdf = await save("#exportPdf");
  const svgPng = join(dir, `${layout}.png`);
  const pdfPng = join(dir, `${layout}-pdf`);
  run("rsvg-convert", [svg, "-o", svgPng]);
  run("pdftoppm", ["-png", "-singlefile", "-r", "96", pdf, pdfPng]);
  const b64 = (f) => readFileSync(f).toString("base64");
  const [gl, sv, pd] = await pixelsOf([b64(svgPng), b64(`${pdfPng}.png`)], points);
  const rate = (got, tol) => got.filter((c, i) => near(c, want[i], tol)).length / got.length;
  const r = { gl: rate(gl, 3), svg: rate(sv, 6), pdf: rate(pd, 6) };
  const varied = out.filter(([v]) => !near(gradientStepColor(g, v, 4), gradientStepColor(g, v, 44), 6)).length;
  report.push(`${layout}: 枝 ${out.length}（两端颜色不同 ${varied}），采样 ${points.length}，WebGL ${r.gl.toFixed(3)} SVG ${r.svg.toFixed(3)} PDF ${r.pdf.toFixed(3)}`);
  assert.ok(varied >= 3, `${layout}: 渐变应使枝两端颜色不同`);
  for (const [k, v] of Object.entries(r)) assert.ok(v >= 0.97, `${layout} ${k} 渐变颜色一致率 ${v}`);
}

// Collapse a clade containing the maximum: as in R the colour scale range counts only visible nodes, and the picture still follows the gradient formula.
const collapsed = await page.evaluate(() => {
  const a = window.taijitree;
  a.setLayout("rectangular");
  a.fit();
  const num = a.metaOf("t1").columns.get("val").num;
  let top = 0;
  for (let v = 0; v < a.tree.N; v++) if (num[v] > num[top]) top = v;
  const clade = a.tree.parent[top];
  const before = a.legends[0].hi;
  a.toggleCollapse(clade);
  const inherited = a.legends[0].hi;
  a.setWedgeColors(clade, { fill: "#FF0000" });
  const fixed = a.legends[0].hi;
  a.setWedgeColors(clade, { fill: null });
  return { before, after: inherited, inherited, fixed, restored: a.legends[0].hi, max: num[top], hidden: a.lay.hidden[top] };
});
assert.equal(collapsed.hidden, 1);
assert.equal(collapsed.before, collapsed.max);
assert.equal(collapsed.inherited, collapsed.max, `继承 tip 颜色的折叠支系，其 tip 参与色标 ${JSON.stringify(collapsed)}`);
assert.ok(collapsed.fixed < collapsed.max, `折叠支系改用固定颜色后色标上限应排除隐藏节点 ${JSON.stringify(collapsed)}`);
assert.equal(collapsed.restored, collapsed.max, "恢复自动继承后色标恢复");
{
  await frames();
  const { out, values } = await samplesOf();
  const g = { values, ramp, na: [127, 127, 127, 255] };
  const points = [];
  const want = [];
  for (const [v, ax, ay, bx, by] of out) {
    for (const k of STEPS) {
      const p = pixelOn(ax, ay, bx, by, k);
      if (!p) continue;
      points.push(p.xy);
      want.push(gradientStepColor(g, v, p.k));
    }
  }
  const [gl] = await pixelsOf([], points);
  const ok = gl.filter((c, i) => near(c, want[i], 3)).length / gl.length;
  report.push(`折叠后：采样 ${points.length}，WebGL ${ok.toFixed(3)}，色标上限 ${collapsed.before.toFixed(3)} → ${collapsed.after.toFixed(3)}`);
  assert.ok(points.length >= 20 && ok >= 0.97, `折叠后渐变颜色一致率 ${ok}`);
  await page.evaluate(() => window.taijitree.expandAll());
}

// Gradient off: branches take the mapped colour of the child; the R code writes continuous = FALSE.
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.uncheck("#branchGradient");
await frames();
assert.match(await page.textContent("#codeText"), /continuous = FALSE\)/);
const { out, rgba } = await samplesOf();
const points = [];
const want = [];
for (const [v, ax, ay, bx, by] of out) {
  for (const k of STEPS) {
    const p = pixelOn(ax, ay, bx, by, k);
    if (!p) continue;
    points.push(p.xy);
    want.push(rgba.slice(v * 4, v * 4 + 3));
  }
}
const [solid] = await pixelsOf([], points);
const ok = solid.filter((c, i) => near(c, want[i], 3)).length / solid.length;
report.push(`关闭渐变：子节点纯色一致率 ${ok.toFixed(3)}`);
assert.ok(ok >= 0.97, `关闭渐变后应为子节点纯色 ${ok}`);
await page.check("#branchGradient");
await frames();
assert.doesNotMatch(await page.textContent("#codeText"), /continuous = FALSE/);

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log(report.join("\n"));
console.log("e2e-gradient ok");
