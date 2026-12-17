import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
// Figure of two tree panels: arrangement, divider, active panel, links from a relation table, project and code.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-panels-"));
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

// Panel 1 holds tips A..H; panel 2 the same names in another order plus X and Y, and Z twice.
const tree1 = "((A:1,B:1):1,((C:1,D:1):1,(E:1,(F:1,(G:1,H:1):1):1):1):1);";
const tree2 = "(((H:1,G:1):1,X:2):1,((Z:1,Z:1):1,((F:1,E:1):1,(D:1,(C:1,(B:1,(A:1,Y:1):1):1):1):1):1):1);";
writeFileSync(join(dir, "one.nwk"), tree1);
writeFileSync(join(dir, "two.nwk"), tree2);
// Relations: B links two tips (one-to-many), one row lacks an id, one repeats, Q is in neither tree, Z is ambiguous.
writeFileSync(join(dir, "relations.csv"), "left,right,note\nA,A,x\nB,B,x\nB,Y,x\nC,C,x\nD,,x\nE,E,x\nE,E,x\nQ,H,x\nH,Z,x\nG,G,x\n");

await openTreeFile(page, join(dir, "one.nwk"));
await page.waitForFunction(() => window.taijitree.tree?.n === 8);

const single = await page.evaluate(() => ({ group: document.getElementById("figGroup").hidden, style: document.getElementById("gl").getAttribute("style"), chrome: document.getElementById("figChrome").hidden }));
assert.deepEqual(single, { group: true, style: null, chrome: true }, "单画板时界面与原来一致");

await page.click("#figAddMenu");
await page.click("#figAddTree");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2);
let st = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  return { active: f.active, empty: !!document.querySelector(".fig-empty"), group: document.getElementById("figGroup").hidden, add: document.getElementById("figAddMenu").disabled, rects: f.rects };
});
assert.equal(st.active, 1, "新画板成为当前画板");
assert.ok(await page.evaluate(() => document.getElementById("error").hidden), "添加画板没有错误提示");
assert.ok(st.empty && !st.group && st.add, "空画板提示、画板分组显示、不能再添加");
assert.ok(st.rects[0].w > 300 && st.rects[1].x > st.rects[0].w, "左右排列");

await openTreeFile(page, join(dir, "two.nwk"));
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.tree?.n === 12);
assert.equal(await page.evaluate(() => window.taijitree.tree.n), 8, "导入只作用于当前画板");

// Each panel keeps its own layout.
await page.click('#layoutMode button[data-value="circular"]');
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1].app.layout === "circular");
assert.equal(await page.evaluate(() => window.taijitree.layout), "rectangular");

// The relation table is imported once into the data centre, then chosen as the table of the links.
await page.setInputFiles("#dvImportFile", join(dir, "relations.csv"));
await page.waitForFunction(() => window.taijitreeGui.hub.list().some((d) => d.fileName === "relations.csv"));
await page.selectOption("#figLinkData", await page.evaluate(() => window.taijitreeGui.hub.list().find((d) => d.fileName === "relations.csv").id));
await page.waitForFunction(() => window.taijitreeGui.figure.link?.match);
await page.waitForTimeout(100);
const rep = await page.evaluate(() => {
  const l = window.taijitreeGui.figure.link;
  return { from: l.fromCol, to: l.toCol, rel: { missing: l.rel.missing, repeated: l.rel.repeated, pairs: l.rel.pairs.length }, m: { n: l.match.from.length, uf: l.match.unmatchedFrom, ut: l.match.unmatchedTo, at: l.match.ambiguousTo }, text: document.getElementById("figLinkReport").textContent, warn: document.getElementById("figLinkReport").classList.contains("warn") };
});
assert.deepEqual([rep.from, rep.to], ["left", "right"], "按匹配度猜出两侧的列");
assert.deepEqual(rep.rel, { missing: [5], repeated: [7], pairs: 8 }, "缺失与重复行按行号报告");
assert.deepEqual(rep.m, { n: 6, uf: ["Q"], ut: [], at: ["Z"] }, "未匹配与重名对象被报告而不连接");
assert.ok(rep.warn && rep.text.includes("Q") && rep.text.includes("Z") && rep.text.includes("6"), rep.text);

