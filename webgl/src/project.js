import { idMaxOf, idOf, labelOf } from "./model.js";
import { fromPreorder } from "./treeimport.js";
import { getConfig, applyConfig, resolveLayers, SUBSET_TYPES } from "./config.js";
import { LAYER_TYPES, TREE_TYPE } from "./layers.js";
import { checkRPlot, initWidgetApp, resetFigure, rplotOptions } from "./rplot.js";
import { FIGURE_BASE_VERSION, FIGURE_VERSION, checkFigure, migrateFigure, normalizeLinkStyle } from "./figure.js";
import { GEO_TYPES, MAP_MODES, migrateMapState } from "./map.js";

export const PROJECT_FORMAT = "taijitree-studio-project";
export const PROJECT_VERSION = 2;
export const PROJECT_EXTENSION = ".taijitree.gz";
export const MAX_PROJECT_BYTES = 512 * 1024 * 1024;

export class ProjectError extends Error {
  constructor(code, detail = {}) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}

const fail = (code, detail) => {
  throw new ProjectError(code, detail);
};

// ---- JSON with exact numbers ----
// Plain JSON loses NaN, ±Infinity, -0, typed arrays, dates, maps and sets; they are written as tagged objects, and
// an object that happens to have a key starting with "$" is wrapped, so every value reads back as it was written.

const TYPED = { Float64Array: "f64", Float32Array: "f32", Int32Array: "i32", Uint32Array: "u32", Int16Array: "i16", Uint16Array: "u16", Int8Array: "i8", Uint8Array: "u8", Uint8ClampedArray: "u8c" };
const TYPED_CLASS = { f64: Float64Array, f32: Float32Array, i32: Int32Array, u32: Uint32Array, i16: Int16Array, u16: Uint16Array, i8: Int8Array, u8: Uint8Array, u8c: Uint8ClampedArray };

function toBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

function fromBase64(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function replacer(key, value) {
  const raw = this[key];
  if (typeof raw === "number") {
    if (Number.isNaN(raw)) return { $n: "NaN" };
    if (raw === Infinity) return { $n: "Infinity" };
    if (raw === -Infinity) return { $n: "-Infinity" };
    if (Object.is(raw, -0)) return { $n: "-0" };
    return raw;
  }
  if (typeof raw === "bigint") return { $big: raw.toString() };
  if (raw instanceof Date) return { $d: Number.isNaN(raw.getTime()) ? "invalid" : raw.toISOString() };
  if (ArrayBuffer.isView(raw)) {
    const tag = TYPED[raw.constructor.name];
    if (!tag || !littleEndian) fail("unsupportedValue", { type: raw.constructor.name });
    return { $a: tag, b: toBase64(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)) };
  }
  if (raw instanceof Map) return { $map: [...raw] };
  if (raw instanceof Set) return { $set: [...raw] };
  if (raw && typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).some((k) => k.startsWith("$"))) return { $o: Object.entries(raw) };
  return value;
}

function reviver(_key, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const keys = Object.keys(value);
  if (keys.length === 0 || !keys[0].startsWith("$")) return value;
  if ("$n" in value) return { NaN, Infinity, "-Infinity": -Infinity, "-0": -0 }[value.$n] ?? fail("badValue", { tag: "$n" });
  if ("$big" in value) return BigInt(value.$big);
  if ("$d" in value) return value.$d === "invalid" ? new Date(NaN) : new Date(value.$d);
  if ("$a" in value) {
    const C = TYPED_CLASS[value.$a];
    if (!C || typeof value.b !== "string") fail("badValue", { tag: "$a" });
    const bytes = fromBase64(value.b);
    if (bytes.length % C.BYTES_PER_ELEMENT) fail("badValue", { tag: "$a" });
    return new C(bytes.buffer);
  }
  if ("$map" in value) return new Map(value.$map);
  if ("$set" in value) return new Set(value.$set);
  if ("$o" in value) return Object.fromEntries(value.$o);
  return value;
}

