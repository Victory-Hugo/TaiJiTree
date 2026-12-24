import test from "node:test";
import assert from "node:assert/strict";
import { linkColors, checkFigure, clampSplit, cubicPoints, figureOf, keyIndex, linkCubic, matchLinks, normalizeLinkStyle, panelRects, readRelations, reserveLegend, tipKeys, LINK_DEFAULT, mergeLegends, migrateFigure, normalizeFigure } from "../src/figure.js";
import { generateFigureR } from "../src/rcode.js";
import { readDelimited } from "../src/table.js";
import { parseNewick } from "../src/model.js";
import { validateProject, ProjectError } from "../src/project.js";

test("画板矩形：单画板占满，左右与上下按比例分割并留出分隔线", () => {
  assert.deepEqual(panelRects(800, 600, {}, 1), [{ x: 0, y: 0, w: 800, h: 600 }]);
  const h = panelRects(806, 600, { arrange: "horizontal", split: 0.25 }, 2, 6);
  assert.deepEqual(h, [{ x: 0, y: 0, w: 200, h: 600 }, { x: 206, y: 0, w: 600, h: 600 }]);
  const v = panelRects(800, 406, { arrange: "vertical", split: 0.5 }, 2, 6);
  assert.deepEqual(v, [{ x: 0, y: 0, w: 800, h: 200 }, { x: 0, y: 206, w: 800, h: 200 }]);
  assert.equal(clampSplit(0.01), 0.15);
  assert.equal(clampSplit(NaN), 0.5);
});

test("关系表：缺失 ID、重复行按 1 起的行号报告，数值 ID 按 R 的字符串形式", () => {
  const table = readDelimited("a,b\nA,1\nB,2\n,3\nA,1\nC,\nD,2.50\n", "csv");
  const r = readRelations(table, "a", "b");
  assert.deepEqual(r.pairs, [["A", "1"], ["B", "2"], ["D", "2.5"]]);
  assert.deepEqual(r.rows, [1, 2, 6]);
  assert.deepEqual(r.missing, [3, 5]);
  assert.deepEqual(r.repeated, [4]);
  assert.equal(readRelations(table, "a", "x").error, "columns");
  assert.equal(readRelations(table, "a", "a").error, "sameColumn");
});

test("连接按标识符而非顺序：一对多、多对一、未匹配与重名都被区分", () => {
  const t1 = parseNewick("((A,B),(C,D));");
  const t2 = parseNewick("((D,C),(B,(A,A2)),(Z,Z));");
  const i1 = keyIndex(tipKeys(t1));
  const i2 = keyIndex(tipKeys(t2));
  assert.deepEqual([...i2.duplicates], ["Z"]);
  const m = matchLinks([["A", "A"], ["A", "A2"], ["B", "A"], ["C", "C"], ["Q", "D"], ["D", "Z"], ["D", "R"]], i1, i2);
  const name1 = (v) => tipKeys(t1)[v];
  const name2 = (v) => tipKeys(t2)[v];
  assert.deepEqual(Array.from(m.from, name1), ["A", "A", "B", "C"]);
  assert.deepEqual(Array.from(m.to, name2), ["A", "A2", "A", "C"]);
  assert.deepEqual(Array.from(m.rel), [0, 1, 2, 3]);
  assert.deepEqual(m.unmatchedFrom, ["Q"]);
  assert.deepEqual(m.unmatchedTo, ["R"]);
  assert.deepEqual(m.ambiguousTo, ["Z"]);
});

test("连线几何：直线与沿排列方向离开的三次曲线", () => {
  assert.deepEqual(linkCubic(0, 0, 100, 50, "horizontal", "straight", 0.5), [0, 0, 0, 0, 100, 50, 100, 50]);
  assert.deepEqual(linkCubic(0, 0, 100, 50, "horizontal", "curve", 0.5), [0, 0, 50, 0, 50, 50, 100, 50]);
  assert.deepEqual(linkCubic(0, 0, 100, 50, "vertical", "curve", 0.4), [0, 0, 0, 20, 100, 30, 100, 50]);
  const p = cubicPoints([0, 0, 50, 0, 50, 50, 100, 50], 4);
  assert.deepEqual([p[0], p[1], p[8], p[9]], [0, 0, 100, 50]);
  assert.equal(p[4], 50);
  assert.equal(p[5], 25);
});

test("连线样式规范化", () => {
  assert.deepEqual(normalizeLinkStyle({}), LINK_DEFAULT);
  assert.deepEqual(normalizeLinkStyle({ shape: "zigzag", alpha: 3, linewidth: -1, curvature: 2, show: false }), { ...LINK_DEFAULT, alpha: 1, curvature: 1, show: false });
});

