import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-remove-"));
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "en-US", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree && window.taijitree.layers.some((l) => l.type === "extra_boxplot"));
await openProps(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const info = () => page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const built = a.layers.filter((l) => l.type.startsWith("extra_")).map((l) => {
    const b = a.built.get(l.id);
    return { type: l.type, error: b?.error?.code ?? null, tips: b?.match?.tips ?? null };
  });
  return { n: t.n, N: t.N, built, reroots: a.source.reroots ?? [], selected: a.selected };
});
const fresh = async (layout = "circular") => {
  await page.evaluate(() => window.taijitreeGui.run(async () => { await window.taijitree.load(window.taijitree.originalNewick?.() ?? "", {}); }).catch(() => {}));
};

// A violin layer on the demo tables, so that every outer layer type follows the removals.
await page.evaluate(() => window.taijitree.addLayer("extra_violin", { data: "replicate_measurements", treeBy: "label", dataBy: "sample_id", value: "measure", drawQuantiles: [0.5] }));
await frames();
const start = await info();
assert.ok(start.built.length >= 6 && start.built.every((b) => b.error == null), JSON.stringify(start.built));
const original = await page.evaluate(() => window.taijitree.treeFileText("newick", "original"));
const n0 = start.n;
const tipIndex = (label) => page.evaluate((l) => {
  const t = window.taijitree.tree;
  for (let v = 0; v < t.n; v++) if (t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === l) return v;
  return -1;
}, label);

const tabs = () => page.evaluate(() => [...document.querySelectorAll("#viewTabs .view-tab")].map((t) => ({ text: t.textContent.trim(), on: t.classList.contains("on") })));
const switchTo = async (i) => {
  await page.click(`#viewTabs .view-tab:nth-child(${i + 1}) > button:first-child`);
  await frames();
};
// Restoring a view goes through float32 branch lengths, so lengths are compared to 5 digits.
const newick = (scope) => page.evaluate((sc) => window.taijitree.treeFileText("newick", sc).replace(/:([0-9.e-]+)/g, (_, x) => `:${Number(Number(x).toPrecision(5))}`), scope);

// ---- node popover: tip opens a tree of its own ----
const v1 = await tipIndex("t5");
await page.evaluate((v) => window.taijitree.select(v), v1);
await frames();
assert.equal(await page.isVisible("#propsRemove"), true);
assert.match(await page.textContent("#propsRemoveText"), /Remove this tip/);
await page.click("#propsRemove");
await frames();
let s = await info();
assert.equal(s.n, n0 - 1);
assert.deepEqual(s.reroots, [], "the new tree starts without logged edits");
assert.deepEqual(await page.evaluate(() => window.taijitree.source.removal), { remove: "tip", tips: ["t5"] });
assert.ok(s.built.every((b) => b.error == null && b.tips === s.n), `data follows the tips: ${JSON.stringify(s.built)}`);
assert.equal(await tipIndex("t5"), -1);
let bar = await tabs();
assert.equal(bar.length, 2);
assert.equal(bar[1].on, true);
assert.match(bar[1].text, /After removal/);
const tree1 = await newick("current");
await page.click('#lang button[data-lang="zh-CN"]');
assert.match((await tabs())[1].text, /删除后/);
await page.click('#lang button[data-lang="en"]');
assert.match((await tabs())[1].text, /After removal/);
const roundedOriginal = original.replace(/:([0-9.e-]+)/g, (_, x) => `:${Number(Number(x).toPrecision(5))}`);

// ---- the original tree is unchanged ----
await switchTo(0);
s = await info();
assert.equal(s.n, n0);
assert.equal(await newick("current"), roundedOriginal);
assert.ok((await tipIndex("t5")) >= 0);
assert.ok(s.built.every((b) => b.error == null && b.tips === n0));
await switchTo(1);
assert.equal(await newick("current"), tree1, "the removed tree is restored on switching back");

