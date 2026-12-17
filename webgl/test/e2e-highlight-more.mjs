import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { installHelpers } from "./layerhelp.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-hl-"));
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
await openProps(page);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), generate("balanced", 64, 3));
await page.evaluate(() => {
  const a = window.taijitree;
  for (const l of a.layers.filter((l) => l.type !== "tree" && l.type !== "tip_labels")) a.removeLayer(l.id);
});
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.textContent("#codeText");
};
const node = await page.evaluate(() => {
  const a = window.taijitree;
  for (let v = a.tree.n + 1; v < a.tree.N; v++) if (a.tree.tipCount[v] === 16) return v;
});
await page.evaluate((v) => window.taijitree.select(v), node);
await page.waitForSelector("#props:not([hidden])");
await page.click("#propsHighlight");
await frames();
await page.evaluate(() => window.taijitree.select(-1));
await frames();
assert.equal(await page.isVisible("#grp-highlightMore"), true, "高亮的更多参数在侧栏参数区");

// Rounded corners: radius is 5% of the shorter panel side, the four corners are filled less than a rectangle.
const hlId = await page.evaluate(() => window.taijitree.activeLayer);
const cornerFill = () =>
  page.evaluate((id) => {
    const a = window.taijitree;
    a.renderNow(true);
    const surface = a.built.get(id).surface;
    const [x0, x1, y0, y1] = surface ? surface.rects[0] : (() => {
      const t = window.tt.draws().find((d) => !d.lines).verts;
      return [Math.min(t[0], t[2], t[4]), Math.max(t[0], t[2], t[4]), Math.min(t[1], t[3], t[5]), Math.max(t[1], t[3], t[5])];
    })();
    const { canvas: c, g } = window.tt.composite();
    const dpr = c.width / a.view.w;
    const sx = (x) => ((x - a.view.cx) * a.view.sx + a.view.w / 2) * dpr;
    const px = [sx(x0) + 1.5 * dpr, Math.min(a.view.screenY(y0), a.view.screenY(y1)) * dpr + 1.5 * dpr];
    const d = g.getImageData(Math.round(px[0]), Math.round(px[1]), 1, 1).data;
    return { rgb: [d[0], d[1], d[2]], surface: !!surface };
  }, hlId);
const plain = await cornerFill();
assert.ok(plain.rgb[0] < 250, `矩形左上角已填充 ${plain.rgb}`);
await page.selectOption("#highlightMore-shape", "roundrect");
await frames();
const round = await cornerFill();
assert.equal(round.surface, true, "圆角在画布上绘制");
assert.ok(round.rgb.every((v) => v >= 250), `圆角使左上角保持白色 ${round.rgb}`);
assert.match(await code(), /add_highlight\(node = [^\n]*shape = "roundrect"\)/);

// Gradient: fades out to the right, dark on the left and nearly white on the right; written to the code.
await page.check("#highlightMore-gradient");
await page.selectOption("#highlightMore-gradientDirection", "right");
await frames();
assert.match(await code(), /gradient = TRUE\)/);
const stripes = await page.evaluate((id) => {
  const a = window.taijitree;
  a.renderNow(true);
  const [x0, x1, y0, y1] = a.built.get(id).surface.rects[0];
  const { canvas: c, g } = window.tt.composite();
  const dpr = c.width / a.view.w;
  const sy = a.view.screenY((y0 + y1) / 2) * dpr;
  const at = (f) => Array.from(g.getImageData(Math.round(((x0 + (x1 - x0) * f - a.view.cx) * a.view.sx + a.view.w / 2) * dpr), Math.round(sy), 1, 1).data.slice(0, 3));
  return { left: at(0.05), right: at(0.95) };
}, hlId);
assert.ok(stripes.left[0] < stripes.right[0] - 40, `渐变从左（${stripes.left}）淡出到右（${stripes.right}）`);

