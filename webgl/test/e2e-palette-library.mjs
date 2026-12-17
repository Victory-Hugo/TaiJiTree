// Legends of equivalent colour mappings are shown once (collapsed-clade fills and layer mappings, through layer edits and
// layouts); palettes saved to the user's library survive a reload, apply by category name, and can be renamed, edited,
// copied and deleted without changing the figure; project, R code and SVG keep the colours actually used.
import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { openGroups, storageCommitted } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-palettes-"));
const exe = ["1217", "1208"].map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`)).find(existsSync);

const clade = (name, n) => `(${Array.from({ length: n }, (_, i) => `${name}${i + 1}:1`).join(",")})${name}:1`;
const newick = `(${clade("A", 8)},${clade("B", 6)},${clade("C", 5)},(d1:1,d2:1)D:1,e1:2)root;`;
const tips = [...newick.matchAll(/[(,]([a-zA-Z]\d+)(?=:)/g)].map((m) => m[1]);
// Every clade holds a different subset of the categories, as in a real tree.
const grpOf = (l) => ({ A: ["Sinitic", "Tai-Kadai", "Other"], B: ["Sinitic", "Tibeto-Burman"], C: ["Hmong-Mien", "Sinitic", "Austroasiatic"], d: ["Sinitic"], e: ["Other"] })[l[0]][Number(l.slice(1)) % ({ A: 3, B: 2, C: 3, d: 1, e: 1 })[l[0]]];
writeFileSync(join(dir, "meta.csv"), ["label,grp,val", ...tips.map((l, i) => `${l},${grpOf(l)},${i}`)].join("\n"));

const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
const hex = (c) => `#${[...c.slice(0, 3)].map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

async function setup() {
  await page.waitForFunction(() => window.taijitree?.tree);
  await installHelpers(page);
  await page.evaluate((t) => window.taijitree.load(t), newick);
  await page.setInputFiles("#dvImportFile", join(dir, "meta.csv"));
  await page.waitForFunction(() => window.taijitree.extraData.has("t1"));
  await page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    const find = (label) => { for (let v = 0; v < t.N; v++) if (t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === label) return v; return -1; };
    for (const l of [...a.layers]) if (l.type === "tip_points" || l.type === "tip_labels") a.removeLayer(l.id);
    window.find_ = find;
  });
  await openGroups(page, "branches");
}
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await setup();

const legends = (field = "grp") => page.evaluate((f) => window.taijitree.legends.filter((l) => l.field === f).map((l) => ({ keys: l.keys, wedge: !!l.wedge, items: l.items.map((i) => [i.label, `#${i.rgba.slice(0, 3).map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`]) })), field);

// ---- 1. Collapsed clades mapped with an unset palette / NA colour and their defaults written out ----
await page.evaluate(() => {
  const a = window.taijitree;
  for (const n of ["A", "B", "C"]) a.toggleCollapse(window.find_(n));
  a.setWedgeColors(window.find_("A"), { fillBy: { data: "t1", field: "grp", from: "tips", palette: "friendly", naColor: null } }, { record: false });
  a.setWedgeColors(window.find_("B"), { fillBy: { data: "t1", field: "grp", from: "tips", palette: "friendly", naColor: "#7F7F7F" } }, { record: false });
  a.setWedgeColors(window.find_("C"), { fillBy: { data: "t1", field: "grp", from: "tips", palette: null, naColor: null } }, { record: false });
});
await frames();
let lg = await legends();
assert.equal(lg.length, 1, "三个等价的折叠填充映射只有一个图例");
assert.deepEqual(lg[0].items.map(([l]) => l).sort(), ["Austroasiatic", "Hmong-Mien", "Other", "Sinitic", "Tai-Kadai", "Tibeto-Burman"]);
// the same category has the same colour in every clade
const pieceColors = await page.evaluate(() => {
  const a = window.taijitree;
  const out = {};
  for (const n of ["A", "B", "C"]) out[n] = a.wedgePiecesOf(window.find_(n)).colors.map((c) => c.slice(0, 3).join(","));
  return out;
});
const legendColor = Object.fromEntries(lg[0].items);
const sinitic = legendColor.Sinitic;
for (const n of ["A", "B", "C"]) assert.ok(pieceColors[n].some((c) => hex(c.split(",").map(Number)) === sinitic), `${n} 中 Sinitic 颜色与图例一致`);

