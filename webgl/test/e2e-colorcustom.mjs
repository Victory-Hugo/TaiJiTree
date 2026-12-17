// Custom colours: per-category and gradient editing from the palette select of tree mappings, peripheral layers and collapsed-clade fills,
// shared by preview, legend, project save and export.
import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
await openGroups(page, "legend", "branches");
const hex = (c) => `#${[...c.slice(0, 3)].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const editor = page.locator(".pal-edit");
const rows = page.locator(".pe-list .pe-row");

const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const col = a.metaOf("tip_metadata").columns.get("group");
    const by = {};
    for (let v = 0; v < a.tree.n; v++) {
      const k = col.str[v];
      const c = [...a.branchColor.rgba.slice(v * 4, v * 4 + 3)].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase();
      (by[k] ??= new Set()).add(`#${c}`);
    }
    const lg = a.legends.find((l) => l.kind === "discrete" && l.keys?.includes("branch"));
    return { spec: a.branchSpec, nodes: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, [...v]])), legend: lg?.items.map((i) => [i.label, `#${i.rgba.slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`]) };
  });

// ---- Categorical branch colours ----
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "tip_metadata", field: "group", palette: null, naColor: null }));
await frames();
const base = await state();
const levels = base.legend.map(([l]) => l);
assert.ok(levels.length >= 3, "分类字段至少三个类别");
await page.selectOption("#branchPalette", "__new");
await editor.waitFor({ state: "visible" });
assert.equal(await rows.count(), levels.length, "每个类别一行");
await rows.nth(0).locator(".pe-hex").fill("#E64B35");
await frames();
assert.equal(await page.inputValue("#branchPalette"), "__custom", "编辑后色板选择器显示自定义");
let st = await state();
assert.equal(st.spec.palette[levels[0]], "#E64B35");
assert.deepEqual(st.nodes[levels[0]], ["#E64B35"], "仅该类别的节点改色");
assert.deepEqual(st.legend[0], [levels[0], "#E64B35"], "图例同步");
for (let i = 1; i < levels.length; i++) assert.deepEqual(st.legend[i], base.legend[i], `其余类别 ${levels[i]} 不变`);
// invalid HEX is flagged and changes nothing
await rows.nth(1).locator(".pe-hex").fill("12zz");
assert.equal(await rows.nth(1).locator(".pe-hex").evaluate((e) => e.classList.contains("invalid")), true);
await frames();
assert.deepEqual((await state()).legend[1], base.legend[1]);
await rows.nth(1).locator(".pe-hex").fill("4dbbd5");
await frames();
assert.equal((await state()).spec.palette[levels[1]], "#4DBBD5", "无 # 的 HEX 同样接受");
// swatch (shared picker) path and per-row restore
await rows.nth(2).locator(".pe-sw").evaluate((e) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, "#00a087");
  e.dispatchEvent(new Event("input", { bubbles: true }));
});
await frames();
assert.equal((await state()).spec.palette[levels[2]], "#00A087");
await rows.nth(2).locator(".pe-undo").click();
await frames();
assert.deepEqual((await state()).legend[2], base.legend[2], "单项恢复默认颜色");
// missing / unmatched colour
await editor.locator(".pe-row").first().locator(".pe-hex").fill("#8491B4");
await frames();
assert.equal((await state()).spec.naColor, "#8491B4");
// search keeps the mapping of the hidden levels
await editor.locator(".pe-search").fill(levels[1]);
assert.equal(await rows.count(), 1);
await editor.locator(".pe-search").fill("");
assert.equal(await rows.count(), levels.length);
await page.keyboard.press("Escape");
await editor.waitFor({ state: "hidden" });
// reopening for editing keeps the explicit colours
await page.selectOption("#branchPalette", "__edit");
await editor.waitFor({ state: "visible" });
assert.equal(await rows.nth(0).locator(".pe-hex").inputValue(), "#E64B35");
assert.equal(await rows.nth(1).locator(".pe-hex").inputValue(), "#4DBBD5");
await page.keyboard.press("Escape");
// the point layer maps the same field with its own configuration
const tipId = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "tip_points").id);
await page.evaluate((id) => window.taijitree.setColorBy(id, { data: "tip_metadata", field: "group", palette: "okabeito", naColor: null }), tipId);
await frames();
assert.deepEqual((await state()).spec.palette[levels[0]], "#E64B35", "其它图层的配置不影响分支");
assert.equal(await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).params.colorBy.palette, tipId), "okabeito");
// reset
await page.selectOption("#branchPalette", "__reset");
await frames();
st = await state();
assert.equal(st.spec.palette, null);
assert.deepEqual(st.legend, base.legend, "重置后回到默认色板");

// ---- Project save / restore, SVG export ----
await page.selectOption("#branchPalette", "__new");
await rows.nth(0).locator(".pe-hex").fill("#E64B35");
await frames();
await page.keyboard.press("Escape");
assert.ok((await page.textContent("#codeText")).includes('palette = c("'), "R 代码写出命名色板");
const json = await page.evaluate(() => window.taijitreeGui.projectJson());
assert.ok(json.includes("#E64B35"), "项目文件保存逐类别颜色");
const svgFile = async () => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
  return readFileSync(await dl.path(), "utf8");
};
assert.ok((await svgFile()).toUpperCase().includes("#E64B35"), "SVG 导出含自定义颜色");
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "tip_metadata", field: "group", palette: null, naColor: null }));
await frames();
assert.deepEqual((await state()).legend, base.legend);
await page.evaluate((j) => window.taijitreeGui.openProject?.(j), json).catch(() => {});

// ---- Continuous gradient ----
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "tip_metadata", field: "dnds", palette: null, naColor: null }));
await frames();
const range = await page.evaluate(() => {
  const l = window.taijitree.legends.find((x) => x.keys?.includes("branch"));
  return [l.lo, l.hi];
});
await page.selectOption("#branchPalette", "__edit");
await editor.waitFor({ state: "visible" });
assert.equal(await editor.locator(".pe-stops .pe-row").count(), 8, "当前连续色板的控制点");
await editor.locator(".pe-stops .pe-row").nth(0).locator(".pe-hex").fill("#000000");
await editor.locator(".pe-stops .pe-add").nth(0).click();
await frames();
let spec = await page.evaluate(() => window.taijitree.branchSpec);
assert.equal(spec.palette.length, 9);
assert.equal(spec.palette[0], "#000000");
await editor.locator(".pe-stops .pe-del").nth(1).click();
await frames();
spec = await page.evaluate(() => window.taijitree.branchSpec);
assert.equal(spec.palette.length, 8);
const ramp = await page.evaluate(() => window.taijitree.legends.find((x) => x.keys?.includes("branch")));
assert.deepEqual([ramp.lo, ramp.hi], range, "连续映射范围不变");
assert.equal(hex(ramp.ramp[0]), "#000000", "图例色标起点");
await page.keyboard.press("Escape");

assert.deepEqual(errors, []);
console.log("e2e-colorcustom OK");
await browser.close();
