// Node annotation text: GUI fields, formatting, stable node mapping across layouts and ladderizing, and the R code.
import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = join(root, "../tests/testthat/fixtures/annotation");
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
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await page.evaluate(() => window.taijitreeGui.applyUi({ lang: "zh-CN" }));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const beast = readFileSync(join(fixtures, "beast.nwk"), "utf8");
const plain = readFileSync(join(fixtures, "plain.nwk"), "utf8");
await page.evaluate((t) => window.taijitree.load(t), beast);
await frames();
await page.evaluate(() => window.taijitree.addLayer("annotation_text", { scope: "all", source: "text", text: "x" }));
await frames();

// Node id -> text of the annotation layer, read from the layer's targets in the current tree.
const texts = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const layer = a.layers.find((l) => l.type === "annotation_text");
    a.renderNow(true);
    const { nodes, labels } = a.built.get(layer.id).targets;
    return Object.fromEntries(Array.from(nodes, (u, i) => [a.tree.nodeId ? a.tree.nodeId[u] : u + 1, labels[i]]));
  });
const set = async (id, value) => {
  await page.fill(`#annotationText-${id}`, value);
  await page.dispatchEvent(`#annotationText-${id}`, "change");
  await frames();
};

await page.selectOption("#annotationText-source", "annotation");
await frames();
const names = await page.$$eval("#annotationText-annotation option", (o) => o.map((x) => x.value).filter(Boolean));
assert.deepEqual(names.sort(), ["flag", "height", "height_95%_HPD", "note", "posterior", "rate"]);
for (const id of ["digits", "left", "right", "sep"]) assert.ok(await page.isVisible(`#annotationText-${id}`), `${id} 可见`);
assert.equal(await page.inputValue("#annotationText-digits"), "2");
assert.equal(await page.inputValue("#annotationText-left"), "[");
assert.equal(await page.inputValue("#annotationText-sep"), ", ");

await page.selectOption("#annotationText-annotation", "height_95%_HPD");
await frames();
assert.deepEqual(await texts(), { 6: "[1800.10, 2100.90]", 7: "[1000.12, 1500.68]" });
await set("digits", "1");
await set("left", "(");
await set("right", ")");
assert.deepEqual(await texts(), { 6: "(1800.1, 2100.9)", 7: "(1000.1, 1500.7)" });
await set("left", "");
await set("right", "");
await set("sep", " – ");
assert.deepEqual(await texts(), { 6: "1800.1 – 2100.9", 7: "1000.1 – 1500.7" });
await set("left", "[");
await set("right", "]");
await set("sep", ", ");
await set("digits", "2");

await page.selectOption("#annotationText-annotation", "posterior");
await frames();
assert.deepEqual(await texts(), { 6: "1.00", 7: "0.99" });
await page.selectOption("#annotationText-annotation", "height_95%_HPD");
await frames();

// The same texts stay on the same nodes after the tree is reordered, rotated and drawn in other layouts.
const expected = { 6: "[1800.10, 2100.90]", 7: "[1000.12, 1500.68]" };
await page.evaluate(() => window.taijitree.setLadderize(false));
await frames();
assert.deepEqual(await texts(), expected, "关闭 ladderize");
await page.evaluate(() => window.taijitree.setLadderize(true, true));
await frames();
assert.deepEqual(await texts(), expected, "ladderize right");
for (const layout of ["circular", "fan", "radial", "slanted", "rectangular"]) {
  await page.click(`#layoutMode button[data-value="${layout}"]`);
  await frames();
  assert.deepEqual(await texts(), expected, layout);
}

// Only the controls of the chosen source are shown.
await page.selectOption("#annotationText-source", "label");
await frames();
for (const id of ["annotation", "digits", "left", "right", "sep"]) assert.ok(!(await page.isVisible(`#annotationText-${id}`)), `${id} 隐藏`);
await page.selectOption("#annotationText-source", "annotation");
await frames();

const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
assert.match(await code(), /add_annotation_text\(label = height_0\.95_HPD, data = filter_rows\(!isTip\)|add_annotation_text\(label = height_0\.95_HPD,/);
assert.match(await code(), /digits = 2\)/);
await set("digits", "0");
await set("left", "(");
assert.match(await code(), /digits = 0, left = "\("\)/);

// Collapsing a clade hides the texts of the nodes inside it, not that of the clade itself.
await page.evaluate((t) => window.taijitree.load(t), "(((A:1,B:1)[&x=1.234]:1,(C:1,D:1)[&x=2.345]:1)[&x=3.456]:1,E:2)[&x=4.567];");
await frames();
await page.evaluate(() => window.taijitree.addLayer("annotation_text", { scope: "internal", source: "annotation", annotation: "x" }));
await frames();
assert.deepEqual(await texts(), { 6: "4.57", 7: "3.46", 8: "1.23", 9: "2.35" });
const middle = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n; v < a.tree.N; v++) if ((a.tree.nodeId?.[v] ?? v + 1) === 7) return v;
});
await page.evaluate((v) => window.taijitree.toggleCollapse(v), middle);
await page.waitForFunction(() => !window.taijitree.ticking);
assert.deepEqual(await texts(), { 6: "4.57", 7: "3.46" });
await page.evaluate((v) => window.taijitree.toggleCollapse(v), middle);
await page.waitForFunction(() => !window.taijitree.ticking);
assert.deepEqual(await texts(), { 6: "4.57", 7: "3.46", 8: "1.23", 9: "2.35" });

// Reordering changes the order of the internal nodes; every text stays on its node.
await page.evaluate((t) => window.taijitree.load(t), "((A:1,B:1)[&x=1.5]:1,(((C:1,D:1)[&x=2.5]:1,(E:1,F:1)[&x=3.5]:1)[&x=4.5]:1,G:2)[&x=5.5]:1)[&x=6.5];");
await frames();
await page.evaluate(() => window.taijitree.addLayer("annotation_text", { scope: "internal", source: "annotation", annotation: "x" }));
await frames();
const byNode = { 8: "6.50", 9: "1.50", 10: "5.50", 11: "4.50", 12: "2.50", 13: "3.50" };
for (const [on, right] of [[false, false], [true, false], [true, true], [false, false]]) {
  await page.evaluate(([on, right]) => window.taijitree.setLadderize(on, right), [on, right]);
  await frames();
  assert.deepEqual(await texts(), byNode, `ladderize ${on} ${right}`);
}
await page.evaluate(() => window.taijitree.setLadderize(true, true));
await frames();
const moved = await page.evaluate(() => {
  const a = window.taijitree;
  const layer = a.layers.filter((l) => l.type === "annotation_text").at(-1);
  return Array.from(a.built.get(layer.id).targets.nodes, (u) => (a.tree.nodeId?.[u] ?? u + 1) - u).some((d) => d !== 8);
});
assert.ok(moved, "重排后节点序号应发生变化，才能检验映射");

// A tree without node annotations gets a hint and no field list.
await page.evaluate((t) => window.taijitree.load(t), plain);
await frames();
await page.evaluate(() => window.taijitree.addLayer("annotation_text", { scope: "all", source: "text", text: "x" }));
await frames();
await page.selectOption("#annotationText-source", "annotation");
await frames();
assert.ok(await page.isVisible('[data-i18n="text.noAnnotations"]'));
assert.ok(!(await page.isVisible("#annotationText-annotation")));
assert.deepEqual(await texts(), {});

assert.deepEqual(errors, []);
await browser.close();
console.log("annotation text e2e ok");
