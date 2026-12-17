import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";
import { openGroups, openTreeFile } from "./gui.mjs";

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
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await openGroups(page, "tipSymbols");
const dir = mkdtempSync(join(tmpdir(), "tt-export-"));

const newick = generate("random", 200, 9);
await openTreeFile(page, { name: "demo.nwk", mimeType: "text/plain", buffer: Buffer.from(newick) });
await page.waitForFunction(() => window.taijitree.source.name === "demo.nwk");
await page.evaluate(() => window.tt.style("tipPoints", { on: true }));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await page.evaluate(() => {
  const a = window.taijitree;
  a.addHighlight(a.tree.root + 3, { fill: "#CC6677", fillRgba: [204, 102, 119, 255] });
  a.select(a.tree.root + 3);
});
await frames();

const saved = async (button) => {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return file;
};

await page.click("#exportMenu");
const png = await saved("#exportPng");
assert.equal(png.endsWith("demo.png"), true);
const info = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  let dark = 0;
  let red = 0;
  let pink = 0;
  for (let i = 0; i < px.length; i += 4) {
    const [r, gg, b] = [px[i], px[i + 1], px[i + 2]];
    if (r < 80 && gg < 80 && b < 80) dark++;
    if (Math.abs(r - 224) < 12 && Math.abs(gg - 64) < 12 && Math.abs(b - 38) < 12) red++;
    if (Math.abs(r - 230) < 10 && Math.abs(gg - 179) < 10 && Math.abs(b - 187) < 10) pink++;
  }
  const canvas = window.taijitree.canvas.getBoundingClientRect();
  return { w: img.width, h: img.height, cw: canvas.width, ch: canvas.height, dark, red, pink, selected: window.taijitree.selected };
}, readFileSync(png).toString("base64"));
assert.equal(info.w, Math.round(info.cw * 2));
assert.equal(info.h, Math.round(info.ch * 2));
assert.ok(info.dark > 5000, "导出的图片应包含树");
assert.ok(info.pink > 1000, "导出的图片应包含高亮注释");
assert.equal(info.red, 0, "导出的图片不含选中高亮");
assert.ok(info.selected >= 0, "导出后保持选中状态");
const restored = await page.evaluate(() => window.taijitree.canvas.width === Math.round(window.taijitree.view.w * (window.devicePixelRatio || 1)));
assert.ok(restored, "导出后恢复画布分辨率");

const script = await saved("#codeDownload");
assert.equal(script.endsWith("demo.R"), true);
const code = readFileSync(script, "utf8");
assert.match(code, /add_tip_points\(\) \|>\n  add_tip_labels\(\) \|>\n  add_highlight\([^\n]*\) \|>\n  save_plot\("demo.pdf"\)\n$/, "图层按叠放顺序写出：后加的高亮在最上层");
assert.match(code, /add_highlight\(/);
execFileSync("Rscript", ["-e", `suppressMessages(devtools::load_all("${repo}", quiet = TRUE)); setwd("${dir}"); source("${script}")`], { stdio: ["ignore", "pipe", "pipe"] });
const pdf = join(dir, "demo.pdf");
assert.ok(existsSync(pdf) && statSync(pdf).size > 1000, "脚本应输出 PDF");
assert.equal(readFileSync(pdf).subarray(0, 4).toString(), "%PDF");

assert.deepEqual(errors, []);
await browser.close();
console.log("导出 e2e 通过：PNG 为 2 倍分辨率、含注释与标签层、不含选中高亮且导出后恢复；R 脚本可运行并由 save_plot() 输出 PDF");