// a different palette keeps its own legend
await page.evaluate(() => window.taijitree.setWedgeColors(window.find_("C"), { fillBy: { data: "t1", field: "grp", from: "tips", palette: "okabeito", naColor: null } }, { record: false }));
await frames();
assert.equal((await legends()).length, 2, "不同色板保留独立图例");
await page.evaluate(() => window.taijitree.setWedgeColors(window.find_("C"), { fillBy: { data: "t1", field: "grp", from: "tips", palette: null, naColor: null } }, { record: false }));
await frames();
assert.equal((await legends()).length, 1);

// ---- 2. Layer mappings: consecutive equivalent specs share a scale, separated identical ones show one legend ----
const ids = await page.evaluate(() => {
  const a = window.taijitree;
  for (const n of ["A", "B", "C"]) a.toggleCollapse(window.find_(n));
  const p1 = a.addLayer("tip_points").id;
  const p2 = a.addLayer("tip_points").id;
  const p3 = a.addLayer("tip_points").id;
  a.setColorBy(p1, { data: "t1", field: "grp", palette: null, naColor: null });
  a.setColorBy(p2, { data: "t1", field: "grp", palette: "okabeito", naColor: null });
  a.setColorBy(p3, { data: "t1", field: "grp", palette: "friendly", naColor: "#7f7f7f" });
  return [p1, p2, p3];
});
await frames();
lg = await legends();
assert.equal(lg.length, 2, "相同映射合并，不同色板独立");
assert.deepEqual(lg.find((l) => l.keys.includes(ids[0])).keys.sort(), [ids[0], ids[2]].sort(), "合并后的图例服务两个图层");
for (const layout of ["circular", "fan", "radial", "ape", "rectangular"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await frames();
  assert.equal((await legends()).length, 2, `${layout} 布局下不重复`);
}
await page.evaluate((id) => window.taijitree.setLayerVisible(id, false), ids[1]);
await frames();
assert.equal((await legends()).length, 1, "隐藏中间图层后仍只一个图例");
await page.evaluate((id) => window.taijitree.setLayerVisible(id, true), ids[1]);
await page.evaluate((id) => window.taijitree.removeLayer(id), ids[2]);
await frames();
assert.equal((await legends()).length, 2, "删除图层后不重复");
await page.evaluate((id) => window.taijitree.removeLayer(id), ids[1]);
await page.evaluate((id) => window.taijitree.setColorBy(id, { data: "t1", field: "grp", palette: "friendly", naColor: null }), ids[0]);
await frames();
assert.equal((await legends()).length, 1, "重新着色后不重复");
// hiding the legend by hand still hides the merged one
await page.evaluate(() => window.taijitree.setLegend({ hidden: ["grp"] }));
assert.ok((await page.evaluate(() => window.taijitree.legends.filter((l) => l.field === "grp").every((l) => l.hidden))));
await page.evaluate(() => window.taijitree.setLegend({ hidden: [] }));

// ---- 3. Save the edited colours as a named palette ----
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of [...a.layers]) if (l.type === "tip_points") a.removeLayer(l.id);
  a.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null });
});
await frames();
const branchLegend = async () => Object.fromEntries((await legends()).find((l) => l.keys.includes("branch")).items);
const base = await branchLegend();
const editor = page.locator(".pal-edit");
await page.selectOption("#branchPalette", "__edit");
await editor.waitFor({ state: "visible" });
const row = (label) => editor.locator(".pe-list .pe-row", { has: page.locator(`.pe-name[title="${label}"]`) });
await row("Sinitic").locator(".pe-hex").fill("#112233");
await row("Other").locator(".pe-hex").fill("#AABBCC");
await frames();
await editor.locator(".pe-save").click();
const nameInput = editor.locator(".pe-name-input");
assert.equal(await nameInput.inputValue(), "我的色板", "默认名称");
await nameInput.fill("My Palette 1");
await editor.locator(".pe-save-ok").click();
assert.match(await editor.locator(".pe-note").textContent(), /My Palette 1/);
await page.keyboard.press("Escape");
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("taijitree.palettes")));
assert.equal(stored.length, 1);
assert.equal(stored[0].name, "My Palette 1");
assert.equal(stored[0].kind, "discrete");
assert.equal(stored[0].palette.Sinitic, "#112233");
assert.equal(Object.keys(stored[0].palette).length, Object.keys(base).length, "保存完整的类别颜色");
const savedId = stored[0].id;
// the saved palette is listed apart from the built-in ones, and the custom option names it
const optionsOf = (sel) => page.evaluate((s) => [...document.querySelector(s).querySelectorAll("optgroup")].map((g) => [g.dataset.kind, [...g.children].map((o) => [o.value, o.textContent])]), sel);
let groups = await optionsOf("#branchPalette");
assert.deepEqual(groups.find(([k]) => k === "saved")[1], [[`__saved:${savedId}`, "My Palette 1"]]);
assert.match(await page.evaluate(() => document.querySelector('#branchPalette option[value="__custom"]').textContent), /My Palette 1/);

