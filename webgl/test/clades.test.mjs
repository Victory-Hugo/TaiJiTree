import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseNewick, labelOf, removeTips, extractSubtree } from "../src/model.js";
import { readDelimited } from "../src/table.js";
import { checkCladeId, cladeEntries, cladeMapRows, cladeMapTable, delimitedRows, delimitedText, inheritClades, mrcaOfRange, nextCladeNumber, normalizeHex, numericStats, pivotClades, resolveCladeMap, summarizeClades, tipValueConflicts } from "../src/clades.js";

const doc = JSON.parse(readFileSync(new URL("../../tests/testthat/fixtures/clades/cases.json", import.meta.url)));

const tipIndex = (tree) => new Map(Array.from({ length: tree.n }, (_, v) => [labelOf(tree, v), v]));
const labelsBelow = (tree, v) => Array.from({ length: tree.tipCount[v] }, (_, i) => labelOf(tree, tree.tipLo[v] + i)).sort();
function nodeOf(tree, labels) {
  const at = tipIndex(tree);
  const ranks = labels.map((l) => at.get(l));
  return mrcaOfRange(tree, Math.min(...ranks), Math.max(...ranks));
}
const rowsOf = (map) => ({ tips: map.map((r) => r[0]), ids: map.map((r) => r[1]) });
const existingOf = (tree, list = []) => list.map((e) => ({ node: nodeOf(tree, e.tips), id: e.id, listed: true }));
const close = (a, b, label) => {
  if (typeof b === "number") assert.ok(typeof a === "number" && Math.abs(a - b) < 1e-9, `${label}: ${a} != ${b}`);
  else assert.equal(a ?? null, b, label);
};

for (const c of doc.match) {
  test(`匹配规则：${c.name}`, () => {
    const tree = parseNewick(c.tree);
    const r = resolveCladeMap(tree, rowsOf(c.map), existingOf(tree, c.existing));
    assert.equal(r.ok, c.ok);
    assert.deepEqual([...new Set(r.conflicts.map((x) => x.type))].sort(), [...c.conflicts].sort());
    if (c.clades) {
      const got = r.clades.map((g) => ({ id: g.id, tips: labelsBelow(tree, g.node), source: g.source, matched: g.matched, covered: g.covered, extra: g.extra, unmatched: [...g.unmatched].sort(), root: g.root }));
      assert.deepEqual(got.sort((a, b) => (a.id < b.id ? -1 : 1)), [...c.clades].sort((a, b) => (a.id < b.id ? -1 : 1)));
    }
    if (c.skipped) assert.deepEqual(r.skipped.map((s) => ({ id: s.id, reason: s.reason, ...(s.tip ? { tip: s.tip } : {}) })), c.skipped);
    for (const [k, v] of Object.entries(c.totals ?? {})) assert.equal(r.totals[k], v, k);
    if (c.reused) assert.deepEqual(r.clades.filter((g) => g.reused).map((g) => g.id), c.reused);
    assert.equal(r.unrooted, !!c.unrooted);
  });
}

for (const c of doc.force) {
  test(`强制导入：${c.name}`, () => {
    const tree = parseNewick(c.tree);
    const existing = existingOf(tree, c.existing);
    const strict = resolveCladeMap(tree, rowsOf(c.map), existing);
    assert.deepEqual([...new Set(strict.conflicts.map((x) => x.type))].sort(), [...c.strictConflicts].sort());
    const r = resolveCladeMap(tree, rowsOf(c.map), existing, { force: true });
    assert.equal(r.ok, c.ok);
    assert.deepEqual([...new Set(r.conflicts.map((x) => x.type))].sort(), [...c.conflicts].sort());
    assert.deepEqual(r.clades.map((g) => ({ id: g.id, tips: labelsBelow(tree, g.node), source: g.source, matched: g.matched, extra: g.extra })), c.clades);
    assert.deepEqual(r.merges, c.merges);
    assert.deepEqual(r.renames, c.renames);
    if (c.reused) assert.deepEqual(r.clades.filter((g) => g.reused).map((g) => g.id), c.reused);
  });
}