export const encodeJson = (value) => JSON.stringify(value, replacer);
export const decodeJson = (text) => JSON.parse(text, reviver);

// ---- gzip ----

async function collect(stream, limit) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      fail("tooLarge", { limit });
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export async function gzipBytes(bytes) {
  return collect(new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip")), MAX_PROJECT_BYTES);
}

export async function gunzipBytes(bytes, limit = MAX_PROJECT_BYTES) {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) fail("notGzip");
  try {
    return await collect(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")), limit);
  } catch (e) {
    if (e instanceof ProjectError) throw e;
    fail("corrupt", { message: e?.message });
  }
}

export async function packProject(project) {
  return gzipBytes(new TextEncoder().encode(encodeJson(project)));
}

// ---- Capture ----

function treeToPreorder(app) {
  const t = app.tree;
  const order = [];
  const stack = [t.root];
  while (stack.length) {
    const v = stack.pop();
    order.push(v);
    const kids = [];
    for (let c = t.firstChild[v]; c >= 0; c = t.nextSibling[c]) kids.push(c);
    for (let k = kids.length - 1; k >= 0; k--) stack.push(kids[k]);
  }
  const pos = new Int32Array(t.N);
  order.forEach((v, o) => (pos[v] = o));
  const N = t.N;
  const parent = new Int32Array(N);
  const branch = new Float32Array(N);
  const rank = new Int32Array(N);
  const rot = t.rot ? new Int32Array(N) : null;
  const id = new Int32Array(N);
  const label = new Array(N);
  order.forEach((v, o) => {
    parent[o] = t.parent[v] < 0 ? -1 : pos[t.parent[v]];
    branch[o] = v === t.root ? t.rootEdge ?? NaN : t.hasLength && !t.hasLength[v] ? NaN : app.branchLoaded[v];
    rank[o] = t.rank[v];
    if (rot) rot[o] = t.rot[v];
    id[o] = idOf(t, v);
    label[o] = labelOf(t, v);
  });
  const attributes = t.attributes ? Object.fromEntries(Object.entries(t.attributes).map(([k, values]) => [k, order.map((v) => values[v] ?? null)])) : null;
  return { order: "preorder", parent, branch, rank, ...(rot ? { rot } : {}), id, idMax: idMaxOf(t), label, rootEdge: t.rootEdge ?? null, attributes, extra: t.importExtra ?? null };
}

function datasetsOf(app) {
  return [...app.extraData.values()].map((ds) => ({ ...ds }));
}

// Everything the workspace can restore: the tree with its stable node ids, every table and annotation column, the
// layers and their parameters, and the view. `ui` is the interface state the caller owns (language, panels, ...).
export function captureProject(app, ui = {}) {
  if (!app.tree) fail("empty");
  const t = app.tree;
  const config = getConfig(app, { stable: true });
  delete config.extraData;
  delete config.extraErrors;
  const raw = [];
  for (let v = t.n; v < t.N; v++) if (v !== t.root && app.collapsed[v]) raw.push(idOf(t, v));
  config.collapse = { ...config.collapse, nodes: raw };
  const meta = app.meta ? { ...app.meta, report: undefined } : null;
  // Join keys live on the datasets (`joinOpts`, absent for the recommended key); the joins are rebuilt on restore.
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    minReader: 2,
    created: new Date().toISOString(),
    writer: "TaiJiTree Studio",
    summary: { tips: t.n, nodes: t.N, layers: app.layers.length, datasets: app.extraData.size },
    tree: treeToPreorder(app),
    meta,
    datasets: datasetsOf(app),
    config,
    state: {
      selected: app.selected >= 0 ? idOf(t, app.selected) : null,
      activeLayer: app.activeLayer ?? null,
      view: { cx: app.view.cx, cy: app.view.cy, sx: app.view.sx, sy: app.view.sy, w: app.view.w, h: app.view.h },
    },
    ui,
  };
}

