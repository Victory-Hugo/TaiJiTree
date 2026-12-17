import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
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
const dir = mkdtempSync(join(tmpdir(), "tt-link-"));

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
await openProps(page);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), generate("random", 60, 5));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const screenOf = (v) =>
  page.evaluate((v) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(v);
    const box = a.canvas.getBoundingClientRect();
    return [box.left + (x - a.view.cx) * a.view.sx + a.view.w / 2, box.top + a.view.screenY(y)];
  }, v);

// Interaction on the tree: select a node -> link... -> click another node
const [a, b] = [2, 40];
await page.evaluate((v) => window.taijitree.select(v), a);
await page.waitForSelector("#props:not([hidden])");
await page.click("#propsLink");
assert.equal(await page.isVisible("#pickHint"), true, "进入连线模式时给出提示");
await page.waitForSelector("#props", { state: "hidden" });
const [bx, by] = await screenOf(b);
await page.mouse.click(bx, by);
await frames();
assert.equal(await page.isVisible("#pickHint"), false);
assert.equal(await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "link").length), 1);
assert.deepEqual(await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "link").params.pairs), [[a, b]]);
assert.equal(await page.isVisible("#grp-link"), true, "新图层被选中，参数区打开");
// Esc cancels
await page.evaluate((v) => window.taijitree.select(v), 5);
await page.waitForSelector("#props:not([hidden])");
await page.click("#propsLink");
await page.keyboard.press("Escape");
assert.equal(await page.isVisible("#pickHint"), false);
assert.equal(await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "link").length), 1);

// Add another one (multiple instances) with independent parameters
await page.evaluate(() => window.taijitree.addLayer("link", { pairs: [[10, 30]] }));
await frames();
await page.fill("#link-curve", "-0.4");
await page.dispatchEvent("#link-curve", "change");
await page.fill("#link-color", "#ff0000");
await page.dispatchEvent("#link-color", "input");
await page.selectOption("#link-linetype", "dashed");
await page.fill("#link-linewidth", "1");
await page.dispatchEvent("#link-linewidth", "change");
const params = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "link").map((l) => [l.params.curve, l.params.color, l.params.linetype]));
assert.deepEqual(params, [[0.5, "#000000", "solid"], [-0.4, "#FF0000", "dashed"]]);
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
let text = await code();
assert.match(text, /add_link\(begin = which\(tree\$tip\.label == "[^"]+"\), end = which\(tree\$tip\.label == "[^"]+"\)\)/);
assert.match(text, /add_link\(begin = [^\n]*curve = -0\.4, color = "#FF0000", linewidth = 1, type = "dashed"\)/);

// Visible in every layout (dark or red curve pixels), polar layouts show the "bend direction" option; rerun in R gives the same layers and end points
const reds = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    a.renderNow(true);
    const { canvas: c, g } = window.tt.composite();
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) n++;
    return n;
  });
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await frames();
  assert.ok((await reds()) > 40, `${layout}: 红色虚线连线可见`);
  const polar = ["fan", "circular", "inward_circular", "radial"].includes(layout);
  assert.equal(await page.isVisible("#link-direction"), polar, `${layout}: 弯向选项只在极坐标布局出现`);
}
await page.click(`#layoutMode button[data-value="circular"]`);
await page.selectOption("#link-direction", "outward");
text = await code();
assert.match(text, /add_link\([^\n]*direction = "outward"[^\n]*\)/);
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
for (l in Filter(function(l) l$type == "link", g$layers)) cat("LINK:", l$params$begin, l$params$end, l$params$direction, l$params$type, "\\n")
invisible(ggplot2::ggplot_build(g$plot))
`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const rows = out.split("\n").filter((l) => l.startsWith("LINK:"));
assert.equal(rows.length, 2);
const ids = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "link").map((l) => l.params.pairs[0].map((u) => u + 1)));
assert.equal(rows[0].split(" ").slice(1, 3).join(" "), ids[0].join(" "));
assert.equal(rows[1].split(" ").slice(1, 3).join(" "), ids[1].join(" "));
assert.match(rows[1], /outward dashed/);

// SVG contains the curve (dashed lines are split into segments)
await page.click("#exportMenu");
const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
const svgFile = join(dir, "link.svg");
await dl.saveAs(svgFile);
assert.ok(readFileSync(svgFile, "utf8").includes('stroke="#ff0000"'), "SVG 含红色连线");
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-link ok：树上交互添加、Esc 取消、多实例参数独立、8 种布局可见、弯向、R 重跑端点一致、SVG 含曲线");
