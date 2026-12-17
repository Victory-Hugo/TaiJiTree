import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXAMPLES, EXAMPLE_TREE_FILE, exampleOf } from "../src/examples.js";
import { exampleText, exampleTree } from "../src/demo.js";
import { tableFromText } from "../src/meta.js";

const extdata = join(dirname(fileURLToPath(import.meta.url)), "../../inst/extdata");

test("example data shipped with the R package is exactly what Studio generates", () => {
  assert.equal(readFileSync(join(extdata, EXAMPLE_TREE_FILE), "utf8"), exampleTree() + "\n");
  for (const e of EXAMPLES) assert.equal(readFileSync(join(extdata, e.file), "utf8"), exampleText(e.key), e.file);
});

test("examples have English titles, a role and documented columns that exist in the data", () => {
  assert.equal(EXAMPLES.length, 8);
  assert.equal(new Set(EXAMPLES.map(e => e.key)).size, EXAMPLES.length);
  assert.ok(EXAMPLES.every(e => e.title && !/[\u4e00-\u9fff]/.test(e.title)));
  for (const e of EXAMPLES) {
    assert.ok(["tree", "layer"].includes(e.role));
    const t = tableFromText(exampleText(e.key), e.file);
    assert.deepEqual(t.columns.map((c) => c.name), e.columns, e.key);
    assert.ok(t.nrow > 0);
    assert.equal(exampleOf(e.key), e);
  }
});
