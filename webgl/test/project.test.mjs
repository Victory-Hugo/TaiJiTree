import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, idOf, labelOf, treeFromPreorder } from "../src/model.js";
import { parseTree, importedMeta } from "../src/treeimport.js";
import { layoutY } from "../src/layout.js";
import { defaultLayers, makeLayer } from "../src/layers.js";
import { tableFromText } from "../src/meta.js";
import { FULL_HEIGHT } from "../src/layout.js";
import { captureProject, decodeJson, encodeJson, gunzipBytes, packProject, readProject, restoreProject, validateProject, PROJECT_FORMAT, PROJECT_VERSION, ProjectError } from "../src/project.js";

const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";

function appFor(tree, extra = {}) {
  const app = {
    tree,
    source: { kind: "newick", name: "t.nwk", newick: NEWICK, ladderize: false, right: false },
    branchLoaded: Float32Array.from(tree.branch),
    layout: "circular",
    openAngle: 15,
    lineWidth: "auto",
    wedgeMode: "max",
    wedgeStyle: {},
    wedgeExplicit: {},
    layers: defaultLayers(),
    branchLine: { linetype: "solid", lineend: "round" },
    branchMode: { mode: "tree", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 },
    themeExplicit: {},
    figure: null,
    collapseHeight: FULL_HEIGHT,
    collapsed: new Uint8Array(tree.N),
    selected: -1,
    activeLayer: null,
    view: { cx: 1.5, cy: -2, sx: 30, sy: 30, w: 800, h: 600 },
    legend: { position: "right", titles: {}, hidden: [], order: [], textSize: null, spacing: null },
    meta: importedMeta(tree),
    extraData: new Map(),
    ...extra,
  };
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  return app;
}

test("JSON 编码位精确保存特殊数值、日期、类型化数组与带 $ 的键", () => {
  const value = {
    nan: NaN,
    inf: [Infinity, -Infinity],
    negZero: -0,
    date: new Date("2024-02-29T12:34:56.789Z"),
    badDate: new Date(NaN),
    f64: Float64Array.of(0.1, -0, NaN, 5e-324, 1.7976931348623157e308),
    f32: Float32Array.of(0.1, Infinity),
    i32: Int32Array.of(-1, 2147483647),
    u8: Uint8Array.of(0, 255),
    map: new Map([["a", [1, NaN]], ["b", null]]),
    set: new Set([1, "x"]),
    big: 12345678901234567890n,
    "$n": "not a tag",
    nested: { "$a": 1, ok: [null, "ü", "测试", ""] },
    missing: [null, undefined],
  };
  const back = decodeJson(encodeJson(value));
  assert.ok(Number.isNaN(back.nan));
  assert.deepEqual(back.inf, [Infinity, -Infinity]);
  assert.ok(Object.is(back.negZero, -0));
  assert.equal(back.date.toISOString(), "2024-02-29T12:34:56.789Z");
  assert.ok(Number.isNaN(back.badDate.getTime()));
  for (const key of ["f64", "f32", "i32", "u8"]) {
    assert.equal(back[key].constructor, value[key].constructor);
    assert.deepEqual(Buffer.from(back[key].buffer), Buffer.from(value[key].buffer), key);
  }
  assert.deepEqual([...back.map], [["a", [1, NaN]], ["b", null]]);
  assert.deepEqual([...back.set], [1, "x"]);
  assert.equal(back.big, 12345678901234567890n);
  assert.equal(back.$n, "not a tag");
  assert.deepEqual(back.nested, value.nested);
  assert.deepEqual(back.missing, [null, null]);
});

test("采集的项目经 gzip 往返后与原树逐项相同（拓扑、节点 id、分支长度、标签、注释）", async () => {
  const tree = parseTree("((a:1.5,b:0.25)[&height=1,rate=0.2,range={1,2}]:2,(c:3,d:4)n2[&height=2]:0.1,e:5);").tree;
  const app = appFor(tree, { selected: 2 });
  const project = captureProject(app, { lang: "en" });
  const bytes = await packProject(project);
  assert.equal(bytes[0], 0x1f);
  assert.equal(bytes[1], 0x8b);
  const back = await readProject(bytes);
  assert.equal(back.format, PROJECT_FORMAT);
  assert.equal(back.version, PROJECT_VERSION);
  assert.equal(back.state.selected, idOf(tree, 2));
  assert.deepEqual(back.ui, { lang: "en" });
  const N = tree.N;
  assert.equal(back.tree.parent.length, N);
  const ids = new Set(Array.from(back.tree.id));
  assert.equal(ids.size, N);
  for (let v = 0; v < N; v++) assert.ok(ids.has(idOf(tree, v)));
  // Labels and branch lengths are saved in preorder, exact to Float32 bits.
  assert.deepEqual(Array.from(back.tree.label).sort(), Array.from({ length: N }, (_, v) => labelOf(tree, v)).sort());
  const numeric = (a) => Array.from(a).sort((x, y) => x - y);
  const expected = Array.from(tree.branch).filter((_, v) => v !== tree.root);
  assert.deepEqual(numeric(Array.from(back.tree.branch).filter((b) => !Number.isNaN(b))), numeric(expected));
  assert.deepEqual(back.meta.columns.get("height").num.length, N);
});

test("数据表原样保存：缺失值、数值精度、文本与逻辑列", async () => {
  const tree = parseNewick(NEWICK);
  const table = tableFromText("label,v,flag,text\na,0.1,TRUE,\"x, \"\"y\"\"\"\nb,,FALSE,\nc,1e-300,TRUE,é\n", "d.csv");
  const app = appFor(tree, { extraData: new Map([["t1", { id: "t1", name: "d.csv", file: "d.csv", format: "csv", table }]]) });
  const back = await readProject(await packProject(captureProject(app)));
  const cols = back.datasets[0].table.columns;
  assert.deepEqual(cols.find((c) => c.name === "v").values, [0.1, null, 1e-300]);
  assert.deepEqual(cols.find((c) => c.name === "flag").values, [true, false, true]);
  assert.deepEqual(cols.find((c) => c.name === "text").values, ['x, "y"', null, "é"]);
});

