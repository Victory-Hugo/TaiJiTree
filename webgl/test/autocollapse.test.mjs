import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseNewick, autoCollapseNodes, idOf } from "../src/model.js";

const data = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
const file = join(data, "autocollapse.json");

test("自动折叠选中的 Clade 与 R 的 select_auto_collapse_nodes() 一致", { skip: !existsSync(file) }, () => {
  const tree = parseNewick(readFileSync(join(data, "ref-random.nwk"), "utf8"));
  for (const ref of JSON.parse(readFileSync(file, "utf8"))) {
    const mine = autoCollapseNodes(tree, ref.min[0], ref.max[0]).map((v) => idOf(tree, v));
    assert.deepEqual(mine, [].concat(ref.nodes), `范围 ${ref.min[0]}-${ref.max[0]}`);
    assert.ok(mine.length > 0 || ref.nodes.length === 0);
  }
});