const loadedOf = (t) => Float64Array.from(t.length64, (x) => (Number.isNaN(x) ? 1 : x));

for (const c of doc.inherit) {
  test(`派生树继承：${c.name}`, () => {
    const tree = parseNewick(c.tree);
    const at = tipIndex(tree);
    const list = c.clades.map((e) => ({ node: nodeOf(tree, e.tips), id: e.id, collapsed: e.collapsed })).sort((a, b) => a.node - b.node);
    let edited;
    if (c.remove) edited = removeTips(tree, loadedOf(tree), new Set(c.remove.map((l) => at.get(l))));
    else if (c.keep) edited = removeTips(tree, loadedOf(tree), new Set([...at.keys()].filter((l) => !c.keep.includes(l)).map((l) => at.get(l))));
    else edited = extractSubtree(tree, loadedOf(tree), nodeOf(tree, c.prune));
    const out = inheritClades(tree, edited.tree, edited.alive, list);
    const ids = new Map(out.clades.map((e) => [e.node, e.id]));
    const collapsed = new Uint8Array(edited.tree.N);
    for (const e of out.clades) collapsed[e.node] = e.collapsed ? 1 : 0;
    const entries = cladeEntries(edited.tree, collapsed, ids);
    assert.deepEqual(entries.map((e) => ({ id: e.id, tips: labelsBelow(edited.tree, e.node), state: e.state })), c.expect);
    assert.deepEqual(out.dropped.map((d) => ({ id: d.id, reason: d.reason, ...(d.tip ? { tip: d.tip } : {}), ...(d.into ? { into: d.into } : {}) })), c.dropped);
    if (c.memory) assert.deepEqual(out.clades.filter((e) => !e.collapsed).map((e) => e.id), c.memory);
  });
}

function statsFixture() {
  const s = doc.stats;
  const tree = parseNewick(s.tree);
  const ids = new Map(s.clades.map((e) => [nodeOf(tree, e.tips), e.id]));
  const collapsed = new Uint8Array(tree.N);
  for (const v of ids.keys()) collapsed[v] = 1;
  const entries = cladeEntries(tree, collapsed, ids);
  const table = readDelimited(s.data, "tsv");
  const keys = table.columns[0].values;
  const rowOf = new Map(keys.map((k, i) => [String(k), i]));
  const fields = table.columns.slice(1).map((col) => ({
    name: col.name,
    kind: col.type === "num" ? "num" : "cat",
    at: (v) => col.values[rowOf.get(labelOf(tree, v))] ?? null,
  }));
  return { tree, entries, fields };
}

test("Clade 汇总表：频数、比例、缺失与连续统计", () => {
  const { tree, entries, fields } = statsFixture();
  const got = summarizeClades(tree, entries, fields);
  const want = doc.stats.summary;
  assert.deepEqual(got.columns, want.columns);
  assert.equal(got.rows.length, want.rows.length);
  want.rows.forEach((row, i) => row.forEach((x, j) => close(got.rows[i][j], x, `${want.columns[j]} / ${row[0]}`)));
});

for (const p of doc.stats.pivots) {
  test(`数据透视：${p.name}`, () => {
    const { tree, entries, fields } = statsFixture();
    const got = pivotClades(tree, entries, fields, p.spec);
    assert.deepEqual(got.columns, p.columns);
    assert.equal(got.rows.length, p.rows.length, JSON.stringify(got.rows));
    p.rows.forEach((row, i) => row.forEach((x, j) => close(got.rows[i][j], x, `${p.columns[j]} / ${row[0]}`)));
  });
}

