import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { loadFont } from "../src/pdffont.js";
import { textWidth } from "../src/vector.js";
import { LABELS, chromeExe, exportAs, openCorpus } from "./pdf-corpus.mjs";

const browser = await chromium.launch({
  executablePath: chromeExe(),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const { page, errors } = await openCorpus(browser);
const dir = mkdtempSync(join(tmpdir(), "tt-pdftext-"));
const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const svgFile = await exportAs(page, dir, "#exportSvg");
const pdfFile = await exportAs(page, dir, "#exportPdf");

// Validity and vector properties
const pdf = readFileSync(pdfFile);
assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.4");
assert.match(pdf.subarray(-6).toString(), /%%EOF/);
run("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=nullpage", pdfFile]);
assert.match(run("pdfinfo", [pdfFile]), /Pages:\s+1/);
assert.equal(run("pdfimages", ["-list", pdfFile]).trim().split("\n").length, 2, "PDF 不得含位图");
assert.doesNotMatch(pdf.toString("latin1"), /\/Subtype \/Image/);

// Fonts: the Noto Sans subset is embedded with a Unicode mapping; Symbol and STSong appear only when used
const fonts = run("pdffonts", [pdfFile]).split("\n").slice(2).filter(Boolean).map((l) => l.trim().split(/\s{2,}|\s(?=Type|CID)/));
const row = (name) => run("pdffonts", [pdfFile]).split("\n").find((l) => l.includes(name));
assert.match(row("NotoSans-Regular"), /CID TrueType\s+Identity-H\s+yes\s+yes\s+yes/, "Noto Sans 嵌入、子集、带 Unicode 映射");
assert.match(row("Symbol"), /Type 1\s+Symbol\s+no\s+no\s+yes/);
assert.match(row("STSong-Light"), /CID Type 0\s+UniGB-UCS2-H\s+no/);
assert.ok(!run("pdffonts", [pdfFile]).includes("Helvetica"));
assert.equal(fonts.length, 3);
assert.ok(pdf.length < 40 * 1024, `PDF 体积 ${pdf.length}`);

// Text extraction (copy): each label exactly once and the content matches the expectation character by character
const raw = run("pdftotext", ["-raw", pdfFile, "-"]).replace(/\f/g, "").split("\n").filter(Boolean);
const wanted = LABELS.map(([, e]) => e);
assert.deepEqual(raw, wanted, "PDF 文字提取与标签一致，无重复");

// Text width: poppler word bounding boxes agree with the true widths of the embedded font
const font = await loadFont();
const box = run("pdftotext", ["-bbox", pdfFile, "-"]);
const sizePt = 12;
let checked = 0;
for (const m of box.matchAll(/<word xMin="([\d.]+)" yMin="[\d.]+" xMax="([\d.]+)" yMax="[\d.]+">([^<]+)<\/word>/g)) {
  const word = m[3].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  if (!/^[A-Za-z0-9ÀÖØ-öø-ſΑ-ωА-я()\-.]+$/.test(word) || word.length < 3) continue;
  const expected = textWidth(word, sizePt, font);
  const actual = Number(m[2]) - Number(m[1]);
  assert.ok(Math.abs(actual - expected) < 0.2, `${word}: PDF 宽 ${actual.toFixed(2)} pt，按字体 ${expected.toFixed(2)} pt`);
  checked++;
}
assert.ok(checked >= 12, `仅核对了 ${checked} 个单词`);
const span = (w) => {
  const m = new RegExp(`<word xMin="([\\d.]+)" yMin="[\\d.]+" xMax="([\\d.]+)" yMax="[\\d.]+">${w}</word>`).exec(box);
  return m ? Number(m[2]) - Number(m[1]) : NaN;
};
assert.ok(span("βγδ") < 28, `βγδ 宽 ${span("βγδ")} pt，全角排版为 36 pt`);
assert.ok(span("Привет") < 50, `Привет 宽 ${span("Привет")} pt，全角排版为 72 pt`);

// SVG: real text, one copy per label, escaped; characters that cannot be displayed are handled by the viewer's font fallback
const svg = readFileSync(svgFile, "utf8");
assert.doesNotMatch(svg, /<image|stroke-linejoin="round"/);
for (const [label, expected] of LABELS) {
  const clean = label.normalize("NFC").replace(/[​]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  assert.equal(svg.split(`>${clean}</text>`).length - 1, 1, `SVG 中 ${expected} 应恰有一个文字对象`);
}

// On export a clear message is given for characters the PDF cannot display; SVG gives none
await page.click("#exportMenu");
await Promise.all([page.waitForEvent("download"), page.click("#exportPdf")]);
await page.waitForSelector("#error:not([hidden])");
const note = await page.locator("#errorText").innerText();
for (const ch of ["한", "ع", "ע", "ไ", "🌳"]) assert.ok(note.includes(ch), `提示应列出 ${ch}：${note}`);
await page.locator("#errorClose").click();
await page.click("#exportMenu");
await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
assert.equal(await page.locator("#error").isHidden(), true);

// All exports can be rasterised by poppler and the text areas contain ink
run("pdftoppm", ["-png", "-singlefile", "-r", "96", pdfFile, join(dir, "r")]);
assert.ok(readFileSync(join(dir, "r.png")).length > 8000);

assert.deepEqual(errors, []);
await browser.close();
console.log(`PDF 文字 e2e 通过：${LABELS.length} 行中英希俄拉丁扩展符号与混排标签逐字提取一致且无重复、${checked} 个单词字宽与字体一致、Noto Sans 子集嵌入且带 Unicode 映射、无位图、Ghostscript 校验通过、不可显示字符明确提示`);
