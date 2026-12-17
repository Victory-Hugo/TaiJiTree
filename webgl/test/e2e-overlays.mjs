import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openGroups } from "./gui.mjs";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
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
await openGroups(page, "tipLabels", "tipLines", "nodeLabels", "branchLengths", "rootPoint", "rootEdge");
await page.evaluate((t) => window.taijitree.load(t), generate("random", 60, 3));
await page.evaluate(() => window.tt.style("tipPoints", { on: false }));

const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
const change = async (sel, value) => {
  await page.fill(sel, value);
  await page.dispatchEvent(sel, "change");
  await frames();
};
// Number of non-transparent pixels close to rgb in the overlay (text and lines); with source = "composite" the composited screen result is counted.
const count = (rgb, tol = 12, source = "overlay") =>
  page.evaluate(
    ([rgb, tol, source]) => {
      window.taijitree.renderNow(true);
      const { canvas: c, g } = source === "composite" ? window.tt.composite() : (() => {
        const src = document.getElementById("labels");
        const canvas = document.createElement("canvas");
        canvas.width = src.width;
        canvas.height = src.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(src, 0, 0);
        return { canvas, g: ctx };
      })();
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let hit = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] === 0) continue;
        if (Math.abs(px[i] - rgb[0]) <= tol && Math.abs(px[i + 1] - rgb[1]) <= tol && Math.abs(px[i + 2] - rgb[2]) <= tol) hit++;
      }
      return hit;
    },
    [rgb, tol, source]
  );
// Show a layer of the given kind (add it on top if missing) and select it; the parameter panel opens; hiding does not delete the layer.
const show = async (key) => {
  await page.evaluate((k) => window.taijitree.selectLayer(window.tt.style(k, { on: true })), key);
  await frames();
};
const hide = async (key) => {
  await page.evaluate((k) => window.tt.style(k, { on: false }), key);
  await frames();
};
const layouts = ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"];
const use = async (layout) => {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await frames();
};

// Tip guide lines: inherit the label colour by default; custom colour, line type and line width.
await show("tipPointLines");
assert.match(await code(), /add_tip_labels\(\) \|>\n  add_tip_point_lines\(\)/, "默认只写 add_tip_point_lines()");
await page.uncheck("#tipPointLinesInherit");
await page.fill("#tipPointLinesColor", "#ff0000");
await page.selectOption("#tipPointLinesType", "dashed");
await change("#tipPointLinesSize", "0.8");
assert.match(await code(), /add_tip_point_lines\(type = "dashed", linewidth = 0.8, color = "#FF0000"\)/);
for (const layout of layouts) {
  await use(layout);
  assert.ok((await count([255, 0, 0])) > 20, `${layout}: 引导线可见`);
}
await use("rectangular");
await page.check("#tipPointLinesInherit");
await show("tipLabels");
await page.fill("#tipLabelsColor", "#00aa00");
assert.ok((await count([0, 170, 0])) > 20, "继承标签颜色");
assert.doesNotMatch(await code(), /add_tip_point_lines\([^)]*color/);
await hide("tipPointLines");
await page.fill("#tipLabelsColor", "#000000");

// Tip label hjust / vjust
await change("#tipLabelsHjust", "0.5");
await change("#tipLabelsVjust", "1");
assert.match(await code(), /add_tip_labels\(hjust = 0.5, vjust = 1\)/);
await use("fan");
assert.equal(await page.isDisabled("#tipLabelsHjust"), true, "极坐标布局不使用 hjust");
await use("rectangular");
await page.fill("#tipLabelsHjust", "");
await page.dispatchEvent("#tipLabelsHjust", "change");
await page.fill("#tipLabelsVjust", "");
await page.dispatchEvent("#tipLabelsVjust", "change");
assert.doesNotMatch(await code(), /hjust|vjust/);