test("Clade ID 校验与自动编号", () => {
  assert.equal(checkCladeId("Clade_1"), null);
  assert.equal(checkCladeId("Lineage A"), null);
  assert.equal(checkCladeId(" "), "empty");
  assert.equal(checkCladeId(" x"), "invalid");
  assert.equal(checkCladeId("a\tb"), "invalid");
  assert.equal(nextCladeNumber(["Clade_2", "Clade_9", "other", "Clade_x"]), 10);
  assert.equal(nextCladeNumber([]), 1);
});

test("统计量的边界情况", () => {
  assert.deepEqual(numericStats([]), { mean: null, median: null, sd: null, min: null, max: null, n: 0 });
  const one = numericStats([5]);
  assert.equal(one.sd, null);
  assert.equal(one.mean, 5);
  assert.equal(numericStats([1, 2, 3, 4]).median, 2.5);
});

test("两列映射：每个 tip 一行、数据顺序、最内层 ID、文字 ID 不转换", () => {
  const tree = parseNewick("((001:1,002:1):1,((c:1,d:1):1,e:1):1);");
  const ids = new Map([[nodeOf(tree, ["c", "e"]), "outer"], [nodeOf(tree, ["c", "d"]), "inner"]]);
  const collapsed = new Uint8Array(tree.N);
  for (const v of ids.keys()) collapsed[v] = 1;
  const rows = cladeMapRows(tree, cladeEntries(tree, collapsed, ids));
  assert.deepEqual(rows.tips, ["001", "002", "c", "d", "e"]);
  assert.deepEqual(rows.ids, ["", "", "inner", "inner", "outer"]);
  assert.equal(delimitedText(rows, "\t"), "tip_label\tclade_id\n001\t\n002\t\nc\tinner\nd\tinner\ne\touter\n");
  assert.equal(delimitedText({ tips: ['a,"b'], ids: ["x"] }, ","), 'tip_label,clade_id\n"a,""b",x\n');
});

test("部分重叠的跨树：A 树导出，B 树按 tip 和 MRCA 重建", () => {
  const a = parseNewick("((A:1,B:1,C:1,D:1,E:1):1,(u:1,v:1):1);");
  const ids = new Map([[nodeOf(a, ["A", "E"]), "Clade_1"]]);
  const collapsed = new Uint8Array(a.N);
  for (const v of ids.keys()) collapsed[v] = 1;
  const text = delimitedText(cladeMapRows(a, cladeEntries(a, collapsed, ids)), "\t");
  const b = parseNewick("(((B:1,F:1):1,(C:1,G:1):1,D:1):1,(x:1,y:1):1);");
  const table = readDelimited(text, "tsv");
  const r = resolveCladeMap(b, { tips: table.columns[0].values, ids: table.columns[1].values.map((x) => x ?? "") });
  assert.equal(r.ok, true);
  const g = r.clades[0];
  assert.equal(g.id, "Clade_1");
  assert.deepEqual([g.source, g.matched, g.covered, g.extra], [5, 3, 5, 2]);
  assert.deepEqual(labelsBelow(b, g.node), ["B", "C", "D", "F", "G"]);
  assert.deepEqual([...g.unmatched].sort(), ["A", "E"]);
  assert.equal(r.totals.unassignedTips, 2);
});

