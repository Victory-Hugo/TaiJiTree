import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick } from "../src/model.js";
import { resolveLayers, SUBSET_TYPES } from "../src/config.js";
import { makeLayer, treeLayer } from "../src/layers.js";
import { pointGroup } from "../src/styles.js";

const tree = parseNewick("((A:1,B:1):1,(C:1,D:1):1);");
const lay = { hidden: new Uint8Array(tree.N) };
const scene = { coords: { x: new Float32Array(tree.N).map((_, i) => i), y: new Float32Array(tree.N) } };

test("点图层有 nodes 时只画这些节点，没有时画同类全部节点", () => {
  const all = pointGroup(scene, tree, lay, { colorRgba: [0, 0, 0, 255], shape: 16 }, false, null);
  assert.equal(all.count, tree.n);
  const some = pointGroup(scene, tree, lay, { colorRgba: [0, 0, 0, 255], shape: 16 }, false, [0, 2]);
  assert.equal(some.count, 2);
  assert.deepEqual(Array.from(some.pos.filter((_, i) => i % 2 === 0)), [0, 2]);
});

test("保存的节点子集按 tip 对解析，找不到的节点被丢弃", () => {
  for (const type of SUBSET_TYPES) {
    const out = resolveLayers(tree, { kind: "file" }, { layers: [treeLayer(), { type, params: { nodes: [["A", "A"], ["C", "C"], ["Z", "Z"]] } }] });
    assert.deepEqual(out.find((l) => l.type === type).params.nodes, [0, 2]);
    const plain = resolveLayers(tree, { kind: "file" }, { layers: [treeLayer(), makeLayer(type, {})] });
    assert.equal(plain.find((l) => l.type === type).params.nodes, undefined);
  }
});
