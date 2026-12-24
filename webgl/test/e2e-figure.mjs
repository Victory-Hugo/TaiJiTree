import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { mapColor } from "./gui.mjs";
import { generate } from "../tools/trees.mjs";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-figure-"));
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
const open = async (url, init) => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  if (init) await page.addInitScript(init);
  await page.goto(url);
  return page;
};
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// 1. Theme, axis, background colour, plot area ratio
const newick = generate("random", 60, 5);
let page = await open((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), newick);
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree")) a.removeLayer(l.id);
});
const code = async () => {
  await frames(page);
  return page.textContent("#codeText");
};
if ((await page.getAttribute("#gh-figure", "aria-expanded")) !== "true") await page.click("#gh-figure");
await page.selectOption("#themePreset", "tree2");
await frames(page);
assert.match(await code(), /\|>\n {2}adjust_tree_theme\("tree2"\)/);
const ticksShown = await page.evaluate(() => {
  const a = window.taijitree;
  a.renderNow(true);
  const { canvas: c, g } = window.tt.composite();
  const d = g.getImageData(0, 0, c.width, c.height).data;
  // Axis line: the row with the most near-black pixels.
  let best = 0;
  for (let y = 0; y < c.height; y++) {
    let n = 0;
    for (let x = 0; x < c.width; x++) {
      const i = (y * c.width + x) * 4;
      if (d[i] < 60 && d[i + 1] < 60 && d[i + 2] < 60) n++;
    }
    best = Math.max(best, n);
  }
  return best / c.width;
});
assert.ok(ticksShown > 0.5, `坐标轴横线横跨绘图区：占宽 ${(ticksShown * 100).toFixed(0)}%`);
// Tick labels agree with ggplot2 on the same data range (the R plot has only branches, the range is branch length +/- 5%).
const labels = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  return { depth: t.maxX[t.root], fs: a.theme.fontsize };
});
const svgFile = join(dir, "axis.svg");
await page.click("#exportMenu");
let [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
await dl.saveAs(svgFile);
const svg = readFileSync(svgFile, "utf8");
const studioLabels = [...svg.matchAll(/<text[^>]*>([-\d.e+]+)<\/text>/g)].map((m) => m[1]);
const ref = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
tr <- ape::read.tree(text = "${newick}")
x <- taijitree(tr, verbose = FALSE) |> add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE) |> adjust_tree_theme("tree2")
pp <- ggplot2::ggplot_build(x$plot)$layout$panel_params[[1]]
b <- pp$x$breaks
cat("LABELS:", pp$x$get_labels()[!is.na(b)], "\\n")
`);
const rLabels = ref.split("\n").find((l) => l.startsWith("LABELS:")).slice(7).trim().split(" ");
assert.deepEqual(studioLabels.filter((s) => /^[-\d.e+]+$/.test(s)), rLabels, "刻度标签与 R 一致");
assert.ok(!svg.includes(">x</text>"), "坐标轴不显示内部列名 x");

// Background colour: used by the picture, SVG and PDF.
await page.evaluate(() => window.taijitree.setTheme({ bgcolor: "#EEF2FF" }));
await frames(page);
assert.match(await code(), /adjust_tree_theme\("tree2", bgcolor = "#EEF2FF"\)/);
const corner = await page.evaluate(() => {
  window.taijitree.renderNow(true);
  const { g } = window.tt.composite();
  return Array.from(g.getImageData(3, 3, 1, 1).data.slice(0, 3));
});
assert.deepEqual(corner, [0xee, 0xf2, 0xff]);
await page.click("#exportMenu");
[dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
await dl.saveAs(svgFile);
assert.match(readFileSync(svgFile, "utf8"), /<rect width="[\d.]+" height="[\d.]+" fill="#eef2ff"\/>/);
await page.click("#exportMenu");
[dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportPdf")]);
const pdfFile = join(dir, "bg.pdf");
await dl.saveAs(pdfFile);
execFileSync("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-r36", "-sDEVICE=png16m", `-sOutputFile=${join(dir, "bg.png")}`, pdfFile]);
const pdfCorner = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return Array.from(g.getImageData(2, 2, 1, 1).data.slice(0, 3));
}, readFileSync(join(dir, "bg.png")).toString("base64"));
assert.ok(pdfCorner.every((v, i) => Math.abs(v - [0xee, 0xf2, 0xff][i]) <= 2), `PDF 背景 ${pdfCorner}`);

// Non-linear layouts: no axis is drawn and a hint is shown.
await page.click('#layoutMode button[data-value="circular"]');
await frames(page);
assert.match(await page.textContent("#codeNotes"), /坐标轴/);
await page.click('#layoutMode button[data-value="rectangular"]');

// Plot area ratio: 80 x 40 mm -> aspect ratio 2.
await page.check("#panelOn");
await page.fill("#panelWidth", "80");
await page.dispatchEvent("#panelWidth", "change");
await page.fill("#panelHeight", "40");
await page.dispatchEvent("#panelHeight", "change");
await frames(page);
const aspect = await page.evaluate(() => {
  const a = window.taijitree;
  a.fit();
  const r = a.view.region();
  return { ratio: r.w / r.h, treeW: a.tree.maxX[a.tree.root] * a.view.sx, treeH: (a.lay.rows - 1) * a.view.sy };
});
assert.ok(Math.abs(aspect.ratio - 2) < 1e-9);
assert.ok(aspect.treeW / aspect.treeH > 1.4 && aspect.treeW / aspect.treeH < 2.4, `树按 2:1 的区域铺开 ${aspect.treeW / aspect.treeH}`);
assert.match(await code(), /adjust_size\(width = 80, height = 40\)/);
const sizeOut = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${(await code()).replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
cat("SIZE:", g$width, g$height, g$unit, g$theme_params$preset, g$theme_params$bgcolor, "\\n")
`);
assert.match(sizeOut, /SIZE: 80 40 mm tree2 #EEF2FF/);
await page.close();

// 2. Legend position offset and title font
page = await open((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
const labelsOf = (nw) => [...nw.matchAll(/(t\d+):/g)].map((m) => m[1]);
await page.evaluate((t) => window.taijitree.load(t), newick);
const names = labelsOf(newick);
const csv = join(dir, "grp.csv");
writeFileSync(csv, ["label,grp", ...names.map((l, i) => `${l},${["a", "b", "c"][i % 3]}`)].join("\n"));
if ((await page.getAttribute("#gh-legend", "aria-expanded")) !== "true") await page.click("#gh-legend");
await page.setInputFiles("#dvImportFile", csv);
await page.waitForFunction(() => window.taijitree.extraData.has("t1"));
await page.evaluate(() => {
  const a = window.taijitree;
  a.selectLayer(a.layers.find((l) => l.type === "tip_labels").id);
});
await mapColor(page, "tipLabels", "t1", "grp");
await frames(page);
const legendBox = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    a.renderNow(true);
    const { canvas: c, g } = window.tt.composite();
    const d = g.getImageData(0, 0, c.width, c.height).data;
    // Legend swatch: one of the three colours of the categorical palette, taking the bounding box of the rightmost column;
    // swatches are solid 11 px squares and text strokes are much thinner, so only coloured horizontal runs of 9 px or more are taken.
    const colored = (x, y) => {
      const i = (y * c.width + x) * 4;
      return Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 90;
    };
    let x0 = Infinity;
    let y0 = Infinity;
    for (let y = 0; y < c.height; y++) {
      let run = 0;
      for (let x = 0; x < c.width; x++) {
        run = colored(x, y) ? run + 1 : 0;
        if (run >= 9) {
          x0 = Math.min(x0, x - run + 1);
          y0 = Math.min(y0, y);
        }
      }
    }
    return { x0, y0 };
  });
const before = await legendBox();
await page.fill("#legendHjust", "-10");
await page.dispatchEvent("#legendHjust", "change");
await page.fill("#legendVjust", "-5");
await page.dispatchEvent("#legendVjust", "change");
await frames(page);
const after = await legendBox();
const mm = 96 / 25.4;
assert.ok(Math.abs(before.x0 - after.x0 - 10 * mm) < 3, `图例向左移 10 mm：${before.x0} -> ${after.x0}`);
assert.ok(Math.abs(after.y0 - before.y0 - 5 * mm) < 3, `图例向下移 5 mm：${before.y0} -> ${after.y0}`);
await page.fill("#legendTitleSize", "9");
await page.dispatchEvent("#legendTitleSize", "change");
await page.selectOption("#legendTitleFace", "italic");
await page.evaluate(() => window.taijitree.setLegend({ titles: { grp: "Group" } }));
await frames(page);
const text = await code();
assert.match(text, /adjust_legend_title\("Group", fontsize = 9, face = "italic", field = "grp"\)/);
assert.match(text, /adjust_legend_position\("right", hjust = -10, vjust = -5\)/);
const legendOut = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
tr <- ape::read.tree(text = "${newick}")
dat <- data.frame(node = seq_len(60 + tr$Nnode), grp = rep(c("a","b","c"), length.out = 60 + tr$Nnode))
x <- taijitree(tr, verbose = FALSE) |> add_extra_data(dat, quiet = TRUE) |> add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE) |> add_tip_labels(color = grp) |>
  adjust_legend_title("Group", fontsize = 9, face = "italic", field = "grp") |> adjust_legend_position("right", hjust = -10, vjust = -5)