test("版本 2 项目迁移为单个树画板的 Figure；Figure 结构校验", () => {
  const v2 = { format: "taijitree-studio-project", version: 2, ui: { lang: "en" } };
  const f = figureOf(v2);
  assert.equal(f.panels.length, 1);
  assert.equal(f.panels[0].project, v2);
  assert.deepEqual(f.ui, { lang: "en" });
  assert.equal(figureOf(f), f);
  const fail = (code, detail) => {
    throw new ProjectError(code, detail);
  };
  const ok = { figure: { arrange: "vertical" }, panels: [{ id: "a", type: "tree", project: {} }, { id: "b", type: "tree", project: null }], links: [{ from: "a", to: "b", fromCol: "x", toCol: "y", dataset: "rel" }] };
  checkFigure(ok, fail);
  assert.throws(() => checkFigure({ ...ok, panels: [...ok.panels, { id: "c", type: "tree" }] }, fail), /badFigure/);
  assert.throws(() => checkFigure({ ...ok, panels: [ok.panels[0], { id: "a", type: "tree" }] }, fail), /badFigure/);
  assert.throws(() => checkFigure({ ...ok, links: [{ ...ok.links[0], to: "a" }] }, fail), /badFigure/);
  assert.throws(() => checkFigure({ ...ok, panels: [{ id: "a", type: "globe" }] }, fail), /badFigure/);
  assert.throws(() => validateProject({ format: "taijitree-studio-project", version: 3, kind: "figure", figure: {}, panels: [{ id: "a", type: "tree", project: null }], links: [] }), (e) => e.code === "empty");
  assert.throws(() => validateProject({ format: "taijitree-studio-project", version: 7, kind: "figure" }), (e) => e.code === "newerVersion");
  assert.throws(() => validateProject({ format: "taijitree-studio-project", version: 4, kind: "figure", figure: {}, datasets: [], panels: [{ id: "a", type: "tree", project: null }, { id: "m", type: "map", project: { kind: "map", map: { source: { dataset: "gone", spec: { mode: "raw" } } } } }], links: [] }), (e) => e.code === "missingReference");
});

