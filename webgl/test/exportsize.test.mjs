import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeLayer } from "../src/layers.js";
import { collectFullTree, collectVector, svgChunks } from "../src/vector.js";
import { loadFont } from "../src/pdffont.js";
import { planPdf, fullPdfBlob } from "../src/fullpdf.js";
import { makeApp } from "./fullapp.mjs";
import { parsePdf } from "./pdfcheck.mjs";

const font = await loadFont();
const PT_PX = 96 / 72;

function appWith(layout, n, { tip, node = null, note = null, view = [1000, 700] }) {
  const app = makeApp(layout, n, { annotate: false, collapse: false });
  app.view.resize(...view);
  app.scene.fit(app.view);
  app.layers.find((l) => l.type === "tip_labels").params.fontsize = tip;
  if (node) app.layers.push(makeLayer("node_labels", { fontsize: node }));
  if (note) app.layers.push(makeLayer("annotation_text", { scope: "internal", source: "node", fontsize: note }));
  app.refreshLayers();
  return app;
}

// Effective sizes (pt) of the text objects of a PDF page: font size times the scale of the text matrix.
function pdfTextSizes(content) {
  const sizes = [];
  for (const m of content.matchAll(/BT ([-\d.]+) ([-\d.]+) [-\d.]+ [-\d.]+ [-\d.]+ [-\d.]+ Tm \/\w+ ([\d.]+) Tf/g)) {
    sizes.push(Math.hypot(Number(m[1]), Number(m[2])) * Number(m[3]));
  }
  return sizes;
}
const round = (x) => Math.round(x * 100) / 100;

async function pdfSizes(app, options) {
  const ir = collectFullTree(app, font, "all");
  const plan = planPdf(ir, options, ir.labelSize);
  const { blob } = await fullPdfBlob(ir, { plan });
  const pdf = parsePdf(Buffer.from(await blob.arrayBuffer()));
  return { pages: pdf.pages.length, sizes: pdf.pages.flatMap((p) => pdfTextSizes(p.content)) };
}

for (const pt of [6, 10, 16, 24]) {
  for (const [n, view] of [[40, [1000, 700]], [400, [1000, 700]], [400, [360, 240]], [1500, [2000, 1400]]]) {
    for (const mode of ["single", "multi"]) {
      test(`PDF ${mode}：${pt} pt 的标签在 ${n} tips、视口 ${view.join("×")} 下仍是 ${pt} pt`, async () => {
        const app = appWith("rectangular", n, { tip: pt, view });
        const { sizes, pages } = await pdfSizes(app, { mode, size: "A4", orientation: "auto" });
        assert.ok(sizes.length >= 1);
        if (mode === "single") assert.equal(pages, 1);
        for (const size of sizes) assert.equal(round(size), pt);
      });
    }
  }
}

test("PDF 单页：内部节点、末端标签和注释文字各用自己的字号，页面适配不改变任何一个", async () => {
  for (const layout of ["rectangular", "circular", "fan", "radial"]) {
    const app = appWith(layout, 300, { tip: 10, node: 7, note: 13 });
    const { sizes } = await pdfSizes(app, { mode: "single", size: "A4", orientation: "auto" });
    assert.deepEqual([...new Set(sizes.map(round))].sort((a, b) => a - b), [7, 10, 13], layout);
  }
});

test("PDF 单页：图例文字与页面适配无关，且全部元素仍在页面内", async () => {
  const small = appWith("rectangular", 100, { tip: 10 });
  const large = appWith("rectangular", 2000, { tip: 10 });
  for (const app of [small, large]) {
    app.legends = [{ kind: "discrete", title: "Group", field: "g", items: [{ label: "alpha", rgba: [204, 102, 119, 255] }, { label: "beta", rgba: [17, 119, 51, 255] }] }];
    const ir = collectFullTree(app, font, "all");
    const legend = ir.items.filter((it) => it.g && it.t === "text");
    assert.ok(legend.length, "有图例文字");
    const plan = planPdf(ir, { mode: "single", size: "A4", orientation: "auto" }, ir.labelSize);
    const { blob } = await fullPdfBlob(ir, { plan });
    const pdf = parsePdf(Buffer.from(await blob.arrayBuffer()));
    const sizes = new Set(pdfTextSizes(pdf.pages[0].content).map(round));
    for (const it of legend) assert.ok(sizes.has(round(it.size * 0.75)), `图例文字 ${it.size * 0.75} pt`);
    assert.deepEqual([...sizes].sort((a, b) => a - b), [...new Set([...sizes])].sort((a, b) => a - b));
    for (const m of pdf.pages[0].content.matchAll(/BT [-\d.]+ [-\d.]+ [-\d.]+ [-\d.]+ ([-\d.]+) ([-\d.]+) Tm/g)) {
      assert.ok(Number(m[1]) >= 0 && Number(m[1]) <= plan.pageW && Number(m[2]) >= 0 && Number(m[2]) <= plan.pageH, "文字锚点在页面内");
    }
  }
});

