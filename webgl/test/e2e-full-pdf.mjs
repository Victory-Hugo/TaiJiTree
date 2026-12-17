import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { LAYOUTS } from "../src/scene.js";
import { parseNewick, labelOf } from "../src/model.js";
import { planPdf } from "../src/fullpdf.js";
import { parsePdf } from "./pdfcheck.mjs";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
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
const dir = mkdtempSync(join(tmpdir(), "tt-full-pdf-"));

const load = async (n, name) => {
  const newick = generate("random", n, 7);
  await openTreeFile(page, { name, mimeType: "text/plain", buffer: Buffer.from(newick) });
  await page.waitForFunction((name) => window.taijitree.source.name === name, name);
  return parseNewick(newick);
};
const shownLabels = async (tree) => {
  const hidden = await page.evaluate(() => Array.from(window.taijitree.lay.hidden));
  const out = [];
  for (let v = 0; v < tree.n; v++) if (!hidden[v]) out.push(labelOf(tree, v));
  return out;
};
const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const { cx, cy, sx, sy, w, h, flip } = a.view;
    return {
      view: { cx, cy, sx, sy, w, h, flip },
      layout: a.layout,
      collapsed: Array.from(a.collapsed).join(""),
      layers: JSON.stringify(a.layers, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)),
      selected: a.selected,
      code: document.getElementById("codeText").textContent,
      overlay: document.getElementById("labels").toDataURL(),
      menuLabels: document.getElementById("exportLabels").value,
    };
  });