const valid = () => decodeJson(encodeJson(captureProject(appFor(parseNewick(NEWICK), { layers: [...defaultLayers(), makeLayer("highlight", { node: 6 })] }))));
const expectCode = (doc, code) => assert.throws(() => validateProject(doc), (e) => e instanceof ProjectError && e.code === code, code);

test("校验：格式、版本与缺失字段", () => {
  assert.ok(validateProject(valid()));
  expectCode({}, "notProject");
  expectCode(null, "notProject");
  expectCode({ ...valid(), format: "other" }, "notProject");
  expectCode({ ...valid(), version: 0 }, "badVersion");
  expectCode({ ...valid(), version: "1" }, "badVersion");
  expectCode({ ...valid(), version: PROJECT_VERSION + 1 }, "newerVersion");
  expectCode({ ...valid(), minReader: PROJECT_VERSION + 1 }, "newerVersion");
  const noTree = valid();
  delete noTree.tree;
  expectCode(noTree, "missingField");
  const noLayers = valid();
  delete noLayers.config.layers;
  expectCode(noLayers, "missingField");
});

test("校验：长度、先序、重复节点 id 与错误引用", () => {
  let d = valid();
  d.tree.label = d.tree.label.slice(1);
  expectCode(d, "lengthMismatch");
  d = valid();
  d.tree.parent[3] = 99;
  expectCode(d, "badTree");
  d = valid();
  d.tree.parent[0] = 0;
  expectCode(d, "badTree");
  d = valid();
  d.tree.id[1] = d.tree.id[0];
  expectCode(d, "duplicateId");
  d = valid();
  d.config.layers.find((l) => l.type === "highlight").params.node = 424242;
  expectCode(d, "missingReference");
  d = valid();
  d.config.layers.push({ ...d.config.layers.find((l) => l.type === "tip_labels"), id: "tip_labels_dup" }, { ...d.config.layers[1] });
  expectCode(d, "duplicateLayer");
  d = valid();
  d.config.layers.push({ id: "zz", type: "no_such_layer", visible: true, params: {} });
  expectCode(d, "unknownLayer");
  // A layer may keep a reference to a removed table (it reports the missing table until another one is chosen).
  d = valid();
  d.config.layers.push({ id: "pie", type: "node_pie", visible: true, params: { data: "missing" } });
  d.summary.layers += 1;
  assert.ok(validateProject(d));
  d = valid();
  d.config.collapse.nodes = [424242];
  expectCode(d, "missingReference");
  d = valid();
  d.state.selected = 424242;
  expectCode(d, "missingReference");
  d = valid();
  d.summary.nodes += 1;
  expectCode(d, "summaryMismatch");
  d = valid();
  d.tree.branch[2] = Infinity;
  expectCode(d, "badTree");
});

test("读取：非 gzip、被截断、被篡改与过大的输入被拒绝", async () => {
  const bytes = await packProject(captureProject(appFor(parseNewick(NEWICK))));
  await assert.rejects(readProject(new Uint8Array(0)), (e) => e.code === "notGzip");
  await assert.rejects(readProject(new TextEncoder().encode("plain text, not gzip at all")), (e) => e.code === "notGzip");
  await assert.rejects(readProject(bytes.slice(0, bytes.length >> 1)), (e) => e.code === "corrupt");
  const flipped = Uint8Array.from(bytes);
  flipped[flipped.length >> 1] ^= 0xff;
  await assert.rejects(readProject(flipped), (e) => ["corrupt", "badValue", "notProject"].includes(e.code));
  await assert.rejects(gunzipBytes(bytes, 100), (e) => e.code === "tooLarge");
});

test("版本 1 项目迁移：连接表的匹配列移到数据表上，meta 只保留树自带数据", () => {
  const d = valid();
  d.version = 1;
  d.minReader = 1;
  d.datasets = [{ id: "t1", name: "d.csv", file: "d.csv", format: "csv", sheet: null, table: { nrow: 1, columns: [{ name: "label", type: "chr", values: ["a"] }, { name: "g", type: "chr", values: ["x"] }] } }];
  d.summary.datasets = 1;
  d.metaSource = { id: "t1", opts: { treeBy: "label", dataBy: "label", join: "left" } };
  d.meta = { name: "d.csv", columns: new Map([["g", { kind: "cat", str: Array(d.tree.parent.length).fill(null) }]]) };
  const p = validateProject(d);
  assert.equal(p.version, PROJECT_VERSION);
  assert.equal(p.meta, null);
  assert.equal("metaSource" in p, false);
  assert.deepEqual(p.datasets[0].joinOpts, { treeBy: "label", dataBy: "label", join: "left" });
});

test("reopening a project keeps the highest node number given so far", async () => {
  const tree = treeFromPreorder({ parent: [-1, 0, 0, 2, 2], branch: [0, 1, 1, 1, 1], label: ["", "a", "", "b", "c"], id: [7, 1, 9, 3, 10], idMax: 12 });
  const project = await readProject(await packProject(captureProject(appFor(tree))));
  let loaded = null;
  const app = { tree: null, cancelMotion() {}, loadTree(t) { loaded = t; throw new Error("stop"); } };
  assert.throws(() => restoreProject(app, project), ProjectError);
  assert.equal(loaded.idMax, 12);
});