// ---- 4. Reload: the library is still there and applies by category name ----
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null }));
await storageCommitted(page, "taijitree.palettes", await page.evaluate(() => localStorage.getItem("taijitree.palettes")));
await page.reload();
await setup();
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null }));
await frames();
groups = await optionsOf("#branchPalette");
assert.deepEqual(groups.find(([k]) => k === "saved")?.[1]?.map(([v]) => v), [`__saved:${savedId}`], "刷新后色板仍在");
await page.selectOption("#branchPalette", `__saved:${savedId}`);
await frames();
let spec = await page.evaluate(() => window.taijitree.branchSpec);
assert.equal(spec.palette.Sinitic, "#112233");
let now = await branchLegend();
assert.equal(now.Sinitic, "#112233");
assert.equal(now.Other, "#AABBCC");
assert.equal(await page.inputValue("#branchPalette"), "__custom");
// fewer categories drawn (another category order / subset): colours still follow the names. A clade with a fixed fill
// takes its tips out of the branch scale.
await page.evaluate(() => {
  const a = window.taijitree;
  a.toggleCollapse(window.find_("A"));
  a.setWedgeColors(window.find_("A"), { fill: "#000000" }, { record: false });
});
await frames();
now = await branchLegend();
assert.ok(!("Tai-Kadai" in now), "折叠后 Tai-Kadai 不再绘制");
assert.equal(now.Sinitic, "#112233");
assert.equal(now.Other, "#AABBCC");
await page.evaluate(() => {
  const a = window.taijitree;
  a.setWedgeColors(window.find_("A"), { fill: null }, { record: false });
  a.toggleCollapse(window.find_("A"));
});
// collapsed-clade fills and peripheral layers list the saved palette too
await page.evaluate(() => {
  const a = window.taijitree;
  a.toggleCollapse(window.find_("B"));
  a.setWedgeColors(window.find_("B"), { fillBy: { data: "t1", field: "grp", from: "tips", palette: null, naColor: null } }, { record: false });
});

// ---- 5. Project, R code and SVG keep the colours actually used ----
const json = await page.evaluate(() => window.taijitreeGui.projectJson());
assert.ok(json.includes("#112233") && json.includes("#AABBCC"), "项目文件保存实际颜色");
await frames();
const code = await page.textContent("#codeText");
assert.ok(code.includes('"Sinitic" = "#112233"') || code.includes('Sinitic = "#112233"'), "R 代码写出命名色板");
await page.click("#exportMenu");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
const svg = readFileSync(await dl.path(), "utf8").toUpperCase();
assert.ok(svg.includes("#112233") && svg.includes("#AABBCC"), "SVG 含实际颜色");
await page.keyboard.press("Escape");

