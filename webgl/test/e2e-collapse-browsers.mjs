// Cross-browser (Chromium, Firefox): with the same tree and collapse sequence, node row coordinates, number of drawn segments and exported SVG shapes (without text) agree in every layout,
// the picture is non-empty and there are no WebGL errors. Edge and Safari are not available in this environment and are not covered.
import { chromium, firefox } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-collapse-browsers-"));
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const url = pathToFileURL(join(root, "index.html")).href + "?legacyFixture";
const newick = generate("random", 400, 21);
const layouts = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial"];

async function run(browser) {
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.taijitree?.tree);
  await openTreeFile(page, { name: "t.nwk", mimeType: "text/plain", buffer: Buffer.from(newick) });
  await page.waitForFunction(() => window.taijitree.source.name === "t.nwk");
  await page.evaluate(() => { const a = window.taijitree; for (const l of [...a.layers]) if (l.type !== "tree") a.removeLayer(l.id); });
  const out = {};
  for (const layout of layouts) {
    const r = await page.evaluate(async (layout) => {
      const a = window.taijitree;
      a.setLayout(layout);
      a.fit();
      const picks = [];
      for (const size of [4, 12, 40]) for (let v = a.tree.n + 1; v < a.tree.N; v++) if (v !== a.tree.root && a.tree.tipCount[v] >= size && !a.lay.hidden[v] && !picks.includes(v)) { picks.push(v); break; }
      const f = () => new Promise((res) => requestAnimationFrame(res));
      const states = [];
      const snap = () => {
        let h = 0;
        for (let v = 0; v < a.tree.N; v++) h = (h * 31 + Math.round(a.lay.y[v] * 1000) + a.lay.hidden[v] * 7) | 0;
        const g = a.gpuGeom();
        let drawn = 0;
        for (let i = 0; i < g.seg.length / 4; i++) if (g.seg[i * 4 + 1] < 1e17 && g.seg[i * 4 + 3] < 1e17) drawn++;
        return { rows: a.lay.rows, hash: h, drawn };
      };
      states.push(snap());
      for (const v of picks) { a.toggleCollapse(v); while (a.ticking) await f(); states.push(snap()); }
      a.toggleCollapse(picks[1]);
      while (a.ticking) await f();
      states.push(snap());
      a.renderNow(true);
      const c = document.createElement("canvas");
      c.width = a.canvas.width; c.height = a.canvas.height;
      const g = c.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      g.drawImage(a.canvas, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 200) ink++;
      return { states, ink, glError: a.renderer.glError() };
    }, layout);
    await page.click("#exportMenu");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
    const file = join(dir, `${Math.random().toString(36).slice(2)}.svg`);
    await dl.saveAs(file);
    const svg = readFileSync(file, "utf8").replace(/<text[\s\S]*?<\/text>/g, "").replace(/(\d+\.\d{3})\d+/g, "$1");
    out[layout] = { ...r, svg };
  }
  assert.deepEqual(errors, []);
  await page.close();
  return out;
}

const chrome = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const a = await run(chrome);
await chrome.close();
for (const [layout, r] of Object.entries(a)) {
  assert.equal(r.glError, 0, `${layout}: WebGL error`);
  assert.ok(r.ink > 200, `${layout}: blank canvas`);
}
let ff;
try {
  ff = await firefox.launch({ firefoxUserPrefs: { "webgl.force-enabled": true, "webgl.disabled": false } });
} catch (e) {
  if (!String(e).includes("Executable doesn't exist")) throw e;
  console.log("跳过 Firefox：", String(e).split("\n")[0]);
  console.log("collapse-browsers OK（仅 Chromium）");
  process.exit(77);
}
const b = await run(ff);
await ff.close();
for (const layout of layouts) {
  assert.equal(b[layout].glError, 0, `${layout}: Firefox WebGL error`);
  assert.ok(b[layout].ink > 200, `${layout}: Firefox blank canvas`);
  assert.deepEqual(b[layout].states, a[layout].states, `${layout}: 折叠后的行坐标或线段数与 Chromium 不一致`);
  assert.equal(b[layout].svg, a[layout].svg, `${layout}: 导出的 SVG 图形与 Chromium 不一致`);
}
console.log("collapse-browsers OK（Chromium 与 Firefox）");