test("Excel 工作簿：表名、文字 ID、数值与空单元格", async () => {
  const { workbookBytes } = await import("../src/xlsxwrite.js");
  const { readTableFile } = await import("../src/table.js");
  const bytes = workbookBytes([
    { name: "Tip Mapping", columns: ["tip_label", "clade_id"], rows: [["001", "A & B"], ["1e5", ""]] },
    { name: "Clade Summary", columns: ["clade_id", "n_tips"], rows: [["A & B", 2]] },
    { name: "Pivot Table", columns: ["x"], rows: [[null], [0.5]] },
  ]);
  const file = (name) => ({ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const first = await readTableFile(file("c.xlsx"));
  assert.deepEqual(first.sheets, ["Tip Mapping", "Clade Summary", "Pivot Table"]);
  assert.deepEqual(first.columns.map((c) => c.name), ["tip_label", "clade_id"]);
  assert.deepEqual(Array.from(first.columns[0].values), ["001", "1e5"]);
  assert.deepEqual(Array.from(first.columns[1].values), ["A & B", null]);
  const summary = await readTableFile(file("c.xlsx"), "Clade Summary");
  assert.deepEqual(Array.from(summary.columns[1].values), [2]);
  assert.equal(summary.columns[1].type, "num");
});

test("数值格式：小数位与百分比只作用于统计列", async () => {
  const { cladeNumberFormat, delimitedRows } = await import("../src/clades.js");
  const columns = ["clade_id", "n_tips", "Sex[F].n", "Sex[F].prop", "Age.mean", "Age.n"];
  const pct = cladeNumberFormat(columns, null, { mode: "percent", digits: 1 });
  assert.deepEqual(["x", 5, 3, 0.75, 45.126, 2].map((v, j) => pct.text(v, j)), ["x", "5", "3", "75.0%", "45.1", "2"]);
  assert.deepEqual(pct.excel, [null, null, null, "0.0%", "0.0", null]);
  const fixed = cladeNumberFormat(columns, null, { mode: "fixed", digits: 0 });
  assert.deepEqual([0.75, 45.6].map((v, j) => fixed.text(v, j + 3)), ["1", "46"]);
  assert.equal(pct.text(null, 3), "");
  const pivot = cladeNumberFormat(["clade_id", "F"], "count", { mode: "percent", digits: 2 });
  assert.equal(pivot.text(3, 1), "3", "频数不变");
  assert.equal(cladeNumberFormat(["clade_id", "F"], "prop", { mode: "percent", digits: 2 }).text(0.5, 1), "50.00%");
  assert.equal(cladeNumberFormat(["a"], null, {}, () => "auto").text(0.5, 0), "auto");
  assert.equal(delimitedRows(["a", "b"], [["x,y", null]], ","), 'a,b\n"x,y",\n');
});

test("颜色文本：六或八位十六进制，规范为大写，不透明时省略 alpha", () => {
  assert.equal(normalizeHex("#e64b35"), "#E64B35");
  assert.equal(normalizeHex("4DBBD5"), "#4DBBD5");
  assert.equal(normalizeHex("#00A087ff"), "#00A087");
  assert.equal(normalizeHex("#00A08780"), "#00A08780");
  for (const bad of ["", "red", "#FFF", "#GGGGGG", "#12345", null]) assert.equal(normalizeHex(bad), null, String(bad));
});

test("导出表：每个末端节点一行，颜色、元数据、固定填充色与特殊字符", () => {
  const tree = parseNewick("((001:1,002:1):1,((c:1,d:1):1,e:1):1);");
  const ids = new Map([[nodeOf(tree, ["c", "e"]), "outer"], [nodeOf(tree, ["c", "d"]), "inner"]]);
  const collapsed = new Uint8Array(tree.N);
  for (const v of ids.keys()) collapsed[v] = 1;
  const entries = cladeEntries(tree, collapsed, ids);
  const at = tipIndex(tree);
  const hex = Array.from({ length: tree.n }, (_, v) => ["#E64B35", "#4DBBD5", "#00A087"][v % 3]);
  const eth = new Map([["001", "藏族"], ["002", "彝族"], ["c", "汉族"], ["d", 'a\t"b"\nc'], ["e", ""]]);
  const name = new Map([...at].map(([l, v]) => [v, l]));
  const table = cladeMapTable(tree, entries, { hex, fields: [{ name: "ethnicity", text: (v) => eth.get(name.get(v)) }, { name: "color_hex", text: () => "x" }], fills: entries.map((e) => (e.id === "inner" ? "#123456" : null)) });
  assert.deepEqual(table.columns, ["tip_label", "clade_id", "color_hex", "ethnicity", "color_hex.2", "clade_fill"]);
  assert.deepEqual(table.rows.map((r) => r[0]), ["001", "002", "c", "d", "e"]);
  assert.deepEqual(table.rows.map((r) => r[1]), ["", "", "inner", "inner", "outer"]);
  assert.deepEqual(table.rows.map((r) => r[2]), table.rows.map((r) => hex[at.get(r[0])]));
  assert.deepEqual(table.rows.map((r) => r[5]), ["", "", "#123456", "#123456", ""]);
  for (const delim of [",", "\t"]) {
    const back = readDelimited(delimitedRows(table.columns, table.rows, delim), delim === "," ? "csv" : "tsv");
    assert.deepEqual(back.columns.map((c) => c.name), table.columns);
    assert.deepEqual(back.columns[0].values, ["001", "002", "c", "d", "e"], "leading zeros stay");
    assert.deepEqual(back.columns[3].values.map((x) => x ?? ""), ["藏族", "彝族", "汉族", 'a\t"b"\nc', ""]);
  }
  assert.equal(cladeMapTable(tree, entries).columns.join(), "tip_label,clade_id", "no options keep the two columns");
});

test("导入颜色：按末端节点恢复，缺失、非法、矛盾、重复与不存在的样本", () => {
  const tree = parseNewick("((a:1,b:1):1,((c:1,d:1):1,e:1):1);");
  const at = tipIndex(tree);
  const ok = resolveCladeMap(tree, { tips: ["a", "b", "c", "d", "e", "zz", "c"], ids: ["K", "K", "", "", "", "", ""], colors: ["#e64b35", "#4DBBD5", "", "00A087", "#00A087", "#111111", "#00A087"], fills: ["#ABCDEF", "", "", "", "", "", ""] });
  assert.equal(ok.ok, true);
  const got = new Map([...ok.tipColors.nodes].map((v, i) => [v, ok.tipColors.hex[i]]));
  assert.deepEqual([...got].sort((x, y) => x[0] - y[0]), [[at.get("a"), "#E64B35"], [at.get("b"), "#4DBBD5"], [at.get("c"), "#00A087"], [at.get("d"), "#00A087"], [at.get("e"), "#00A087"]]);
  assert.equal(ok.tipColors.blank, 0, "c gets a colour in a later row");
  assert.equal(ok.tipColors.unmatched, 1);
  assert.equal(ok.clades[0].fill, "#ABCDEF");
  const blank = resolveCladeMap(tree, { tips: ["a", "b"], ids: ["K", "K"], colors: ["", "#000000"] });
  assert.equal(blank.tipColors.blank, 1);
  const bad = resolveCladeMap(tree, { tips: ["a", "b", "c", "c", "d", "e"], ids: ["K", "K", "", "", "L", "L"], colors: ["red", "#000000", "#111111", "#222222", "", ""], fills: ["", "", "", "", "#FFFFFF", "#000000"] });
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.conflicts.map((c) => c.type).sort(), ["cladeMultipleFills", "invalidColor", "tipMultipleColors"]);
  const dup = resolveCladeMap(parseNewick("((a:1,a:1):1,(b:1,c:1):1);"), { tips: ["a", "b", "c"], ids: ["", "K", "K"], colors: ["#000000", "#000000", "#000000"] });
  assert.deepEqual(dup.conflicts.map((c) => c.type), ["ambiguousColorTip"]);
  const legacy = resolveCladeMap(tree, { tips: ["a", "b"], ids: ["K", "K"] });
  assert.equal(legacy.tipColors, null);
  assert.equal(legacy.clades[0].fill, null);
});

test("元数据冲突：只比较两边都有值且不同的末端节点", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const have = new Map([["a", "藏族"], ["b", "彝族"], ["c", ""], ["d", "汉族"]]);
  const name = new Map([...tipIndex(tree)].map(([l, v]) => [v, l]));
  const r = tipValueConflicts(tree, ["a", "b", "c", "d", "x"], ["藏族", "汉族", "汉族", "", "彝族"], (v) => have.get(name.get(v)));
  assert.equal(r.count, 1);
  assert.deepEqual(r.examples, ["b: 汉族 ≠ 彝族"]);
});