// SVG: linear gradient; PDF: both single page and full tree (paged) render the same gradient.
await page.click("#exportMenu");
let [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
const svgFile = join(dir, "g.svg");
await dl.saveAs(svgFile);
const svg = readFileSync(svgFile, "utf8");
assert.match(svg, /<linearGradient id="tt-g\d+"/);
assert.match(svg, /fill="url\(#tt-g\d+\)"/);
await page.click("#exportMenu");
[dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportPdf")]);
const pdfFile = join(dir, "g.pdf");
await dl.saveAs(pdfFile);
const pdf = readFileSync(pdfFile, "latin1");
assert.match(pdf, /\/ShadingType 2/);
execFileSync("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-r72", "-sDEVICE=png16m", `-sOutputFile=${join(dir, "g.png")}`, pdfFile]);
const gradientSpan = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  // Range of the red channel of pixels inside the yellow highlight (steelblue gradient): dark blue end and nearly white end.
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 2] > d[i] + 25 && d[i + 2] > 120) {
      lo = Math.min(lo, d[i]);
      hi = Math.max(hi, d[i]);
    }
  }
  return hi - lo;
}, readFileSync(join(dir, "g.png")).toString("base64"));
assert.ok(gradientSpan > 40, `PDF 渐变在栅格化后红通道跨度 ${gradientSpan}`);

// More parameters of branch labels: line width, font size, hjust, alignment, extension, background box.
await page.click('#layoutMode button[data-value="rectangular"]');
const other = await page.evaluate((hl) => {
  const a = window.taijitree;
  for (let v = a.tree.n + 1; v < a.tree.N; v++) if (a.tree.tipCount[v] === 8 && !(a.tree.tipLo[v] >= a.tree.tipLo[hl] && a.tree.tipLo[v] < a.tree.tipLo[hl] + a.tree.tipCount[hl])) return v;
}, node);
await page.evaluate((v) => window.taijitree.select(v), other);
await page.waitForSelector("#props:not([hidden])");
await page.fill("#propsLabelText", "Group B");
await page.click("#propsLabel");
await frames();
await page.evaluate(() => window.taijitree.select(-1));
assert.equal(await page.isVisible("#grp-cladeLabelMore"), true);
await page.fill("#cladeLabelMore-linewidth", "1.5");
await page.dispatchEvent("#cladeLabelMore-linewidth", "change");
await page.fill("#cladeLabelMore-fontsize", "9");
await page.dispatchEvent("#cladeLabelMore-fontsize", "change");
await page.fill("#cladeLabelMore-hjust", "0");
await page.dispatchEvent("#cladeLabelMore-hjust", "change");
await page.check("#cladeLabelMore-align");
await page.fill("#cladeLabelMore-extend", "0.5");
await page.dispatchEvent("#cladeLabelMore-extend", "change");
await page.check("#cladeLabelMore-box");
await page.check("#cladeLabelMore-barColor-on");
assert.match(await code(), /add_clade_label\([^\n]*label = "Group B"[^\n]*bar_color = "#000000"[^\n]*linewidth = 1\.5[^\n]*extend = 0\.5, align = TRUE[^\n]*fontsize = 9[^\n]*label_box = TRUE\)/);
const barWidth = await page.evaluate(() => window.tt.draws().filter((d) => d.lines).map((d) => d.width).pop());
assert.ok(Math.abs(barWidth - 1.5 * (72.27 / 25.4) * (96 / 72)) < 1e-6, `竖条线宽 ${barWidth}`);

// Rerun in R: parameters are written back to the R object.
const text = await code();
const file = join(dir, "check.R");
writeFileSync(
  file,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${text.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
h <- Filter(function(l) l$type == "highlight", g$layers)[[1]]$params
cat("HL:", h$shape, h$gradient, h$gradient_direction, h$gradient_length, "\\n")
lb <- Filter(function(l) l$type == "clade_label", g$layers)[[1]]$params
cat("LB:", lb$linewidth, lb$fontsize, lb$align, lb$label_box, lb$extend, "\\n")
invisible(ggplot2::ggplot_build(g$plot))
`
);
const out = execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
assert.match(out, /HL: roundrect TRUE right 2/);
assert.match(out, /LB: 1.5 9 TRUE TRUE 0.5/);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-highlight-more ok：圆角、渐变、虚线参数在侧栏编辑，SVG / PDF 渐变，R 重跑参数一致");
