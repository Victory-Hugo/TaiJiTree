import test from "node:test";
import assert from "node:assert/strict";
import { parseNewick, labelOf } from "../src/model.js";
import { buildMeta, guessKey, tableFromText } from "../src/meta.js";
import { readDelimited } from "../src/table.js";
import { generate } from "../tools/trees.mjs";

const rng = (seed) => {
  let a = seed >>> 0;
  return () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
};

test("无引号文本的列式解析与逐字引号解析的结果一致", () => {
  const rand = rng(5);
  const pick = (a) => a[Math.floor(rand() * a.length)];
  const cells = ["", "NA", "T", "FALSE", "1", "-2.5", "1e3", "1d2", "007", "inf", "NaN", "abc", " x ", " 4 ", "a b", ".5", "+3", "true"];
  for (let it = 0; it < 300; it++) {
    const delim = pick(["\t", ","]);
    const nc = 1 + Math.floor(rand() * 5);
    const rows = Array.from({ length: Math.floor(rand() * 8) }, () => Array.from({ length: Math.max(0, nc + Math.floor(rand() * 3) - 1) }, () => pick(cells)));
    const header = Array.from({ length: nc }, (_, j) => pick(["a", "b", " c ", `k${j}`]));
    const eol = pick(["\n", "\r\n"]);
    const plain = [header, ...rows].map((r) => r.join(delim)).join(eol) + eol;
    const quoted = [header, ...rows].map((r) => r.map((c) => `"${c}"`).join(delim)).join(eol) + eol;
    const ext = delim === "," ? "csv" : "tsv";
    const a = readDelimited(plain, ext);
    const b = readDelimited(quoted, ext);
    // The quoted path keeps whitespace-only cells as they are, otherwise behaviour is the same; compare the types and values after conversion to text.
    const norm = (t) => JSON.stringify(t, (k, v) => (typeof v === "number" && !Number.isFinite(v) ? String(v) : v));
    assert.equal(norm(a.columns.map((c) => c.type)), norm(b.columns.map((c) => c.type)));
    assert.equal(norm(a.columns.map((c) => c.values)), norm(b.columns.map((c) => c.values)));
    assert.equal(a.nrow, b.nrow);
  }
});

test("大规模连接：命中数、未匹配、重复与分类列与解析值一致", () => {
  const n = 60000;
  const tree = parseNewick(generate("random", n, 3));
  const lines = ["node\tgroup"];
  let internalLabelled = 0;
  for (let v = 0; v < tree.N; v++) {
    const label = labelOf(tree, v) || `I${v}`;
    if (v >= tree.n && label.startsWith("I")) internalLabelled++;
    lines.push(`${label}\t${v % 3 === 0 ? "A" : "B"}`);
  }
  lines.push("ghost1\tA", "ghost2\tB");
  const table = tableFromText(lines.join("\n") + "\n", "m.tsv");
  const key = guessKey(tree, table);
  assert.deepEqual(key, { treeBy: "label", dataBy: "node" });
  const { meta, report } = buildMeta(tree, table, key);
  assert.equal(report.rate.matched, n);
  assert.equal(report.rate.total, n);
  assert.deepEqual(report.unmatched, { count: 2 + internalLabelled, examples: report.unmatched.examples });
  assert.equal(report.treeDuplicates, 0);
  const group = meta.columns.get("group");
  for (const v of [0, 17, n - 1]) assert.equal(group.str[v], v % 3 === 0 ? "A" : "B");
});
