import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups } from "./gui.mjs";
import { openProps } from "./propshelp.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-widget-gui-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const setup = `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(21)
tr <- ape::rtree(400)
x <- taijitree(tr) |>
  add_circular_tree(show_all_tip = TRUE) |>
  add_highlight(node = 420, fill_color = "#CC6677") |>
  add_clade_label(node = 600, label = "Clade A", bar_offset = 0.1, angle = "auto") |>
  add_tip_points(color = "#3366CC")
`;
const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
run(`${setup}
htmlwidgets::saveWidget(show_webgl(x, gui = TRUE), "${join(dir, "one.html")}", selfcontained = FALSE)
two <- htmltools::tagList(
  htmltools::tags$h1(id = "host-title", "host"),
  show_webgl(x, gui = TRUE, height = 700),
  show_webgl(ape::rtree(50), gui = TRUE, height = 700, layout = "ape")
)
htmltools::save_html(two, "${join(dir, "two.html")}", libdir = "${join(dir, "lib2")}")
`);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const capture = () => {
  let api;
  window.__apps = [];
  Object.defineProperty(window, "TaijitreeWebGL", {
    configurable: true,
    get: () => api,
    set: (x) => {
      api = { ...x, mountGui: (...a) => { const v = x.mountGui(...a); window.__apps.push(v.app); return v; } };
    },
  });
};

const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.addInitScript(capture);
await page.goto(pathToFileURL(join(dir, "one.html")).href);
await page.waitForFunction(() => window.__apps?.[0]?.tree);
await openProps(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await frames();

const state = await page.evaluate(() => {
  const a = window.__apps[0];
  const host = document.querySelector(".html-widget");
  const r = host.getBoundingClientRect();
  const root = host.firstElementChild.shadowRoot;
  return {
    layout: a.layout,
    layers: a.layers.map((l) => l.type),
    size: [r.width, r.height],
    shadow: !!root,
    pressed: root.querySelector('#layoutMode button[aria-pressed="true"]').dataset.value,
    bodyClass: document.body.className,
    htmlLang: document.documentElement.lang,
    title: document.title,
  };
});
assert.equal(state.layout, "circular");
assert.deepEqual(state.layers, ["tree", "highlight", "clade_label", "tip_points"], "按 R 对象中的添加顺序继承图层，未添加 tip 标签");
assert.deepEqual(state.size, [1400, 900], "GUI 应铺满窗口");
assert.ok(state.shadow);
assert.equal(state.pressed, "circular", "布局按钮与继承的布局一致");
assert.doesNotMatch(state.bodyClass, /panel-closed/);
let code = await page.textContent("#codeText");
assert.match(code, /^library\(taijitree\)\n\ntaijitree\(x\$tree\) \|>/);
assert.match(code, /add_clade_label\(node = 600, label = "Clade A", bar_offset = 0.1, angle = "auto"\)/);

await page.click('#layoutMode button[data-value="rectangular"]');
await page.evaluate(() => window.__apps[0].select(window.__apps[0].tree.root + 5));
await frames();
await page.click("#propsHighlight");
await page.selectOption("#layerAdd", "tip_labels");
await frames();
code = await page.textContent("#codeText");
assert.match(code, /add_rectangular_tree\(show_all_tip = TRUE\)/);
assert.equal((code.match(/add_highlight\(/g) || []).length, 2);
assert.match(code, /add_tip_labels\(\)/);

const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#codeDownload")]);
const script = join(dir, dl.suggestedFilename());
await dl.saveAs(script);
const out = run(`${setup}
setwd("${dir}")
source("${script}")
cat("PDF:", file.exists("taijitree.pdf"), file.size("taijitree.pdf") > 1000, "\\n")
`);
assert.match(out, /PDF: TRUE TRUE/);

for (const [id, ext] of [["#exportSvg", "svg"], ["#exportPdf", "pdf"]]) {
  await page.click("#exportMenu");
  const [vd] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, `widget.${ext}`);
  await vd.saveAs(file);
  assert.equal(vd.suggestedFilename(), `taijitree.${ext}`);
  const body = readFileSync(file);
  if (ext === "svg") {
    assert.match(body.toString(), /<svg [^>]*viewBox="0 0 [\d.]+ [\d.]+"/);
    assert.match(body.toString(), /<path fill="none" stroke=/);
    assert.match(body.toString(), /<text /);
    assert.doesNotMatch(body.toString(), /<image/);
  } else {
    assert.equal(body.subarray(0, 8).toString(), "%PDF-1.4");
    execFileSync("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=nullpage", file]);
    assert.equal(execFileSync("pdfimages", ["-list", file], { encoding: "utf8" }).trim().split("\n").length, 2, "widget PDF 不含位图");
    assert.match(execFileSync("pdftotext", ["-raw", file, "-"], { encoding: "utf8" }), /Clade A/);
  }
}
assert.equal(readFileSync(join(dir, "taijitree.pdf")).subarray(0, 4).toString(), "%PDF");
assert.deepEqual(errors, []);
await page.close();

const page2 = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "en-US" });
page2.on("pageerror", (e) => errors.push(String(e)));
await page2.addInitScript(capture);
await page2.goto(pathToFileURL(join(dir, "two.html")).href);
await page2.waitForFunction(() => window.__apps?.length === 2 && window.__apps.every((a) => a.tree));
const before = await page2.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundImage, font: getComputedStyle(document.getElementById("host-title")).fontFamily, lang: document.documentElement.lang }));
const roots = page2.locator(".html-widget");
await roots.nth(1).locator('#layoutMode button[data-value="fan"]').click();
await page2.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const two = await page2.evaluate(() => {
  const hosts = [...document.querySelectorAll(".html-widget")];
  return {
    layouts: window.__apps.map((a) => a.layout),
    codes: hosts.map((h) => h.firstElementChild.shadowRoot.getElementById("codeText").textContent),
    bg: getComputedStyle(document.body).backgroundImage,
    font: getComputedStyle(document.getElementById("host-title")).fontFamily,
    lang: document.documentElement.lang,
  };
});
assert.deepEqual(two.layouts, ["circular", "fan"], "两个 GUI 互不影响");
assert.match(two.codes[0], /add_circular_tree/);
assert.match(two.codes[1], /add_fan_tree/);
assert.deepEqual([two.bg, two.font, two.lang], [before.bg, before.font, before.lang], "GUI 不改变宿主页面样式与语言属性");
assert.deepEqual(errors, []);

await browser.close();
console.log("widget GUI e2e 通过：继承 R 对象状态、铺满窗口、编辑同步代码、下载脚本在 R 中输出 PDF、浏览器直接导出 SVG/PDF、同页多个 GUI 相互隔离且不影响宿主页面");
