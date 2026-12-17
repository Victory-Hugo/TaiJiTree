// Custom colours on peripheral layers and collapsed-clade fills, project round trip, and large category counts.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, selectLayer } from "./gui.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-colorcustom-"));
const exe = ["1217", "1208"].map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_absolute_bar"), null, { timeout: 60000 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
const editor = page.locator(".pal-edit");
const rows = page.locator(".pe-list .pe-row");

// ---- Peripheral layer: categorical bar fill ----
const bar = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "extra_absolute_bar").id);
await selectLayer(page, bar);
const pal = page.locator('#layerSections section:not([hidden]) select[id$="-palette"]').first();
const legendOf = (id) =>
  page.evaluate((i) => window.taijitree.built.get(i).legends.filter((l) => l.kind === "discrete").flatMap((l) => l.items.map((x) => [x.label, x.rgba.slice(0, 3).map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()])), id);
const current = await legendOf(bar);
assert.ok(current.length >= 3);
await pal.selectOption("__edit");
await editor.waitFor({ state: "visible" });
assert.deepEqual(await legendOf(bar), current, "编辑当前色板：打开时不改变颜色");
await page.keyboard.press("Escape");
await pal.selectOption("__new");
await editor.waitFor({ state: "visible" });
const base = await legendOf(bar);
assert.notDeepEqual(base, current, "自定义颜色以默认色板为起点");
assert.equal(await rows.count(), base.length);
await rows.nth(1).locator(".pe-hex").fill("#4DBBD5");
await frames();
const after = await legendOf(bar);
assert.deepEqual(after[1], [base[1][0], "4DBBD5"]);
assert.deepEqual([after[0], ...after.slice(2)], [base[0], ...base.slice(2)], "其余类别不变");
const palette = await page.evaluate((i) => window.taijitree.layers.find((l) => l.id === i).params.palette, bar);
assert.equal(palette[base[1][0]], "#4DBBD5");
await page.keyboard.press("Escape");
await pal.selectOption("__reset");
await frames();
assert.deepEqual(await legendOf(bar), base, "重置回到默认色板");
assert.equal(await page.evaluate((i) => window.taijitree.layers.find((l) => l.id === i).params.palette, bar), null);

// ---- Collapsed clade fill ----
const newick = "((a1:1,a2:1,a3:1)A:1,(b1:1,b2:1,b3:1,b4:1)B:1,(c1:1,c2:1)C:1)root;";
const labels = ["a1", "a2", "a3", "b1", "b2", "b3", "b4", "c1", "c2", "A", "B", "C", "root"];
const odd = ["__proto__", "constructor", "a b", "中文类别", "x"];
writeFileSync(join(dir, "meta.csv"), ["label,grp,odd", ...labels.map((l, i) => `${l},${["x", "y", "z"][i % 3]},${odd[i % odd.length]}`)].join("\n"));
await page.evaluate((t) => window.taijitree.load(t), newick);
await page.setInputFiles("#dvImportFile", join(dir, "meta.csv"));
await page.waitForFunction(() => window.taijitree.metaOf("t1")?.columns.has("grp"));
const A = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const v = [...Array(t.N).keys()].find((u) => t.labelText.slice(t.labelOff[u], t.labelOff[u + 1]) === "A");
  a.toggleCollapse(v);
  a.setWedgeColors(v, { fillBy: { data: "t1", field: "grp", from: "tips", palette: null, naColor: null } });
  a.select(v);
  return v;
});
await openProps(page, "colors");
await frames();
const wedgeLegend = () => page.evaluate(() => window.taijitree.legends.find((l) => l.wedge)?.items.map((i) => [i.label, i.rgba.slice(0, 3).map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()]));
const wbase = await wedgeLegend();
const undoBefore = await page.evaluate(() => window.taijitree.history.undo.length);
await page.selectOption("#propsWedgePalette", "__new");
await editor.waitFor({ state: "visible" });
await rows.nth(0).locator(".pe-hex").fill("#F39B7F");
await frames();
assert.equal((await wedgeLegend())[0][1], "F39B7F");
assert.deepEqual((await wedgeLegend()).slice(1), wbase.slice(1));
await page.keyboard.press("Escape");
assert.equal(await page.evaluate(() => window.taijitree.history.undo.length), undoBefore + 1, "一次编辑会话记为一步历史");
assert.equal(await page.evaluate(() => window.taijitree.wedgeStyles.get(window.taijitree.selected).fillBy.palette[window.taijitree.legends.find((l) => l.wedge).items[0].label]), "#F39B7F");

