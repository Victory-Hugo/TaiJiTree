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
await openProps(page);
await installHelpers(page);

const newick = generate("random", 300, 5);
await page.evaluate((t) => window.taijitree.load(t), newick);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};

const [hl, lb] = await page.evaluate(() => {
  const t = window.taijitree.tree;
  const pick = (lo, hi) => {
    for (let v = t.n; v < t.N; v++) if (t.tipCount[v] >= lo && t.tipCount[v] <= hi) return v;
    return -1;
  };
  const a = pick(30, 60);
  let b = -1;
  for (let v = t.n; v < t.N; v++) if (t.tipCount[v] >= 8 && t.tipCount[v] <= 20 && (t.tipLo[v] >= t.tipLo[a] + t.tipCount[a] || t.tipLo[v] + t.tipCount[v] <= t.tipLo[a])) b = v;
  return [a, b];
});
assert.ok(hl >= 0 && lb >= 0);

const click = async (sel) => {
  await page.click(sel);
  await frames();
};
const select = async (v) => {
  await page.evaluate((v) => {
    const a=window.taijitree; a.select(v);
    const layer=a.layerAt(v,"highlight") || a.layerAt(v,"clade_label");
    if(layer) a.selectLayer(layer.id);
  }, v);
  await frames();
};
const annotations = () => page.evaluate(() => window.tt.nodeLayers().map(({ type, params: { node, nodes, fill, label } }) => ({ type, node, nodes, fill, label })));

await select(hl);
await click("#propsHighlight");
assert.ok(await page.isVisible("#grp-highlightMore"));
assert.ok(await page.isVisible("#propsHlRemove"));
assert.match(await code(), /add_highlight\(node = ape::getMRCA\(tree, c\("[^"]+", "[^"]+"\)\)\)/);
await page.fill("#highlightMore-fill", "#cc6677");
assert.equal((await annotations())[0].fill, "#CC6677");
assert.match(await code(), /fill_color = "#CC6677"/);

await select(lb);
assert.ok(await page.isVisible("#propsHighlight"));
await page.fill("#propsLabelText", "Clade B");
await click("#propsLabel");
let list = await annotations();
assert.deepEqual(list.map((a) => a.type), ["highlight", "clade_label"]);
assert.equal(list[1].label, "Clade B");
assert.match(await code(), /add_clade_label\(node = ape::getMRCA\(tree, c\("[^"]+", "[^"]+"\)\), label = "Clade B", bar_offset = [\d.]+, label_offset = [\d.]+, hjust = 0\)/);
await page.fill("#propsLabelText", "Clade C");
await page.dispatchEvent("#propsLabelText", "change");
assert.equal((await annotations())[1].label, "Clade C");

const pixels = (rgb) =>
  page.evaluate((rgb) => {
    window.taijitree.renderNow(true);
    const { canvas: c, g } = window.tt.composite();
    const px = g.getImageData(0, 0, c.width, c.height).data;
    let hit = 0;
    for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - rgb[0]) < 12 && Math.abs(px[i + 1] - rgb[1]) < 12 && Math.abs(px[i + 2] - rgb[2]) < 12) hit++;
    return hit;
  }, rgb);
const blended = [Math.round(0.5 * 204 + 0.5 * 255), Math.round(0.5 * 102 + 0.5 * 255), Math.round(0.5 * 119 + 0.5 * 255)];

for (const layout of ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"]) {
  await click(`#layoutMode button[data-value="${layout}"]`);
  await select(lb);
  const state = await page.evaluate(() => ({ texts: window.tt.texts().length, disabled: document.getElementById("propsLabel").disabled }));
  const text = await code();
  assert.ok((await pixels(blended)) > 500, `${layout}: 高亮区域应可见`);
  assert.match(text, /add_highlight/);
  if (layout === "ape") {
    assert.equal(state.texts, 0);
    assert.ok(state.disabled);
    assert.doesNotMatch(text, /add_clade_label/);
    assert.match(await page.textContent("#codeNotes"), /分支标签/);
  } else {
    assert.equal(state.texts, 1, `${layout}: 应绘制分支标签`);
    assert.ok(!state.disabled);
    assert.match(text, /add_clade_label/);
  }
  await page.screenshot({ path: join(shots, `annotations-${layout}.png`) });
}