test("SVG：完整树的显示字号 = 设置字号，不被 viewBox、transform 缩放", async () => {
  for (const pt of [6, 10, 16, 24]) {
    for (const n of [50, 2000]) {
      const app = appWith("rectangular", n, { tip: pt });
      const ir = collectFullTree(app, font, "all");
      const svg = Array.from(svgChunks(ir)).join("");
      const root = /<svg [^>]*width="([\d.]+)" height="([\d.]+)" viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
      assert.equal(Number(root[1]), Number(root[3]), "宽度与 viewBox 一致（缩放 1）");
      assert.equal(Number(root[2]), Number(root[4]));
      assert.ok(!/<g[^>]*transform=/.test(svg) && !/<svg[^>]*transform=/.test(svg), "文字没有被带缩放的祖先包裹");
      const texts = [...svg.matchAll(/<text transform="translate\(([-\d.]+) ([-\d.]+)\)(?: rotate\([-\d.]+\))?" [^>]*font-size="([\d.]+)"/g)];
      assert.ok(texts.length);
      for (const t of texts) assert.equal(round(Number(t[3]) / PT_PX), pt);
    }
  }
});

test("当前视图 SVG/PDF 的文字大小等于设置，与视口大小无关", async () => {
  for (const view of [[1000, 700], [500, 350]]) {
    const app = appWith("rectangular", 30, { tip: 10, view });
    const ir = collectVector(app, font);
    const sizes = ir.items.filter((it) => it.t === "text").map((it) => round(it.size / PT_PX));
    assert.ok(sizes.length);
    assert.ok(sizes.every((s) => s === 10), `${view}: ${[...new Set(sizes)]}`);
  }
});

// poppler reads the written file independently: the word boxes of 6 and 24 pt text must be in the ratio 1:4 and
// at about the em height of the font, on a single A4 page that holds a tree of many tips.
test("PDF 单页：poppler 读出的文字框高度与设置字号成正比", { skip: spawnSync("pdftotext", ["-v"]).status === null }, async () => {
  const heights = {};
  for (const pt of [6, 24]) {
    const app = appWith("rectangular", 800, { tip: pt });
    const ir = collectFullTree(app, font, "all");
    const plan = planPdf(ir, { mode: "single", size: "A4", orientation: "auto" }, ir.labelSize);
    const { blob } = await fullPdfBlob(ir, { plan });
    const file = join(tmpdir(), `tt-size-${pt}-${process.pid}.pdf`);
    writeFileSync(file, Buffer.from(await blob.arrayBuffer()));
    const out = execFileSync("pdftotext", ["-bbox", file, "-"]).toString();
    unlinkSync(file);
    const boxes = [...out.matchAll(/yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)"/g)].map((m) => Number(m[2]) - Number(m[1]));
    assert.ok(boxes.length > 100);
    boxes.sort((a, b) => a - b);
    heights[pt] = boxes[Math.floor(boxes.length / 2)];
  }
  assert.ok(Math.abs(heights[24] / heights[6] - 4) < 0.1, JSON.stringify(heights));
  assert.ok(heights[24] > 24 * 0.9 && heights[24] < 24 * 1.6, JSON.stringify(heights));
});

test("大型树：单页 PDF 保持字号且导出在合理时间内完成", async () => {
  const app = appWith("rectangular", 20000, { tip: 10 });
  const t0 = performance.now();
  const ir = collectFullTree(app, font, "all");
  const plan = planPdf(ir, { mode: "single", size: "A4", orientation: "auto" }, ir.labelSize);
  const { blob, pages } = await fullPdfBlob(ir, { plan });
  const ms = performance.now() - t0;
  const pdf = parsePdf(Buffer.from(await blob.arrayBuffer()));
  const sizes = pdfTextSizes(pdf.pages[0].content);
  assert.equal(pages, 1);
  assert.equal(sizes.length, 20000, "没有标签被省略");
  assert.ok(sizes.every((s) => round(s) === 10));
  assert.ok(ms < 60000, `${ms} ms`);
});
