import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openGroups } from "./gui.mjs";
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
const context = await browser.newContext({ viewport: { width: 1300, height: 900 }, locale: "en-US" });
await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
await openGroups(page, "collapse");

const newick = generate("random", 400, 7);
await page.evaluate((t) => window.taijitree.load(t), newick);
const code = async () => {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.textContent("#codeText");
};

assert.match(await code(), /add_rectangular_tree\(ladderize = FALSE, show_all_tip = TRUE\)/);

const collapseSets = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const t = a.tree;
    const sets = [];
    for (let v = t.n; v < t.N; v++) {
      if (v === t.root || !a.collapsed[v] || a.lay.hidden[v]) continue;
      const tips = [];
      for (let i = t.tipLo[v]; i < t.tipLo[v] + t.tipCount[v]; i++) tips.push(a.tree.labelText.slice(t.labelOff[i], t.labelOff[i + 1]));
      sets.push(tips.sort().join(","));
    }
    return sets.sort();
  });

const chosen = await page.evaluate(() => {
  const app = window.taijitree;
  const t = app.tree;
  const out = [];
  let end = -1;
  const byStart = [];
  for (let v = t.n; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= 3 && t.tipCount[v] <= 12) byStart.push(v);
  byStart.sort((a, b) => t.tipLo[a] - t.tipLo[b] || t.tipCount[b] - t.tipCount[a]);
  for (const v of byStart) {
    if (t.tipLo[v] <= end) continue;
    out.push(v);
    end = t.tipLo[v] + t.tipCount[v] - 1;
    if (out.length === 4) break;
  }
  for (const v of out) app.toggleCollapse(v);
  return out;
});
assert.ok(chosen.length >= 2, "need at least two collapsed clades");

const dir = mkdtempSync(join(tmpdir(), "tt-code-"));

async function verify(layout, shape) {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await page.click(`#wedgeMode button[data-value="${shape}"]`);
  const text = await code();
  const fn = { rectangular: "add_rectangular_tree", fan: "add_fan_tree", circular: "add_circular_tree", ape: "add_ape_tree", radial: "add_radial_tree", inward_circular: "add_inward_circular_tree", slanted: "add_slanted_tree", dendrogram: "add_dendrogram_tree" }[layout];
  assert.ok(text.includes(`${fn}(`), `${layout}: ${text}`);
  assert.equal(text.includes("collapse_shape"), layout === "rectangular" && shape !== "max");
  const script = join(dir, `run-${layout}-${shape}.R`);
  writeFileSync(
    script,
    `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "")}
x <- ${text.slice(text.indexOf("taijitree(tree)")).replace(/\n\s+/g, " ")}
tips <- function(nd) paste(sort(ape::extract.clade(tree, nd)$tip.label), collapse = ",")
cat("SETS:", paste(sort(vapply(x$collapse_state$nodes, tips, "")), collapse = "|"), "\\n")
cat("LAYOUT:", x$layout, "\\n")
cat("SHAPE:", x$layout_params$collapse_shape, "\\n")
cat("POLY:", length(unique(x$collapse_data$group)), "\\n")
`
  );
  const out = execFileSync("Rscript", [script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const field = (k) => out.split("\n").find((l) => l.startsWith(k + ":")).slice(k.length + 1).trim();
  const gui = await collapseSets();
  assert.deepEqual(field("SETS").split("|").sort(), gui, `${layout}/${shape} collapsed clades`);
  assert.equal(Number(field("POLY")), gui.length);
  assert.equal(field("LAYOUT"), layout === "ape" ? "ape" : layout);
  if (layout === "rectangular") assert.equal(field("SHAPE"), shape);
}

for (const layout of ["rectangular", "fan", "circular", "ape", "radial", "inward_circular", "slanted", "dendrogram"]) await verify(layout, layout === "rectangular" ? "mixed" : "max");
await verify("rectangular", "min");

await page.click("#expand");
assert.match(await code(), /show_all_tip = TRUE/);
assert.doesNotMatch(await code(), /collapse_nodes/);

const stageTop = () => page.evaluate(() => window.taijitree.view.toWorld(0, 0).y);
const before = await stageTop();
await page.click("#codeToggle");
await page.waitForTimeout(150);
assert.equal(await page.getAttribute("#codePanel", "data-open"), "false");
assert.ok(Math.abs((await stageTop()) - before) < 1e-3, "toggling the panel must not shift the tree");
await page.click("#codeToggle");
await page.waitForTimeout(150);
assert.ok(Math.abs((await stageTop()) - before) < 1e-3);

const h0 = (await page.locator("#codePanel").boundingBox()).height;
const bar = await page.locator("#codeResize").boundingBox();
await page.mouse.move(bar.x + 50, bar.y + 3);
await page.mouse.down();
await page.mouse.move(bar.x + 50, bar.y - 80, { steps: 4 });
await page.mouse.up();
const h1 = (await page.locator("#codePanel").boundingBox()).height;
assert.ok(h1 > h0 + 60, `resize ${h0} -> ${h1}`);

assert.ok((await page.locator("#codeText .tok-f").count()) > 0 && (await page.locator("#codeText .tok-o").count()) > 0, "R 语法高亮");

await page.evaluate(() => window.taijitree.select(window.taijitree.tree.n + 1));
await page.waitForSelector("#props:not([hidden])");
const head = await page.locator("#props .panel-head").boundingBox();
const p0 = await page.locator("#props").boundingBox();
await page.mouse.move(head.x + 20, head.y + 10);
await page.mouse.down();
const stage = await page.locator("#stage").boundingBox();
const sx = p0.x - stage.x > stage.x + stage.width - p0.x - p0.width ? -1 : 1;
const roomUp = p0.y - stage.y;
const roomDown = stage.y + stage.height - p0.y - p0.height;
const dy = roomUp > roomDown ? -Math.min(120, roomUp - 10) : Math.min(120, roomDown - 10);
await page.mouse.move(head.x + 20 + sx * 300, head.y + 10 + dy, { steps: 5 });
await page.mouse.up();
const p1 = await page.locator("#props").boundingBox();
assert.ok(sx * (p1.x - p0.x) > 250 && Math.abs(p1.y - p0.y - dy) < 2, `属性浮窗应可拖动 ${JSON.stringify([stage, p0, p1, dy])}`);
assert.ok(p1.y + p1.height <= stage.y + stage.height + 1, "拖动不应超出画布");
await page.locator("#propsHighlight").click();
await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
const p2 = await page.locator("#props").boundingBox();
assert.ok(Math.abs(p2.x - p1.x) < 1 && Math.abs(p2.y - p1.y) <= Math.max(1, p2.height - p1.height), `拖动后编辑不应重新定位浮窗 ${JSON.stringify([p0, p1, p2])}`);
await page.locator("#propsHlRemove").click();
await page.click("#propsClose");

await page.click("#codeCopy");
await page.waitForFunction(() => /Copied/.test(document.getElementById("codeCopyText").textContent), null, { timeout: 3000 });
const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
if (clip != null) assert.equal(clip, await page.textContent("#codeText"));

assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-code-panel ok");
