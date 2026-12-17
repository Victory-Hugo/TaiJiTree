import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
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
const dir = mkdtempSync(join(tmpdir(), "tt-ladder-"));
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
await page.evaluate((t) => window.taijitree.load(t), generate("random", 400, 11));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
const tipOrder = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1])).filter((_, v) => !a.lay.hidden[v]);
  });
if ((await page.getAttribute("#gh-layout", "aria-expanded")) !== "true") await page.click("#gh-layout");

// Add state that moves with the nodes: highlight, collapse, selection.
const picked = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const pick = (lo, hi, skip = -1) => {
    for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] >= lo && t.tipCount[v] <= hi && (skip < 0 || t.tipLo[v] >= t.tipLo[skip] + t.tipCount[skip] || t.tipLo[v] + t.tipCount[v] <= t.tipLo[skip])) return v;
  };
  const hl = pick(20, 40);
  const col = pick(8, 12, hl);
  a.addHighlight(hl);
  a.toggleCollapse(col);
  const tipsOf = (v) => Array.from({ length: t.tipCount[v] }, (_, i) => t.labelText.slice(t.labelOff[t.tipLo[v] + i], t.labelOff[t.tipLo[v] + i + 1])).sort();
  return { hl, col, hlTips: tipsOf(hl), colTips: tipsOf(col) };
});
await page.waitForFunction(() => !window.taijitree.ticking);
const original = await tipOrder();
await page.check("#ladderize");
await frames();
const ladder = await tipOrder();
assert.notDeepEqual(ladder, original, "整理树形改变了 tip 顺序");
assert.equal(await page.locator("#ladderizeRight").count(), 0);
let text = await code();
assert.match(text, /add_rectangular_tree\(collapse_nodes = collapse_nodes\)/, "ladderize 为默认值，不再写 ladderize = FALSE");
// State follows the node: the same clade is still highlighted and collapsed.
const kept = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const tipsOf = (v) => Array.from({ length: t.tipCount[v] }, (_, i) => t.labelText.slice(t.labelOff[t.tipLo[v] + i], t.labelOff[t.tipLo[v] + i + 1])).sort();
  const hl = a.layers.find((l) => l.type === "highlight").params.node;
  const col = [...a.collapsed].map((c, v) => (c ? v : -1)).filter((v) => v >= 0);
  return { hlTips: tipsOf(hl), colTips: col.map(tipsOf) };
});
assert.deepEqual(kept.hlTips, picked.hlTips, "高亮仍在同一个 Clade 上");
assert.deepEqual(kept.colTips, [picked.colTips], "折叠仍在同一个 Clade 上");

// right = TRUE
await page.evaluate(() => window.taijitree.setLadderize(true, true));
await frames();
assert.match(await code(), /add_rectangular_tree\(right = TRUE, collapse_nodes = collapse_nodes\)/);
const rightOrder = await tipOrder();
assert.notDeepEqual(rightOrder, ladder);

// Rerun in R: tip order (by y) agrees with Studio.
text = await code();
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
tips <- g$layout_data[g$layout_data$isTip & !g$layout_data$.is_collapsed %in% TRUE, ]
tips <- tips[order(tips$y), ]
cat("TIPS:", tips$label, "\\n")
`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const rTips = out.split("\n").find((l) => l.startsWith("TIPS:")).slice(5).trim().split(" ");
const studioTips = await tipOrder();
assert.deepEqual(rTips, studioTips, "R 与 Studio 的 tip 从上到下顺序一致");

// Turning it off restores the order at load time.
await page.uncheck("#ladderize");
await frames();
assert.deepEqual(await tipOrder(), original);
assert.match(await code(), /add_rectangular_tree\(ladderize = FALSE, collapse_nodes = collapse_nodes\)/);

// Automatic collapse: selects the same clades as R's select_auto_collapse_nodes().
await page.evaluate(() => window.taijitree.expandAll());
await page.waitForFunction(() => !window.taijitree.ticking);
if ((await page.getAttribute("#gh-collapse", "aria-expanded")) !== "true") await page.click("#gh-collapse");
await page.fill("#autoMin", "10");
await page.fill("#autoMax", "40");
await page.click("#autoCollapse");
await page.waitForFunction(() => !window.taijitree.ticking);
const ids = await page.evaluate(() => {
  const a = window.taijitree;
  return [...a.collapsed].map((c, v) => (c && !a.lay.hidden[v] ? a.tree.nodeId?.[v] ?? v + 1 : -1)).filter((v) => v > 0).sort((p, q) => p - q);
});
assert.ok(ids.length > 5, `自动折叠选出 ${ids.length} 个 Clade`);
writeFileSync(
  join(dir, "auto.R"),
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
tr <- ape::read.tree(text = "${(await page.evaluate(() => window.taijitree.source.newick))}")
cat("AUTO:", sort(select_auto_collapse_nodes(tr, 10, 40)), "\\n")
`
);
const auto = execFileSync("Rscript", [join(dir, "auto.R")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
assert.deepEqual(auto.split("\n").find((l) => l.startsWith("AUTO:")).slice(5).trim().split(" ").map(Number), ids);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-ladderize ok：整理树形与 ape::ladderize 的顺序一致且状态随节点移动，R 重跑顺序一致，自动折叠选出与 R 相同的 Clade");