// Every drawn link starts at the tip of panel 1 and ends at the tip of panel 2 that carry the related names.
async function checkAnchors(tag) {
  const r = await page.evaluate(() => {
    const f = window.taijitreeGui.figure;
    const [A, B] = f.panels;
    const pos = (p, r, name) => {
      const t = p.app.tree;
      let v = -1;
      for (let i = 0; i < t.n; i++) if (t.labelText.slice(t.labelOff[i], t.labelOff[i + 1]) === name) v = i;
      const [x, y] = p.app.scene.point(v);
      return [p.app.view.screenX(x) + r.x, p.app.view.screenY(y) + r.y];
    };
    const inside = (r, p) => p[0] >= r.x - 1 && p[0] <= r.x + r.w + 1 && p[1] >= r.y - 1 && p[1] <= r.y + r.h + 1;
    const all = f.link.rel.pairs.filter(([a, b]) => !["Q", "Z"].includes(a) && b !== "Z").map(([a, b]) => [pos(A, f.rects[0], a), pos(B, f.rects[1], b)]);
    const want = all.filter(([a, b]) => inside(f.rects[0], a) && inside(f.rects[1], b));
    const got = f.cubics().cubics.map((c) => [[c[0], c[1]], [c[6], c[7]]]);
    return { want, got, all: all.length };
  });
  assert.equal(r.all, 6);
  assert.ok(r.want.length >= 3, `${tag}: 视图内的连线 ${r.want.length}`);
  assert.equal(r.got.length, r.want.length, `${tag}: 两端都在视图内的连线全部显示`);
  for (const w of r.want) assert.ok(r.got.some((g) => Math.hypot(g[0][0] - w[0][0], g[0][1] - w[0][1]) < 0.01 && Math.hypot(g[1][0] - w[1][0], g[1][1] - w[1][1]) < 0.01), `${tag}: 连线端点在对应 tip 上 ${JSON.stringify(w)}`);
}
await checkAnchors("初始");
await page.screenshot({ path: join(dir, "linked.png") });

// Export of the whole figure: both panels clipped to their rectangles, the links as cubic curves, labels as text at the
// preview size.
async function exportFile(button, name) {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await dl.saveAs(path);
  return path;
}
const shownLinks = await page.evaluate(() => window.taijitreeGui.figure.cubics().cubics.length);
const stageSize = await page.evaluate(() => ({ w: document.getElementById("stage").clientWidth, h: document.getElementById("stage").clientHeight, label: window.taijitree.layers.find((l) => l.type === "tip_labels")?.params }));
const svg = readFileSync(await exportFile("#exportSvg", "fig.svg"), "utf8");
assert.equal((svg.match(/<clipPath id="tt-c\d+">/g) ?? []).length, 2, "每个画板一个裁剪区域");
const linkPath = svg.slice(svg.lastIndexOf("<path"));
assert.ok(svg.lastIndexOf("</g>\n<path") > svg.lastIndexOf('<clipPath id="tt-c1">'), "连线在两个画板之后、裁剪区域之外");
assert.equal((linkPath.match(/C[-\d.]+ [-\d.]+ [-\d.]+ [-\d.]+ [-\d.]+ [-\d.]+/g) ?? []).length, shownLinks, "连线以三次曲线写出");
assert.ok(svg.includes(`viewBox="0 0 ${stageSize.w} ${stageSize.h}"`), "SVG 与预览同尺寸");
for (const name of ["A", "H", "X", "Y"]) assert.ok(new RegExp(`>${name}</text>`).test(svg), `标签 ${name} 为文字`);
const sizes = new Set([...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => m[1]));
const pdfPath = await exportFile("#exportPdf", "fig.pdf");
const pdfText = execFileSync("pdftotext", [pdfPath, "-"], { encoding: "utf8" });
for (const name of ["A", "H", "X", "Y"]) assert.ok(pdfText.split(/\s+/).includes(name), `PDF 文字可提取 ${name}`);
const pdfInfo = execFileSync("pdfinfo", [pdfPath], { encoding: "utf8" });
const pageSize = /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(pdfInfo);
assert.ok(Math.abs(Number(pageSize[1]) - stageSize.w * 0.75) < 0.5 && Math.abs(Number(pageSize[2]) - stageSize.h * 0.75) < 0.5, `PDF 页面与预览比例一致 ${pageSize[0]}`);
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", pdfPath, join(dir, "fig-pdf")]);
execFileSync("rsvg-convert", ["-o", join(dir, "fig-svg.png"), join(dir, "fig.svg")]);
const pngPath = await exportFile("#exportPng", "fig.png");
const png = readFileSync(pngPath);
const pngW = png.readUInt32BE(16);
const pngH = png.readUInt32BE(20);
assert.deepEqual([pngW, pngH], [stageSize.w * 2, stageSize.h * 2], "PNG 为预览的 2 倍");
console.log("export font sizes", [...sizes].join(","));

