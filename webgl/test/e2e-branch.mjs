import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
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
const dir = mkdtempSync(join(tmpdir(), "tt-branch-"));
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
await page.evaluate((t) => window.taijitree.load(t), "((a:1,b:1)x:1,((c:1,d:1)y:1,e:2)z:1):0.3;");
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
  a.applyLineWidth(2);
});
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
const branchesOpen = async () => {
  if ((await page.getAttribute("#gh-branches", "aria-expanded")) !== "true") await page.click("#gh-branches");
};
await branchesOpen();

// The root branch length is kept: ":0.3" in Newick becomes the default length of the root branch.
assert.equal(await page.evaluate(() => window.taijitree.tree.rootEdge), 0.3);
await page.selectOption("#layerAdd", "root_edge");
await frames();
assert.equal(await page.inputValue("#rootEdgeLen"), "0.3", "根部分支默认取树文件中的根枝长度");
assert.match(await code(), /add_root_edge\(rootedge = 0\.3\)/);
await page.evaluate(() => window.taijitree.removeLayer(window.taijitree.activeLayer));

// Branch length mode: with equal branch lengths all tips align and the code writes branch.length = "none".
const xs = () => page.evaluate(() => { const t = window.taijitree.tree; return Array.from({ length: t.n }, (_, v) => t.x[v]); });
const before = await xs();
assert.notEqual(new Set(before).size, 1, "原树 tip 深度不同");
await page.selectOption("#branchLengthMode", "none");
await frames();
assert.equal(new Set(await xs()).size, 1, "cladogram：tip 对齐");
assert.match(await code(), /taijitree\(tree, branch\.length = "none"\)/);
await page.selectOption("#branchLengthMode", "fixed");
await page.fill("#branchLengthValue", "0.5");
await page.dispatchEvent("#branchLengthValue", "change");
await frames();
assert.match(await code(), /taijitree\(tree, branch\.length = 0\.5\)/);
assert.deepEqual(await page.evaluate(() => Array.from(window.taijitree.tree.branch).filter((b) => b !== 0)), Array(8).fill(0.5));
await page.selectOption("#branchLengthMode", "tree");
await frames();
assert.deepEqual(await xs(), before, "切回按树文件");

// Line type and cap: a dashed line shows gaps on screen, SVG splits the line by pattern, the code writes adjust_branch_line / lineend.
await page.evaluate((t) => window.taijitree.load(t), generate("random", 30, 4));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
  a.applyLineWidth(2);
  a.fit();
  a.renderNow(true);
});
const runs = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    a.renderNow(true);
    const { canvas: c, g } = window.tt.composite();
    const dpr = c.width / a.view.w;
    // Sample pixel by pixel along the longest horizontal branch and count dark runs.
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let best = 0;
    let bestRuns = 0;
    for (let y = 0; y < c.height; y++) {
      let inRun = false;
      let runsHere = 0;
      let dark = 0;
      for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4;
        const on = d[i] < 120 && d[i + 1] < 120 && d[i + 2] < 120;
        if (on && !inRun) runsHere++;
        inRun = on;
        if (on) dark++;
      }
      if (dark > best) (best = dark), (bestRuns = runsHere);
    }
    return { dark: best, runs: bestRuns };
  });
const solid = await runs();
await page.selectOption("#branchLinetype", "dashed");
await frames();
const dashed = await runs();
assert.ok(dashed.runs > solid.runs + 2, `虚线使水平枝出现多个间断：${solid.runs} -> ${dashed.runs}`);
let text = await code();
assert.match(text, /add_rectangular_tree\([^)]*\) \|>\n {2}adjust_branch_line\(type = "dashed"\)/);
await page.selectOption("#branchLineend", "butt");
await frames();
assert.match(await code(), /add_rectangular_tree\([^)]*lineend = "butt"[^)]*\)/);

await page.click("#exportMenu");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
const svgFile = join(dir, "dash.svg");
await dl.saveAs(svgFile);
const svg = readFileSync(svgFile, "utf8");
assert.match(svg, /stroke-linecap="butt"/);
const segs = (svg.match(/M[\d.]+ [\d.]+L/g) ?? []).length;
assert.ok(segs > 100, `SVG 中的虚线被拆成线段 ${segs}`);

// Rerun in R: line type and cap are written to the R object.
text = await code();
writeFileSync(
  join(dir, "check.R"),
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
cat("LINE:", g$branch_linetype, g$layout_params$lineend, "\\n")
invisible(ggplot2::ggplot_build(g$plot))
`
);
const out = execFileSync("Rscript", [join(dir, "check.R")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
assert.match(out, /LINE: dashed butt/);

// Line type blank draws no branch.
await page.selectOption("#branchLinetype", "blank");
await frames();
const ink = await page.evaluate(() => {
  const a = window.taijitree;
  a.renderNow(true);
  const { canvas: c, g } = window.tt.composite();
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 31) < 14 && Math.abs(d[i + 1] - 36) < 14 && Math.abs(d[i + 2] - 51) < 14 && d[i + 2] - d[i] > 12) n++;
  return n;
});
assert.equal(ink, 0, "blank 线型不绘制分支");
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-branch ok：根枝长度、分支长度模式、虚线与端帽（画面、SVG、R 重跑）");