// ---- node popover: clade, removed from the active tree ----
const clade = await page.evaluate(() => {
  const t = window.taijitree.tree;
  for (let v = t.n; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= 8 && t.tipCount[v] <= 20) return { v, count: t.tipCount[v] };
  return null;
});
await page.evaluate((v) => window.taijitree.select(v), clade.v);
await frames();
assert.match(await page.textContent("#propsRemoveText"), /Remove this clade/);
await page.click("#propsRemove");
await frames();
s = await info();
assert.equal(s.n, n0 - 1 - clade.count);
assert.equal(await page.evaluate(() => window.taijitree.source.removal.remove), "clade");
assert.ok(s.built.every((b) => b.error == null && b.tips === s.n));
assert.equal((await tabs()).length, 3);
const tree2 = await newick("current");
await switchTo(1);
assert.equal((await info()).n, n0 - 1, "the tree the clade was removed from is unchanged");
assert.equal(await newick("current"), tree1);
await switchTo(2);
assert.equal(await newick("current"), tree2);

// ---- layer edits and history work on the new tree ----
const tip2 = await page.evaluate(() => {
  const t = window.taijitree.tree;
  return t.labelText.slice(t.labelOff[3], t.labelOff[4]);
});
assert.equal(await page.isDisabled("#editUndo"), true, "a new tree starts with an empty history");
await page.evaluate(() => window.taijitree.setCladeColor(window.taijitree.tree.n + 1, "#ff0000"));
assert.equal(await page.isDisabled("#editUndo"), false);
await page.click("#editUndo");
await frames();
assert.equal(await page.evaluate(() => window.taijitree.cladeColors.length), 0);
void tip2;

// ---- batch removal ----
await page.click("#gh-remove");
assert.equal(await page.isVisible("#removeIds"), true);
const current = () => page.evaluate(() => {
  const t = window.taijitree.tree;
  return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
});
const pick = (await current()).slice(10, 13);
await page.fill("#removeIds", `${pick[0]}\n${pick[1]}, ${pick[2]}; nope`);
assert.match(await page.textContent("#removePreview"), /3 tips will be removed.*1 IDs? (is|are) not in the tree.*nope/);
assert.equal(await page.isDisabled("#removeConfirm"), false);
await page.click("#removeConfirm");
await frames();
const afterBatch = await info();
assert.equal(afterBatch.n, n0 - 1 - clade.count - 3);
assert.equal(await page.evaluate(() => window.taijitree.source.removal.remove), "tip");
assert.equal(await page.inputValue("#removeIds"), "");
assert.equal((await tabs()).length, 4);
await switchTo(2);
assert.equal(await newick("current"), tree2, "the tree the batch was removed from is unchanged");
await switchTo(3);
// Everything but one tip: refused, and no tab is added.
const labels = await current();
await page.fill("#removeIds", labels.slice(1).join("\n"));
assert.equal(await page.isDisabled("#removeConfirm"), true);
assert.match(await page.textContent("#removePreview"), /At least 2 tips must remain/);
await page.fill("#removeIds", labels.slice(2).join(","));
assert.equal(await page.isDisabled("#removeConfirm"), false, "two tips may remain");
await page.fill("#removeIds", "");
// Search hits are added to the list.
await page.fill("#searchInput", labels[0]);
await page.waitForTimeout(300);
await page.click("#removeFromSearch");
assert.ok((await page.inputValue("#removeIds")).includes(labels[0]), "search hits are added");
await page.click("#removeClear");
assert.equal((await tabs()).length, 4);