await page.click(`#layoutMode button[data-value="rectangular"]`);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), hl);
await page.waitForFunction(() => !window.taijitree.ticking);
const overWedge = [Math.round(0.5 * 204 + 0.5 * 199), Math.round(0.5 * 102 + 0.5 * 212), Math.round(0.5 * 119 + 0.5 * 230)];
assert.ok((await pixels(blended)) > 50, "折叠后高亮覆盖楔形");
const center = await page.evaluate((v) => {
  const a = window.taijitree;
  a.renderNow(true);
  const t = a.scene.wedgePolygon(v, a.wedgeMode);
  const dpr = a.canvas.width / a.view.w;
  const x = (t[0] + t[2] + t[4]) / 3;
  const y = (t[1] + t[3] + t[5]) / 3;
  const { g } = window.tt.composite();
  return Array.from(g.getImageData(Math.round(((x - a.view.cx) * a.view.sx + a.view.w / 2) * dpr), Math.round(a.view.screenY(y) * dpr), 1, 1).data);
}, hl);
assert.ok(center.slice(0, 3).every((c, i) => Math.abs(c - blended[i]) < 4), `高亮覆盖的折叠三角形内部应只有高亮色 ${center}`);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), lb);
let text = await code();
assert.doesNotMatch(text, /add_clade_label/);
assert.match(await page.textContent("#codeNotes"), /分支标签/);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), lb);
text = await code();
assert.match(text, /add_clade_label/);

await select(hl);
assert.ok(!(await page.isHidden("#grp-highlightMore")));
await page.fill("#highlightMore-alpha", "0.3");
await page.dispatchEvent("#highlightMore-alpha", "change");
await page.check("#highlightMore-border-on");
await page.fill("#highlightMore-border", "#112233");
await select(lb);
assert.ok(await page.isHidden("#grp-highlightMore"));
await page.fill("#cladeLabelMore-barOffset", "0.05");
await page.dispatchEvent("#cladeLabelMore-barOffset", "change");
await page.fill("#cladeLabelMore-labelOffset", "0.1");
await page.dispatchEvent("#cladeLabelMore-labelOffset", "change");
await page.fill("#cladeLabelMore-angle", "90");
await page.dispatchEvent("#cladeLabelMore-angle", "change");
await page.fill("#cladeLabelMore-color", "#aa3377");
list = await page.evaluate(() => window.tt.nodeLayers().map((l) => ({ ...l.params })));
assert.equal(list[0].alpha, 0.3);
assert.equal(list[0].border, "#112233");
assert.deepEqual([...list[0].borderRgba], [17, 34, 51, 255]);
assert.deepEqual([list[1].barOffset, list[1].labelOffset, list[1].angle, list[1].color], [0.05, 0.1, 90, "#AA3377"]);
text = await code();
assert.match(text, /border_color = "#112233", alpha = 0\.3\)/);
assert.match(text, /label = "Clade C", color = "#AA3377", bar_offset = 0\.05, label_offset = 0\.1, angle = 90/);
await page.fill("#cladeLabelMore-angle", "");
await page.dispatchEvent("#cladeLabelMore-angle", "change");
assert.equal((await page.evaluate(() => window.tt.nodeLayers()[1].params.angle)), "auto");
assert.match(await code(), /angle = "auto"/);
await page.fill("#cladeLabelMore-angle", "90");
await page.dispatchEvent("#cladeLabelMore-angle", "change");
text = await code();

const dir = mkdtempSync(join(tmpdir(), "tt-anno-"));
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
a <- g$annotations
cat("TYPES:", vapply(a, function(z) z$type, ""), "\\n")
cat("FILL:", a[[1]]$fill, "\\n")
cat("TIPS1:", sort(tree$tip.label[highlight_descendant_nodes(tree, a[[1]]$node)[highlight_descendant_nodes(tree, a[[1]]$node) <= length(tree$tip.label)]]), "\\n")
cat("LABEL:", a[[2]]$label, "\\n")
cat("HLPARAMS:", a[[1]]$alpha, a[[1]]$border, "\\n")
cat("LBPARAMS:", a[[2]]$bar_offset, a[[2]]$label_offset, a[[2]]$angle, a[[2]]$color, "\\n")
`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const field = (k) => out.split("\n").find((l) => l.startsWith(k + ":")).slice(k.length + 1).trim();
assert.equal(field("TYPES"), "highlight clade_label");
assert.equal(field("FILL"), "#CC6677");
assert.equal(field("LABEL"), "Clade C");
assert.equal(field("HLPARAMS"), "0.3 #112233");
assert.equal(field("LBPARAMS"), "0.05 0.1 90 #AA3377");
const jsTips = await page.evaluate((v) => {
  const t = window.taijitree.tree;
  const out = [];
  for (let i = t.tipLo[v]; i < t.tipLo[v] + t.tipCount[v]; i++) out.push(t.labelText.slice(t.labelOff[i], t.labelOff[i + 1]));
  return out.sort().join(" ");
}, hl);
assert.equal(field("TIPS1").split(" ").sort().join(" "), jsTips, "R 端高亮节点与 GUI 选中分支的 tips 一致");

await select(hl);
await click("#propsHlRemove");
list = await annotations();
assert.deepEqual(list.map((a) => a.type), ["clade_label"]);
await select(lb);
await click("#propsLbRemove");
assert.deepEqual(await annotations(), []);
assert.doesNotMatch(await code(), /add_highlight|add_clade_label/);

assert.deepEqual(errors, []);
await browser.close();
console.log("注释 e2e 通过：GUI 添加、改色、改名、调整参数并移除高亮与分支标签，8 种布局可见，折叠联动，生成的 R 代码可重跑且节点一致");