// ---- Project round trip ----
const json = await page.evaluate(() => window.taijitreeGui.projectJson());
assert.ok(json.includes("#F39B7F"), "项目内容含逐类别颜色");
await page.click("#exportMenu");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const file = join(dir, "p.taijitree.gz");
await dl.saveAs(file);
await page.evaluate(() => window.taijitree.setWedgeColors(window.taijitree.selected, { fillBy: { data: "t1", field: "grp", from: "tips", palette: null, naColor: null } }));
await frames();
assert.deepEqual(await wedgeLegend(), wbase);
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", file);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.legends.some((l) => l.wedge && l.items[0].rgba[0] === 0xf3), null, { timeout: 30000 });
assert.equal((await wedgeLegend())[0][1], "F39B7F", "重新载入项目后颜色恢复");

// ---- Same names on different tracks, unusual level names ----
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null }));
await page.evaluate((v) => {
  const a = window.taijitree;
  if (a.collapsed[v]) a.toggleCollapse(v);
  a.setColorBy("branch", { data: "t1", field: "odd", palette: null, naColor: null });
}, A);
await frames();
await openGroups(page, "branches");
await page.selectOption("#branchPalette", "__new");
await editor.waitFor({ state: "visible" });
const names = await page.locator(".pe-list .pe-name").allTextContents();
assert.ok(names.includes("__proto__") && names.includes("constructor"));
await rows.nth(names.indexOf("__proto__")).locator(".pe-hex").fill("#112233");
await rows.nth(names.indexOf("constructor")).locator(".pe-hex").fill("#445566");
await frames();
assert.deepEqual(await page.evaluate(() => {
  const p = window.taijitree.branchSpec.palette;
  return [Object.getOwnPropertyDescriptor(p, "__proto__")?.value, Object.getOwnPropertyDescriptor(p, "constructor")?.value];
}), ["#112233", "#445566"]);
const lg = await page.evaluate(() => window.taijitree.legends.find((l) => l.keys?.includes("branch")).items.map((i) => [i.label, i.rgba.slice(0, 3)]));
assert.deepEqual(lg.find(([l]) => l === "__proto__")[1], [0x11, 0x22, 0x33]);
await page.keyboard.press("Escape");

// ---- Many categories ----
const N = 5000;
const big = Array.from({ length: N }, (_, i) => `k${i}`);
await page.evaluate((n) => {
  const a = window.taijitree;
  const t = Array.from({ length: n }, (_, i) => `t${i}:1`).join(",");
  a.load(`(${t})root;`);
}, N);
writeFileSync(join(dir, "big.csv"), ["label,cat", ...Array.from({ length: N }, (_, i) => `t${i},k${i}`)].join("\n"));
await page.setInputFiles("#dvImportFile", join(dir, "big.csv"));
await page.waitForFunction(() => window.taijitree.dataTables().some((d) => d.name === "big.csv"), null, { timeout: 60000 });
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: window.taijitree.dataTables().find((d) => d.name === "big.csv").id, field: "cat", palette: null, naColor: null }));
await frames();
const t0 = Date.now();
await page.selectOption("#branchPalette", "__new");
await editor.waitFor({ state: "visible" });
const opened = Date.now() - t0;
assert.ok((await rows.count()) < 40, "仅渲染可见行");
await editor.locator(".pe-search").fill("k4999");
assert.equal(await rows.count(), 1);
const t1 = Date.now();
await rows.nth(0).locator(".pe-hex").fill("#ABCDEF");
await frames();
console.log(`${N} categories: open ${opened} ms, one edit ${Date.now() - t1} ms`);
assert.equal(await page.evaluate(() => window.taijitree.branchSpec.palette.k4999), "#ABCDEF");
await page.keyboard.press("Escape");

assert.deepEqual(errors, []);
console.log("e2e-colorcustom-targets OK");
await browser.close();
