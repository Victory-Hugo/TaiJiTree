import test from "node:test";
import assert from "node:assert/strict";
import { paletteKey, scaleKey, legendOf, DEFAULT_DISCRETE, DEFAULT_CONTINUOUS } from "../src/colormap.js";
import { fillSpecKey } from "../src/wedgefill.js";
import { dedupeLegends, arrangeLegends } from "../src/legend.js";

const cat = (levels) => ({ kind: "str", levels: null, str: levels });

test("unset palette and NA colour share the scale of their defaults", () => {
  assert.equal(paletteKey(null, false), paletteKey("friendly", false));
  assert.equal(paletteKey(null, false), paletteKey(DEFAULT_DISCRETE, false));
  assert.equal(paletteKey(null, true), paletteKey(DEFAULT_CONTINUOUS, true));
  assert.notEqual(paletteKey(null, true), paletteKey("friendly", true));
  assert.equal(paletteKey({ b: "#00ff00", a: "#FF0000" }, false), paletteKey({ a: "#ff0000", b: "#00FF00" }, false));
  const base = { data: "t1", field: "Linguistic affiliation" };
  assert.equal(scaleKey({ ...base, palette: null, naColor: null }), scaleKey({ ...base, palette: "friendly", naColor: "#7f7f7f" }));
  assert.notEqual(scaleKey(base), scaleKey({ ...base, palette: "viridis" }));
  assert.notEqual(scaleKey(base), scaleKey({ ...base, naColor: "#000000" }));
  assert.notEqual(scaleKey(base), scaleKey({ ...base, data: "t2" }));
  assert.notEqual(scaleKey(base), scaleKey({ ...base, field: "other" }));
});

test("collapsed clades mapped with equivalent specs share one fill scale", () => {
  const spec = { data: "t1", field: "g", from: "tips", palette: null, naColor: null };
  assert.equal(fillSpecKey(spec), fillSpecKey({ ...spec, palette: "friendly", naColor: "#7F7F7F" }));
  // the summary is irrelevant to categorical composition, and defaults to the mean
  assert.equal(fillSpecKey(spec), fillSpecKey({ ...spec, summary: "max" }));
  assert.equal(fillSpecKey(spec, true), fillSpecKey({ ...spec, summary: "mean" }, true));
  assert.notEqual(fillSpecKey(spec, true), fillSpecKey({ ...spec, summary: "max" }, true));
  assert.notEqual(fillSpecKey(spec), fillSpecKey({ ...spec, from: "node" }));
  assert.notEqual(fillSpecKey(spec), fillSpecKey({ ...spec, palette: { A: "#000000" } }));
});

test("identical legends are shown once; different data, colours or fields stay apart", () => {
  const col = cat(["A", "B", "C"]);
  const stats = { seen: new Set(["A", "B", "C"]) };
  const a = { ...legendOf(col, { field: "g", data: "t1" }, stats), keys: ["branch"] };
  const b = { ...legendOf(col, { field: "g", data: "t1", palette: "friendly" }, stats), keys: ["L1"] };
  const w = { ...legendOf(col, { field: "g", data: "t1" }, stats), keys: [], wedge: true };
  const recolored = { ...legendOf(col, { field: "g", data: "t1", palette: { A: "#000000" } }, stats), keys: ["L2"] };
  const subset = { ...legendOf(col, { field: "g", data: "t1" }, { seen: new Set(["A", "B"]) }), keys: ["L3"] };
  const otherData = { ...legendOf(col, { field: "g", data: "t2" }, stats), keys: ["L4"] };
  const otherField = { ...legendOf(col, { field: "h", data: "t1" }, stats), keys: ["L5"] };
  const out = dedupeLegends([a, b, w, recolored, subset, otherData, otherField]);
  assert.equal(out.length, 5);
  assert.deepEqual(out[0].keys, ["branch", "L1"]);
  assert.deepEqual(out.slice(1).map((l) => l.keys), [["L2"], ["L3"], ["L4"], ["L5"]]);
  // order and visibility settings still apply after merging
  const arranged = arrangeLegends(out, { order: ["h"], hidden: ["g"] });
  assert.equal(arranged[0].field, "h");
  assert.ok(arranged.slice(1).every((l) => l.hidden));
});

test("continuous legends merge only with the same range and ramp", () => {
  const col = { kind: "num" };
  const a = legendOf(col, { field: "x" }, { lo: 0, hi: 1 });
  assert.equal(dedupeLegends([a, legendOf(col, { field: "x", palette: DEFAULT_CONTINUOUS }, { lo: 0, hi: 1 })]).length, 1);
  assert.equal(dedupeLegends([a, legendOf(col, { field: "x" }, { lo: 0, hi: 2 })]).length, 2);
  assert.equal(dedupeLegends([a, legendOf(col, { field: "x", palette: "viridis" }, { lo: 0, hi: 1 })]).length, 2);
});