// The tree views of a workspace (the tree that was opened and the subtrees derived from it, see editui.js) go into the
// project beside the active view, which is the project itself. A table that is unchanged since the active view is
// written as a reference to it. Readers that do not know `views` open the active view.
export function attachViews(project, views, toRef = (ds) => ds) {
  if (!views) return project;
  const own = new Map(project.datasets.map((d) => [d.id, d]));
  const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
  const shrink = (p) => ({ ...p, datasets: p.datasets.map((ds) => (own.has(ds.id) && same(ds, own.get(ds.id)) ? { id: ds.id, same: true } : toRef(ds))) });
  return { ...project, views: { active: views.active, list: views.list.map((v) => (v.project ? { ...v, project: shrink(v.project) } : v)) } };
}

// A figure of several panels: the figure's datasets once, each panel's own project (null for an empty panel) with its
// tables as references to those datasets, the arrangement, the links and the figure legend. A single tree is still saved
// as a version-2 project.
export function captureFigure(panels, spec, ui = {}, datasets = [], geoSources = [], viewsOf = () => null) {
  if (!panels[0]?.app.tree) fail("empty");
  const version = geoSources.length ? FIGURE_VERSION : FIGURE_BASE_VERSION;
  const toRef = (ds) => (ds.hub != null ? { id: ds.id, ref: ds.hub, ...(ds.joinOpts ? { joinOpts: ds.joinOpts } : {}) } : ds);
  const treeProject = (app) => {
    const p = attachViews(captureProject(app), viewsOf(app), toRef);
    return { ...p, datasets: p.datasets.map(toRef) };
  };
  return {
    format: PROJECT_FORMAT,
    version,
    minReader: version,
    kind: "figure",
    created: new Date().toISOString(),
    writer: "TaiJiTree Studio",
    figure: { ...spec.figure },
    ...(spec.viewport ? { viewport: { ...spec.viewport } } : {}),
    active: spec.active ?? 0,
    datasets,
    ...(geoSources.length ? { geoSources } : {}),
    panels: panels.map((p) => ({ id: p.id, type: p.type, project: p.type === "map" ? { kind: "map", map: p.app.state() } : p.app.tree ? treeProject(p.app) : null })),
    links: spec.links.map((l) => ({ ...l, style: { ...l.style } })),
    ui,
  };
}

// ---- Validation ----

// Version 1 joined at most one dataset to the tree (`metaSource`) and saved its node columns as `meta`; from version 2
// `meta` is only the tree's own data and each dataset carries its key. The configuration migrates its field references.
const MIGRATIONS = {
  1: (p) => {
    const src = p.metaSource;
    const datasets = (p.datasets ?? []).map((ds) => (src && ds.id === src.id && src.opts?.dataBy ? { ...ds, joinOpts: { treeBy: src.opts.treeBy ?? "label", dataBy: src.opts.dataBy, join: src.opts.join ?? "left" } } : ds));
    const { metaSource, ...rest } = p;
    return { ...rest, version: 2, datasets, meta: src ? null : (p.meta ?? null) };
  },
};

function migrate(project) {
  let p = project;
  while (p.version < PROJECT_VERSION) {
    const step = MIGRATIONS[p.version];
    if (!step) fail("unsupportedVersion", { version: p.version });
    p = step(p);
  }
  return p;
}

const isObject = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isArrayLike = (x) => Array.isArray(x) || ArrayBuffer.isView(x);

