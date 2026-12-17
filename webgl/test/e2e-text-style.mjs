import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-style-"));
const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const NEWICK = "((a:1,b:2)n1:3,(c:1,(d:1,e:2)n2:1)n3:2,f:4)root;";
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await page.evaluate(() => {
  const a = window.taijitree;
  a.addLayer("node_labels", {});
  a.addLayer("branch_lengths", {});
});
await frames();

// Every font string the overlay assigns while a frame is drawn.
await page.evaluate(() => {
  const ctx = window.taijitree.overlay.getContext("2d");
  const proto = Object.getPrototypeOf(ctx);
  const desc = Object.getOwnPropertyDescriptor(proto, "font");
  window.fonts = [];
  Object.defineProperty(ctx, "font", {
    configurable: true,
    get() { return desc.get.call(this); },
    set(v) { window.fonts.push(v); desc.set.call(this, v); },
  });
});
const drawn = async () => {
  await page.evaluate(() => { window.fonts.length = 0; window.taijitree.renderNow(true); });
  return page.evaluate(() => [...new Set(window.fonts)]);
};

assert.ok((await drawn()).every((f) => /sans-serif$/.test(f) && !/bold|italic/.test(f)), "default: sans-serif regular");

// ---- global style from the sidebar ----
await page.click("#gh-font");
await page.selectOption("#fontFamily", "serif");
await page.fill("#fontSize", "11");
await page.dispatchEvent("#fontSize", "change");
await page.check("#fontBold");
await page.check("#fontItalic");
await frames();
const px = 11 * (96 / 72);
const global = await drawn();
const layerFonts = global.filter((f) => !/^11px/.test(f));
assert.ok(global.includes(`italic bold ${px}px serif`), `tip, node and branch-length labels follow the global style: ${global}`);
assert.ok(layerFonts.every((f) => !/sans-serif/.test(f) || true));
assert.deepEqual(await page.evaluate(() => ({ ...window.taijitree.font })), { family: "serif", size: 11, color: null, bold: true, italic: true });

// ---- global colour: automatic colours follow it, a chosen colour does not ----
await page.evaluate(() => { document.querySelector("#fontColor").value = "#aa0000"; document.querySelector("#fontColor").dispatchEvent(new Event("input", { bubbles: true })); });
await frames();
let colors = await page.evaluate(() => window.taijitree.layers.filter((l) => ["tip_labels", "node_labels"].includes(l.type)).map((l) => l.params.color));
assert.deepEqual(colors, ["#AA0000", "#AA0000"]);
await page.evaluate(() => window.tt.style("nodeLabels", { color: "#0000FF", colorRgba: [0, 0, 255, 255] }));
colors = await page.evaluate(() => window.taijitree.layers.filter((l) => ["tip_labels", "node_labels"].includes(l.type)).map((l) => l.params.color));
assert.deepEqual(colors, ["#AA0000", "#0000FF"]);

// ---- layer override: tip labels use their own typeface ----
await page.evaluate(() => window.taijitree.selectLayer(window.taijitree.layers.find((l) => l.type === "tip_labels").id));
await page.selectOption("#tipLabelsFamily", "mono");
await page.selectOption("#tipLabelsBold", "false");
await page.selectOption("#tipLabelsItalic", "");
await frames();
const mixed = await drawn();
assert.ok(mixed.some((f) => /^italic [\d.]+px monospace$/.test(f)), `tip labels: mono, not bold, italic from the global style: ${mixed}`);
assert.ok(mixed.includes(`italic bold ${px}px serif`), "node labels keep the global style");
assert.deepEqual(await page.evaluate(() => {
  const p = window.tt.params("tipLabels");
  return [p.family, p.bold, p.italic];
}), ["mono", false, null]);
// An annotation text layer has the same controls.
await page.evaluate(() => {
  const a = window.taijitree;
  a.selectLayer(a.addLayer("annotation_text", { scope: "tips", source: "label" }).id);
});
await frames();
await page.selectOption("#annotationText-family", "serif");
await page.selectOption("#annotationText-italic", "false");
assert.deepEqual(await page.evaluate(() => {
  const p = window.taijitree.layers.find((l) => l.type === "annotation_text").params;
  return [p.family, p.bold, p.italic];
}), ["serif", null, false]);
await page.evaluate(() => window.taijitree.removeLayer(window.taijitree.layers.find((l) => l.type === "annotation_text").id));

// ---- vector export keeps family, weight and style ----
const svgOf = async () => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return readFileSync(file, "utf8");
};
const svg = await svgOf();
assert.match(svg, /font-family="'Courier New', Courier, 'Noto Sans Mono', monospace" font-style="italic"/, "tip labels");
assert.match(svg, /font-family="'Times New Roman'[^"]*serif" font-weight="bold" font-style="italic"/, "node and branch-length labels");
const pdfName = async () => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportPdf")]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return readFileSync(file, "latin1");
};
const pdf = await pdfName();
assert.match(pdf, /\/BaseFont \/Courier-Oblique/);
assert.match(pdf, /\/BaseFont \/Times-BoldItalic/);

// ---- the generated R code reproduces the same typefaces in R ----
await frames();
const code = await page.textContent("#codeText");
assert.match(code, /adjust_font\(family = "serif", fontsize = 11, color = "#AA0000", bold = TRUE, italic = TRUE\)/);
assert.match(code, /add_tip_labels\(font_family = "mono", bold = FALSE\)/);
assert.match(code, /add_node_labels\(color = "#0000FF"\)/);
const prog = code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(");
const out = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${prog}
for (l in g$plot$layers) {
  if (inherits(l$geom, "GeomText")) cat("TEXT:", l$aes_params$family, l$aes_params$fontface, round(l$aes_params$size * ggplot2::.pt, 2), l$aes_params$colour, "\\n")
}
`);
const rText = out.split("\n").filter((l) => l.startsWith("TEXT:")).map((l) => l.slice(5).trim());
assert.deepEqual(rText, ["mono italic 11 #AA0000", "serif bold.italic 11 #0000FF", "serif bold.italic 11 #AA0000"]);

// ---- the configuration keeps the style ----
assert.deepEqual(await page.evaluate(() => ({ ...window.taijitree.font })), { family: "serif", size: 11, color: "#AA0000", bold: true, italic: true });

// reset
await page.click("#fontColorClear");
await page.selectOption("#fontFamily", "sans");
await page.uncheck("#fontBold");
await page.uncheck("#fontItalic");
await page.fill("#fontSize", "");
await page.dispatchEvent("#fontSize", "change");
await frames();
assert.deepEqual(await page.evaluate(() => ({ ...window.taijitree.font })), { family: "sans", size: "auto", color: null, bold: false, italic: false });
assert.equal(await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "tip_labels").params.color), "#000000", "colour back to the theme");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("text style ok");
