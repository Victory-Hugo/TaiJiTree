// Area shares of the colours of a collapsed clade, measured on the rendered pixels: 50:50, 70:30 and three colours,
// in every layout and wedge shape, with the picture after zoom and an explicit fixed colour.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);

const tips = Array.from({ length: 10 }, (_, i) => `t${i}:1`).join(",");
const newick = `((${tips}):1,(u0:1,u1:1):1);`;
await openTreeFile(page, { name: "w.nwk", mimeType: "text/plain", buffer: Buffer.from(newick) });
await page.waitForFunction(() => window.taijitree.source.name === "w.nwk");
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of [...a.layers]) if (l.type !== "tree") a.removeLayer(l.id);
  a.applyTheme({ bgcolor: "#FFFFFF", fgcolor: "#000000" });
});

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const GREEN = [0, 160, 0];
const CASES = [
  { name: "50:50", counts: [5, 5, 0] },
  { name: "70:30", counts: [7, 3, 0] },
  { name: "20:30:50", counts: [2, 3, 5] },
];

async function measure(counts, layout, shape) {
  return page.evaluate(async ({ counts, layout, shape, colors }) => {
    const a = window.taijitree;
    const t = a.tree;
    a.setLayout(layout);
    a.setWedgeMode(shape);
    const clade = [...Array(t.N - t.n).keys()].map((i) => t.n + i).find((v) => v !== t.root && t.tipCount[v] === 10);
    if (!a.collapsed[clade]) a.toggleCollapse(clade);
    const rgba = new Uint8Array(t.N * 4);
    for (let v = 0; v < t.N; v++) rgba.set([0, 0, 0, 255], v * 4);
    const seq = counts.flatMap((n, k) => Array(n).fill(colors[k]));
    for (let i = 0; i < 10; i++) rgba.set([...seq[i], 255], (t.tipLo[clade] + i) * 4);
    a.setBranchColor({ rgba });
    a.fit();
    a.view.sx *= 0.8;
    a.view.sy *= 0.8;
    const f = () => new Promise((r) => requestAnimationFrame(r));
    await f();
    while (a.ticking) await f();
    a.renderNow(true);
    const c = a.canvas;
    const g = document.createElement("canvas");
    g.width = c.width;
    g.height = c.height;
    const ctx = g.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, g.width, g.height);
    ctx.drawImage(c, 0, 0);
    const px = ctx.getImageData(0, 0, g.width, g.height).data;
    const blend = (col) => col.map((x) => 0.8 * x + 0.2 * 255);
    const want = colors.map(blend);
    const hits = want.map(() => 0);
    for (let i = 0; i < px.length; i += 4) {
      for (let k = 0; k < want.length; k++) {
        if (Math.abs(px[i] - want[k][0]) < 14 && Math.abs(px[i + 1] - want[k][1]) < 14 && Math.abs(px[i + 2] - want[k][2]) < 14) hits[k]++;
      }
    }
    return hits;
  }, { counts, layout, shape, colors: [RED, BLUE, GREEN] });
}

let checked = 0;
for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial"]) {
  for (const shape of layout === "rectangular" ? ["max", "min", "mixed"] : ["max"]) {
    for (const { name, counts } of CASES) {
      const hits = await measure(counts, layout, shape);
      const total = hits.reduce((s, x) => s + x, 0);
      assert.ok(total > 800, `${layout} ${shape} ${name}: 色块像素过少 (${total})`);
      counts.forEach((n, k) => {
        const share = hits[k] / total;
        assert.ok(Math.abs(share - n / 10) < 0.035, `${layout} ${shape} ${name}: 颜色 ${k} 面积占比 ${share.toFixed(3)}，应为 ${n / 10}`);
      });
      checked++;
    }
  }
}
// The exported PNG and SVG show the same shares as the screen.
const dir = mkdtempSync(join(tmpdir(), "tt-wedgefill-export-"));
const save = async (id) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return readFileSync(file);
};
for (const layout of ["rectangular", "circular"]) {
  await measure([2, 3, 5], layout, "max");
  const want = [0.2, 0.3, 0.5];
  const png = await save("#exportPng");
  const hits = await page.evaluate(async (b64) => {
    const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const want = [[255, 0, 0], [0, 0, 255], [0, 160, 0]].map((col) => col.map((x) => 0.8 * x + 0.2 * 255));
    const out = want.map(() => 0);
    for (let i = 0; i < px.length; i += 4) want.forEach((w, k) => { if (Math.abs(px[i] - w[0]) < 14 && Math.abs(px[i + 1] - w[1]) < 14 && Math.abs(px[i + 2] - w[2]) < 14) out[k]++; });
    return out;
  }, png.toString("base64"));
  const total = hits.reduce((a, b) => a + b, 0);
  assert.ok(total > 800, `${layout} PNG: 色块像素过少`);
  want.forEach((w, k) => assert.ok(Math.abs(hits[k] / total - w) < 0.035, `${layout} PNG: 颜色 ${k} 占比 ${(hits[k] / total).toFixed(3)}，应为 ${w}`));

  const svg = (await save("#exportSvg")).toString("utf8");
  const area = new Map();
  for (const m of svg.matchAll(/<path stroke="none" fill="(#[0-9a-f]{6})" fill-opacity="0.8"[^>]*d="([^"]+)"/g)) {
    const v = m[2].match(/-?[\d.]+/g).map(Number);
    let a = 0;
    for (let i = 0; i < v.length; i += 2) a += v[i] * v[(i + 3) % v.length] - v[(i + 2) % v.length] * v[i + 1];
    area.set(m[1], (area.get(m[1]) ?? 0) + Math.abs(a) / 2);
  }
  const colors = ["#ff0000", "#0000ff", "#00a000"];
  const sum = colors.reduce((s, c) => s + (area.get(c) ?? 0), 0);
  colors.forEach((c, k) => assert.ok(Math.abs((area.get(c) ?? 0) / sum - want[k]) < 1e-3, `${layout} SVG: ${c} 面积占比 ${((area.get(c) ?? 0) / sum).toFixed(4)}，应为 ${want[k]}`));
}
assert.deepEqual(errors, []);
console.log(`ok ${checked} 组折叠色块面积比例，PNG 与 SVG 导出占比一致`);
await browser.close();