// Node labels, branch lengths
await show("nodeLabels");
await page.fill("#nodeLabelsColor", "#0000ff");
await change("#nodeLabelsHjust", "0");
assert.match(await code(), /add_node_labels\(color = "#0000FF", hjust = 0\)/);
for (const layout of layouts) {
  await use(layout);
  assert.ok((await count([0, 0, 255], 60)) > 20, `${layout}: 节点标签可见`);
}
await use("rectangular");
await show("branchLengths");
await page.fill("#branchLengthsColor", "#00c800");
await change("#branchLengthsDigits", "2");
await change("#branchLengthsVjust", "-0.5");
assert.match(await code(), /add_branch_lengths\(digits = 2, color = "#00C800", vjust = -0.5\)/);
for (const layout of ["rectangular", "slanted"]) {
  await use(layout);
  assert.ok((await count([0, 200, 0], 60)) > 20, `${layout}: 分支长度可见`);
}
await use("fan");
assert.equal(await page.isDisabled("#branchLengthsDigits"), true, "非线性布局禁用分支长度");
assert.equal(await count([0, 200, 0], 60), 0, "非线性布局不绘制分支长度");
assert.match(await page.textContent("#codeNotes"), /分支长度/);
assert.doesNotMatch(await code(), /add_branch_lengths/);
await use("rectangular");
const lengths = await page.evaluate(() => {
  const a = window.taijitree;
  return [a.tree.branch[0], a.tree.branch[a.tree.n + 1]].map((x) => String(Number(x.toFixed(2))));
});
assert.ok(lengths.every((s) => /^\d/.test(s)));
await hide("nodeLabels");
await hide("branchLengths");

// Root node marker and root branch
await show("rootPoint");
await page.fill("#rootPointColor", "#aa00aa");
await change("#rootPointSize", "6");
assert.match(await code(), /add_root_point\(size = 6, color = "#AA00AA"\)/);
for (const layout of layouts) {
  await use(layout);
  assert.ok((await count([170, 0, 170], 30, "composite")) > 10, `${layout}: 根节点标记可见`);
}
await use("rectangular");
await show("rootEdge");
await page.fill("#rootEdgeColor", "#ff8800");
await change("#rootEdgeLen", "0.3");
await change("#rootEdgeSize", "1");
await page.selectOption("#rootEdgeType", "dotted");
await change("#rootEdgeAlpha", "0.8");
assert.match(await code(), /add_root_edge\(rootedge = 0.3, color = "#FF8800", linewidth = 1, type = "dotted", alpha = 0.8\)/);
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial"]) {
  await use(layout);
  assert.ok((await count([255, 136, 0], 40)) > 5, `${layout}: 根部分支可见`);
}
await use("ape");
assert.equal(await page.isDisabled("#rootEdgeLen"), true, "无根布局不支持根部分支");
assert.equal(await count([255, 136, 0], 40), 0);
assert.match(await page.textContent("#codeNotes"), /根部分支/);
await use("rectangular");

// Layers still hold after collapse and zoom
await page.evaluate(() => {
  const a = window.taijitree;
  let v = a.tree.n + 1;
  while (a.tree.tipCount[v] < 6 || v === a.tree.root) v++;
  a.toggleCollapse(v);
  a.view.sx *= 2;
  a.renderNow(true);
});
await show("nodeLabels");
assert.equal(await page.evaluate(() => window.taijitree.lay.hidden.length > 0), true);
await hide("nodeLabels");
await page.evaluate(() => window.taijitree.expandAll());
await page.waitForFunction(() => !window.taijitree.ticking);

// Export: SVG contains the lines and text of all layers, dashed lines are split into solid segments
await show("tipPointLines");
await show("nodeLabels");
await show("branchLengths");
const dir = mkdtempSync(join(tmpdir(), "tt-overlays-"));
const save = async (id) => {
  await page.click("#exportMenu");
  if (id === "#exportSvgFull") {
    await page.click(id);
    id = "#exportSvgFullRun";
  }
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
};
const svg = readFileSync(await save("#exportSvg"), "utf8");
assert.ok(svg.includes('stroke="#ff0000"') || svg.includes('stroke="#ff8800"'), "SVG 含引导线或根部分支");
assert.ok(/<text[^>]*fill="#0000ff"/.test(svg), "SVG 含节点标签");
assert.ok(/<text[^>]*fill="#00c800"/.test(svg), "SVG 含分支长度");
const pdf = readFileSync(await save("#exportPdf"));
assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
const fullSvg = readFileSync(await save("#exportSvgFull"), "utf8");
assert.ok(/<text[^>]*fill="#00c800"/.test(fullSvg), "完整树 SVG 含分支长度");

// The generated R code can be rerun
const text = await code();
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
cat("LAYERS:", length(g$plot$layers), "\\n")
g |> save_plot(file.path("${dir}", "check.pdf"), view_plot = FALSE)
cat("OK\\n")`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
assert.match(out, /OK/);

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-overlays ok");