test("Figure 的 R 代码：各画板代码不变地放入 local()，再组合并连线", () => {
  const config = { source: { kind: "newick", newick: "(A,B);", ladderize: false }, layout: "rectangular", collapse: { nodes: [], shape: "max", height: { rel: 1, rows: null } }, layers: [], openAngle: 15 };
  const table = readDelimited("l,r\nA,B\n", "csv");
  const { code } = generateFigureR({
    figure: { arrange: "vertical", split: 0.4 },
    panels: [{ id: "tree1", type: "tree", config }, { id: "tree2", type: "tree", config }],
    links: [{ from: "tree1", to: "tree2", fromCol: "l", toCol: "r", dataset: "d1", data: { id: "d1", name: "rel.tsv", format: "tsv", table }, style: { ...LINK_DEFAULT, shape: "straight", color: "#FF0000", alpha: 1 } }],
  });
  assert.match(code, /^library\(taijitree\)\n\ntree1 <- local\(\{\n  tree <- ape::read\.tree\(text = "\(A,B\);"\)\n/);
  assert.equal(code.match(/library\(/g).length, 1);
  assert.match(code, /rel <- readr::read_tsv\("rel\.tsv", show_col_types = FALSE\)/);
  assert.match(code, /taijifigure\(arrange = "vertical", split = 0\.4\) \|>\n  add_tree_panel\(tree1, id = "tree1"\) \|>\n  add_tree_panel\(tree2, id = "tree2"\) \|>\n  add_panel_links\(rel, from = "tree1", from_id = "l", to = "tree2", to_id = "r", shape = "straight", color = "#FF0000", alpha = 1\)\n$/);
});

test("版本 3 的 Figure 迁移：地图与连线的表成为 Figure 数据集", () => {
  const table = readDelimited("site,x,y\nP,1,2\n", "csv");
  const v3 = { format: "taijitree-studio-project", version: 3, kind: "figure", figure: { arrange: "horizontal" }, panels: [{ id: "tree1", type: "tree", project: null }, { id: "map1", type: "map", project: { kind: "map", map: { source: { table, name: "s.csv", format: "csv", spec: { mode: "raw" } } } } }], links: [{ from: "tree1", to: "map1", fromCol: "site", toCol: "site", table, name: "r.csv", format: "csv" }] };
  const v4 = migrateFigure(v3);
  assert.equal(v4.version, 5, "版本 3 经 4 迁移到当前版本");
  assert.deepEqual(v4.datasets.map((d) => [d.id, d.name]), [["map1_data", "s.csv"], ["relations", "r.csv"]]);
  assert.equal(v4.panels[1].project.map.source.dataset, "map1_data");
  assert.equal(v4.panels[1].project.map.source.table, undefined);
  assert.equal(v4.links[0].dataset, "relations");
  assert.equal(v4.links[0].table, undefined);
});

test("Figure 图例区域与合并相同分类的图例", () => {
  assert.deepEqual(normalizeFigure({ legend: "side", split: 2 }), { arrange: "horizontal", split: 0.85, legend: "panels", mergeLegends: false, legendStyle: null });
  assert.deepEqual(normalizeFigure({ legend: "bottom", mergeLegends: 1, legendStyle: { textSize: "9", spacing: 0 } }).legendStyle, { textSize: 9, titleSize: null, spacing: 0 });
  const a = [255, 0, 0, 255];
  const b = [0, 0, 255, 255];
  const out = mergeLegends([
    { title: "g", kind: "discrete", panel: "tree1", items: [{ label: "x", rgba: a }, { label: "y", rgba: b }] },
    { title: "g", kind: "discrete", panel: "map1", items: [{ label: "y", rgba: b }, { label: "z", rgba: a }] },
    { title: "g", kind: "discrete", panel: "map1", items: [{ label: "x", rgba: b }] },
    { title: "n", kind: "size", panel: "map1", items: [{ label: "1", px: 4 }] },
  ]);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0].items.map((i) => i.label), ["x", "y", "z"]);
  assert.deepEqual(out[0].panels, ["tree1", "map1"]);
});

test("连线样式：线形与颜色映射列的规范化，生成的 R 代码带上这些参数", () => {
  const st = normalizeLinkStyle({ linetype: "dashed", colorBy: "clade", palette: ["#112233", "#445566"], naColor: "#000000" });
  assert.deepEqual([st.linetype, st.colorBy, st.palette, st.naColor], ["dashed", "clade", ["#112233", "#445566"], "#000000"]);
  assert.equal(normalizeLinkStyle({ linetype: "blank" }).linetype, "solid");
  assert.equal(normalizeLinkStyle({}).colorBy, "");
  const table = { columns: [{ name: "g", type: "chr", values: ["a", "b", "a", null] }, { name: "v", type: "num", values: [0, 5, 10, null] }] };
  const match = { rel: Int32Array.from([0, 1, 2, 3]) };
  const rows = [1, 2, 3, 4];
  assert.equal(linkColors(table, match, rows, normalizeLinkStyle({})), null);
  const g = linkColors(table, match, rows, normalizeLinkStyle({ colorBy: "g", palette: ["#111111", "#222222"] }));
  assert.deepEqual(g, ["#111111", "#222222", "#111111", "#7F7F7F"], "类别按首次出现顺序取色，缺失值用 naColor");
  const v = linkColors(table, match, rows, normalizeLinkStyle({ colorBy: "v", palette: ["#000000", "#FFFFFF"] }));
  assert.deepEqual([v[0], v[2], v[3]], ["#000000", "#FFFFFF", "#7F7F7F"], "数值列按范围映射连续色标");
  const config = { source: { kind: "newick", newick: "(A,B);", ladderize: false }, layout: "rectangular", collapse: { nodes: [], shape: "max", height: { rel: 1, rows: null } }, layers: [], openAngle: 15 };
  const rel = readDelimited("l,r,clade\nA,B,x\n", "csv");
  const { code } = generateFigureR({
    figure: { arrange: "horizontal", split: 0.5 },
    panels: [{ id: "tree1", type: "tree", config }, { id: "tree2", type: "tree", config }],
    links: [{ from: "tree1", to: "tree2", fromCol: "l", toCol: "r", dataset: "d1", data: { id: "d1", name: "rel.csv", format: "csv", table: rel }, style: st }],
  });
  assert.match(code, /linetype = "dashed", color_by = "clade", palette = c\("#112233", "#445566"\), na_color = "#000000"/);
});

test("画布上的面板为右侧或底部的汇总图例留出位置，已留足空间的面板不动", () => {
  const box = { w: 100, h: 60 };
  assert.deepEqual(reserveLegend({ x: 20, y: 20, w: 600, h: 300 }, box, "right", 700, 400, 6), { x: 20, y: 20, w: 574, h: 300 });
  assert.deepEqual(reserveLegend({ x: 20, y: 20, w: 300, h: 360 }, box, "bottom", 700, 400, 6), { x: 20, y: 20, w: 300, h: 314 });
  const clear = { x: 20, y: 20, w: 300, h: 200 };
  assert.deepEqual(reserveLegend(clear, box, "right", 700, 400, 6), clear);
  assert.deepEqual(reserveLegend(clear, null, "right", 700, 400, 6), clear);
  assert.deepEqual(reserveLegend({ x: 680, y: 0, w: 20, h: 10 }, box, "right", 700, 400, 6).w, 1);
});
