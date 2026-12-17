import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-views-"));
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
const tabs = () => page.evaluate(() => [...document.querySelectorAll("#viewTabs .view-tab")].map((t) => ({ text: t.textContent.trim(), on: t.classList.contains("on") })));
const labels = () => page.evaluate(() => {
  const t = window.taijitree.tree;
  return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
});
const gist = () => page.evaluate(() => {
  const a = window.taijitree;
  return {
    n: a.tree.n,
    layers: a.layers.map((l) => [l.type, JSON.stringify(l.params, (k, v) => (k === "rgba" ? undefined : v))]),
    datasets: [...a.extraData].map(([id, d]) => [id, d.table.nrow, d.table.columns.map((c) => c.name)]),
    cladeColors: JSON.stringify(a.cladeColors),
    source: JSON.stringify(a.source),
  };
});
const switchTo = async (i) => {
  await page.click(`#viewTabs .view-tab:nth-child(${i + 1}) > button:first-child`);
  await frames();
};

// A main tree with its own colours, a subtree, and a removal from the subtree.
await page.evaluate(() => {
  const a = window.taijitree;
  a.setCladeColor(a.tree.n + 2, "#ff0000");
});
const mainLabels = await labels();
const mainGist = await gist();
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  for (let u = t.n; u < t.N; u++) if (u !== t.root && t.tipCount[u] > 20 && t.tipCount[u] < 60) return a.select(u);
});
await page.click("#propsPrune");
await frames();
const subLabels = await labels();
assert.ok(subLabels.length < mainLabels.length);
await page.click("#gh-remove");
await page.fill("#removeIds", subLabels.slice(0, 2).join("\n"));
await page.click("#removeConfirm");
await frames();
const leafLabels = await labels();
assert.equal(leafLabels.length, subLabels.length - 2);
const leafGist = await gist();
assert.equal((await tabs()).length, 3);

// Stash writes every view.
await page.evaluate(() => { window.showDirectoryPicker = undefined; });
const dl = page.waitForEvent("download");
await page.keyboard.press("Control+s");
const saved = join(dir, "views.taijitree.gz");
await (await dl).saveAs(saved);

// A fresh page opens the file: three tabs, the same active view, and every view as it was.
const page2 = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "en-US" });
page2.on("pageerror", (e) => errors.push(String(e)));
await page2.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page2.waitForFunction(() => window.taijitree?.tree);
await page2.setInputFiles("#projectFile", saved);
await page2.click("#projectDlgDiscard");
await page2.waitForFunction(() => document.querySelectorAll("#viewTabs .view-tab").length === 3, null, { timeout: 20000 });
const same = async (pg, fn) => pg.evaluate(fn);
const tabs2 = await page2.evaluate(() => [...document.querySelectorAll("#viewTabs .view-tab")].map((t) => ({ text: t.textContent.trim(), on: t.classList.contains("on") })));
assert.deepEqual(tabs2, await tabs());
assert.deepEqual(await page2.evaluate(() => { const t = window.taijitree.tree; return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1])); }), leafLabels);
const click2 = async (i) => {
  await page2.click(`#viewTabs .view-tab:nth-child(${i + 1}) > button:first-child`);
  await page2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
};
const read2 = () => page2.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  return {
    labels: Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1])),
    gist: { n: t.n, layers: a.layers.map((l) => [l.type, JSON.stringify(l.params, (k, v) => (k === "rgba" ? undefined : v))]), datasets: [...a.extraData].map(([id, d]) => [id, d.table.nrow, d.table.columns.map((c) => c.name)]), cladeColors: JSON.stringify(a.cladeColors), source: JSON.stringify(a.source) },
  };
});
await click2(0);
const m = await read2();
assert.deepEqual(m.labels, mainLabels);
assert.deepEqual(m.gist.datasets, mainGist.datasets);
assert.deepEqual(m.gist.layers, mainGist.layers);
assert.equal(m.gist.cladeColors, mainGist.cladeColors);
await click2(1);
assert.deepEqual((await read2()).labels, subLabels);
await click2(2);
const l = await read2();
assert.deepEqual(l.labels, leafLabels);
assert.deepEqual(l.gist.datasets, leafGist.datasets);
assert.deepEqual(l.gist.layers, leafGist.layers);
assert.equal(l.gist.source, leafGist.source);

// The file written again from the restored workspace holds the same views.
const again = await page2.evaluate(() => JSON.parse(window.taijitreeGui.projectJson()).views.list.map((v) => [v.subtree, v.key, v.project ? v.project.tree.label.length : null]));
assert.equal(again.length, 3);

// A figure keeps the views of its panels too.
const figSaved = join(dir, "figure.taijitree.gz");
await page2.evaluate(async () => {
  const g = window.taijitreeGui;
  const p = g.figure.addPanel("tree", { focus: false });
  await p.load("((a:1,b:1):1,(c:1,d:1):1);", { name: "second" });
});
await page2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const figDoc = await page2.evaluate(() => JSON.parse(window.taijitreeGui.projectJson()));
assert.equal(figDoc.kind, "figure");
assert.equal(figDoc.panels[0].project.views.list.length, 3, "the panel with subtrees keeps its views");
assert.equal(figDoc.panels[1].project.views, undefined);
const figDl = page2.waitForEvent("download");
await page2.evaluate(() => { window.showDirectoryPicker = undefined; });
await page2.keyboard.press("Control+s");
await (await figDl).saveAs(figSaved);
const page3 = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "en-US" });
page3.on("pageerror", (e) => errors.push(String(e)));
await page3.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page3.waitForFunction(() => window.taijitree?.tree);
await page3.setInputFiles("#projectFile", figSaved);
await page3.click("#projectDlgDiscard");
await page3.waitForFunction(() => window.taijitreeGui.figure.count === 2 && document.querySelectorAll("#viewTabs .view-tab").length === 3, null, { timeout: 20000 });
const figAgain = await page3.evaluate(() => JSON.parse(window.taijitreeGui.projectJson()));
assert.equal(figAgain.panels[0].project.views.list.length, 3);
assert.deepEqual(figAgain.panels[0].project.views.list.map((v) => v.project?.tree.label.length ?? null), figDoc.panels[0].project.views.list.map((v) => v.project?.tree.label.length ?? null));
assert.deepEqual(errors, []);
await browser.close();
console.log("project views ok");
