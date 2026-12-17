import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";
import { LAYOUTS } from "../src/scene.js";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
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
const dir = mkdtempSync(join(tmpdir(), "tt-vector-"));

const SPECIAL = "Homo sapiens 智人 <A&B> “é” α";
const CLADE = "分支 <A&B> “é”";
const newick = generate("random", 150, 5).replace(/\bt1:/, `'${SPECIAL}':`);
await openTreeFile(page, { name: "vec.nwk", mimeType: "text/plain", buffer: Buffer.from(newick) });
await page.waitForFunction(() => window.taijitree.source.name === "vec.nwk");

const nodes = await page.evaluate(
  ([clade]) => {
    const a = window.taijitree;
    const t = a.tree;
    const pick = (lo, hi, skip = []) => {
      for (let v = t.n + 1; v < t.N; v++) if (t.tipCount[v] >= lo && t.tipCount[v] <= hi && !skip.some((u) => u === v)) return v;
      return -1;
    };
    const hl = pick(12, 30);
    const lb = pick(6, 11, [hl]);
    const cv = pick(4, 5, [hl, lb]);
    window.tt.style("tipLabels", { on: false });
    window.tt.style("tipPoints", { on: true });
    window.tt.style("nodePoints", { on: true, shape: 2, color: "#3366CC", colorRgba: [51, 102, 204, 255] });
    a.addHighlight(hl, { fill: "#CC6677", fillRgba: [204, 102, 119, 255], alpha: 0.4, border: "#112233", borderRgba: [17, 34, 51, 255] });
    a.addCladeLabel(lb, clade, { barOffset: 0.05, labelOffset: 0.05, hjust: 0, angle: 0 });
    a.toggleCollapse(cv);
    return { hl, lb, cv, sel: pick(3, 40, [hl, lb, cv]) };
  },
  [CLADE]
);

const save = async (id) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click(id)]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  assert.equal(await page.locator("#exportList").isHidden(), true, "选择后菜单关闭");
  return file;
};

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const pngB64 = (file) => readFileSync(file).toString("base64");

// Dark-pixel agreement with a 2px tolerance between the WebGL frame and a rasterized export.
const compare = (pngs) =>
  page.evaluate(async (list) => {
    const a = window.taijitree;
    const gl = a.snapshot(1);
    const W = gl.width;
    const H = gl.height;
    const maskOf = (canvas) => {
      const d = canvas.getContext("2d").getImageData(0, 0, W, H).data;
      const m = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) m[i] = d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2] < 480 ? 1 : 0;
      return m;
    };
    const near = (m, x, y) => {
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) {
          const u = x + dx;
          const v = y + dy;
          if (u >= 0 && v >= 0 && u < W && v < H && m[v * W + u]) return true;
        }
      return false;
    };
    const ratio = (from, to) => {
      let n = 0;
      let hit = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (from[y * W + x]) {
            n++;
            if (near(to, x, y)) hit++;
          }
      return { n, r: n ? hit / n : 1 };
    };
    const ref = maskOf(gl);
    const out = [];
    for (const b64 of list) {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const g = c.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, W, H);
      g.drawImage(img, 0, 0, W, H);
      const m = maskOf(c);
      out.push({ size: [img.width, img.height, W, H], recall: ratio(ref, m), precision: ratio(m, ref) });
    }
    return out;
  }, pngs);

const endpointsOf = (svg) => {
  const keys = new Set();
  for (const m of svg.matchAll(/<path fill="none"[^>]* d="([^"]+)"/g)) {
    const nums = m[1].match(/-?\d+(?:\.\d+)?/g).map(Number);
    for (let i = 0; i < nums.length; i += 2) keys.add(`${Math.round(nums[i] * 100)},${Math.round(nums[i + 1] * 100)}`);
  }
  return keys;
};

