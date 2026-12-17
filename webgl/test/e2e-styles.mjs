import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openGroups, addLayer, selectLayer } from "./gui.mjs";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const shots = join(root, "screenshots");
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
await installHelpers(page);
await openGroups(page, "branches", "tipLabels", "tipSymbols", "nodeSymbols");
await page.evaluate(() => window.tt.style("tipPoints", { on: false }));
await page.evaluate((t) => window.taijitree.load(t), generate("random", 120, 3));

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
// Number of pixels close to rgb in the composited screen result (GL canvas plus overlay).
const count = (rgb, tol = 10) =>
  page.evaluate(
    ([rgb, tol]) => {
      window.taijitree.renderNow(true);
      const { canvas: c, g } = window.tt.composite();
      const px = g.getImageData(0, 0, c.width, c.height).data;
      let hit = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (Math.abs(px[i] - rgb[0]) <= tol && Math.abs(px[i + 1] - rgb[1]) <= tol && Math.abs(px[i + 2] - rgb[2]) <= tol) hit++;
      }
      return hit;
    },
    [rgb, tol]
  );
// A new layer is added on top; the point layer is placed below the tip labels, matching the point-then-labels order in R.
const addBelowLabels = async (type) => {
  const id = await addLayer(page, type);
  await page.evaluate((id) => window.taijitree.moveLayer(id, -1), id);
  return id;
};

assert.match(await code(), /show_all_tip = TRUE\) \|>\n  add_tip_labels\(\)\n$/);

await addBelowLabels("tip_points");
assert.match(await code(), /add_tip_points\(\) \|>\n  add_tip_labels\(\)/);
await change("#tipPointsSize", "3");
await page.fill("#tipPointsColor", "#cc6677");
await page.selectOption("#tipPointsShape", "17");
await addBelowLabels("node_points");
await page.selectOption("#nodePointsShape", "0");
await page.fill("#nodePointsColor", "#3366cc");
assert.match(await code(), /add_tip_points\(size = 3, color = "#CC6677", shape = "triangle"\) \|>\n  add_node_points\(color = "#3366CC", shape = "open_square"\) \|>\n  add_tip_labels\(\)/);
const groups = await page.evaluate(() => window.tt.groups().map((g) => [g.count, g.shape]));
assert.deepEqual(groups, [[120, 17], [119, 0]]);

await selectLayer(page, await page.evaluate(() => window.tt.layer("tipLabels").id));
await change("#tipLabelsSize", "9");
await page.check("#tipLabelsAlign");
await page.fill("#tipLabelsColor", "#008800");
let text = await code();
assert.match(text, /add_tip_labels\(fontsize = 9, color = "#008800", align = TRUE\)/);

await page.evaluate(() => {
  const a = window.taijitree;
  a.view.sy = 20;
  a.renderNow(true);
});
assert.ok((await count([0, 136, 0], 40)) > 200, "放大后应显示 tip 标签");
await page.evaluate(() => window.tt.style("tipLabels", { on: false }));
assert.equal(await count([0, 136, 0], 40), 0, "隐藏后不显示 tip 标签");
assert.doesNotMatch(await code(), /add_tip_labels/);
await page.evaluate(() => window.tt.style("tipLabels", { on: true }));

for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await frames();
  assert.ok((await count([204, 102, 119])) > 100, `${layout}: tip 点可见`);
  assert.ok((await count([51, 102, 204])) > 30, `${layout}: 内部节点点可见`);
  assert.match(await code(), /add_tip_points\(size = 3/);
  await page.screenshot({ path: join(shots, `styles-${layout}.png`) });
}
await page.click(`#layoutMode button[data-value="rectangular"]`);

const collapsedGroups = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  let v = t.n;
  while (t.tipCount[v] < 10 || v === t.root) v++;
  a.toggleCollapse(v);
  return { groups: window.tt.groups().map((g) => g.count), hidden: t.tipCount[v], internal: (t.tipCount[v] - 1) };
});
assert.deepEqual(collapsedGroups.groups, [120 - collapsedGroups.hidden, 120 - collapsedGroups.internal]);
await page.evaluate(() => window.taijitree.expandAll());
await page.waitForFunction(() => !window.taijitree.ticking);

const branchInk = () => count([0, 0, 0], 12);
const thin = await branchInk();
await page.fill("#lineWidth", "1");
await page.dispatchEvent("#lineWidth", "change");
assert.equal(await page.evaluate(() => window.taijitree.lineWidth), 1);
const thick = await branchInk();
assert.ok(thick > thin * 2, `线宽 1（约 2.8 像素）应明显加粗：${thin} → ${thick}`);
assert.match(await code(), /add_rectangular_tree\([^)]*linewidth = 1[,)]/);

text = await code();
const dir = mkdtempSync(join(tmpdir(), "tt-styles-"));
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
cat("TIP:", g$point_params$tip$size, g$point_params$tip$shape, g$point_params$tip$color$value, "\\n")
cat("NODE:", g$point_params$node$size, g$point_params$node$shape, g$point_params$node$color$value, "\\n")
cat("LABEL:", g$tip_label_params$fontsize, g$tip_label_params$align, g$tip_label_params$color, "\\n")
cat("LW:", g$layout_params$linewidth, "\\n")
`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const field = (k) => out.split("\n").find((l) => l.startsWith(k + ":")).slice(k.length + 1).trim();
assert.equal(field("TIP"), "3 17 #CC6677");
assert.equal(field("NODE"), "auto 0 #3366CC");
assert.equal(field("LABEL"), "9 TRUE #008800");
assert.equal(field("LW"), "1");

assert.deepEqual(errors, []);
await browser.close();
console.log("样式 e2e 通过：tip 标签开关/字号/颜色/对齐，tip 与内部节点点的大小/颜色/形状，分支线宽，8 种布局可见，折叠联动，生成的 R 代码可重跑且参数一致");
