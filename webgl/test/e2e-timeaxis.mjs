import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { addLayer } from "./gui.mjs";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-time-"));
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
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t, { name: "timetree.nex" }), readFileSync(join(root, "data", "ref-timetree.nex"), "utf8"));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});

// ---- Node intervals: drawing in each layout and not-applicable hints ----
const rangeId = await addLayer(page, "node_range");
await page.selectOption("#nodeRange-range", "height_0.95_HPD");
const ROOTED = ["rectangular", "slanted", "dendrogram", "fan", "circular", "radial", "inward_circular"];
for (const layout of [...ROOTED, "ape"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await page.waitForTimeout(150);
  const drawn = await page.evaluate((id) => (window.taijitree.built.get(id)?.draws ?? []).reduce((s, d) => s + d.verts.length / 4, 0), rangeId);
  const hint = await page.isVisible("#nodeRange-range-layoutHint, #nodeRange-" + "layoutHint");
  if (layout === "ape") {
    assert.equal(drawn, 0, "无根布局不绘制节点区间");
    assert.equal(await page.locator('[data-i18n="range.layoutHint"]').first().isVisible(), true, "无根布局提示可见");
  } else {
    assert.equal(drawn, 13, `${layout} 绘制 13 条区间`);
    assert.equal(await page.locator('[data-i18n="range.layoutHint"]').first().isVisible(), false);
  }
}
await page.evaluate(() => window.taijitree.setLayout("circular"));
await page.evaluate(() => window.taijitree.setBranchMode("none"));
assert.equal(await page.evaluate((id) => (window.taijitree.built.get(id)?.draws ?? []).length, rangeId), 0, "分支长度模式不是原树时不绘制");
assert.equal(await page.locator('[data-i18n="range.branchHint"]').first().isVisible(), true);
await page.evaluate(() => window.taijitree.setBranchMode("tree"));
assert.ok((await page.evaluate((id) => window.taijitree.built.get(id).draws.length, rangeId)) > 0);

// ---- Reference grid: time coordinate controls, hints and R code ----
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
const gridId = await addLayer(page, "scale_grid");
const code = async () => {
  await page.evaluate(() => { const p = document.getElementById("codePanel"); if (p.dataset.open !== "true") document.getElementById("codeToggle").click(); });
  await page.waitForTimeout(200);
  return page.textContent("#codeText");
};
assert.equal(await page.inputValue("#scaleGrid-time"), "auto");
await page.selectOption("#scaleGrid-time", "calendar");
assert.equal(await page.locator('[data-i18n="time.errReference"]').first().isVisible(), true, "绝对年代缺少参考时间的提示");
assert.doesNotMatch(await code(), /add_scale_grid/);
await page.fill("#scaleGrid-reference", "2020");
await page.press("#scaleGrid-reference", "Tab");
assert.equal(await page.locator('[data-i18n="time.errReference"]').first().isVisible(), false);
await page.check("#scaleGrid-reverse");
await page.fill("#scaleGrid-unit", "yr");
await page.press("#scaleGrid-unit", "Tab");
await page.waitForTimeout(200);
assert.match(await code(), /add_scale_grid\(time = "calendar", reference = 2020, reverse = TRUE, unit = "yr"/);
const params = await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).params, gridId);
assert.deepEqual([params.time, params.reference, params.reverse, params.unit], ["calendar", 2020, true, "yr"]);

// Automatic detection: height of a BEAST tree agrees with branch lengths -> age before present
await page.selectOption("#scaleGrid-time", "auto");
await page.fill("#scaleGrid-reference", "");
await page.press("#scaleGrid-reference", "Tab");
await page.uncheck("#scaleGrid-reverse");
assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson().includes('"timeTree":true')), true);
// A tree with plain branch lengths is not taken as a time tree
await page.evaluate(() => window.taijitree.load("((a:1,b:2):3,(c:4,d:5):6);", { name: "plain.nwk" }));
await addLayer(page, "scale_grid");
assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson().includes('"timeTree":false')), true);
await page.selectOption("#scaleGrid-time", "age");
await page.evaluate(() => window.taijitree.setBranchMode("none"));
assert.equal(await page.locator('[data-i18n="time.errNotNative"]').first().isVisible(), true, "非原始分支长度不假定年份");

// The reference grid (including the time coordinate) can be drawn in every layout without script errors
await page.evaluate((t) => window.taijitree.load(t, { name: "timetree.nex" }), readFileSync(join(root, "data", "ref-timetree.nex"), "utf8"));
await addLayer(page, "scale_grid");
await page.check("#scaleGrid-reverse");
await page.fill("#scaleGrid-unit", "Ma");
await page.press("#scaleGrid-unit", "Tab");
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "radial", "inward_circular"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await page.waitForTimeout(150);
  await page.screenshot({ path: join(dir, `grid-${layout}.png`) });
}
assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-timeaxis 通过；截图：" + dir);
await browser.close();
