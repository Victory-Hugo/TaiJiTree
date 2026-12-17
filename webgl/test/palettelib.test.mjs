import test from "node:test";
import assert from "node:assert/strict";
import { createPaletteLibrary, samePalette, PALETTE_LIBRARY_KEY } from "../src/palettelib.js";
import { discreteColors, hexRgba } from "../src/colormap.js";

const memory = (init = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m };
};

test("saved palettes persist in storage and come back after a reload", () => {
  const store = memory();
  const lib = createPaletteLibrary(store);
  const d = lib.add({ name: " My Palette 1 ", kind: "discrete", palette: { Sinitic: "#F5C710", "Tai-Kadai": "#E69F00" }, naColor: "#7F7F7F" });
  const c = lib.add({ name: "Ramp", kind: "continuous", palette: ["#000000", "#FFFFFF"] });
  assert.equal(d.name, "My Palette 1");
  const again = createPaletteLibrary(store);
  assert.deepEqual(again.list().map((e) => [e.name, e.kind]), [["My Palette 1", "discrete"], ["Ramp", "continuous"]]);
  assert.deepEqual(again.list("continuous").map((e) => e.id), [c.id]);
  assert.deepEqual(again.get(d.id).palette, { Sinitic: "#F5C710", "Tai-Kadai": "#E69F00" });
});

test("rename, edit, copy and delete change the library only", () => {
  const lib = createPaletteLibrary(memory());
  let changes = 0;
  lib.onChange(() => changes++);
  const e = lib.add({ name: "P", kind: "discrete", palette: { A: "#111111", B: "#222222" } });
  const applied = lib.patchOf(e.id).palette;
  lib.update(e.id, { name: "Renamed" });
  lib.update(e.id, { name: "   " });
  assert.equal(lib.get(e.id).name, "Renamed");
  lib.update(e.id, { palette: { A: "#FF0000", B: "#222222" } });
  assert.equal(lib.get(e.id).palette.A, "#FF0000");
  // the mapping's copy is not touched by edits of the library
  assert.deepEqual(applied, { A: "#111111", B: "#222222" });
  const dup = lib.copy(e.id, "Renamed copy");
  assert.notEqual(dup.id, e.id);
  assert.equal(dup.name, "Renamed copy");
  dup.palette.A = "#000000";
  assert.equal(lib.get(e.id).palette.A, "#FF0000");
  assert.equal(lib.copy(e.id, "Renamed copy").name, "Renamed copy 2");
  lib.remove(e.id);
  assert.equal(lib.get(e.id), null);
  assert.deepEqual(applied, { A: "#111111", B: "#222222" });
  assert.equal(lib.list().length, 2);
  assert.equal(changes, 7);
  assert.equal(lib.rev, 7);
});

test("a categorical palette colours levels by name, whatever their order", () => {
  const lib = createPaletteLibrary(memory());
  const e = lib.add({ name: "P", kind: "discrete", palette: { Sinitic: "#F5C710", "Tai-Kadai": "#E69F00", Other: "#009E73" } });
  const { palette } = lib.patchOf(e.id);
  const a = discreteColors(palette, 3, ["Other", "Sinitic", "Tai-Kadai"]);
  const b = discreteColors(palette, 3, ["Tai-Kadai", "Other", "Sinitic"]);
  assert.deepEqual(a, [hexRgba("#009E73"), hexRgba("#F5C710"), hexRgba("#E69F00")]);
  assert.deepEqual(b, [hexRgba("#E69F00"), hexRgba("#009E73"), hexRgba("#F5C710")]);
  // a level the palette does not name keeps the default colour of its position
  assert.deepEqual(discreteColors(palette, 2, ["Sinitic", "New"])[1], discreteColors(null, 2)[1]);
});

test("broken or foreign storage contents are ignored", () => {
  assert.deepEqual(createPaletteLibrary(memory({ [PALETTE_LIBRARY_KEY]: "{oops" })).list(), []);
  const bad = JSON.stringify([{ id: "x", name: "n", kind: "continuous", palette: ["#000000"] }, { id: "y", name: "m", kind: "discrete", palette: ["#000000"] }, { id: "z", name: "ok", kind: "discrete", palette: { A: "#000000" } }]);
  assert.deepEqual(createPaletteLibrary(memory({ [PALETTE_LIBRARY_KEY]: bad })).list().map((e) => e.id), ["z"]);
  const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  const lib = createPaletteLibrary(throwing);
  assert.equal(lib.add({ name: "x", kind: "continuous", palette: ["#000000", "#FFFFFF"] }).name, "x");
  assert.equal(createPaletteLibrary(null).list().length, 0);
});

test("samePalette compares colours by level, ignoring case and order", () => {
  assert.ok(samePalette({ A: "#ff0000", B: "#00FF00" }, { B: "#00ff00", A: "#FF0000" }));
  assert.ok(!samePalette({ A: "#ff0000" }, { A: "#ff0000", B: "#00FF00" }));
  assert.ok(samePalette(["#000000", "#ffffff"], ["#000000", "#FFFFFF"]));
  assert.ok(!samePalette(["#000000", "#ffffff"], { 0: "#000000", 1: "#ffffff" }));
});