const report = [];
for (const layout of LAYOUTS) {
  const expected = await page.evaluate(
    ([layout, sel]) => {
      const a = window.taijitree;
      a.setLayout(layout);
      a.fit();
      a.select(sel);
      a.renderNow(true);
      const { view, scene, tree, lay } = a;
      const out = [];
      for (let v = 0; v < tree.N; v++) {
        if (v === tree.root || lay.hidden[v]) continue;
        const [x, y] = scene.point(v);
        const px = (x - view.cx) * view.sx + view.w / 2;
        const py = view.screenY(y);
        if (px >= 0 && px <= view.w && py >= 0 && py <= view.h) out.push([px, py]);
      }
      return out;
    },
    [layout, nodes.sel]
  );
  const svgFile = await save("#exportSvg");
  const pdfFile = await save("#exportPdf");
  assert.ok(svgFile.endsWith("vec.svg") && pdfFile.endsWith("vec.pdf"));
  assert.equal(await page.evaluate(() => window.taijitree.selected), nodes.sel, "导出不改变选中状态");
  const svg = readFileSync(svgFile, "utf8");
  const pdf = readFileSync(pdfFile);

  assert.doesNotMatch(svg, /<image|data:image/, `${layout}: SVG 不得含位图`);
  assert.doesNotMatch(svg, /#e04026|#1a59e6/, `${layout}: 不得包含选中高亮`);
  assert.match(svg, /fill="#cc6677" fill-opacity="0.4"/, `${layout}: 高亮填充与透明度`);
  assert.match(svg, /stroke="#112233"/, `${layout}: 高亮边框`);
  assert.match(svg, /fill="#000000" fill-opacity="0.8"/, `${layout}: 折叠楔形按 tip 分支颜色填充`);
  assert.match(svg, /<g fill="#3366cc"><use /, `${layout}: 节点点`);
  const keys = endpointsOf(svg);
  const found = expected.filter(([x, y]) => {
    const kx = Math.round(x * 100);
    const ky = Math.round(y * 100);
    for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) if (keys.has(`${kx + dx},${ky + dy}`)) return true;
    return false;
  }).length;
  assert.ok(expected.length > 100 && found / expected.length >= 0.995, `${layout}: 分支端点与节点屏幕坐标一致 ${found}/${expected.length}`);

  assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.4");
  run("gs", ["-q", "-dNOPAUSE", "-dBATCH", "-dSAFER", "-sDEVICE=nullpage", pdfFile]);
  assert.match(run("pdfinfo", [pdfFile]), /Pages:\s+1/);
  assert.equal(run("pdfimages", ["-list", pdfFile]).trim().split("\n").length, 2, `${layout}: PDF 不得含位图`);
  assert.doesNotMatch(pdf.toString("latin1"), /\/Subtype \/Image/);

  const W = expected.length && (await page.evaluate(() => [window.taijitree.view.w, window.taijitree.view.h]));
  const pdfPng = join(dir, `${layout}-pdf`);
  run("pdftoppm", ["-png", "-singlefile", "-scale-to-x", String(W[0]), "-scale-to-y", String(W[1]), pdfFile, pdfPng]);
  const svgPng = join(dir, `${layout}-svg.png`);
  run("rsvg-convert", ["-w", String(W[0]), "-h", String(W[1]), svgFile, "-o", svgPng]);
  const [p, s] = await compare([pngB64(`${pdfPng}.png`), pngB64(svgPng)]);
  for (const [name, c] of [["PDF", p], ["SVG", s]]) {
    assert.ok(c.recall.n > 2000 && c.precision.n > 2000, `${layout} ${name}: 深色像素过少 ${JSON.stringify(c)}`);
    assert.ok(c.recall.r >= 0.95 && c.precision.r >= 0.95, `${layout} ${name} 与 WebGL 画面不一致: ${JSON.stringify(c)}`);
  }
  report.push(`${layout} 端点 ${found}/${expected.length} 深色像素 ${p.recall.n} PDF ${p.recall.r.toFixed(3)}/${p.precision.r.toFixed(3)} SVG ${s.recall.r.toFixed(3)}/${s.precision.r.toFixed(3)}`);
  if (layout === "rectangular" || layout === "dendrogram") {
    const text = run("pdftotext", ["-raw", pdfFile, "-"]);
    assert.ok(text.includes(CLADE), `${layout}: PDF 分支标签文字 ${JSON.stringify(text.slice(0, 200))}`);
    assert.ok(svg.includes("分支 &lt;A&amp;B&gt; “é”"), `${layout}: SVG 分支标签文字`);
  }
}

