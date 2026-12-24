import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// Phylogeography example: link styles (line type, colour mapped from the relation table), full-tree vector exports of a
// two-panel figure with their links, the canvas settings beside the data centre, and the PNG resolution in the export menu.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map((v) => join(homedir(), ".cache/ms-playwright", v, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-linkexport-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href);
page.on("dialog", d => /example|示例/.test(d.message()) ? d.accept() : d.dismiss());
await page.waitForFunction(() => window.taijitree?.tree);

await page.click("#gh-demo");
await page.selectOption("#scientificExample", "phylogeo");
await page.click("#loadExample");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2);
await page.waitForTimeout(1500);

const download = async (button, name) => {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const path = join(dir, name);
  await dl.saveAs(path);
  return path;
};
const full = async (id, run, name) => {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  await page.click(id);
  return download(run, name);
};

// Menu texts
await page.click("#exportMenu");
const texts = await page.$$eval("#exportList > button .menu-text > span:first-child", (els) => els.map((e) => e.textContent));
assert.ok(texts.includes("SVG 当前视图矢量图") && texts.includes("PDF 当前视图矢量图") && texts.includes("SVG 完整矢量图") && texts.includes("PDF 完整矢量图"), `导出菜单文案：${texts}`);
await page.keyboard.press("Escape");

// Link style: line type and a colour mapped from a column of the relation table
const add = await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  const l = f.link;
  const table = l.table;
  table.columns.push({ name: "clade", type: "chr", values: table.columns[0].values.map((_, i) => (i % 3 === 0 ? "A" : i % 3 === 1 ? "B" : "C")) });
  return table.columns.map((c) => c.name);
});
assert.ok(add.includes("clade"));
await page.evaluate(() => {
  const f = window.taijitreeGui.figure;
  f.setLink({ ...f.link, style: { ...f.link.style, linetype: "dashed", colorBy: "clade" } });
});
const svgView = readFileSync(await download("#exportSvg", "view.svg"), "utf8");
assert.ok(/stroke-dasharray=/.test(svgView), "虚线进入 SVG");
const strokes = new Set([...svgView.matchAll(/<path fill="none"[^>]*stroke="(#[0-9A-Fa-f]{6})"[^>]*stroke-dasharray/g)].map((m) => m[1]));
assert.ok(strokes.size === 3, `按列映射出 3 种连线颜色：${[...strokes]}`);

// Full vector exports of the figure: both trees' tips, the map and the links
await page.click("#exportMenu");
await page.click("#exportSvgFull");
const fullSvg = readFileSync(await download("#exportSvgFullRun", "full.svg"), "utf8");
for (const label of ["P01", "P24", "P48"]) assert.ok(fullSvg.includes(`>${label}<`), `完整 SVG 含 ${label}`);
const curves = [...fullSvg.matchAll(/<path fill="none"[^>]*stroke-dasharray[^>]*d="([^"]*)"/g)].reduce((n, m) => n + (m[1].match(/C/g) ?? []).length, 0);
assert.equal(curves, 48, "完整 SVG 含 48 条连线");
assert.ok(/<clipPath/.test(fullSvg) && fullSvg.split("<clipPath").length >= 3, "完整 SVG 含两个面板");
await page.click("#exportMenu");
await page.click("#exportPdfFull");
const pdf = readFileSync(await download("#exportPdfFullRun", "full.pdf"), "latin1");
assert.ok(pdf.startsWith("%PDF") && !pdf.includes("NaN"), "完整 PDF 有效且无 NaN 透明度");

// Canvas settings share the right side with the data centre
await page.click("#canvasMenu");
await page.click("#canvasToggle");
await page.click("#canvasMenu");
await page.click("#canvasSettings");
const state = () => page.evaluate(() => [document.getElementById("canvasPanel").dataset.open, document.getElementById("dataViewer").dataset.open]);
assert.deepEqual(await state(), ["true", "false"], "画布设置打开");
await page.click("#toggleData");
await page.waitForTimeout(400);
assert.deepEqual(await state(), ["false", "true"], "打开数据面板时关闭画布设置");
await page.click("#canvasMenu");
await page.click("#canvasSettings");
await page.waitForTimeout(400);
assert.deepEqual(await state(), ["true", "false"], "打开画布设置时关闭数据面板");
assert.ok(await page.evaluate(() => !document.getElementById("exportDpiRow").closest("#canvasPanel") && !!document.getElementById("exportDpiRow").closest("#exportList")), "PNG 分辨率在导出菜单中");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log(`e2e-link-export: ok ${dir}`);
