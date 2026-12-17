import { isLevelPalette } from "./colormap.js";

// The user's own palettes, kept in the browser: [{ id, name, kind: "discrete" | "continuous", palette, naColor }]. A categorical
// palette is a level palette ({ level: "#RRGGBB" }), a gradient an array of stops; both are the palettes mappings already take.
// Applying one copies it into the mapping, so later changes to the library never touch a figure.
export const PALETTE_LIBRARY_KEY = "taijitree.palettes";

// Same colours for the same levels (or stops), whatever the order the levels were written in.
export function samePalette(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((c, i) => c.toUpperCase() === b[i].toUpperCase());
  if (!isLevelPalette(a) || !isLevelPalette(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k].toUpperCase() === b[k].toUpperCase());
}

const copyPalette = (p) => (Array.isArray(p) ? [...p] : { ...p });

function valid(e) {
  if (!e || typeof e.id !== "string" || typeof e.name !== "string") return false;
  if (e.kind === "continuous") return Array.isArray(e.palette) && e.palette.length >= 2 && e.palette.every((c) => typeof c === "string");
  return e.kind === "discrete" && isLevelPalette(e.palette) && Object.values(e.palette).every((c) => typeof c === "string");
}

export function createPaletteLibrary(storage) {
  let list = [];
  let rev = 0;
  const listeners = new Set();
  try {
    const parsed = JSON.parse(storage?.getItem(PALETTE_LIBRARY_KEY) ?? "[]");
    if (Array.isArray(parsed)) list = parsed.filter(valid);
  } catch {}

  const save = () => {
    rev++;
    try {
      storage?.setItem(PALETTE_LIBRARY_KEY, JSON.stringify(list));
    } catch {}
    for (const f of listeners) f();
  };
  const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const at = (id) => list.findIndex((e) => e.id === id);

  return {
    get rev() {
      return rev;
    },
    list: (kind) => list.filter((e) => !kind || e.kind === kind),
    get: (id) => list.find((e) => e.id === id) ?? null,
    // A name not yet taken: `base`, else `base 2`, `base 3`, ...
    freeName(base) {
      const taken = new Set(list.map((e) => e.name));
      if (!taken.has(base)) return base;
      let k = 2;
      while (taken.has(`${base} ${k}`)) k++;
      return `${base} ${k}`;
    },
    add({ name, kind, palette, naColor = null }) {
      const e = { id: newId(), name: name.trim() || this.freeName("Palette"), kind, palette: copyPalette(palette), naColor: naColor ?? null };
      list = [...list, e];
      save();
      return e;
    },
    update(id, patch) {
      const i = at(id);
      if (i < 0) return;
      const e = { ...list[i], ...patch };
      if (patch.name != null) e.name = patch.name.trim() || list[i].name;
      if (patch.palette) e.palette = copyPalette(patch.palette);
      list = list.map((x, k) => (k === i ? e : x));
      save();
    },
    copy(id, name) {
      const e = this.get(id);
      if (!e) return null;
      const dup = { ...e, id: newId(), name: this.freeName(name ?? e.name), palette: copyPalette(e.palette) };
      list = [...list.slice(0, at(id) + 1), dup, ...list.slice(at(id) + 1)];
      save();
      return dup;
    },
    remove(id) {
      list = list.filter((e) => e.id !== id);
      save();
    },
    // The mapping patch that applies a saved palette: a copy of its colours, by level name for categorical palettes.
    patchOf(id) {
      const e = this.get(id);
      return e ? { palette: copyPalette(e.palette), ...(e.naColor ? { naColor: e.naColor } : {}) } : null;
    },
    onChange(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}
