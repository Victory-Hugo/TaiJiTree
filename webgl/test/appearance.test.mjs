import { test } from "node:test";
import assert from "node:assert/strict";
import { automaticColors, createAppearance, deriveAccent, readAccent, readAppearance, resolveAppearance } from "../src/appearance.js";
import { makeLayer, updateLayer, LAYER_GROUPS, ADDABLE_TYPES } from "../src/layers.js";

test("appearance resolves system and follows only system changes; storage failures and cleanup", () => {
  let changed, removed, actual, attr;
  const media = { matches: true, addEventListener(_, fn) { changed = fn; }, removeEventListener(_, fn) { removed = fn; } };
  const storage = { getItem() { throw Error(); }, setItem() { throw Error(); } };
  const state = createAppearance({ storage, media, target: { setAttribute(_, v) { attr = v; } }, onChange(v) { actual = v; } });
  assert.equal(state.mode, "system"); assert.equal(actual, "dark"); assert.equal(attr, "dark");
  media.matches = false; changed(); assert.equal(actual, "light");
  state.setMode("dark"); changed(); assert.equal(actual, "dark");
  state.setMode("system"); assert.equal(actual, "light");
  state.destroy(); assert.equal(removed, changed);
  assert.equal(readAppearance({ getItem: () => "invalid" }), "system");
  assert.equal(resolveAppearance("light", true), "light");
});
test("automatic foreground follows final background, preserving explicit same-as-default colors", () => {
  assert.equal(automaticColors("dark").bgcolor, "#24262B");
  assert.equal(automaticColors("dark", { bgcolor: "#FFFFFF" }).fgcolor, "#000000");
  assert.equal(automaticColors("light", { bgcolor: "#111111" }).fgcolor, "#F2F3F5");
  assert.equal(automaticColors("dark", { fgcolor: "#000000" }).fgcolor, "#000000");
  const automatic = makeLayer("node_labels");
  const explicit = makeLayer("node_labels", { color: "black" });
  assert.equal(automatic.params.autoColor, true); assert.equal(explicit.params.autoColor, false);
  const restored = makeLayer(automatic.type, JSON.parse(JSON.stringify(automatic.params)));
  assert.deepEqual(restored.params, automatic.params);
});
test("layer menu groups are unique and independent from stack ordering", () => {
  assert.deepEqual(ADDABLE_TYPES, LAYER_GROUPS.flatMap(g => g.types));
  assert.equal(new Set(ADDABLE_TYPES).size, ADDABLE_TYPES.length);
  const stack = [makeLayer("node_labels"), makeLayer("tip_labels")];
  assert.deepEqual(updateLayer(stack, stack[0].id, { vjust: 0.9 }).map(l => l.id), stack.map(l => l.id));
});
test("accent color derives per theme, validates input and restores the default", () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const style = new Map();
  const target = { setAttribute() {}, style: { setProperty: (k, v) => style.set(k, v), removeProperty: k => style.delete(k) } };
  const state = createAppearance({ storage, media: { matches: false, addEventListener() {} }, target });
  assert.equal(state.accent, null); assert.equal(style.size, 0);
  state.setAccent("#1A9B5B");
  assert.equal(state.accent, "#1a9b5b"); assert.equal(style.get("--accent"), "#1a9b5b"); assert.equal(store.get("taijitree.accent"), "#1a9b5b");
  assert.match(style.get("--accent-soft"), /,0\.12\)$/);
  state.setMode("dark");
  assert.notEqual(style.get("--accent"), "#1a9b5b"); assert.match(style.get("--accent-soft"), /,0\.17\)$/);
  state.setAccent("red"); assert.equal(state.accent, null); assert.equal(style.size, 0); assert.equal(store.has("taijitree.accent"), false);
  assert.equal(readAccent({ getItem: () => "#12" }), null);
  assert.equal(readAccent({ getItem() { throw Error(); } }), null);
  assert.equal(deriveAccent("#ffffff", "light")["--on-accent"], "#171d28");
  assert.equal(deriveAccent("#000000", "light")["--on-accent"], "#ffffff");
});
