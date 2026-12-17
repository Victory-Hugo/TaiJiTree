import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { mapColor } from "./gui.mjs";
import { generate } from "../tools/trees.mjs";
import { installHelpers } from "./layerhelp.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-text-"));
const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const errors = [];
const open = async (url) => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(url);
  return page;
};
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// 1. Studio: add from the node popup and layer menu; the generated R code rerun in R gives the same nodes and text
let page = await open((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
await installHelpers(page);
const newick = generate("random", 40, 4);
await page.evaluate((t) => window.taijitree.load(t), newick);
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});
const node = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n + 2; v < a.tree.N; v++) if (a.tree.tipCount[v] > 4) return v;
});
await page.evaluate((v) => window.taijitree.select(v), node);
await page.waitForSelector("#props:not([hidden])");
await page.click("#propsText");
await frames(page);
assert.equal(await page.isVisible("#nodeTextList .wedge-edit:not([hidden]) #annotationText-text"), true, "新图层被选中，在节点文字栏目中原位展开编辑");
assert.equal(await page.isVisible("#grp-annotationText"), false);
await page.fill("#annotationText-text", "Hello");
await page.dispatchEvent("#annotationText-text", "change");
await page.selectOption("#layerAdd", "annotation_text");
await frames(page);
assert.equal(await page.inputValue("#annotationText-source"), "node", "菜单添加的默认：内部节点标注节点号");
await page.fill("#annotationText-fontsize", "5");
await page.dispatchEvent("#annotationText-fontsize", "change");
await page.fill("#annotationText-vjust", "1");
await page.dispatchEvent("#annotationText-vjust", "change");
const state = await page.evaluate(() => {
  const a = window.taijitree;
  const layers = a.layers.filter((l) => l.type === "annotation_text");
  return layers.map((l) => ({ n: a.built.get(l.id).targets.nodes.length, labels: a.built.get(l.id).targets.labels.slice(0, 3), scope: l.params.scope }));
});
assert.deepEqual(state[0], { n: 1, labels: ["Hello"], scope: "nodes" });
assert.equal(state[1].scope, "internal");
assert.equal(state[1].n, await page.evaluate(() => window.taijitree.tree.N - window.taijitree.tree.n), "每个内部节点一段文字");
await frames(page);
const code = await page.textContent("#codeText");
assert.match(code, /add_annotation_text\(label = "Hello", data = filter_rows\(node %in% c\(ape::getMRCA\(tree, c\("[^"]+", "[^"]+"\)\)\)\)\)/);
assert.match(code, /add_annotation_text\(label = node, data = filter_rows\(!isTip\), fontsize = 5, vjust = 1\)/);
const studioNodes = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  return a.layers.filter((l) => l.type === "annotation_text").map((l) => Array.from(a.built.get(l.id).targets.nodes, (u) => u + 1).sort((p, q) => p - q));
});
const out = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
for (l in Filter(function(l) l$type == "annotation_text", g$layers)) cat("NODES:", sort(l$params$nodes), "\\n")
invisible(ggplot2::ggplot_build(g$plot))
`);
const rNodes = out.split("\n").filter((l) => l.startsWith("NODES:")).map((l) => l.slice(6).trim().split(" ").map(Number));
assert.deepEqual(rNodes[1], studioNodes[1], "内部节点文字：节点与 R 一致");
assert.equal(rNodes[0].length, 1);

// Text appears on screen and in SVG
const svgSaved = async (target) => {
  await target.click("#exportMenu");
  const [dl] = await Promise.all([target.waitForEvent("download"), target.click("#exportSvg")]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return (await import("node:fs")).readFileSync(file, "utf8");
};
const svg = await svgSaved(page);
assert.match(svg, />Hello<\/text>/, "SVG 含固定文字");
assert.ok((svg.match(/<text /g) ?? []).length >= 1 + (studioNodes[1].length > 0 ? 1 : 0), "SVG 含节点文字");
const nodeShown = await page.evaluate((v) => {
  const a = window.taijitree;
  a.renderNow(true);
  const [x, y] = a.scene.point(v);
  const { g } = window.tt.composite();
  const dpr = a.canvas.width / a.view.w;
  const px = Math.round(((x - a.view.cx) * a.view.sx + a.view.w / 2) * dpr);
  const py = Math.round(a.view.screenY(y) * dpr);
  const d = g.getImageData(px - 20 * dpr, py - 14 * dpr, 40 * dpr, 28 * dpr).data;
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100) dark++;
  return dark;
}, node);
assert.ok(nodeShown > 20, `节点旁有文字像素 ${nodeShown}`);

// 2. Data column as text and colour: import CSV, map by field
const labels = await page.evaluate(() => {
  const a = window.taijitree;
  return Array.from({ length: a.tree.n }, (_, i) => a.tree.labelText.slice(a.tree.labelOff[i], a.tree.labelOff[i + 1]));
});
const csv = join(dir, "meta.csv");
writeFileSync(csv, ["label,support,grp", ...labels.map((l, i) => `${l},${(i * 7) % 100},${["a", "b", "c"][i % 3]}`)].join("\n"));
await page.setInputFiles("#dvImportFile", csv);
await page.waitForFunction(() => window.taijitree.extraData.size > 0);
const tid = await page.evaluate(() => [...window.taijitree.extraData.keys()].at(-1));
await frames(page);
await page.evaluate((id) => {
  const a = window.taijitree;
  const l = a.layers.filter((l) => l.type === "annotation_text")[1];
  a.selectLayer(l.id);
  a.setLayerParams(l.id, { scope: "tips", source: "field", data: id, field: "support" });
}, tid);
await frames(page);
assert.equal(await page.inputValue("#annotationText-field"), "support");
assert.equal(await page.inputValue("#annotationText-data"), tid);
await mapColor(page, "annotationText", tid, "grp");
await frames(page);
const mapped = await page.evaluate(() => {
  const a = window.taijitree;
  const l = a.layers.filter((l) => l.type === "annotation_text")[1];
  return { colors: new Set(Array.from({ length: a.tree.n }, (_, i) => Array.from(l.params.rgba.subarray(i * 4, i * 4 + 4)).join(","))).size, sample: a.built.get(l.id).targets.labels.slice(0, 2), mapped: l.params.mapped };
});
assert.equal(mapped.mapped, true);
assert.equal(mapped.colors, 3, "按分类字段着色");
assert.deepEqual(mapped.sample, ["0", "7"]);
assert.match(await page.textContent("#codeText"), /add_annotation_text\(label = support, data = filter_rows\(isTip\), fontsize = 5, color = grp, vjust = 1\)/);
await page.close();

// 3. R -> Studio: nodes and text evaluated by R are sent down and the original expression is written back to the code
const html = join(dir, "w.html");
run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(3)
tr <- ape::rtree(30)
dat <- data.frame(node = seq_len(30 + tr$Nnode), bootstrap = round(runif(30 + tr$Nnode) * 100))
x <- taijitree(tr, verbose = FALSE) |> add_extra_data(dat, quiet = TRUE) |>
  add_rectangular_tree(show_all_tip = TRUE) |>
  add_annotation_text(label = bootstrap, data = filter_rows(!isTip, bootstrap > 70), fontsize = 4, color = bootstrap, label_box = TRUE, fill_color = "grey90")
saveRDS(x, "${join(dir, "x.rds")}")
htmlwidgets::saveWidget(show_webgl(x, elementId = "tt", gui = TRUE), "${html}", selfcontained = FALSE)
`);
page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript(() => {
  let api;
  Object.defineProperty(window, "TaijitreeWebGL", {
    configurable: true,
    get: () => api,
    set: (x) => {
      api = { ...x, mountGui: (...a) => ((window.__tt = x.mountGui(...a).app), { app: window.__tt, resize() {}, destroy() {} }) };
    },
  });
});
await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => window.__tt?.tree);
const fromR = await page.evaluate(() => {
  const a = window.__tt;
  const l = a.layers.find((l) => l.type === "annotation_text");
  const t = a.built.get(l.id).targets;
  return { n: t.nodes.length, labels: t.labels.slice(0, 3), box: l.params.box, codeData: l.params.codeData, mapped: l.params.mapped, nodes: Array.from(t.nodes, (u) => a.tree.nodeId[u]).sort((p, q) => p - q) };
});
const want = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
x <- readRDS("${join(dir, "x.rds")}")
l <- Filter(function(l) l$type == "annotation_text", x$layers)[[1]]
cat("NODES:", sort(l$params$nodes), "\\n")
cat("LABELS:", head(l$params$labels, 3), "\\n")
`);
const field = (k) => want.split("\n").find((l) => l.startsWith(k + ":")).slice(k.length + 1).trim();
assert.deepEqual(fromR.nodes, field("NODES").split(" ").map(Number), "Studio 收到的节点与 R 选中的一致");
assert.deepEqual(fromR.labels, field("LABELS").split(" "));
assert.equal(fromR.box, true);
assert.equal(fromR.codeData, "filter_rows(!isTip, bootstrap > 70)");
await page.waitForSelector("#codeText");
await frames(page);
const regenerated = await page.textContent("#codeText");
assert.match(regenerated, /add_annotation_text\(label = bootstrap, data = filter_rows\(!isTip, bootstrap > 70\), fontsize = 4, color = bootstrap, label_box = TRUE, fill_color = "grey90"\)/);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-text ok：节点浮窗与图层菜单添加、字段文字与映射着色、R 重跑节点一致、R → Studio 保留节点、文字与原表达式");