w <- show_webgl(x)$x$legend
cat("LEGEND:", w$hjust, w$vjust, w$titleStyle$fontsize, w$titleStyle$face, "\\n")
`);
assert.match(legendOut, /LEGEND: -10 -5 9 italic/);
await page.close();

// 3. R -> Studio: theme, plot area and legend settings are sent with the widget
const html = join(dir, "w.html");
run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(4)
tr <- ape::rtree(30)
dat <- data.frame(node = seq_len(30 + tr$Nnode), v = runif(30 + tr$Nnode))
x <- taijitree(tr, verbose = FALSE) |> add_extra_data(dat, quiet = TRUE) |> add_rectangular_tree(color = v, show_all_tip = TRUE) |>
  adjust_tree_theme("dendrogram", bgcolor = "grey95", fgcolor = "navy", fontsize = 8) |> adjust_size(width = 60, height = 30, unit = "mm") |>
  adjust_legend_position("bottom", hjust = 4, vjust = 2) |> adjust_legend_title(fontsize = 10, face = "bold.italic", color = "firebrick") |>
  adjust_branch_line("dash")
htmlwidgets::saveWidget(show_webgl(x, elementId = "tt", gui = true), "${html}", selfcontained = FALSE)
`.replace("gui = true", "gui = TRUE"));
page = await open(pathToFileURL(html).href, () => {
  let api;
  Object.defineProperty(window, "TaijitreeWebGL", {
    configurable: true,
    get: () => api,
    set: (x) => {
      api = { ...x, mountGui: (...a) => ((window.__tt = x.mountGui(...a).app), { app: window.__tt, resize() {}, destroy() {} }) };
    },
  });
});
await page.waitForFunction(() => window.__tt?.tree);
const fromR = await page.evaluate(() => {
  const a = window.__tt;
  return { theme: a.theme, panel: a.figure, aspect: a.view.aspect, legend: { ...a.legend }, line: a.branchLine };
});
assert.deepEqual(fromR.theme, { preset: "dendrogram", bgcolor: "#F2F2F2", fgcolor: "#000080", fontsize: 8 });
assert.deepEqual(fromR.panel, { width: 60, height: 30, unit: "mm" });
assert.equal(fromR.aspect, 2);
assert.equal(fromR.legend.position, "bottom");
assert.equal(fromR.legend.hjust, 4);
assert.equal(fromR.legend.vjust, 2);
assert.deepEqual(fromR.legend.titleStyle, { fontsize: 10, face: "bold.italic", color: "firebrick" });
assert.equal(fromR.line.linetype, "dashed");
await page.waitForSelector("#codeText");
await frames(page);
const regenerated = await page.textContent("#codeText");
assert.match(regenerated, /adjust_size\(width = 60, height = 30\)/);
assert.match(regenerated, /adjust_tree_theme\("dendrogram", bgcolor = "#F2F2F2", fgcolor = "#000080", fontsize = 8, legend\.text = ggplot2::element_text\(colour = "#000080"\)[^\n]*legend\.key = ggplot2::element_rect\(fill = "#F2F2F2", colour = NA\)\)/);
assert.match(regenerated, /adjust_legend_position\("bottom", hjust = 4, vjust = 2\)/);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-figure ok：坐标轴与刻度标签对 R 一致、背景色（画面 / SVG / PDF）、绘图区比例、图例偏移与标题字体、R → Studio 保留设置");
