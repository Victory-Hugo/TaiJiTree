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

const gridId = await addLayer(page, "scale_grid");
const params = () => app(() => window.taijitree.layers.find((l) => l.type === "scale_grid").params);
const codeLine = async () => {
  await frames();
  return ((await page.textContent("#codeText")).match(/add_scale_grid\([^\n]*?\)(?= \|>|\n|$)/) ?? [])[0];
};
const set = async (id, value) => {
  await page.fill(id, value);
  await page.dispatchEvent(id, "change");
};
assert.equal(await page.inputValue("#scaleGrid-labelOffsetX"), "0");
assert.equal(await page.inputValue("#scaleGrid-labelOffsetY"), "0");
assert.doesNotMatch(await page.textContent("#codeText"), /label_offset/);
await set("#scaleGrid-labelOffsetX", "-12");
await set("#scaleGrid-labelOffsetY", "8.5");
let p = await params();
assert.deepEqual([p.labelOffsetX, p.labelOffsetY], [-12, 8.5]);
assert.match(await codeLine(), /label_offset_x = -12, label_offset_y = 8\.5/);
await set("#scaleGrid-labelOffsetX", "");
assert.equal((await params()).labelOffsetX, -12, "非法输入保持原值");
await set("#scaleGrid-labelOffsetX", "99999");
assert.equal((await params()).labelOffsetX, 1000, "极端值被限制");

assert.deepEqual(errors, [], "页面无错误");
await browser.close();
console.log("e2e-scale-grid-offset ok");
