import { test } from "node:test";
import assert from "node:assert/strict";
import { treeFromPreorder, idOf } from "../src/model.js";

globalThis.window ??= globalThis;
const { decodePayload, branchColor } = await import("../src/widget.js");

const b64 = (typed) => Buffer.from(typed.buffer).toString("base64");

// After edits node numbers are no longer 1..N: here 5 nodes with numbers up to 10.
const edited = () => {
  const ids = Int32Array.from([7, 1, 9, 3, 10]);
  return {
    parent: b64(Int32Array.from([-1, 0, 0, 2, 2])),
    branch: b64(Float32Array.from([0, 1, 1, 1, 1])),
    id: b64(ids),
    id_max: 12,
    label: ["", "A", "", "B", "C"],
    ids,
  };
};

test("mapped branch colours reach nodes whose number is above the node count", () => {
  const p = edited();
  const rgba = new Uint8Array(p.ids.length * 4);
  p.ids.forEach((id, o) => rgba.set([id, 0, 0, 255], o * 4));
  p.color_rgba = Buffer.from(rgba).toString("base64");
  const tree = treeFromPreorder(decodePayload(p));
  const out = branchColor(tree, p).rgba;
  for (let v = 0; v < tree.N; v++) assert.deepEqual(Array.from(out.subarray(v * 4, v * 4 + 4)), [idOf(tree, v), 0, 0, 255]);
});

test("remove_clade(node =) from the code panel: a second run keeps its steps and replays the new ones", async () => {
  const { App } = await import("../src/app.js");
  const { applyTopology } = await import("../src/config.js");
  const { parseNewick, labelOf } = await import("../src/model.js");
  const tree = parseNewick("((a:1,b:1):1,((c:1,d:1):1,e:1):1);");
  const log = [];
  const app = Object.create(App.prototype);
  Object.assign(app, {
    tree,
    source: { kind: "widget", reroots: [] },
    applyRemoval(drop, entry, opts) {
      if (opts.keepCollapse === false) entry = { ...entry, keepCollapse: false };
      this.source = { ...this.source, reroots: [...this.source.reroots, entry] };
      return { ok: true };
    },
    rerootAt(v, step) {
      log.push(idOf(this.tree, v));
      this.source = { ...this.source, reroots: [...this.source.reroots, { ref: idOf(this.tree, v), branch: !!step.branch, position: step.position }] };
    },
    resetRoot() { log.push("reset"); },
    setRotations() {},
  });
  const clade = idOf(tree, tree.parent[Array.from({ length: tree.n }, (_, v) => labelOf(tree, v)).indexOf("c")]);
  const removal = { remove: "clade", refs: [clade] };
  applyTopology(app, { source: { kind: "widget", reroots: [removal] } });
  assert.deepEqual(app.source.reroots, [removal]);
  applyTopology(app, { source: { kind: "widget", reroots: [removal, { ref: 1, branch: false, position: 0.5 }] } });
  assert.deepEqual(log, [1]);
});
