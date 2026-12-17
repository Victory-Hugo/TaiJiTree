import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, idOf } from "../src/model.js";
import { buildMeta, tableFromText } from "../src/meta.js";
import { computeMappings } from "../src/mapping.js";
import { treeLayer } from "../src/layers.js";
import { readScript } from "../src/rimport.js";

const newick = "((a:1,b:1):1,(c:1,d:1):1);";
const tree = parseNewick(newick);
const ids = [7, 6, 5, 4, 3, 2, 1];

function joined(group) {
  const rows = ids.map((i) => [i, group(i), i, i, i, i, i, i, i, i, 10 + i, i].join(","));
  const table = tableFromText(["node,group,color,fill,value,type,id,x,y,label,x.extra,.is_collapsed", ...rows].join("\n"));
  const { meta } = buildMeta(tree, table, { treeBy: "node", dataBy: "node" });
  return { tree, meta, layers: [treeLayer()], branchSpec: { field: "group", palette: ["#FF0000", "#0000FF"] } };
}

test("annotation fields stay indexed by tree node, including group and occupied suffixes", () => {
  const app = joined((i) => i % 2 ? "A" : "B");
  const rgba = computeMappings(app).colors.branch;
  for (let v = 0; v < tree.N; v++) {
    const i = idOf(tree, v);
    for (const name of ["color", "fill", "value", "type", "id", "x.extra2", "y.extra2", "label.extra2", ".is_collapsed.extra2"]) {
      assert.equal(app.meta.columns.get(name).num[v], i);
    }
    assert.equal(app.meta.columns.get("x.extra").num[v], 10 + i);
    assert.deepEqual(Array.from(rgba.slice(4 * v, 4 * v + 4)), i % 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]);
  }
});

test("numeric group gradients retain both branch endpoints", () => {
  const { gradient } = computeMappings(joined((i) => i));
  const unit = (v) => Math.fround((idOf(tree, v) - 1) / 6);
  for (let v = 0; v < tree.N; v++) {
    const p = tree.parent[v];
    assert.equal(gradient.values[2 * v], unit(p < 0 ? v : p));
    assert.equal(gradient.values[2 * v + 1], unit(v));
  }
});

test("R imports resolve the same available suffix as table joins", () => {
  const result = readScript(`d <- data.frame(label = c("a","b","c","d"), x = c(1,2,3,4), x.extra = c(3,4,5,6))
taijitree(tree) |> add_extra_data(d, by = "label") |> add_fan_tree(color = x.extra2, show_all_tip = TRUE)`,
    { tree, source: { kind: "newick", name: "tree.nwk", newick }, metaColumns: [], datasets: [] });
  assert.equal(result.config.branch.colorBy.field, "x.extra2");
});
