import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { labelOf } from "../src/model.js";
import { LAYOUTS } from "../src/scene.js";
import { collectFullTree, hexOf, textRuns } from "../src/vector.js";
import { loadFont } from "../src/pdffont.js";
import { PAGE_SIZES, PDF_MARGIN, estimateFullPdf, fullPdfBlob, planPdf, writeFullPdf } from "../src/fullpdf.js";
import { makeApp, shownTips } from "./fullapp.mjs";
import { parsePdf } from "./pdfcheck.mjs";

const font = await loadFont();
const poppler = spawnSync("pdftoppm", ["-v"]).status !== null;
const dir = mkdtempSync(join(tmpdir(), "tt-fullpdf-"));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const build = async (ir, plan, opts = {}) => {
  const r = await fullPdfBlob(ir, { plan, ...opts });
  return { ...r, buf: Buffer.from(await r.blob.arrayBuffer()) };
};
const countOps = (content, op) => (content.match(new RegExp(`(^|\\s)${op}(\\s|$)`, "gm")) ?? []).length;

test("planPdf：单页适配保持纵横比且不超出可打印区", () => {
  for (const size of Object.keys(PAGE_SIZES)) {
    for (const orientation of ["auto", "portrait", "landscape"]) {
      const p = planPdf({ width: 900, height: 3000 }, { mode: "single", size, orientation }, 12);
      const [a, b] = PAGE_SIZES[size];
      assert.equal(p.pages, 1);
      assert.ok(p.width * p.scale <= p.pageW - 2 * PDF_MARGIN + 1e-6 && p.height * p.scale <= p.pageH - 2 * PDF_MARGIN + 1e-6);
      assert.ok(Math.abs(p.fontPt - 12 * 0.75) < 1e-9, "页面适配不改变字号");
      assert.deepEqual([p.pageW, p.pageH].sort((x, y) => x - y), [a, b].sort((x, y) => x - y));
    }
  }
  assert.equal(planPdf({ width: 900, height: 3000 }, { mode: "single", orientation: "auto" }).landscape, false);
  assert.equal(planPdf({ width: 3000, height: 900 }, { mode: "single", orientation: "auto" }).landscape, true);
});

test("planPdf：多页分页按实际尺寸（1 px = 0.75 pt）铺满网格，自动方向取页数更少者", () => {
  const dims = { width: 4000, height: 1500 };
  const portrait = planPdf(dims, { mode: "multi", size: "A4", orientation: "portrait" }, 10);
  const landscape = planPdf(dims, { mode: "multi", size: "A4", orientation: "landscape" }, 10);
  const auto = planPdf(dims, { mode: "multi", size: "A4", orientation: "auto" }, 10);
  assert.equal(portrait.scale, 0.75);
  assert.ok(Math.abs(portrait.fontPt - 7.5) < 1e-9);
  assert.equal(portrait.cols, Math.ceil((4000 * 0.75) / (595.28 - 36)));
  assert.equal(landscape.cols * landscape.rows, landscape.pages);
  assert.equal(auto.pages, Math.min(portrait.pages, landscape.pages));
  assert.ok(portrait.cols * portrait.cellW >= 4000 && portrait.rows * portrait.cellH >= 1500);
  assert.ok((portrait.cols - 1) * portrait.cellW < 4000 && (portrait.rows - 1) * portrait.cellH < 1500);
});

