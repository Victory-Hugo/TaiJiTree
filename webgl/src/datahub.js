import { displayLabels, uniqueEditedFiles } from "./datatable.js";

// The datasets of a figure: every imported table once, with a stable id, its name and origin. Panels refer to a dataset
// by id and keep their own column choices (a tree panel its join key, a map panel its site columns, a link its two
// identifier columns), so one table can feed several panels in different ways.
export const DATASET_FIELDS = ["name", "title", "file", "format", "path", "builtin", "example", "expr", "sheet", "edited", "table"];

const pick = (ds) => Object.fromEntries(DATASET_FIELDS.filter((k) => ds[k] !== undefined).map((k) => [k, ds[k]]));

export class DataHub {
  constructor() {
    this.datasets = new Map();
  }

  has(id) {
    return this.datasets.has(id);
  }
  get(id) {
    return this.datasets.get(id) ?? null;
  }

  // New datasets are t1, t2, ... (the ids tree panels give their own tables); a given id gets a suffix when taken.
  freeId(base = null) {
    if (base != null && !this.datasets.has(base)) return base;
    for (let k = 1; ; k++) {
      const id = base == null ? `t${k}` : `${base}_${k + 1}`;
      if (!this.datasets.has(id)) return id;
    }
  }

  // Adds a dataset and returns its id: `id` when it is free, else a new one.
  add(fields, id = null) {
    const key = this.freeId(id);
    this.datasets.set(key, { id: key, ...pick(fields) });
    return key;
  }

  // Shown name (a given title, else the file name without its extension; repeated names get a number), size and origin.
  list() {
    const all = [...this.datasets.values()];
    const labels = displayLabels(all.map((d) => d.title ?? d.name ?? d.id), all.map((d) => !!d.title));
    return all.map((d, i) => ({ id: d.id, name: d.name ?? d.id, title: d.title ?? null, fileName: d.file ?? d.name ?? d.id, format: d.format ?? null, example: d.example ?? null, builtin: d.builtin ?? null, path: d.path ?? null, table: d.table, label: labels[i] }));
  }
  label(id) {
    return this.list().find((d) => d.id === id)?.label ?? id;
  }
  editedFiles() {
    return uniqueEditedFiles(this.list());
  }

  rename(id, title) {
    const d = this.datasets.get(id);
    if (!d) return false;
    const v = String(title ?? "").trim();
    if (v) d.title = v;
    else delete d.title;
    return true;
  }
  setTable(id, table) {
    const d = this.datasets.get(id);
    if (!d) return false;
    d.table = table;
    d.edited = !!table.edited;
    d.sheet = table.sheet ?? d.sheet ?? null;
    return true;
  }
  setPath(id, path) {
    const d = this.datasets.get(id);
    if (!d) return false;
    d.path = path || null;
    return true;
  }
  remove(id) {
    return this.datasets.delete(id);
  }
  clear() {
    this.datasets.clear();
  }

  // Saved form: the datasets with their tables, in order.
  state() {
    return [...this.datasets.values()].map((d) => ({ id: d.id, ...pick(d) }));
  }
}

// Id of the table of a tree panel's engine that holds dataset `id`, or null.
export function localId(app, id) {
  for (const ds of app.extraData.values()) if (ds.hub === id) return ds.id;
  return null;
}

function sameSource(d, ds) {
  if (d.edited || ds.edited || d.table.edited || ds.table.edited) return false;
  if ((d.sheet ?? null) !== (ds.sheet ?? null) || (d.path ?? null) !== (ds.path ?? null)) return false;
  if (d.builtin || ds.builtin) {
    if (d.builtin !== ds.builtin || (d.example ?? null) !== (ds.example ?? null)) return false;
  } else if (!ds.expr || d.expr !== ds.expr) return false;
  const a = d.table, b = ds.table;
  const equal = (x, y) => x === y || (x != null && x.length === y?.length && x.every((v, i) => Object.is(v, y[i])));
  return a === b || (a.nrow === b.nrow && a.columns.length === b.columns.length && a.columns.every((c, i) => {
    const other = b.columns[i];
    return c.name === other.name && c.type === other.type && equal(c.levels, other.levels) && equal(c.values, other.values);
  }));
}

// Keeps a tree panel's tables and the figure's datasets in step. Tables the engine got on its own (a restored project,
// an R plot, an example) become datasets (the same unedited table already there is shared); datasets the engine has
// not got become its tables, under the dataset id when that is free. The engine keeps its own join key per table.
// Returns the datasets the engine no longer has: `dropped` example tables that left with their example tree, `removed`
// tables it removed (a removal from the figure).
export function syncTables(hub, app) {
  for (const ds of app.extraData.values()) {
    if (ds.hub != null && hub.has(ds.hub)) continue;
    const same = [...hub.datasets.values()].find((d) => sameSource(d, ds));
    ds.hub = same ? same.id : hub.add(ds, ds.id);
  }
  const present = new Set([...app.extraData.values()].map((ds) => ds.hub));
  const dropped = [];
  const removed = [];
  app.hubSkip ??= new Set();
  for (const d of hub.datasets.values()) {
    if (present.has(d.id) || app.hubSkip.has(d.id)) continue;
    if (app.hubHeld?.has(d.id)) {
      (d.example ? dropped : removed).push(d.id);
      app.hubSkip.add(d.id);
      continue;
    }
    let local = d.id;
    for (let k = 2; app.extraData.has(local); k++) local = `${d.id}_${k}`;
    app.addTable({ ...pick(d), hub: d.id }, local);
    present.add(d.id);
  }
  app.hubHeld = present;
  return { dropped, removed };
}