function checkTree(tree) {
  if (!isObject(tree) || tree.order !== "preorder") fail("missingField", { field: "tree" });
  const { parent, branch, rank, id, label } = tree;
  if (!isArrayLike(parent) || !parent.length) fail("missingField", { field: "tree.parent" });
  const N = parent.length;
  for (const [name, arr] of Object.entries({ branch, rank, id, label })) {
    if (!isArrayLike(arr)) fail("missingField", { field: `tree.${name}` });
    if (arr.length !== N) fail("lengthMismatch", { field: `tree.${name}`, expected: N, actual: arr.length });
  }
  if (parent[0] !== -1) fail("badTree", { reason: "root" });
  const seen = new Set();
  for (let i = 0; i < N; i++) {
    if (i > 0 && !(Number.isInteger(parent[i]) && parent[i] >= 0 && parent[i] < i)) fail("badTree", { reason: "parent", index: i });
    if (!Number.isInteger(id[i])) fail("badTree", { reason: "id", index: i });
    if (seen.has(id[i])) fail("duplicateId", { id: id[i] });
    seen.add(id[i]);
    if (typeof label[i] !== "string") fail("badTree", { reason: "label", index: i });
    if (!Number.isInteger(rank[i])) fail("badTree", { reason: "rank", index: i });
    if (!Number.isNaN(branch[i]) && !Number.isFinite(branch[i])) fail("badTree", { reason: "branch", index: i });
  }
  if (tree.rot != null) {
    if (!isArrayLike(tree.rot) || tree.rot.length !== N) fail("lengthMismatch", { field: "tree.rot", expected: N, actual: tree.rot?.length });
    for (let i = 0; i < N; i++) if (!Number.isInteger(tree.rot[i]) || tree.rot[i] < 0) fail("badTree", { reason: "rot", index: i });
  }
  for (const [key, values] of Object.entries(tree.attributes ?? {})) {
    if (!Array.isArray(values) || values.length !== N) fail("lengthMismatch", { field: `tree.attributes.${key}`, expected: N, actual: values?.length });
  }
  return { N, ids: seen };
}

function checkMeta(meta, N) {
  if (meta === null) return;
  if (!isObject(meta) || !(meta.columns instanceof Map)) fail("missingField", { field: "meta.columns" });
  for (const [name, col] of meta.columns) {
    const arrays = col.kind === "num" ? [col.num] : col.kind === "range" ? [col.lo, col.hi] : col.kind === "cat" ? [col.str] : fail("badColumn", { name });
    for (const a of arrays) if (!isArrayLike(a) || a.length !== N) fail("lengthMismatch", { field: `meta.${name}`, expected: N, actual: a?.length });
  }
}

function checkDatasets(datasets) {
  if (!Array.isArray(datasets)) fail("missingField", { field: "datasets" });
  const ids = new Set();
  for (const ds of datasets) {
    if (!isObject(ds) || typeof ds.id !== "string" || !isObject(ds.table) || !Array.isArray(ds.table.columns)) fail("badDataset", { id: ds?.id });
    if (ids.has(ds.id)) fail("badDataset", { id: ds.id, reason: "duplicate" });
    ids.add(ds.id);
    const names = new Set();
    for (const c of ds.table.columns) {
      if (typeof c.name !== "string" || names.has(c.name) || !isArrayLike(c.values)) fail("badDataset", { id: ds.id, column: c?.name });
      names.add(c.name);
      if (c.values.length !== ds.table.nrow) fail("lengthMismatch", { field: `datasets.${ds.id}.${c.name}`, expected: ds.table.nrow, actual: c.values.length });
    }
  }
  return ids;
}

