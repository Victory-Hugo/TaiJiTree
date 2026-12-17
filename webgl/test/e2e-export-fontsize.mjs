// PNG export: the glyph size follows the DPI (96 * scale) for a font size given in pt. PDF and SVG files are checked in exportsize.test.mjs.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// Two tips named "HHHHHHHH": the right part of the picture holds nothing but their text.
await page.evaluate(() => window.taijitree.load("(HHHHHHHH:1,HHHHHHHH:1);"));
await frames();
const pt = 10;
await page.evaluate((pt) => {
  const a = window.taijitree;
  const l = a.layers.find((x) => x.type === "tip_labels");
  a.setLayerParams(l.id, { fontsize: pt, color: "#000000", colorRgba: [0, 0, 0, 255] });
}, pt);
await frames();

// Height of the capital letters (ink rows of the right half) at two PNG scales, which are two DPIs (96 * scale).
const capHeights = {};
for (const scale of [1, 2, 3]) {
  capHeights[scale] = await page.evaluate((scale) => {
    const c = window.taijitree.snapshot(scale);
    const g = c.getContext("2d");
    const x0 = Math.floor(c.width * 0.7);
    const px = g.getImageData(x0, 0, c.width - x0, c.height).data;
    const w = c.width - x0;
    const rows = [];
    for (let y = 0; y < c.height; y++) {
      let ink = 0;
      for (let x = 0; x < w; x++) if (px[(y * w + x) * 4] < 128 && px[(y * w + x) * 4 + 3] > 128) ink++;
      if (ink) rows.push(y);
    }
    // Two labels: split the ink rows into runs and take the first run.
    const runs = [];
    for (const y of rows) {
      if (runs.length && y === runs.at(-1)[1] + 1) runs.at(-1)[1] = y;
      else runs.push([y, y]);
    }
    return { runs: runs.length, height: runs[0][1] - runs[0][0] + 1, dpi: c.dpi };
  }, scale);
}
const capRatio = 0.716;
for (const scale of [1, 2, 3]) {
  const expected = pt * (96 / 72) * scale * capRatio;
  assert.ok(Math.abs(capHeights[scale].height - expected) <= 1.6, `PNG ${96 * scale} dpi：大写字母高 ${capHeights[scale].height} px，应约 ${expected.toFixed(1)} px`);
}
assert.deepEqual(errors, []);
await browser.close();
console.log("export font size e2e ok");
