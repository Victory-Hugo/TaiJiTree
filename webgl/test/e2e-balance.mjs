import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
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

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), generate("balanced", 64, 3));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};

const node = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n + 1; v < a.tree.N; v++) if (a.isBinary(v) && a.tree.tipCount[v] >= 8 && a.tree.tipCount[v] <= 16) return v;
});
assert.ok(node > 0);
await page.evaluate((v) => window.taijitree.select(v), node);
await page.waitForSelector("#props:not([hidden])");
assert.equal(await page.isVisible("#propsBalanceRow"), true, "二叉内部节点可添加均衡高亮");
await page.click("#propsBalance");
await frames();
assert.equal(await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "balance_highlight").length), 1);
assert.equal(await page.isVisible("#grp-balanceHighlight"), true, "新图层被选中，参数区打开");
assert.match(await code(), /add_balance_highlight\(node = ape::getMRCA\(tree, c\("[^"]+", "[^"]+"\)\)\)/);

// Every layout: both child clades are filled and parameter changes reach the code.
const fills = (rgb) =>
  page.evaluate((rgb) => {
    const a = window.taijitree;
    a.renderNow(true);
    const { canvas: c, g } = window.tt.composite();
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let hit = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - rgb[0]) < 14 && Math.abs(d[i + 1] - rgb[1]) < 14 && Math.abs(d[i + 2] - rgb[2]) < 14) hit++;
    return hit;
  }, rgb);
const blended = [Math.round(0.5 * 70 + 127.5), Math.round(0.5 * 130 + 127.5), Math.round(0.5 * 180 + 127.5)];
for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await frames();
  assert.ok((await fills(blended)) > 300, `${layout}: 均衡高亮可见`);
  assert.equal(await page.evaluate(() => window.tt.draws().filter((d) => !d.lines).length), 2, `${layout}: 两个子 Clade 各一块`);
}
await page.click(`#layoutMode button[data-value="rectangular"]`);

await page.fill("#balanceHighlight-alpha", "0.3");
await page.dispatchEvent("#balanceHighlight-alpha", "change");
await page.fill("#balanceHighlight-fill", "#cc6677");
await page.dispatchEvent("#balanceHighlight-fill", "input");
await page.fill("#balanceHighlight-extend", "0.4");
await page.dispatchEvent("#balanceHighlight-extend", "change");
await page.selectOption("#balanceHighlight-linetype", "dashed");
await page.dispatchEvent("#balanceHighlight-linetype", "change");
await page.fill("#balanceHighlight-linewidth", "1");
await page.dispatchEvent("#balanceHighlight-linewidth", "change");
let text = await code();
assert.match(text, /add_balance_highlight\(node = ape::getMRCA\(tree, c\("[^"]+", "[^"]+"\)\), fill_color = "#CC6677", alpha = 0\.3, linewidth = 1, linetype = "dashed", extend = 0\.4\)/);
assert.equal(await page.evaluate(() => window.taijitree.built.get(window.taijitree.activeLayer).rings.length), 2, "虚线边框由 Canvas 描边");

// Moved below the tree it is written as to_bottom; after deletion it is no longer generated.
const id = await page.evaluate(() => window.taijitree.activeLayer);
await page.evaluate((id) => { for (let i = 0; i < 5; i++) window.taijitree.moveLayer(id, -1); }, id);
text = await code();
assert.match(text, /add_balance_highlight\([^\n]*to_bottom = TRUE\)/);

// The generated code rerun in R gives the same stacking order and parameters.
const dir = mkdtempSync(join(tmpdir(), "tt-balance-"));
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
b <- g$layers[[1]]
cat("TYPES:", vapply(g$layers, function(l) l$type, ""), "\\n")
cat("PARAMS:", b$params$fill, b$params$alpha, b$params$linewidth, b$params$linetype, b$params$extend, "\\n")
invisible(ggplot2::ggplot_build(g$plot))
`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const field = (k) => out.split("\n").find((l) => l.startsWith(k + ":")).slice(k.length + 1).trim();
assert.equal(field("TYPES"), "balance_highlight tree tip_labels");
assert.equal(field("PARAMS"), "#CC6677 0.3 1 dashed 0.4");
await page.evaluate((id) => window.taijitree.removeLayer(id), id);
assert.doesNotMatch(await code(), /add_balance_highlight/);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-balance ok：8 种布局两个子 Clade 填充，参数、虚线边框、to_bottom 与 R 重跑一致");