function checkConfig(config, ids, datasetIds) {
  if (!isObject(config) || !Array.isArray(config.layers) || !isObject(config.collapse) || typeof config.layout !== "string") fail("missingField", { field: "config" });
  if (config.nodeRefs !== "id") fail("badConfig", { reason: "nodeRefs" });
  const layerIds = new Set();
  let trees = 0;
  const node = (ref) => {
    if (!ids.has(ref)) fail("missingReference", { kind: "node", id: ref });
  };
  for (const l of config.layers) {
    if (!isObject(l) || typeof l.id !== "string" || typeof l.type !== "string") fail("badConfig", { reason: "layer" });
    if (layerIds.has(l.id)) fail("duplicateLayer", { id: l.id });
    layerIds.add(l.id);
    if (l.type === TREE_TYPE) {
      trees++;
      continue;
    }
    if (!LAYER_TYPES[l.type]) fail("unknownLayer", { type: l.type });
    const p = l.params ?? {};
    if (l.type === "highlight" || l.type === "balance_highlight") node(p.node);
    else if (l.type === "clade_label" || l.type === "annotation_text" || SUBSET_TYPES.includes(l.type)) (p.nodes ?? []).forEach(node);
    else if (l.type === "link") (p.pairs ?? []).flat().forEach(node);
  }
  if (trees !== 1) fail("badConfig", { reason: "treeLayer" });
  if (config.rename && !datasetIds.has(config.rename.table)) fail("missingReference", { kind: "dataset", id: config.rename.table });
  for (const key of ["rotations", "cladeColors", "wedgeColors"]) for (const r of config[key] ?? []) node(r.ref);
  for (const r of config.tipLabelColors ?? []) if (r.ref !== undefined) node(r.ref);
  config.collapse.nodes.forEach(node);
  for (const c of config.collapse.clades ?? []) node(c.ref);
}

// Parses and checks a project (the bytes of a .taijitree.gz file or the decoded text); nothing outside the returned
// object is touched. Failures are ProjectError with a code the interface translates.
export async function readProject(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const text = new TextDecoder("utf-8", { fatal: true });
  let doc;
  try {
    doc = decodeJson(text.decode(await gunzipBytes(bytes)));
  } catch (e) {
    if (e instanceof ProjectError) throw e;
    fail("corrupt", { message: e?.message });
  }
  return validateProject(doc);
}

export function validateProject(doc, byId = null) {
  if (!isObject(doc) || doc.format !== PROJECT_FORMAT) fail("notProject");
  if (doc.kind === "figure" && doc.version >= 3 && doc.version <= FIGURE_VERSION) return validateFigure(migrateFigure(doc));
  if (doc.kind === "figure" && doc.version > FIGURE_VERSION) fail("newerVersion", { version: doc.version, minReader: doc.minReader });
  if (!Number.isInteger(doc.version) || doc.version < 1) fail("badVersion", { version: doc.version });
  if (doc.version > PROJECT_VERSION || (Number.isInteger(doc.minReader) && doc.minReader > PROJECT_VERSION)) fail("newerVersion", { version: doc.version, minReader: doc.minReader });
  // A plot exported from the R package: the figure as show_webgl() sends it, rebuilt on restore.
  if (doc.kind === "r-plot") {
    checkRPlot(doc.plot, LAYER_TYPES, fail);
    return { ...doc, issues: [].concat(doc.issues ?? []).map(String) };
  }
  let p = migrate(doc);
  const { N, ids } = checkTree(p.tree);
  const datasetIds = checkDatasets(p.datasets);
  checkMeta(p.meta ?? null, N);
  checkConfig(p.config, ids, datasetIds);
  const s = p.state ?? {};
  if (s.selected != null && !ids.has(s.selected)) fail("missingReference", { kind: "node", id: s.selected });
  if (s.activeLayer != null && !p.config.layers.some((l) => l.id === s.activeLayer)) fail("missingReference", { kind: "layer", id: s.activeLayer });
  if (p.views != null) p = { ...p, views: validateViews(p, byId) };
  if (p.summary && (p.summary.nodes !== N || p.summary.layers !== p.config.layers.length || p.summary.datasets !== p.datasets.length)) fail("summaryMismatch");
  return p;
}