// ---- generated R code: topology edits come before the tree is drawn ----
await page.waitForTimeout(300);
const code = await page.evaluate(() => document.querySelector("#codeText").textContent);
const iTip = code.indexOf("remove_tip(");
const iClade = code.indexOf("remove_clade(");
assert.ok(iTip > 0 && iClade > iTip && code.lastIndexOf("remove_tip(") > iClade, "calls follow the order of the derivations");
assert.match(code, /sub3 <- parent3 \|>\n  remove_tip\(/);
assert.ok(code.lastIndexOf("remove_tip(") < code.indexOf("add_circular_tree("), "the removals precede the tree layer");

// ---- tree file export equals R's result for the same edits ----
const finalNewick = await page.evaluate(() => window.taijitree.treeFileText("newick", "current"));
const steps = await page.evaluate(() => {
  const out = [];
  for (let src = window.taijitree.source; src.kind === "subtree"; src = src.parent.source) out.unshift(src.removal);
  return out;
});
assert.equal(steps.length, 3);
writeFileSync(join(dir, "orig.nwk"), original);
writeFileSync(join(dir, "final.nwk"), finalNewick);
writeFileSync(join(dir, "steps.json"), JSON.stringify(steps));
const script = `
suppressMessages(devtools::load_all("${join(root, "..")}", quiet = TRUE))
tree <- ape::read.tree("${join(dir, "orig.nwk")}")
final <- ape::read.tree("${join(dir, "final.nwk")}")
steps <- jsonlite::fromJSON("${join(dir, "steps.json")}", simplifyVector = FALSE)
x <- taijitree(tree, verbose = FALSE)
for (s in steps) {
  if (identical(s$remove, "tip")) x <- remove_tip(x, tips = as.character(unlist(s$tips)))
  else x <- remove_clade(x, tips = lapply(s$refs, function(r) as.character(unlist(r))))
}
stopifnot(length(x$tree$tip.label) == length(final$tip.label))
stopifnot(isTRUE(all.equal(x$tree, final, use.edge.length = TRUE, tolerance = 1e-5)))
cat("R-OK\\n")
`;
const r = execFileSync("Rscript", ["-e", script], { encoding: "utf8", timeout: 300000 });
assert.match(r, /R-OK/);

// ---- project round trip keeps the derived tree ----
const before = await page.evaluate(() => window.taijitreeGui.projectJson());
await page.click("#exportMenu");
const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const file = join(dir, "p.taijitree.gz");
await download.saveAs(file);
await page.evaluate(() => window.taijitree.loadRandom(200, 3));
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", file);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction((n) => window.taijitree.tree.n === n, afterBatch.n);
await page.waitForTimeout(300);
const restored = await info();
assert.deepEqual(restored.reroots, afterBatch.reroots);
assert.equal(await page.evaluate(() => window.taijitree.source.kind), "subtree");
assert.equal(restored.N, afterBatch.N);
assert.ok(restored.built.every((b) => b.error == null && b.tips === restored.n));
assert.equal(await page.evaluate(() => window.taijitree.treeFileText("newick", "current")), finalNewick, "same tree after restoring");
assert.equal(await page.evaluate(() => document.querySelector("#codeText").textContent), code, "same R code after restoring");
void before;

// ---- layouts: removal opens a tree, rendering without errors, the tree it came from stays ----
for (const layout of ["rectangular", "circular", "radial", "fan", "slanted", "dendrogram"]) {
  await page.click(`#layoutMode [data-value="${layout}"]`);
  await frames();
  const l0 = await info();
  const was = { length: Math.max(1, (await tabs()).length) };
  const from = await newick("current");
  const cl = await page.evaluate(() => {
    const t = window.taijitree.tree;
    for (let v = t.n; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= 3 && t.tipCount[v] <= 6) return { v, count: t.tipCount[v] };
    return null;
  });
  await page.evaluate((v) => window.taijitree.select(v), cl.v);
  await frames();
  await page.click("#propsRemove");
  await frames();
  const l1 = await info();
  assert.equal(l1.n, l0.n - cl.count, layout);
  assert.equal((await tabs()).length, was.length + 1, layout);
  assert.ok(l1.built.every((b) => b.error == null && b.tips === l1.n), `${layout}: ${JSON.stringify(l1.built)}`);
  await switchTo(was.length - 1);
  assert.equal((await info()).n, l0.n, `${layout} source tree`);
  assert.equal(await newick("current"), from, `${layout} source tree unchanged`);
  await switchTo(was.length);
}

// ---- errors in the popover ----
await page.evaluate(() => window.taijitree.select(window.taijitree.tree.root));
await frames();
assert.equal(await page.isVisible("#propsRemove"), false, "the root has no removal");
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-remove: ok");