// Labels of panel 1 drawn in another order do not change which tips are joined.
const pixels = async () => page.evaluate(() => {
  const c = document.getElementById("figLinks");
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
  return { n, hidden: c.hidden };
});
const px = await pixels();
assert.ok(!px.hidden && px.n > 200, `连线已绘制 ${px.n}`);

// Divider, zoom, pan and arrangement: the links follow the tips.
const split = await page.locator(".fig-split").boundingBox();
await page.mouse.move(split.x + split.width / 2, split.y + 200);
await page.mouse.down();
await page.mouse.move(split.x - 150, split.y + 200, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(100);
const s2 = await page.evaluate(() => window.taijitreeGui.figure.figure.split);
assert.ok(s2 < 0.45, `拖动分隔线 ${s2}`);
await checkAnchors("拖动分隔线后");

await page.evaluate(() => {
  const a = window.taijitreeGui.figure.panels[1].app;
  a.zoomBy(a.view.w / 2, a.view.h / 2, 1.3, 1.3);
  a.view.cx += 3 / a.view.sx;
  a.renderNow(true);
});
await page.waitForTimeout(100);
await checkAnchors("缩放平移后");

await page.click('#figArrange button[data-value="vertical"]');
await page.waitForTimeout(150);
st = await page.evaluate(() => window.taijitreeGui.figure.rects);
assert.ok(st[1].y > st[0].h && st[0].x === 0 && st[1].x === 0, "上下排列");
await checkAnchors("上下排列后");

// Selecting the clade (B, Y…) in panel 2 highlights its links.
const hot = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const B = f.panels[1].app;
  const t = B.tree;
  let a = -1;
  for (let i = 0; i < t.n; i++) if (t.labelText.slice(t.labelOff[i], t.labelOff[i + 1]) === "A") a = i;
  B.select(t.parent[a]);
  const c = f.cubics();
  return { hot: c.cubics.length - c.hot, total: c.cubics.length };
});
assert.deepEqual(hot, { hot: 2, total: 6 }, "选中 (A,Y) clade 时高亮 A–A 与 B–Y");

// Clicking panel 1 makes it the edited panel; its settings show again.
const box0 = await page.evaluate(() => window.taijitreeGui.figure.rects[0]);
const stageBox = await page.locator("#stage").boundingBox();
await page.mouse.click(stageBox.x + box0.x + 20, stageBox.y + box0.y + 20);
await page.waitForFunction(() => window.taijitreeGui.figure.active === 0);
assert.equal(await page.evaluate(() => document.querySelector('#layoutMode button.on').dataset.value), "rectangular", "侧栏跟随当前画板");

// Style and code.
await page.selectOption("#figLinkShape", "straight");
await page.fill("#figLinkWidth", "0.8");
await page.dispatchEvent("#figLinkWidth", "change");
const style = await page.evaluate(() => window.taijitreeGui.figure.link.style);
assert.equal(style.shape, "straight");
assert.equal(style.linewidth, 0.8);
await checkAnchors("直线");
await page.click("#codeToggle");
await page.waitForFunction(() => document.getElementById("codeText").textContent.includes("taijifigure"));
const code = await page.evaluate(() => document.getElementById("codeText").textContent);
for (const s of ["tree1 <- local({", "tree2 <- local({", 'taijifigure(arrange = "vertical"', 'add_tree_panel(tree1, id = "tree1")', 'add_tree_panel(tree2, id = "tree2")', 'add_panel_links(relations, from = "tree1", from_id = "left", to = "tree2", to_id = "right", shape = "straight", linewidth = 0.8)', 'readr::read_csv("relations.csv"', "add_circular_tree("]) assert.ok(code.includes(s), `代码包含 ${s}\n${code}`);

