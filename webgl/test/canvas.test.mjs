import test from "node:test";
import assert from "node:assert/strict";
import { CANVAS_DEFAULT, PAPERS, contentBox, dragBox, fitToPage, fitZoom, initialLayout, mmToDots, mmToPx, normalizeCanvas, outsidePage, paperSize, presetOf, pxToMm, snapBox, templateLayout } from "../src/canvas.js";
import { migrateFigure, figureOf } from "../src/figure.js";
import { generateFigureR } from "../src/rcode.js";
import { readFigureScript } from "../src/rimport.js";

test("单位换算：1 in = 25.4 mm = 96 px = 72 pt；DPI 像素", () => {
  assert.equal(mmToPx(25.4), 96);
  assert.equal(pxToMm(96), 25.4);
  assert.deepEqual([mmToDots(210, 300), mmToDots(297, 300)], [2480, 3508], "A4 纵向 300 DPI 约 2480 × 3508");
  assert.equal(mmToDots(215.9, 150), 1275);
});

test("纸张预设、方向与自定义尺寸", () => {
  assert.deepEqual(paperSize("A4", "portrait"), [210, 297]);
  assert.deepEqual(paperSize("A4", "landscape"), [297, 210]);
  for (const [name, [w, h]] of Object.entries(PAPERS)) {
    assert.deepEqual(presetOf(w, h), { preset: name, orientation: "portrait" });
    assert.deepEqual(presetOf(h, w), { preset: name, orientation: "landscape" });
  }
  assert.deepEqual(presetOf(180, 120), { preset: "custom", orientation: "landscape" });
  const c = normalizeCanvas({ preset: "A3", orientation: "portrait", width: 1, height: 1 });
  assert.deepEqual([c.width, c.height], [297, 420], "预设决定尺寸");
  const cu = normalizeCanvas({ preset: "custom", width: 180.5, height: 3, margin: 500, background: "#abcdef", layout: { a: { x: 1, y: 2, w: 3, h: 4 }, b: { x: 1 } } });
  assert.deepEqual([cu.width, cu.height, cu.orientation, cu.background], [180.5, 10, "landscape", "#ABCDEF"], "自定义尺寸有上下限");
  assert.equal(cu.margin, 10 / 3, "边距不超过短边的三分之一");
  assert.deepEqual(Object.keys(cu.layout), ["a"], "无效的画板框被丢弃");
  assert.equal(normalizeCanvas({}).enabled, false, "默认不启用画布");
});

test("排版模板、初始排版与适配到画布", () => {
  const c = normalizeCanvas({ ...CANVAS_DEFAULT, enabled: true });
  const b = contentBox(c);
  assert.deepEqual(b, { x: 10, y: 10, w: 277, h: 190 });
  const lr = templateLayout(c, "lr", ["a", "b"]);
  assert.deepEqual(lr.a, { x: 10, y: 10, w: 133.5, h: 190 });
  assert.deepEqual(lr.b, { x: 153.5, y: 10, w: 133.5, h: 190 });
  const big = templateLayout(c, "tbBig", ["a", "b"]);
  assert.ok(Math.abs(big.a.h - 120) < 1e-9 && Math.abs(big.b.y - 140) < 1e-9 && Math.abs(big.b.h - 60) < 1e-9);
  assert.deepEqual(templateLayout(c, "lr", ["a"]).a, b, "单画板占满边距内区域");
  const init = initialLayout(c, ["a", "b"], "horizontal", 0.4);
  assert.ok(Math.abs(init.a.w - 106.8) < 1e-9 && Math.abs(init.b.x - 126.8) < 1e-9);
  const out = { a: { x: -20, y: 5, w: 100, h: 50 }, b: { x: 250, y: 190, w: 400, h: 50 }, c: { x: 10, y: 10, w: 20, h: 20 } };
  assert.equal(outsidePage(c, out.a), true);
  const fit = fitToPage(c, out);
  assert.deepEqual(fit.a, { x: 0, y: 5, w: 100, h: 50 });
  assert.deepEqual(fit.b, { x: 0, y: 160, w: 297, h: 50 });
  assert.deepEqual(fit.c, out.c, "页面内的画板不变");
});