// The other views of a project: each is a project of its own whose tables may refer to the project's tables (`same`) or to
// the figure's datasets (`ref`).
function validateViews(project, byId) {
  const v = project.views;
  if (!isObject(v) || !Array.isArray(v.list) || v.list.length < 2 || !Number.isInteger(v.active) || v.active < 0 || v.active >= v.list.length) fail("badViews");
  const own = new Map(project.datasets.map((d) => [d.id, d]));
  const list = v.list.map((entry, i) => {
    if (!isObject(entry)) fail("badViews");
    if (i === v.active) return { ...entry, project: null };
    if (!isObject(entry.project) || entry.project.views != null) fail("badViews");
    const datasets = (entry.project.datasets ?? []).map((ds) => {
      if (isObject(ds) && ds.same) return { ...(own.get(ds.id) ?? fail("missingReference", { kind: "dataset", id: ds.id })) };
      return ds;
    });
    const inner = byId ? inflateTables({ ...entry.project, datasets }, byId) : { ...entry.project, datasets };
    return { ...entry, project: validateProject(inner, byId) };
  });
  return { active: v.active, list };
}

// A map panel: its extent, projection, base map, legend layout and view, and its layers, each with the dataset it
// reads and its columns (a panel saved before layers had one source; migrateMapState() makes it one layer).
function checkMapPanel(project, ids, geoIds = new Set()) {
  const m = project?.map;
  if (project?.kind !== "map" || !isObject(m)) fail("badFigure", { reason: "map" });
  const layers = migrateMapState(m).layers;
  if (!Array.isArray(layers)) fail("badFigure", { reason: "mapLayers" });
  const seen = new Set();
  for (const l of layers) {
    if (!isObject(l) || seen.has(l.id)) fail("badFigure", { reason: "mapLayer" });
    seen.add(l.id);
    if (GEO_TYPES.includes(l.type)) {
      if (typeof l.geo?.source !== "string" || !geoIds.has(l.geo.source)) fail("missingReference", { kind: "geoSource", id: l.geo?.source ?? "" });
      continue;
    }
    if (l.source == null) continue;
    if (!isObject(l.source.spec) || !MAP_MODES.includes(l.source.spec.mode)) fail("badFigure", { reason: "mapSpec" });
    if (!ids.has(l.source.dataset)) fail("missingReference", { kind: "dataset", id: l.source.dataset });
  }
  return project;
}

// Tables of a tree project given as references to the figure's datasets get the dataset's table and origin back.
function inflateTables(project, byId) {
  if (!Array.isArray(project.datasets)) return project;
  const datasets = project.datasets.map((ds) => {
    if (!isObject(ds) || ds.ref == null) return ds;
    const d = byId.get(ds.ref) ?? fail("missingReference", { kind: "dataset", id: ds.ref });
    const { id: _, ...fields } = d;
    return { ...fields, id: ds.id, hub: ds.ref, ...(ds.joinOpts ? { joinOpts: ds.joinOpts } : {}) };
  });
  return { ...project, datasets };
}

function validateFigure(doc) {
  checkFigure(doc, fail);
  const datasets = doc.datasets ?? [];
  const ids = checkDatasets(datasets);
  const byId = new Map(datasets.map((d) => [d.id, d]));
  const geoSources = doc.geoSources ?? [];
  if (!Array.isArray(geoSources) || geoSources.some((g) => !isObject(g) || typeof g.id !== "string" || !["vector", "raster"].includes(g.kind))) fail("badFigure", { reason: "geoSources" });
  const geoIds = new Set(geoSources.map((g) => g.id));
  const panels = doc.panels.map((p) => {
    if (p.project == null) return { ...p, project: null };
    if (p.project.kind === "figure") fail("badFigure", { reason: "nested" });
    if (p.type === "map") return { ...p, project: checkMapPanel(p.project, ids, geoIds) };
    return { ...p, project: validateProject(inflateTables(p.project, byId), byId) };
  });
  if (!panels[0].project || panels[0].type !== "tree") fail("empty");
  const links = (doc.links ?? []).map((l) => {
    const d = byId.get(l.dataset) ?? fail("missingReference", { kind: "dataset", id: l.dataset });
    if (![l.fromCol, l.toCol].every((c) => d.table.columns.some((x) => x.name === c))) fail("badFigure", { reason: "linkColumns" });
    return { ...l, style: normalizeLinkStyle(l.style) };
  });
  const active = Number.isInteger(doc.active) && doc.active >= 0 && doc.active < panels.length ? doc.active : 0;
  return { ...doc, datasets, panels, links, active, issues: panels.flatMap((p) => p.project?.issues ?? []) };
}

