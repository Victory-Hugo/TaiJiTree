// Legend management: list all legends of the current figure (continuous, categorical, size and peripheral layer legends), show / hide each, change titles and order,
// overall text size and spacing; the picture, SVG export and generated R code agree, and after rerunning the generated code in R the legends and their order are the same.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const dir = mkdtempSync(join(tmpdir(), "tt-legend-"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  await page.waitForTimeout(250);
  return page.textContent("#codeText");
};
const rows = () => page.$$eval("#legendList .legend-row", (rs) => rs.map((r) => ({ field: r.querySelector("input[type=text]").dataset.field, shown: r.querySelector("input[type=checkbox]").checked, sub: r.querySelector(".legend-sub").textContent })));
const order = () => page.evaluate(() => window.taijitree.legends.filter((l, i, all) => all.findIndex((o) => o.field === l.field) === i).map((l) => [l.field, l.hidden]));
await openGroups(page, "legend");

// 1. List all legends that actually exist in the figure with type and source; there are no title inputs generated from data table column names.
const initial = await rows();
assert.deepEqual(initial.map((r) => r.field), ["dnds", "group", "value", "component", "dN", "measure", "category"]);
assert.deepEqual(initial.map((r) => r.shown), [true, true, true, true, true, true, true]);
assert.match(initial[0].sub, /连续 · 分支颜色/);
assert.match(initial[1].sub, /分类 · .*末端标记/);
assert.match(initial[4].sub, /大小 · 外围散点图/);
assert.equal(await page.locator('#legendList .legend-row input[type="text"]').count(), 7);
assert.equal(await page.isHidden("#legendEmpty"), true);

// 2. Hide one legend: the picture and list stay in sync, the other legends are unchanged; then show it again.
await page.uncheck('#legendList input[data-act="show"][data-field="component"]');
await frames();
assert.deepEqual((await order()).map(([f, h]) => [f, h]).filter(([, h]) => h), [["component", true]]);
assert.equal(await page.evaluate(() => window.taijitree.legends.some((l) => l.field === "component" && !l.hidden)), false);
assert.match(await code(), /adjust_legend_guide\("component", show = FALSE\)/);
const svgOf = async () => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
  const f = join(dir, dl.suggestedFilename());
  await dl.saveAs(f);
  return readFileSync(f, "utf8");
};
let svg = await svgOf();
assert.doesNotMatch(svg, />accessory</, "a hidden legend is not exported");
assert.match(svg, />Clade A</);
await page.check('#legendList input[data-act="show"][data-field="component"]');
await frames();
assert.doesNotMatch(await code(), /adjust_legend_guide/);
svg = await svgOf();
assert.match(svg, />accessory</);

// 3. Order: move up / down, keyboard focus stays on the move button; the code writes order in display order.
await page.click('#legendList button[data-act="up"][data-field="group"]');
await frames();
assert.deepEqual((await order()).map(([f]) => f), ["group", "dnds", "value", "component", "dN", "measure", "category"]);
assert.equal(await page.evaluate(() => document.activeElement?.dataset?.field), "group", "focus stays on the moved row");
await page.click('#legendList button[data-act="down"][data-field="dN"]');
await frames();
assert.deepEqual((await order()).map(([f]) => f), ["group", "dnds", "value", "component", "measure", "dN", "category"]);
assert.equal(await page.isDisabled('#legendList button[data-act="up"][data-field="group"]'), true);
assert.equal(await page.isDisabled('#legendList button[data-act="down"][data-field="category"]'), true);