// Project: saved as a figure and restored with panels, layouts, links and styles.
const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.taijitreeGui.exportProject())]);
const projPath = join(dir, "fig.taijitree.gz");
await dl.saveAs(projPath);
await page.evaluate(() => window.taijitreeGui.figure.removePanel());
assert.equal(await page.evaluate(() => window.taijitreeGui.figure.count), 1);
assert.equal(await page.evaluate(() => document.getElementById("gl").style.left), "", "删除第二个画板后恢复单画板");
page.once("dialog", (d) => d.accept());
await page.setInputFiles("#projectFile", projPath);
await page.waitForFunction(() => document.getElementById("projectDlg") && !document.getElementById("projectDlg").hidden, null, { timeout: 5000 }).catch(() => {});
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.panels[1].app.tree?.n === 12);
const back = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  return { fig: f.figure, layouts: f.panels.map((p) => p.app.layout), n: f.panels.map((p) => p.app.tree.n), link: { from: f.link.fromCol, to: f.link.toCol, style: f.link.style, matched: f.link.match.from.length } };
});
assert.equal(back.fig.arrange, "vertical");
assert.ok(Math.abs(back.fig.split - s2) < 1e-9, "分隔位置恢复");
assert.deepEqual(back.layouts, ["rectangular", "circular"]);
assert.deepEqual(back.n, [8, 12]);
assert.deepEqual(back.link, { from: "left", to: "right", style: { ...style }, matched: 6 });
await checkAnchors("项目恢复后");
await page.waitForTimeout(600);
await page.screenshot({ path: join(dir, "restored.png") });

// A version-2 project still opens as one tree panel.
await page.evaluate(() => window.taijitreeGui.figure.removePanel());
const v2 = await page.evaluate(() => window.taijitreeGui.projectJson());
assert.equal(JSON.parse(v2).version, 2, "单画板仍保存为版本 2");
await page.evaluate(() => window.taijitreeGui.figure.addPanel("tree"));
const { gzipSync } = await import("node:zlib");
writeFileSync(join(dir, "v2.taijitree.gz"), gzipSync(v2));
await page.setInputFiles("#projectFile", join(dir, "v2.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 1, null, { timeout: 5000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 1);
assert.equal(await page.evaluate(() => window.taijitree.tree.n), 8, "版本 2 项目打开为单个树画板");

// A figure written by R (export_studio_project) opens with the same panels, layouts and links as R reports.
const rScript = `
devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE)
t1 <- ape::read.tree(text = ${JSON.stringify(tree1)})
t2 <- ape::read.tree(text = ${JSON.stringify(tree2)})
p1 <- taijitree(t1, verbose = FALSE) |> add_rectangular_tree() |> add_tip_labels()
p2 <- taijitree(t2, verbose = FALSE) |> add_fan_tree() |> add_tip_labels()
rel <- utils::read.csv(${JSON.stringify(join(dir, "relations.csv"))})
fig <- taijifigure(arrange = "vertical", split = 0.4) |> add_tree_panel(p1) |> add_tree_panel(p2) |>
  add_panel_links(rel, from = "tree1", from_id = "left", to = "tree2", to_id = "right", shape = "straight", color = "#1f77b4")
r <- fig$links[[1]]$report
export_studio_project(fig, ${JSON.stringify(join(dir, "r.taijitree.gz"))})
cat(jsonlite::toJSON(list(linked = length(r$linked), from = p1$tree$tip.label[r$from_tip], to = p2$tree$tip.label[r$to_tip])))
`;
writeFileSync(join(dir, "fig.R"), rScript);
const rOut = JSON.parse(execFileSync("Rscript", [join(dir, "fig.R")], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop());
await page.setInputFiles("#projectFile", join(dir, "r.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.link?.match);
const fromR = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const name = (t, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  const [A, B] = f.panels.map((p) => p.app.tree);
  return { fig: f.figure, layouts: f.panels.map((p) => p.app.layout), style: f.link.style, from: Array.from(f.link.match.from, (v) => name(A, v)), to: Array.from(f.link.match.to, (v) => name(B, v)), expr: window.taijitreeGui.hub.get(f.link.dataset).expr };
});
assert.deepEqual(fromR.fig, { arrange: "vertical", split: 0.4, legend: "panels", mergeLegends: false, legendStyle: null });
assert.deepEqual(fromR.layouts, ["rectangular", "fan"]);
assert.equal(fromR.style.shape, "straight");
assert.equal(fromR.style.color, "#1f77b4");
assert.equal(fromR.expr, "rel");
assert.equal(fromR.from.length, rOut.linked[0], "R 与 Studio 连接的关系数相同");
assert.deepEqual(fromR.from.map((a, i) => `${a}>${fromR.to[i]}`).sort(), rOut.from.map((a, i) => `${a}>${rOut.to[i]}`).sort(), "R 与 Studio 连接的 tip 对相同");
await page.click("#codeToggle").catch(() => {});
await page.waitForFunction(() => document.getElementById("codeText").textContent.includes("add_panel_links(rel"));
await page.waitForTimeout(400);
await page.screenshot({ path: join(dir, "from-r.png") });

await page.screenshot({ path: join(dir, "panels.png") });
assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-panels: ok", dir);
await browser.close();