// ---- 6. Manage: rename, copy, edit, delete change the library only ----
const figureBefore = await page.evaluate(() => JSON.stringify([window.taijitree.branchSpec, window.taijitree.legends]));
await page.selectOption("#branchPalette", "__library");
await editor.waitFor({ state: "visible" });
const libRows = editor.locator(".pe-lib-row");
assert.equal(await libRows.count(), 1);
await libRows.nth(0).locator(".pe-lib-name").fill("Languages");
await libRows.nth(0).locator(".pe-lib-name").press("Enter");
await libRows.nth(0).locator(".pe-lib-copy").click();
assert.equal(await libRows.count(), 2);
assert.equal(await libRows.nth(1).locator(".pe-lib-name").inputValue(), "Languages 副本");
await libRows.nth(1).locator(".pe-lib-edit").click();
await row("Sinitic").locator(".pe-hex").fill("#00FF00");
await frames();
await editor.locator(".pe-back").click();
let lib = await page.evaluate(() => JSON.parse(localStorage.getItem("taijitree.palettes")));
assert.deepEqual(lib.map((e) => e.name), ["Languages", "Languages 副本"]);
assert.equal(lib[0].palette.Sinitic, "#112233", "编辑副本不改原色板");
assert.equal(lib[1].palette.Sinitic, "#00FF00");
const del = libRows.nth(0).locator(".pe-lib-del");
await del.click();
assert.equal(await libRows.count(), 2, "删除需要再次确认");
await del.click();
assert.equal(await libRows.count(), 1);
await page.keyboard.press("Escape");
await frames();
lib = await page.evaluate(() => JSON.parse(localStorage.getItem("taijitree.palettes")));
assert.deepEqual(lib.map((e) => e.name), ["Languages 副本"]);
assert.equal(await page.evaluate(() => JSON.stringify([window.taijitree.branchSpec, window.taijitree.legends])), figureBefore, "管理色板库不改变图形");
groups = await optionsOf("#branchPalette");
assert.deepEqual(groups.find(([k]) => k === "saved")[1].map(([, n]) => n), ["Languages 副本"], "选择器同步重命名与删除");

// ---- 7. Gradient palettes are saved and listed for continuous mappings only ----
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "val", palette: null, naColor: null }));
await frames();
assert.equal((await optionsOf("#branchPalette")).find(([k]) => k === "saved"), undefined, "连续映射不列出分类色板");
await page.selectOption("#branchPalette", "__new");
await editor.waitFor({ state: "visible" });
await editor.locator(".pe-stops .pe-row").first().locator(".pe-hex").fill("#000000");
await editor.locator(".pe-save").click();
await editor.locator(".pe-name-input").fill("Ramp");
await editor.locator(".pe-save-ok").click();
await page.keyboard.press("Escape");
await frames();
const ramp = (await page.evaluate(() => JSON.parse(localStorage.getItem("taijitree.palettes")))).find((e) => e.name === "Ramp");
assert.equal(ramp.kind, "continuous");
assert.equal(ramp.palette[0], "#000000");
assert.deepEqual((await optionsOf("#branchPalette")).find(([k]) => k === "saved")[1].map(([, n]) => n), ["Ramp"]);
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "val", palette: null, naColor: null }));
await page.selectOption("#branchPalette", `__saved:${ramp.id}`);
assert.deepEqual(await page.evaluate(() => window.taijitree.branchSpec.palette), ramp.palette);
await page.evaluate(() => window.taijitree.setColorBy("branch", { data: "t1", field: "grp", palette: null, naColor: null }));
await frames();
assert.deepEqual((await optionsOf("#branchPalette")).find(([k]) => k === "saved")[1].map(([, n]) => n), ["Languages 副本"]);

// ---- Dark theme: the editor and the library follow the theme tokens ----
await page.emulateMedia({ colorScheme: "dark" });
await page.selectOption("#branchPalette", "__library");
await editor.waitFor({ state: "visible" });
const colors = await editor.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e.querySelector(".pe-lib-name")).color]);
assert.ok(colors.every((c) => c !== "rgb(0, 0, 0)"), "暗色主题下文字可读");
await page.screenshot({ path: join(dir, "library-dark.png") });
await page.keyboard.press("Escape");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log(`e2e-palette-library: ok (${dir})`);