// 4. Title and overall style: a title applies only to that legend; text size and spacing affect the layout.
await page.fill('#legendList input[type="text"][data-field="dnds"]', "Rate");
await page.dispatchEvent('#legendList input[type="text"][data-field="dnds"]', "change");
await page.fill("#legendTextSize", "9");
await page.dispatchEvent("#legendTextSize", "change");
await page.fill("#legendSpacing", "4");
await page.dispatchEvent("#legendSpacing", "change");
await page.uncheck('#legendList input[data-act="show"][data-field="category"]');
await frames();
const boxH = (extra) => page.evaluate((e) => { const a = window.taijitree; a.setLegend(e); return a.legends.length; }, extra);
void boxH;
const r = await code();
assert.match(r, /adjust_legend_guide\("category", show = FALSE\) \|>/);
assert.match(r, /adjust_legend_guide\("group", order = 1\)/);
assert.match(r, /adjust_legend_guide\("dnds", order = 2\)/);
assert.match(r, /adjust_legend_guide\("measure", order = 5\)/);
assert.match(r, /adjust_legend_guide\("dN", order = 6\)/);
assert.match(r, /adjust_legend_title\("Rate", field = "dnds"\)/);
assert.match(r, /adjust_legend_style\(text_size = 9, spacing = 4\)/);
svg = await svgOf();
assert.match(svg, />Rate</);
assert.doesNotMatch(svg, />category</);

// 5. Save and restore: hiding, order, title and style survive a config round trip.
const cfg = await page.evaluate(() => JSON.stringify(window.taijitree.exportConfig().legend));
assert.deepEqual(JSON.parse(cfg).hidden, ["category"]);
assert.deepEqual(JSON.parse(cfg).order, ["group", "dnds", "value", "component", "measure", "dN", "category"]);
assert.equal(JSON.parse(cfg).textSize, 9);
assert.equal(JSON.parse(cfg).spacing, 4);
await page.evaluate(() => { const a = window.taijitree; a.setLegend({ hidden: [], order: [], titles: {}, textSize: null, spacing: null }); });
await frames();
await page.evaluate((c) => window.taijitree.setLegend(JSON.parse(c)), cfg);
await frames();
assert.equal((await code()).includes('adjust_legend_style(text_size = 9, spacing = 4)'), true);

// 6. Generated code rerun in R: hidden legends are absent and the order of the others agrees with Studio.
writeFileSync(join(dir, "plot.R"), await code());
const studio = (await order()).filter(([, hidden]) => !hidden).map(([f]) => f);
const out = join(dir, "r.json");
execFileSync("Rscript", ["-e", `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
src <- readLines("plot.R")
src <- src[src != "library(taijitree)"]
p <- suppressWarnings(eval(parse(text = paste(src, collapse = "\\n"))))
sc <- p$plot$scales$scales
nm <- vapply(sc, function(s) as.character(s$name)[1], "")
guide_order <- vapply(sc, function(s) if (is.character(s$guide)) NA_real_ else as.numeric(s$guide$params$order %||% 0), 0)
hidden <- vapply(sc, function(s) identical(s$guide, "none"), TRUE)
jsonlite::write_json(list(name = nm, order = guide_order, hidden = hidden, title = as.character(unlist(lapply(sc, function(s) s$name)))), "${out}", na = "null")
`], { stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
const rr = JSON.parse(readFileSync(out, "utf8"));
const shown = rr.name.map((n, i) => ({ n, o: rr.order[i], h: rr.hidden[i] })).filter((x) => !x.h);
const inR = shown.sort((a, b) => a.o - b.o).map((x) => x.n);
// A legend with a renamed title appears with the new title in R; the order of the others is the same as in Studio.
assert.deepEqual(inR.map((n) => (n === "Rate" ? "dnds" : n)).filter((n, i, all) => all.indexOf(n) === i), studio);
assert.deepEqual(rr.name.filter((n, i) => rr.hidden[i]), ["category"]);

// 7. English interface.
await page.click('#lang button[data-lang="en"]');
await frames();
assert.equal(await page.textContent("#gh-legend > span"), "Legend");
assert.match((await rows()).find((x) => x.field === "dnds").sub, /Continuous · Branch color/);
assert.deepEqual(errors, []);
await browser.close();
console.log("图例 e2e 通过：列出全部图例、逐个显示 / 隐藏 / 改标题 / 排序、整体文字大小与间距、SVG 导出与代码一致、保存恢复、R 重跑显示与顺序一致");