test("拖动与吸附", () => {
  const c = normalizeCanvas({ enabled: true });
  assert.deepEqual(dragBox({ x: 10, y: 10, w: 50, h: 40 }, "move", 5, -3), { x: 15, y: 7, w: 50, h: 40 });
  assert.deepEqual(dragBox({ x: 10, y: 10, w: 50, h: 40 }, "se", 5, 10), { x: 10, y: 10, w: 55, h: 50 });
  assert.deepEqual(dragBox({ x: 10, y: 10, w: 50, h: 40 }, "nw", 100, 100), { x: 55, y: 45, w: 5, h: 5 }, "不小于最小尺寸");
  const s = snapBox(c, { x: 11.2, y: 30, w: 50, h: 40 }, [], "move", 2);
  assert.equal(s.box.x, 10, "左边吸附到边距");
  assert.deepEqual(s.guides, [{ axis: "x", at: 10 }]);
  const centre = snapBox(c, { x: 123, y: 30, w: 50, h: 40 }, [], "move", 2);
  assert.equal(centre.box.x + 25, 148.5, "中心吸附到页面中线");
  const gap = snapBox(c, { x: 121, y: 50, w: 50, h: 40 }, [{ x: 10, y: 10, w: 100, h: 100 }], "move", 2);
  assert.equal(gap.box.x, 120, "与另一画板保持边距距离");
  const edge = snapBox(c, { x: 20, y: 20, w: 265.5, h: 40 }, [], "e", 2);
  assert.deepEqual([edge.box.x, edge.box.w], [20, 267], "右边缘吸附到右边距");
  assert.deepEqual(snapBox(c, { x: 50, y: 50, w: 20, h: 20 }, [], "move", 0.5).guides, [], "超出容差不吸附");
  assert.ok(Math.abs(fitZoom(c, 1200, 800, 0) - Math.min(1200 / mmToPx(297), 800 / mmToPx(210))) < 1e-12);
});

test("项目版本 4 → 5：旧图以自由视图打开", () => {
  const v4 = { format: "taijitree-studio-project", version: 4, kind: "figure", figure: { arrange: "horizontal" }, datasets: [], panels: [], links: [] };
  const v5 = migrateFigure(v4);
  assert.equal(v5.version, 5);
  assert.equal(v5.figure.canvas, undefined);
  assert.equal(normalizeCanvas(v5.figure.canvas).enabled, false);
  assert.equal(figureOf({ format: "taijitree-studio-project", version: 2 }).figure.canvas, undefined, "版本 2 单树也不启用画布");
});

test("画布的 R 代码与读回", () => {
  const config = { source: { kind: "newick", newick: "(A,B);", ladderize: false }, layout: "rectangular", collapse: { nodes: [], shape: "max", height: { rel: 1, rows: null } }, layers: [], openAngle: 15 };
  const canvas = { ...normalizeCanvas({ enabled: true, preset: "A4", orientation: "landscape", margin: 8, background: "#FFFFF0" }), layout: { tree1: { x: 10, y: 10, w: 130, h: 190 }, tree2: { x: 150, y: 10, w: 130.25, h: 190 } } };
  const { code } = generateFigureR({ figure: { arrange: "horizontal", split: 0.5, canvas }, panels: [{ id: "tree1", type: "tree", config }, { id: "tree2", type: "tree", config }], links: [] });
  assert.match(code, /taijifigure\(width = 297, height = 210, background = "#FFFFF0", margin = 8\)/);
  assert.match(code, /set_panel_layout\("tree1", x = 10, y = 10, width = 130, height = 190\)/);
  assert.match(code, /set_panel_layout\("tree2", x = 150, y = 10, width = 130\.25, height = 190\)/);
  const ctx = { datasets: [], exampleFiles: {}, exampleTable: () => null };
  const r = readFigureScript(code, ctx, () => ctx);
  assert.deepEqual(r.figure.canvas.layout, canvas.layout);
  assert.deepEqual([r.figure.canvas.preset, r.figure.canvas.orientation, r.figure.canvas.width, r.figure.canvas.margin, r.figure.canvas.background], ["A4", "landscape", 297, 8, "#FFFFF0"]);
  const cm = readFigureScript('t <- ape::read.tree(text = "(A,B);")\np <- taijitree(t) |> add_rectangular_tree()\ntaijifigure(width = 18, height = 12, units = "cm") |> add_tree_panel(p, id = "tree1") |> set_panel_layout("tree1", x = 1, y = 1, width = 10, height = 5)', ctx, () => ctx);
  assert.deepEqual(cm.figure.canvas.layout.tree1, { x: 10, y: 10, w: 100, h: 50 });
  assert.equal(cm.figure.canvas.width, 180);
  assert.throws(() => readFigureScript('t <- ape::read.tree(text = "(A,B);")\np <- taijitree(t) |> add_rectangular_tree()\ntaijifigure() |> add_tree_panel(p) |> set_panel_layout("tree1", x = 1, y = 1, width = 10, height = 5)', ctx, () => ctx), (e) => e.code === "noCanvas");
});