const openDialog = async (labels, mode, size = "A4", orient = "auto", shape = "layout") => {
  if (await page.locator("#pdfDlg").isVisible()) await page.keyboard.press("Escape");
  await page.click("#exportMenu");
  await page.click("#exportPdfFull");
  await page.selectOption("#exportLabels", labels);
  await page.selectOption("#exportShape", shape);
  await page.click("#exportPdfFullRun");
  await page.waitForSelector("#pdfDlg", { state: "visible" });
  await page.click(`#pdfMode button[data-value="${mode}"]`);
  await page.selectOption("#pdfSize", size);
  await page.selectOption("#pdfOrient", orient);
};
const summary = () => page.evaluate(() => [...document.querySelectorAll("#pdfSummary dt")].map((dt) => [dt.textContent, dt.nextElementSibling.textContent]));
const exportPdf = async (labels, mode, size, orient, shape) => {
  await openDialog(labels, mode, size, orient, shape);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#pdfRun")]);
  const file = join(dir, `${labels}-${mode}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  await page.waitForFunction(() => document.getElementById("sBusy").hidden);
  return { file, buf: readFileSync(file), name: dl.suggestedFilename() };
};
const text = (file) => execFileSync("pdftotext", [file, "-"]).toString();

const ppm = (file, dpi = 72) => {
  execFileSync("pdftoppm", ["-r", String(dpi), "-singlefile", file, file.replace(/\.pdf$/, "")]);
  const b = readFileSync(file.replace(/\.pdf$/, ".ppm"));
  const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1"));
  const w = Number(m[1]);
  const h = Number(m[2]);
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = (b[m[0].length + i * 3] + b[m[0].length + i * 3 + 1] + b[m[0].length + i * 3 + 2]) / 3;
  return { w, h, gray };
};
const shrink = (g, w, h, k = 4) => {
  const W = Math.floor(w / k);
  const H = Math.floor(h / k);
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) s += g[(y * k + dy) * w + x * k + dx];
    out[y * W + x] = s / (k * k);
  }
  return out;
};

const small = await load(300, "full.nwk");
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  let cv = -1;
  for (let v = t.n + 1; v < t.N && cv < 0; v++) if (t.tipCount[v] >= 6 && t.tipCount[v] <= 12) cv = v;
  a.toggleCollapse(cv);
  a.addHighlight(t.N - 1 >= t.n ? t.N - 1 : cv);
  a.addCladeLabel?.(cv, "Clade");
  a.select(cv);
  a.view.zoomAt(200, 200, 9, 9);
  a.renderNow(true);
});
const tips = await shownLabels(small);
const report = [];

for (const layout of LAYOUTS) {
  await page.evaluate((l) => {
    const a = window.taijitree;
    a.setLayout(l);
    a.view.zoomAt(300, 250, 6, 6);
    a.view.pan(-150, 80);
    a.renderNow(true);
  }, layout);
  const before = await state();
  for (const mode of ["single", "multi"]) {
    const { file, buf, name } = await exportPdf("all", mode, "A4", "auto");
    assert.equal(name, "full-full.pdf");
    const pdf = parsePdf(buf);
    const info = execFileSync("pdfinfo", [file]).toString();
    assert.match(info, new RegExp(`Pages:\\s+${pdf.pages.length}\\b`), `${layout}/${mode}：poppler 页数一致`);
    if (mode === "single") assert.equal(pdf.pages.length, 1);
    else assert.ok(pdf.pages.length >= (layout === "rectangular" ? 2 : 1), `${layout}：分页页数`);
    assert.ok(pdf.pages.every((p) => Math.abs(p.width - 595.28) < 0.01 || Math.abs(p.width - 841.89) < 0.01));
    // A single page keeps the label size, so its labels overlap and cannot be separated by pdftotext.
    if (mode === "multi" && ["rectangular", "slanted", "dendrogram"].includes(layout)) {
      const found = new Set(text(file).split(/\s+/));
      assert.deepEqual(tips.filter((t) => !found.has(t)), [], `${layout}/${mode}：全部可见 tip 标签可搜索`);
    }
    assert.ok(/Tj/.test(pdf.pages.map((p) => p.content).join("")), `${layout}/${mode}：含文字`);
    assert.deepEqual(await state(), { ...before, menuLabels: "all" }, `${layout}/${mode}：导出前后视角与 GUI 配置不变`);
    const hidden = await page.locator("#error").isHidden();
    assert.equal(hidden, true, `${layout}/${mode}：保持实际字号，无提示`);
    await page.evaluate(() => document.getElementById("errorClose").click());
    report.push(`${layout}/${mode}: ${pdf.pages.length} 页`);
  }
}

// Geometry of the single-page PDF against the full tree SVG drawn at the same place on the same page (labels
// off, so only paths and symbols are compared).
// (Thick lines and 144 dpi: PDF viewers draw lines at least one device pixel wide, which would skew the ink comparison
// of lines thinner than a pixel; the 8-fold reduction compares blocks of the same page size as 4-fold at 72 dpi.)
await page.evaluate(() => window.taijitree.setLineWidth(4));
for (const layout of ["rectangular", "circular", "fan", "radial"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await page.click("#exportMenu");
  await page.click("#exportSvgFull");
  await page.selectOption("#exportLabels", "off");
  const [svgDl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvgFullRun")]);
  const svgFile = join(dir, `${layout}.svg`);
  await svgDl.saveAs(svgFile);
  const svg = readFileSync(svgFile, "utf8");
  const { file } = await exportPdf("off", "single", "A4", "auto");
  const dims = /width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  // Without labels only the geometry is fitted: the tree fills the printable area, the SVG margin (20 px) stays outside.
  const geo = { width: +dims[1] - 40, height: +dims[2] - 40 };
  const plan = planPdf(geo, { mode: "single", size: "A4", orientation: "auto" });
  const pdf = ppm(file, 144);
  const px = pdf.w / plan.pageW;
  const mx = ((plan.pageW - geo.width * plan.scale) / 2 - 20 * plan.scale) * px;
  const my = ((plan.pageH - geo.height * plan.scale) / 2 - 20 * plan.scale) * px;
  const b64 = await page.evaluate(
    async ({ svg, w, h, mx, my, sw, sh }) => {
      const img = new Image();
      img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      await img.decode();
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, mx, my, sw, sh);
      const d = ctx.getImageData(0, 0, w, h).data;
      const g = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
      let s = "";
      for (let i = 0; i < g.length; i += 8192) s += String.fromCharCode(...g.subarray(i, i + 8192));
      return btoa(s);
    },
    { svg, w: pdf.w, h: pdf.h, mx, my, sw: +dims[1] * plan.scale * px, sh: +dims[2] * plan.scale * px }
  );
  const ref = Buffer.from(b64, "base64");
  const a = shrink(pdf.gray, pdf.w, pdf.h, 8);
  const r = shrink(Float32Array.from(ref), pdf.w, pdf.h, 8);
  let diff = 0;
  let inkA = 0;
  let inkR = 0;
  for (let i = 0; i < a.length; i++) {
    diff += Math.abs(a[i] - r[i]);
    inkA += 255 - a[i];
    inkR += 255 - r[i];
  }
  const relative = diff / inkR;
  assert.ok(inkR > 0 && Math.abs(inkA - inkR) / inkR < 0.03, `${layout}：墨迹总量与 SVG 一致（${inkA.toFixed(0)} vs ${inkR.toFixed(0)}）`);
  assert.ok(relative < 0.15, `${layout}：与 SVG 的 144 dpi、8 倍降采样差异占墨迹 ${(relative * 100).toFixed(1)}%`);
  report.push(`${layout} 与 SVG 的 144 dpi、8 倍降采样差异占墨迹 ${(relative * 100).toFixed(1)}%`);
}

await page.evaluate(() => window.taijitree.setLineWidth(0));

// Dialog: summary, page limit, language.
await page.evaluate((l) => window.taijitree.setLayout(l), "rectangular");
const big = await load(20000, "big.nwk");
const bigTips = await shownLabels(big);
await openDialog("all", "single", "A4", "auto", "labels");
assert.doesNotMatch(await page.textContent("#pdfNote"), /仅 [\d.]+ pt/, "单页不再缩小标签");
assert.ok((await summary()).some(([k, v]) => k === "标签字号" && v === "7.0 pt"), "标签字号按设置显示，不受页面缩放影响");
assert.ok((await summary()).some(([k, v]) => k === "页数" && v === "1"));
await page.click('#pdfMode button[data-value="multi"]');
const multiRows = await summary();
const pagesText = multiRows.find(([k]) => k === "页数")[1];
assert.match(pagesText, /^\d+（\d+ 列 × \d+ 行）$/);
assert.ok(multiRows.some(([k, v]) => k === "标签" && v === `全部 ${bigTips.length.toLocaleString("en-US")} 个`));
assert.match(multiRows.find(([k]) => k === "预计大小")[1], /^≈ [\d.]+ MB$/);
assert.equal(await page.locator("#pdfRun").isDisabled(), false);
await page.selectOption("#pdfSize", "Letter");
assert.notEqual((await summary()).find(([k]) => k === "页数")[1], pagesText, "页面尺寸改变页数");
await page.click('#lang button[data-lang="en"]');
assert.ok((await summary()).some(([k]) => k === "Pages"));
assert.match(await page.textContent("#pdfRun"), /Export PDF/);
await page.click('#lang button[data-lang="zh-CN"]');
await page.keyboard.press("Escape");
assert.equal(await page.locator("#pdfDlg").isHidden(), true);

// "auto": thinned labels are reported and the effective size is real-size in multi-page mode.
const auto = await exportPdf("auto", "multi", "A3", "landscape", "labels");
const autoPdf = parsePdf(auto.buf);
assert.ok(autoPdf.pages.length > 1 && autoPdf.pages.every((p) => Math.abs(p.width - 1190.55) < 0.01));
assert.equal(await page.locator("#error").isHidden(), false);
assert.match(await page.textContent("#errorText"), /\/ 20,000/);
const autoLabels = new Set(text(auto.file).split(/\s+/));
const drawn = bigTips.filter((t) => autoLabels.has(t)).length;
assert.ok(drawn > 0 && drawn < bigTips.length, "自动策略抽稀");
const all = await exportPdf("all", "multi", "A3", "landscape", "labels");
const allLabels = new Set(text(all.file).split(/\s+/));
assert.deepEqual(bigTips.filter((t) => !allLabels.has(t)), [], "全部策略不省略任何标签");
assert.equal(await page.locator("#error").isHidden(), true);

// Default proportions with every label: 20,000 tips need far more pages than expanding the tip axis alone.
await openDialog("all", "multi", "A4");
assert.equal(await page.locator("#pdfRun").isDisabled(), true);
assert.match(await page.textContent("#pdfNote"), /超过上限 20,000.*按标签展开/);
await page.keyboard.press("Escape");

// Page limit: a circular tree with every label needs far too many pages and cannot be started.
await load(60000, "many.nwk");
await page.evaluate(() => window.taijitree.setLayout("circular"));
await openDialog("all", "multi", "A4");
assert.equal(await page.locator("#pdfRun").isDisabled(), true);
assert.match(await page.textContent("#pdfNote"), /超过上限 20,000/);
await page.keyboard.press("Escape");

// Large trees stream to the chosen file; the picker and writable follow the FileSystemWritableFileStream contract.
await load(260000, "huge.nwk");
await page.evaluate(() => {
  window.taijitree.setLayout("rectangular");
  window.__fs = {};
  window.showSaveFilePicker = async (opts) => {
    const fs = window.__fs;
    fs.calls++;
    fs.name = opts.suggestedName;
    fs.type = JSON.stringify(opts.types);
    if (fs.mode === "cancel") throw new DOMException("cancelled", "AbortError");
    if (fs.mode === "denied") throw new DOMException("not allowed", "SecurityError");
    return {
      createWritable: async () => ({
        write: async (bytes) => {
          if (!(bytes instanceof Uint8Array)) throw new TypeError("expected bytes");
          if (fs.mode === "full" && fs.writes.length >= 1) throw new DOMException("disk full", "QuotaExceededError");
          fs.writes.push(bytes.slice());
        },
        close: async () => (fs.closed = true),
        abort: async () => (fs.aborted = true),
      }),
    };
  };
});
let downloads = 0;
page.on("download", () => downloads++);
const streamed = async (mode, done) => {
  await page.evaluate((m) => (window.__fs = { mode: m, calls: 0, writes: [], closed: false, aborted: false }), mode);
  const before = await state();
  const count = downloads;
  await openDialog("auto", "single", "A1");
  await page.click("#pdfRun");
  await page.waitForFunction(done);
  await page.waitForFunction(() => document.getElementById("sBusy").hidden);
  assert.deepEqual({ ...(await state()), menuLabels: "" }, { ...before, menuLabels: "" }, `${mode}：视图与 GUI 配置不变`);
  const fs = await page.evaluate(async () => {
    const f = window.__fs;
    const buf = new Uint8Array(await new Blob(f.writes).arrayBuffer());
    const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return { calls: f.calls, name: f.name, type: f.type, writes: f.writes.length, closed: f.closed, aborted: f.aborted, bytes: buf.length, sha, data: f.closed ? btoa(String.fromCharCode(...buf.subarray(0, 8))) : null };
  });
  return { ...fs, downloads: downloads - count };
};
const ok = await streamed("ok", () => window.__fs.closed);
assert.equal(ok.calls, 1);
assert.equal(ok.name, "huge-full.pdf");
assert.match(ok.type, /application\/pdf/);
assert.ok(ok.closed && !ok.aborted && ok.downloads === 0 && ok.writes >= 1, "流式写入完成且不触发下载");
const cancel = await streamed("cancel", () => window.__fs.calls === 1);
await page.waitForTimeout(500);
assert.deepEqual([cancel.writes, cancel.downloads], [0, 0], "取消保存不写文件");
assert.equal(await page.locator("#error").isHidden(), true, "取消不报错");
const full = await streamed("full", () => window.__fs.aborted);
assert.ok(full.aborted && !full.closed && full.downloads === 0, "写入失败时中止且不提交");
assert.match(await page.textContent("#errorText"), /导出失败.*disk full/);
const [dl] = await Promise.all([page.waitForEvent("download"), streamed("denied", () => window.__fs.calls === 1)]);
const fallback = join(dir, "fallback.pdf");
await dl.saveAs(fallback);
const bytes = readFileSync(fallback);
assert.equal(dl.suggestedFilename(), "huge-full.pdf");
assert.deepEqual([bytes.length, createHash("sha256").update(bytes).digest("hex")], [ok.bytes, ok.sha], "对话框不可用时回退为 Blob 下载，内容与流式写入逐字节一致");
const hugePdf = parsePdf(bytes);
assert.equal(hugePdf.pages.length, 1);
report.push(`26 万 tips 单页流式写入 ${ok.writes} 块共 ${(ok.bytes / 1048576).toFixed(1)} MB，与 Blob 回退逐字节一致，结构可解析`);

assert.deepEqual(errors, []);
await browser.close();
console.log(`完整树 PDF e2e 通过：8 种布局单页与分页导出结构有效、页数与 poppler 一致、标签可搜索，导出前后视图与 GUI 配置不变；与 SVG 几何一致；对话框摘要、字号与页数上限提示、流式保存、取消、写入失败中止与回退下载均正确\n${report.join("\n")}`);