for (const layout of LAYOUTS) {
  for (const mode of ["single", "multi"]) {
    test(`完整树 PDF 结构与图元完整：${layout} / ${mode}`, async () => {
      const app = makeApp(layout, 300);
      const ir = collectFullTree(app, font, "all");
      const plan = planPdf(ir, { mode, size: mode === "multi" ? [300, 400] : "A4", orientation: "auto" }, ir.labelSize);
      if (mode === "multi") assert.ok(plan.pages > 1, "分页测试需要多页");
      const segments = ir.items.filter((it) => it.t === "lines").reduce((s, it) => s + it.c.length / 4, 0);
      const polyEdges = ir.items.filter((it) => it.t === "fill").reduce((s, it) => s + it.polys.reduce((e, p) => e + p.length / 2 - 1, 0), 0);
      const marks = ir.items.filter((it) => it.t === "marks").reduce((s, it) => s + it.xy.length / 2, 0);
      const labels = shownTips(app).map((t) => labelOf(app.tree, t));
      const { buf, pages, bytes, missing } = await build(ir, plan, { title: "树 tree" });
      assert.equal(bytes, buf.length);
      assert.equal(pages, plan.pages);
      assert.deepEqual(missing, []);
      const pdf = parsePdf(buf);
      assert.equal(pdf.pages.length, plan.pages);
      for (const p of pdf.pages) assert.ok(Math.abs(p.width - plan.pageW) < 1e-3 && Math.abs(p.height - plan.pageH) < 1e-3);
      const ops = (op) => pdf.pages.reduce((s, p) => s + countOps(p.content, op), 0);
      if (mode === "single") {
        assert.equal(ops("l"), segments + polyEdges);
        assert.equal(ops("Do"), marks);
        assert.equal(ops("Tj"), ir.items.filter((it) => it.t === "text").length);
      } else {
        assert.ok(ops("l") >= segments, "每条分支至少落在一页");
        assert.ok(ops("Do") >= marks);
      }
      const content = pdf.pages.map((p) => p.content).join("\n");
      for (const it of ir.items) {
        if (it.t !== "text") continue;
        const run = textRuns(it.text, font).runs[0];
        assert.ok(content.includes(`<${hexOf(run.codes, run.kind === "sym" ? 2 : 4)}>`), `标签 ${it.text} 出现在某一页`);
      }
      if (poppler) {
        const file = join(dir, `${layout}-${mode}.pdf`);
        writeFileSync(file, buf);
        assert.match(execFileSync("pdfinfo", [file]).toString(), new RegExp(`Pages:\\s+${plan.pages}\\b`));
        // A single page keeps the label size, so labels overlap and pdftotext cannot separate them.
        if (mode === "multi" && ["rectangular", "slanted", "dendrogram"].includes(layout)) {
          const found = new Set(execFileSync("pdftotext", [file, "-"]).toString().split(/\s+/));
          assert.deepEqual(labels.filter((l) => !found.has(l)), []);
        }
      }
    });
  }
}

const readPpm = (file) => {
  const b = readFileSync(file);
  const m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1"));
  return { w: Number(m[1]), h: Number(m[2]), px: b.subarray(m[0].length) };
};
const render = (pdf, name) => {
  const file = join(dir, `${name}.pdf`);
  writeFileSync(file, pdf);
  execFileSync("pdftoppm", ["-r", "72", file, join(dir, name)]);
  return readdirSync(dir)
    .filter((f) => f.startsWith(`${name}-`) && f.endsWith(".ppm"))
    .sort()
    .map((f) => readPpm(join(dir, f)));
};