// ---- Restore ----

function buildTree(t) {
  const none = (b) => (Number.isNaN(b) ? null : b);
  return fromPreorder({
    parent: Array.from(t.parent),
    branch: Array.from(t.branch, none),
    label: Array.from(t.label),
    id: Array.from(t.id),
    idMax: t.idMax,
    rank: Array.from(t.rank),
    rot: t.rot ? Array.from(t.rot) : undefined,
    rootEdge: t.rootEdge,
    attributes: t.attributes ?? undefined,
    extra: t.extra ?? undefined,
  });
}

// A window of another size keeps the same centre and the same part of the tree in view (the shorter side for an
// isotropic layout).
export function applyView(app, saved) {
  if (!saved) return;
  const v = app.view;
  const kx = saved.w > 0 && v.w > 0 ? v.w / saved.w : 1;
  const ky = saved.h > 0 && v.h > 0 ? v.h / saved.h : 1;
  const k = app.scene?.iso ? Math.min(kx, ky) : null;
  Object.assign(v, { cx: saved.cx, cy: saved.cy, sx: saved.sx * (k ?? kx), sy: saved.sy * (k ?? ky) });
  app.requestRender();
}

function commit(app, p, tree, ui) {
  app.cancelMotion();
  app.loadTree(tree);
  app.source = { ...p.config.source };
  app.extraData = new Map(p.datasets.map((ds) => [ds.id, ds]));
  if (p.meta) {
    const { report, ...meta } = p.meta;
    app.meta = meta;
  }
  applyConfig(app, { ...p.config, keepColors: false });
  const s = p.state ?? {};
  if (s.activeLayer != null) app.activeLayer = s.activeLayer;
  if (s.selected != null) {
    const v = app.tree.nodeId ? app.tree.nodeId.indexOf(s.selected) : s.selected - 1;
    if (v >= 0 && v < app.tree.N && !app.lay.hidden[v]) app.select(v);
  }
  applyView(app, s.view);
  app.requestRender();
  app.updatePanel();
  app.emitChange();
  return ui;
}

// Replaces the workspace by a validated project. The tree and the layer references are built first, so an invalid
// project fails before the workspace is touched; if applying it still fails, the previous workspace is put back.
export function restoreProject(app, project) {
  if (project.kind === "r-plot") return restoreRPlot(app, project);
  const tree = buildTree(project.tree);
  resolveLayers(tree, { kind: "widget" }, project.config);
  const before = app.tree ? captureProject(app) : null;
  try {
    return commit(app, project, tree, project.ui ?? {});
  } catch (e) {
    if (before) {
      try {
        commit(app, before, buildTree(before.tree), before.ui);
      } catch {
        /* the earlier workspace could not be put back either */
      }
    }
    fail("restoreFailed", { message: e?.message });
  }
}

function restoreRPlot(app, project) {
  const before = app.tree ? captureProject(app) : null;
  try {
    resetFigure(app);
    initWidgetApp(app, project.plot.tree, rplotOptions(project.plot));
    if (project.issues?.length) app.source.issues = project.issues;
    app.requestRender();
    app.updatePanel();
    app.emitChange();
    return {};
  } catch (e) {
    if (before) {
      try {
        resetFigure(app);
        commit(app, before, buildTree(before.tree), before.ui);
      } catch {
        /* the earlier workspace could not be put back either */
      }
    }
    fail("restoreFailed", { message: e?.message });
  }
}
