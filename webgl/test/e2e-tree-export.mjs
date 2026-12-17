import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const settle = () => page.waitForFunction(() => !window.taijitree.ticking);

const NEWICK = "((a:1.123456789,'b c':2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R:0.5;";
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await settle();
await page.evaluate(() => {
  const a = window.taijitree;
  const lab = (t, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  // Clades of a parsed tree as "tips=label:length", and patristic distances between all tips: independent of node numbering.
  const describe = (t) => {
    const out = [];
    const depth = new Float64Array(t.N);
    const order = [t.root];
    for (let i = 0; i < order.length; i++) for (let c = t.firstChild[order[i]]; c >= 0; c = t.nextSibling[c]) { depth[c] = depth[order[i]] + t.length64[c]; order.push(c); }
    for (let v = t.n; v < t.N; v++) out.push(Array.from({ length: t.tipCount[v] }, (_, i) => lab(t, t.tipLo[v] + i)).sort().join(",") + "=" + lab(t, v));
    const dist = {};
    for (let i = 0; i < t.n; i++) for (let j = i + 1; j < t.n; j++) {
      const up = new Set();
      for (let u = i; u >= 0; u = t.parent[u]) up.add(u);
      let m = j;
      while (!up.has(m)) m = t.parent[m];
      dist[[lab(t, i), lab(t, j)].sort().join("|")] = +(depth[i] + depth[j] - 2 * depth[m]).toFixed(5);
    }
    return { tips: Array.from({ length: t.n }, (_, v) => lab(t, v)).sort(), clades: out.sort(), dist, n: t.n, N: t.N };
  };
  window.tt = { current: () => describe(a.tree) };
});

const FORMATS = ["newick", "nexus", "phyloxml"];
const texts = (scope) => page.evaluate(({ scope, FORMATS }) => Object.fromEntries(FORMATS.map((f) => [f, window.taijitree.treeFileText(f, scope)])), { scope, FORMATS });
const describeNow = () => page.evaluate(() => window.tt.current());
const loadText = async (text, format) => {
  await page.evaluate(({ text, format }) => window.taijitree.load(text, { format }), { text, format });
  await settle();
};

// ---- original tree: all three formats read back to the loaded tree ----
const d0 = await describeNow();
assert.equal(d0.n, 9);
const original = await texts("original");
assert.equal(original.newick, (await texts("current")).newick, "without edits the current tree is the original tree");
assert.ok(original.newick.includes("1.123456789") && original.newick.includes("'b c'"));
assert.match(original.newick, /\)R:0\.5;\n$/);
for (const f of FORMATS) {
  await loadText(original[f], f);
  assert.deepEqual(await describeNow(), d0, `${f}: reading the exported original tree gives the tree back`);
}
console.log("phase original ok");

// ---- visual operations leave the exported text unchanged ----
await loadText(NEWICK, "newick");
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  const node = [...Array(t.N).keys()].find((v) => v >= t.n && lab(v) === "70");
  a.toggleCollapse?.(node);
  a.setLadderize(true, true);
  const other = [...Array(a.tree.N).keys()].find((v) => v >= a.tree.n && a.tree.labelText.slice(a.tree.labelOff[v], a.tree.labelOff[v + 1]) === "99");
  a.rotateNode(other);
  a.setBranchColor?.(null);
});
await settle();
for (const [scope, expected] of [["original", original], ["current", original]]) {
  const now = await texts(scope);
  for (const f of FORMATS) assert.equal(now[f], expected[f], `${f}/${scope}: collapse, ladderize and rotation do not change the file`);
}
console.log("phase visual ok");

// ---- re-rooting: the current tree changes, the original does not ----
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  const node = [...Array(t.N).keys()].find((v) => v >= t.n && lab(v) === "80");
  a.rerootAt(node, { branch: true, position: 0.25 });
});
await settle();
const rerooted = await describeNow();
assert.equal(rerooted.n, d0.n);
assert.notDeepEqual(rerooted.clades, d0.clades);
const edited = await texts("current");
const stillOriginal = await texts("original");
for (const f of FORMATS) {
  assert.equal(stillOriginal[f], original[f], `${f}: the original tree is unchanged by re-rooting`);
  assert.notEqual(edited[f], original[f], `${f}: the current tree reflects the re-rooting`);
}
const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
for (const f of FORMATS) {
  await loadText(edited[f], f);
  const back = await describeNow();
  assert.equal(back.n, rerooted.n, f);
  assert.deepEqual(sorted(back.dist), sorted(rerooted.dist), `${f}: distances of the re-rooted tree survive the export`);
  assert.deepEqual(back.clades, rerooted.clades, `${f}: clades of the re-rooted tree survive the export`);
}
console.log("phase reroot ok");

// ---- subtree: current = the subtree, original = the whole tree ----
await loadText(NEWICK, "newick");
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  a.enterSubtree([...Array(t.N).keys()].find((v) => v >= t.n && lab(v) === "99"));
});
await settle();
const sub = await texts("current");
const subOriginal = await texts("original");
for (const f of FORMATS) assert.equal(subOriginal[f], original[f], `${f}: the original tree of a subtree view is the whole tree`);
assert.equal(sub.newick, "(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99;\n");
console.log("phase subtree ok");

// ---- the Export menu ----
await loadText(NEWICK, "newick");
await page.click("#exportMenu");
assert.equal(await page.isVisible("#exportTreeFormat"), false, "the options belong to the second-level menu");
await page.click("#exportTree");
assert.equal(await page.isVisible("#exportTreeFormat"), true);
assert.deepEqual(await page.$$eval("#exportTreeFormat option", (o) => o.map((x) => x.value)), ["newick", "nexus", "phyloxml"]);
assert.deepEqual(await page.$$eval("#exportTreeScope option", (o) => o.map((x) => x.value)), ["original", "current"]);
for (const [format, ext] of [["newick", "nwk"], ["nexus", "nex"], ["phyloxml", "xml"]]) {
  await page.selectOption("#exportTreeFormat", format);
  await page.selectOption("#exportTreeScope", "original");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportTreeRun")]);
  assert.match(download.suggestedFilename(), new RegExp(`\\.${ext}$`));
  const { createReadStream } = await import("node:fs");
  const chunks = [];
  for await (const c of createReadStream(await download.path())) chunks.push(c);
  assert.equal(Buffer.concat(chunks).toString("utf8"), original[format], `${format}: the downloaded file is the exported text`);
  await page.click("#exportMenu");
  await page.click("#exportTree");
}
await page.selectOption("#exportTreeFormat", "newick");
assert.equal(await page.textContent("#exportTreeNote"), "拓扑、名称、分支长度；无节点注释");
await page.evaluate(() => window.taijitree.load("((a:1,b:2)[&rate=0.5]:1,(c:1,d:1)[&rate=0.7]:1);", { format: "newick" }));
await settle();
await page.selectOption("#exportTreeFormat", "newick");
await page.click("#exportMenu");
await page.click("#exportMenu");
await page.click("#exportTree");
assert.match(await page.textContent("#exportTreeNote"), /1 项节点注释不会写入/);
await page.selectOption("#exportTreeFormat", "phyloxml");
assert.equal(await page.textContent("#exportTreeNote"), "拓扑、名称、分支长度与标量节点注释");
await page.selectOption("#exportTreeFormat", "nexus");
await page.click("#exportTreeRun");
assert.match(await page.textContent("#errorText"), /rate/);
console.log("phase menu ok");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("tree export ok");