// Pages of the multi-page file, cut to their printable cells and laid side by side, must equal the single-page
// rendering of the same tree at real size.
// Text is placed at 0.01 pt resolution, so the glyph rasteriser may round it differently per page; the geometry
// alone must match almost exactly (lines lying on a pixel boundary may round differently per page), with labels a
// small fraction of the ink may differ.
for (const [layout, policy, tolerance] of LAYOUTS.flatMap((l) => [[l, "off", 0.002], [l, "all", 0.02]])) {
  test(`分页拼接与同比例单页渲染一致：${layout} / 标签 ${policy}`, { skip: !poppler }, async () => {
    const app = makeApp(layout, 300);
    app.lineWidth = 4;
    const ir = collectFullTree(app, font, policy);
    const cw = 300;
    const ch = 400;
    const multi = planPdf(ir, { mode: "multi", size: [cw + 2 * PDF_MARGIN, ch + 2 * PDF_MARGIN], orientation: "portrait" }, ir.labelSize);
    const real = planPdf(ir, { mode: "multi", size: [ir.width * 0.75 + 2 * PDF_MARGIN, ir.height * 0.75 + 2 * PDF_MARGIN], orientation: "portrait" }, ir.labelSize);
    assert.ok(multi.cols * multi.rows > 1 && real.pages === 1 && Math.abs(real.scale - 0.75) < 1e-9);
    const tiles = render((await build(ir, multi)).buf, `${layout}-${policy}-tiles`);
    const ref = render((await build(ir, real)).buf, `${layout}-${policy}-ref`)[0];
    assert.equal(tiles.length, multi.pages);
    const W = Math.round(ir.width * 0.75);
    const H = Math.round(ir.height * 0.75);
    let differ = 0;
    let ink = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const t = tiles[Math.floor(y / ch) * multi.cols + Math.floor(x / cw)];
        const a = ((y % ch) + PDF_MARGIN) * t.w + (x % cw) + PDF_MARGIN;
        const b = (y + PDF_MARGIN) * ref.w + x + PDF_MARGIN;
        let d = 0;
        for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(t.px[a * 3 + k] - ref.px[b * 3 + k]));
        if (d > 48) differ++;
        if (ref.px[b * 3] < 200) ink++;
      }
    }
    assert.ok(ink > 500, "参考图有内容");
    assert.ok(differ / ink < tolerance, `${layout}/${policy}: ${differ} 个像素不一致（墨迹 ${ink}）`);
  });
}

test("中文、特殊字符与跨页长标签保持可搜索、可复制，长标签出现在其经过的每一页", { skip: !poppler }, async () => {
  const long = `长标签${"abcdefghij".repeat(30)}END`;
  const names = ["大肠杆菌 Escherichia coli", "Bacillus (K-12) & α-β", "Zürich–Ångström", long, "x", "y", "z", "w"];
  const newick = `((${names.slice(0, 4).map((n, i) => `'${n}':${1 + i}`).join(",")}):1,(${names.slice(4).map((n, i) => `${n}:${1 + i}`).join(",")}):1);`;
  const app = makeApp("rectangular", 0, { newick, collapse: false, annotate: false });
  const ir = collectFullTree(app, font, "all");
  const plan = planPdf(ir, { mode: "multi", size: [300, 300], orientation: "portrait" }, ir.labelSize);
  assert.ok(plan.cols >= 3, "长标签横跨多页");
  const { buf, missing } = await build(ir, plan);
  assert.deepEqual(missing, []);
  const single = await build(ir, planPdf(ir, { mode: "single", size: "A0" }, ir.labelSize));
  const file = join(dir, "unicode.pdf");
  writeFileSync(file, single.buf);
  const text = execFileSync("pdftotext", ["-raw", file, "-"]).toString();
  for (const part of ["大肠杆菌", "Escherichia", "Bacillus", "(K-12)", "&", "α-β", "Zürich–Ångström"]) assert.ok(text.includes(part), part);
  const pages = parsePdf(buf).pages;
  const label = ir.items.find((it) => it.text === long);
  const run = textRuns(label.text, font).runs[0];
  const key = `<${hexOf(run.codes, 4)}>`;
  assert.ok(pages.filter((p) => p.content.includes(key)).length >= 3, "长标签在其经过的每一页都绘制");
  const chars = execFileSync("pdffonts", [file]).toString();
  assert.match(chars, /NotoSans-Regular\s+CID TrueType\s+Identity-H\s+yes yes yes/);
  assert.match(chars, /STSong-Light/);
});

