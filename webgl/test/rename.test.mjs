import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, labelOf } from "../src/model.js";
import { guessRenameColumns, renameTips } from "../src/rename.js";

const here = dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(join(here, "fixtures", "rename.json"), "utf8"));

const tableOf = (columns) => ({ columns, nrow: columns[0]?.values.length ?? 0 });
const shown = (tree, names) => Array.from({ length: tree.n }, (_, t) => names?.[t] ?? labelOf(tree, t));

for (const c of cases) {
  test(`映射结果与 R 一致：${c.name}`, () => {
    const tree = parseNewick(c.newick);
    const { names, report } = renameTips(tree, tableOf(c.columns), { id: c.id, name: c.nameColumn });
    if (c.error) {
      assert.equal(report.error, "duplicate");
      assert.equal(names, null);
    } else {
      assert.deepEqual(shown(tree, names), c.expected);
    }
  });
}

test("报告：改名、空白、未匹配的 tip 与无对应的行", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const table = tableOf([
    { name: "id", type: "chr", values: ["a", "b", "c", "zz"] },
    { name: "name", type: "chr", values: ["A", null, " ", "Z"] },
  ]);
  const { names, report } = renameTips(tree, table, { id: "id", name: "name" });
  assert.deepEqual(names, ["A", null, null, null]);
  assert.equal(report.renamed, 1);
  assert.equal(report.blank, 2);
  assert.equal(report.unmatchedTips, 1);
  assert.equal(report.unmatchedRows, 1);
});

test("不存在的列报错，无任何有效映射时不改名", () => {
  const tree = parseNewick("(a:1,b:1);");
  const table = tableOf([{ name: "id", type: "chr", values: ["x"] }, { name: "name", type: "chr", values: ["X"] }]);
  assert.equal(renameTips(tree, table, { id: "id", name: "missing" }).report.error, "column");
  assert.equal(renameTips(tree, table, { id: "id", name: "name" }).names, null);
});

test("不改动树：原始标签保持不变", () => {
  const tree = parseNewick("((a:1,b:1):1,c:1);");
  const before = Array.from({ length: tree.N }, (_, v) => labelOf(tree, v));
  renameTips(tree, tableOf([{ name: "id", type: "chr", values: ["a"] }, { name: "name", type: "chr", values: ["Z"] }]), { id: "id", name: "name" });
  assert.deepEqual(Array.from({ length: tree.N }, (_, v) => labelOf(tree, v)), before);
});

test("默认列：命中 tip 最多的列作 ID，另一列作新名称", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const table = tableOf([
    { name: "display", type: "chr", values: ["A", "B", "C"] },
    { name: "tip", type: "chr", values: ["a", "b", "c"] },
  ]);
  assert.deepEqual(guessRenameColumns(tree, table), { id: "tip", name: "display" });
  assert.equal(guessRenameColumns(tree, tableOf([{ name: "x", type: "chr", values: ["q"] }, { name: "y", type: "chr", values: ["r"] }])), null);
});

test("十万级 tips 的映射在 1 秒内完成", () => {
  const n = 100000;
  const tips = Array.from({ length: n }, (_, i) => `t${i}`);
  const tree = parseNewick(`(${tips.map((x) => `${x}:1`).join(",")});`);
  const table = tableOf([
    { name: "id", type: "chr", values: tips },
    { name: "name", type: "chr", values: tips.map((x) => `New ${x}`) },
  ]);
  const t0 = performance.now();
  const { names } = renameTips(tree, table, { id: "id", name: "name" });
  const ms = performance.now() - t0;
  assert.equal(names[n - 1], `New t${n - 1}`);
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});
