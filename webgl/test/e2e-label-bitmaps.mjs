import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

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
const page = await browser.newPage({ viewport: { width: 1300, height: 800 }, deviceScaleFactor: 1.5 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await page.evaluate((t) => window.taijitree.load(t), generate("random", 600, 5));

// Rotated labels are drawn on screen with bitmaps, while rectangular layouts, fixed font size and the export canvas still use fillText; the ink positions of both paths agree.
const probe = (layout, { fixed = false } = {}) =>
  page.evaluate(async ({ layout, fixed }) => {
    const a = window.taijitree;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    a.setLayout(layout);
    a.cancelMotion();
    a.layers.find((l) => l.type === "tip_labels").params.fontsize = fixed ? 8 : "auto";
    a.fit();
    const [x, y] = a.scene.point(100);
    Object.assign(a.view, { cx: x, cy: y });
    a.view.sx *= 5;
    a.view.sy *= 5;
    a.renderNow();
    await frame();
    const ctx = a.overlay.getContext("2d");
    const count = () => {
      let text = 0, image = 0;
      const ft = ctx.fillText, di = ctx.drawImage;
      ctx.fillText = function (...q) { text++; return ft.apply(this, q); };
      ctx.drawImage = function (...q) { if (q[0] instanceof HTMLCanvasElement && q[0] !== a.canvas) image++; return di.apply(this, q); };
      a.renderNow();
      ctx.fillText = ft;
      ctx.drawImage = di;
      return { text, image };
    };
    const ink = () => {
      const { data, width, height } = ctx.getImageData(0, 0, a.overlay.width, a.overlay.height);
      let n = 0, sx = 0, sy = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 200) { const p = (i - 3) / 4; n++; sx += p % width; sy += Math.floor(p / width); }
      return { n, cx: sx / n, cy: sy / n, width, height };
    };
    const screen = count();
    const bitmap = ink();
    a.exportRatio = a.pixelRatio();
    const exported = count();
    const native = ink();
    a.exportRatio = null;
    a.renderNow();
    return { screen, exported, bitmap, native };
  }, { layout, fixed });

for (const layout of ["circular", "radial", "ape", "dendrogram"]) {
  const r = await probe(layout);
  assert.ok(r.screen.image > 5, `${layout}: 屏幕旋转标签使用位图 (${JSON.stringify(r.screen)})`);
  assert.equal(r.screen.text, 0, `${layout}: 屏幕上没有逐字号 fillText`);
  assert.ok(r.exported.text > 5 && r.exported.image === 0, `${layout}: 导出画布使用文字 (${JSON.stringify(r.exported)})`);
  assert.ok(Math.abs(r.bitmap.cx - r.native.cx) < 2 && Math.abs(r.bitmap.cy - r.native.cy) < 2, `${layout}: 墨迹重心一致 ${JSON.stringify([r.bitmap, r.native])}`);
  assert.ok(Math.abs(r.bitmap.n - r.native.n) / r.native.n < 0.25, `${layout}: 墨迹量一致 ${r.bitmap.n} vs ${r.native.n}`);
}
for (const [layout, opts] of [["rectangular", {}], ["circular", { fixed: true }]]) {
  const r = await probe(layout, opts);
  assert.ok(r.screen.text > 5 && r.screen.image === 0, `${layout} ${JSON.stringify(opts)}: 使用文字 (${JSON.stringify(r.screen)})`);
}
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-label-bitmaps: ok");