test("估算：页数与输出规模随标签策略与页面设置变化，导出前即可得到", () => {
  const app = makeApp("rectangular", 10000, { annotate: false });
  const multi = { mode: "multi", size: "A4", orientation: "auto" };
  const all = estimateFullPdf(app, "all", multi);
  const auto = estimateFullPdf(app, "auto", multi);
  const single = estimateFullPdf(app, "all", { ...multi, mode: "single" });
  assert.ok(all.plan.pages > auto.plan.pages && auto.plan.pages > 1);
  assert.equal(single.plan.pages, 1);
  assert.ok(all.bytes > auto.bytes);
  assert.equal(single.plan.fontPt, all.plan.fontPt, "单页与分页字号相同");
  assert.equal(all.labels.drawn, shownTips(app).length);

  const circ = makeApp("circular", 2000, { annotate: false });
  const est = estimateFullPdf(circ, "all", multi);
  const actual = planPdf(collectFullTree(circ, font, "all"), multi);
  assert.ok(Math.abs(est.plan.pages - actual.pages) / actual.pages < 0.35, `${est.plan.pages} vs ${actual.pages}`);
});

test("写出失败时中止且不留下部分文件", async () => {
  const app = makeApp("rectangular", 200);
  const ir = collectFullTree(app, font, "all");
  const plan = planPdf(ir, { mode: "single", size: "A4" }, ir.labelSize);
  let writes = 0;
  const calls = [];
  const writable = {
    write: async () => {
      if (++writes === 1) throw new Error("disk full");
    },
    close: async () => calls.push("close"),
    abort: async () => calls.push("abort"),
  };
  const { writeFullPdfFile } = await import("../src/fullpdf.js");
  await assert.rejects(writeFullPdfFile(ir, writable, { plan }), /disk full/);
  assert.deepEqual(calls, ["abort"]);
});

test("接收端在压缩流中途失败时，写出立即结束而不挂起", async () => {
  const app = makeApp("rectangular", 3000, { annotate: false });
  const ir = collectFullTree(app, font, "all");
  const plan = planPdf(ir, { mode: "single", size: "A1" }, ir.labelSize);
  let n = 0;
  await assert.rejects(
    writeFullPdf(ir, async () => {
      if (++n === 1) throw new Error("sink gone");
    }, { plan }),
    /sink gone/
  );
});

test("渐变填充：单页与分页 PDF 都写出着色图案，栅格化后各页渐变连续", { skip: !poppler }, async () => {
  const items = [
    {
      t: "fill",
      polys: [[20, 20, 1180, 20, 1180, 380, 20, 380]],
      color: [70, 130, 180, 0.8],
      rule: "nonzero",
      gradient: { x0: 20, y0: 200, x1: 1180, y1: 200, stops: [[0, [70, 130, 180, 0.8]], [1, [255, 255, 255, 0.8]]] },
    },
  ];
  const ir = { width: 1200, height: 400, items, warnings: [], font };
  for (const mode of ["single", "multi"]) {
    const plan = planPdf({ width: 1200, height: 400 }, { mode, size: "A4", orientation: "landscape" }, 0);
    const { buf } = await build({ ...ir, items: items.map((it) => ({ ...it })) }, plan);
    const text = buf.toString("latin1");
    assert.match(text, /\/ShadingType 2/);
    assert.match(text, /\/PatternType 2/);
    const file = join(dir, `grad-${mode}.pdf`);
    writeFileSync(file, buf);
    execFileSync("pdftoppm", ["-r", "36", "-png", file, join(dir, `grad-${mode}`)]);
    const files = readdirSync(dir).filter((f) => f.startsWith(`grad-${mode}`) && f.endsWith(".png")).sort();
    assert.equal(files.length, plan.pages);
    // The gradient on each page goes from dark (left) to light (right); across pages the right page is lighter as a whole.
    const ppm = (f) => execFileSync("pdftoppm", ["-r", "36", "-f", String(f), "-l", String(f), "-gray", file, "-"]).subarray(15);
    const means = [];
    for (let p = 1; p <= plan.pages; p++) {
      const g = ppm(p);
      let sum = 0;
      let n = 0;
      for (const v of g) if (v < 250) (sum += v), n++;
      means.push(n ? sum / n : 255);
    }
    if (plan.pages > 1) for (let i = 1; i < means.length; i++) assert.ok(means[i] >= means[i - 1] - 1, `第 ${i + 1} 页不应比第 ${i} 页更深：${means}`);
  }
});
