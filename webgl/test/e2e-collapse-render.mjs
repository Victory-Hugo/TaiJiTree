// Picture after collapsing: reusing collapse-independent geometry (updating only row coordinates) must match the picture from a full geometry rebuild pixel by pixel,
// covering rectangular / dendrogram / slanted layouts, the LOD and viewport culling switches and zoom.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await openTreeFile(page, { name: "t.nwk", mimeType: "text/plain", buffer: Buffer.from(generate("random", 3000, 9)) });
await page.waitForFunction(() => window.taijitree.source.name === "t.nwk");
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of [...a.layers]) if (l.type !== "tree") a.removeLayer(l.id);
});

const settle = () => page.evaluate(async () => { const a = window.taijitree; const f = () => new Promise((r) => requestAnimationFrame(r)); await f(); while (a.ticking) await f(); await f(); });
const grab = () => page.evaluate(() => {
  const a = window.taijitree;
  a.renderNow(true);
  const c = document.createElement("canvas");
  c.width = a.canvas.width; c.height = a.canvas.height;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(a.canvas, 0, 0);
  return c.toDataURL("image/png");
});
const picks = await page.evaluate(() => {
  const t = window.taijitree.tree;
  const out = [];
  for (const size of [5, 30, 200]) for (let v = t.n + 1; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= size && !out.includes(v)) { out.push(v); break; }
  return out;
});
let compared = 0;
for (const layout of ["rectangular", "dendrogram", "slanted"]) {
  for (const opts of [{ cull: true, lod: true }, { cull: false, lod: false }]) {
    await page.evaluate(({ layout, opts }) => { const a = window.taijitree; a.setLayout(layout); a.opts = opts; a.fit(); }, { layout, opts });
    for (const [k, v] of picks.entries()) {
      await page.evaluate((v) => window.taijitree.toggleCollapse(v), v);
      await settle();
      const reused = await grab();
      // The same state from geometry built from scratch.
      await page.evaluate(() => window.taijitree.rebuild(false));
      await settle();
      const fresh = await grab();
      assert.equal(reused, fresh, `${layout} ${JSON.stringify(opts)} 折叠 ${k + 1}/${picks.length}：沿用几何的画面与完整重建不一致`);
      compared++;
    }
    await page.evaluate((picks) => { const a = window.taijitree; a.view.sx *= 4; a.view.sy *= 4; a.requestRender(); }, picks);
    await settle();
    const zoomed = await grab();
    await page.evaluate(() => window.taijitree.rebuild(false));
    await settle();
    assert.equal(zoomed, await grab(), `${layout} ${JSON.stringify(opts)} 放大`);
    compared++;
    for (const v of picks.slice().reverse()) await page.evaluate((v) => window.taijitree.toggleCollapse(v), v);
    await settle();
  }
}
assert.ok(compared >= 24);
assert.deepEqual(errors, []);
await browser.close();
console.log(`collapse-render OK（${compared} 个状态逐像素一致）`);
