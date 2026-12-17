import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseNewick } from "../src/model.js";
import { buildMeta, guessKey, tableFromText } from "../src/meta.js";
import { formatG15, keyString, parseDelimited, rDoubleString, readDelimited, readTableFile, repairNames } from "../src/table.js";

const dir = new URL("./fixtures/extra-data/", import.meta.url);
const fx = JSON.parse(readFileSync(new URL("expected.json", dir), "utf8"));
const fileOf = (name) => {
  const buf = readFileSync(new URL(name, dir));
  return { name, text: async () => buf.toString("utf8"), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
};
const asArray = (x) => (Array.isArray(x) ? x : [x]);

test("连接结果与 R 的 add_extra_data() 逐节点一致（CSV / TSV / XLSX、tree_by / data_by / join）", async () => {
  const tree = parseNewick(readFileSync(new URL("tree.nwk", dir), "utf8"));
  assert.equal(tree.N, fx.n_node);
  for (const c of fx.cases) {
    const table = await readTableFile(fileOf(c.file), c.sheet ?? null);
    const { meta, report } = buildMeta(tree, table, { treeBy: c.tree_by, dataBy: c.data_by, join: c.join });
    const tag = `${c.file} ${c.join}`;
    if (c.error) {
      assert.equal(meta, null, tag);
      assert.equal(report.error, "duplicateKey", tag);
      continue;
    }
    assert.deepEqual([report.rate.matched, report.rate.total], [c.rate.matched, c.rate.denom], tag);
    assert.deepEqual([...meta.columns.keys()], Object.keys(c.columns), tag);
    for (const [name, want] of Object.entries(c.columns)) {
      const col = meta.columns.get(name);
      const values = asArray(want.values);
      assert.equal(col.kind, want.type, `${tag} ${name}`);
      for (let v = 0; v < tree.N; v++) {
        const got = col.kind === "num" ? (Number.isNaN(col.num[v]) ? null : col.num[v]) : col.str[v];
        assert.equal(got, values[v], `${tag} ${name} node ${v + 1}`);
      }
    }
  }
});

test("匹配报告：未匹配、缺失键、重复标签、内部节点与改名", async () => {
  const tree = parseNewick(readFileSync(new URL("tree.nwk", dir), "utf8"));
  const table = await readTableFile(fileOf("a.csv"));
  const { report } = buildMeta(tree, table, { treeBy: "label", dataBy: "sample_id", join: "left" });
  assert.deepEqual(report.unmatched, { count: 2, examples: ["ghost1", "ghost2"] });
  assert.equal(report.missingKeys, 1);
  assert.equal(report.treeDuplicates, 1);
  assert.equal(report.matchedInternal, 1);
  assert.equal(report.matchedNodes, 9);
  assert.deepEqual(report.renamed, ["label"]);
  const dup = buildMeta(tree, await readTableFile(fileOf("dup.csv")), { treeBy: "label", dataBy: "sample_id" });
  assert.deepEqual(dup.report.duplicates.count, 1);
  const xl = await readTableFile(fileOf("c.xlsx"));
  assert.deepEqual(xl.sheets, ["notes", "meta"]);
  assert.equal(xl.sheet, "notes");
  assert.deepEqual(guessKey(tree, await readTableFile(fileOf("c.xlsx"), "meta")), { treeBy: "label", dataBy: "taxon" });
  assert.deepEqual(guessKey(tree, await readTableFile(fileOf("b.tsv"))), { treeBy: "node", dataBy: "node" });
});

test("readr 规则：缺失值、类型推断、名称修复", () => {
  const t = readDelimited("k,a,b,c,d,e,a\nx, 1 ,NA,T,00012,N/A,1\ny,1e3,,false,7,q,2\nz,NaN,3,TRUE,8,,3\n", "csv");
  assert.deepEqual(t.columns.map((c) => c.name), ["k", "a...2", "b", "c", "d", "e", "a...7"]);
  assert.deepEqual(t.columns.map((c) => c.type), ["chr", "num", "num", "lgl", "chr", "chr", "num"]);
  assert.deepEqual(t.columns[1].values.slice(0, 2), [1, 1000]);
  assert.ok(Number.isNaN(t.columns[1].values[2]));
  assert.deepEqual(t.columns[2].values, [null, null, 3]);
  assert.deepEqual(t.columns[3].values, [true, false, true]);
  assert.deepEqual(t.columns[4].values, ["00012", "7", "8"]);
  assert.deepEqual(t.columns[5].values, ["N/A", "q", null]);
  assert.deepEqual(repairNames(["a", "", "a", "b"]), ["a...1", "...2", "a...3", "b"]);
  assert.deepEqual(parseDelimited('a,b\n"x, ""y""",2\r\n\n', ",").rows, [['x, "y"', "2"]]);
  const tsv = tableFromText("id\tv\na\t1\n", "m.tsv");
  assert.deepEqual(tsv.columns.map((c) => c.type), ["chr", "num"]);
});

test("键的字符形式与 R 一致（extra_key_chr / as.character / readxl 的 %.15g）", () => {
  const r = {
    1: "1", 100000: "100000", 123456: "123456", 0.1: "0.1", 1e-5: "1e-05", 1e-4: "1e-04", 0.001: "0.001",
    [1 / 3]: "0.333333333333333", [(2 / 3) * 1e6]: "666666.666666667", "-1.5": "-1.5", 100000.5: "100000.5",
    1e15: "1e+15", 1e16: "1e+16", 123456789012: "123456789012",
  };
  for (const [k, want] of Object.entries(r)) assert.equal(keyString("num", Number(k)), want, k);
  assert.equal(keyString("num", -0), "0");
  assert.equal(keyString("num", NaN), null);
  assert.equal(keyString("lgl", true), "TRUE");
  assert.equal(rDoubleString(1e5), "1e+05");
  assert.equal(formatG15(100000), "100000");
  assert.equal(formatG15(1 / 3), "0.333333333333333");
  assert.equal(formatG15(1e-20), "1e-20");
  assert.equal(formatG15(2.5), "2.5");
});