// Tip labels: Chinese, English and special characters
await page.evaluate(() => {
  const a = window.taijitree;
  a.setLayout("rectangular");
  window.tt.style("tipLabels", { on: true, fontsize: 9 });
  a.fit();
  const t = 0;
  a.view.zoomAt(a.view.w / 2, a.view.h / 2, 1, 4);
  a.view.cy = a.lay.y[t];
  a.renderNow(true);
});
const svg = readFileSync(await save("#exportSvg"), "utf8");
const pdfFile = await save("#exportPdf");
const labelsDrawn = await page.evaluate(() => {
  const a = window.taijitree;
  const tips = a.scene.tipsInView(a.view, 100000);
  return tips.length;
});
assert.ok(svg.includes("Homo sapiens 智人 &lt;A&amp;B&gt; “é” α"), "SVG 含特殊 tip 标签");
assert.ok((svg.match(/<text /g) || []).length >= labelsDrawn, "每个可见 tip 标签一个文字对象");
assert.equal(svg.split("Homo sapiens 智人 &lt;A&amp;B&gt; “é” α</text>").length - 1, 1, "特殊 tip 标签只出现一次");
const pdfText = run("pdftotext", ["-raw", pdfFile, "-"]);
assert.equal(pdfText.split("Homo sapiens 智人 <A&B> “é” α").length - 1, 1, "PDF 中特殊 tip 标签只出现一次");
for (const s of ["智人", "<A&B>", "“é”", "α"]) assert.ok(pdfText.includes(s), `PDF 文字缺少 ${s}`);
assert.match(run("pdffonts", [pdfFile]), /NotoSans-Regular\s+CID TrueType\s+Identity-H\s+yes\s+yes\s+yes[\s\S]*STSong-Light/);
assert.equal(await page.locator("#error").isHidden(), true, "无不支持字符时不提示");

// Unsupported characters: a clear message
await page.evaluate(() => window.taijitree.addCladeLabel(window.taijitree.tree.n + 2, "emoji 🌳", { barOffset: 0.05, labelOffset: 0.05, hjust: 0, angle: 0 }));
await save("#exportPdf");
await page.waitForSelector("#error:not([hidden])");
assert.match(await page.locator("#errorText").innerText(), /🌳/);
await page.locator("#errorClose").click();

// The export menu no longer offers the R script, the download in the code panel remains; PNG and project can still be exported from the menu
assert.equal(await page.locator("#exportR").count(), 0);
const [codeDl] = await Promise.all([page.waitForEvent("download"), page.click("#codeDownload")]);
assert.ok(codeDl.suggestedFilename().endsWith("vec.R"));
assert.match(readFileSync(await codeDl.path(), "utf8"), /save_plot\(/);
assert.ok((await save("#exportPng")).endsWith("vec.png"));
assert.ok((await save("#exportProject")).endsWith("vec.taijitree.gz"));

// Menu keyboard operation
await page.locator("#exportMenu").focus();
await page.keyboard.press("Enter");
assert.equal(await page.evaluate(() => document.activeElement.id), "exportPng");
await page.keyboard.press("ArrowDown");
assert.equal(await page.evaluate(() => document.activeElement.id), "exportSvg");
await page.keyboard.press("ArrowUp");
await page.keyboard.press("ArrowUp");
assert.equal(await page.evaluate(() => document.activeElement.id), "exportProject");
await page.keyboard.press("Escape");
assert.equal(await page.locator("#exportList").isHidden(), true);
assert.equal(await page.evaluate(() => document.activeElement.id), "exportMenu");
assert.equal(await page.getAttribute("#exportMenu", "aria-expanded"), "false");
await page.click("#exportMenu");
await page.mouse.click(10, 450);
assert.equal(await page.locator("#exportList").isHidden(), true, "点击外部关闭菜单");

assert.deepEqual(errors, []);
await browser.close();
console.log(`矢量导出 e2e 通过：8 种布局 SVG/PDF 端点与节点坐标一致、栅格化后与 WebGL 画面一致、无位图、不含选中高亮；中英文与特殊字符文字可提取；不支持字符有提示；菜单键盘操作与 PNG/R 脚本导出正常\n${report.join("\n")}`);
