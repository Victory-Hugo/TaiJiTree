import { idOf, labelOf } from "./model.js";
import { FULL_HEIGHT } from "./layout.js";
import { WEDGE_DEFAULT } from "./renderer.js";
import { hexRgba, rgbaHex } from "./colormap.js";
import { labelDrawable } from "./annotations.js";
import { editedFileName } from "./datatable.js";
import { timeTreeDetected } from "./timeaxis.js";
import { TREE_TYPE, LAYER_TYPES, legacyLayers, makeLayer, treeLayer, treeIndex } from "./layers.js";
import { normalizeFont } from "./fonts.js";
import { crowdedFields } from "./legend.js";
import { normalizeOrient, ORIENT_DEFAULT } from "./orient.js";
import { joinNames, TREE_COLUMNS } from "./meta.js";

export const CONFIG_VERSION = 5;
export const MAX_INLINE_NEWICK = 20000;

function effectiveCollapsed(app) {
  const { n, N, root } = app.tree;
  const out = [];
  for (let v = n; v < N; v++) {
    if (v !== root && app.collapsed[v] && !app.lay.hidden[v]) out.push(v);
  }
  return out;
}

function tipPair(tree, v) {
  const first = tree.tipLo[v];
  return [labelOf(tree, first), labelOf(tree, first + tree.tipCount[v] - 1)];
}

// Point and label layers whose `nodes` lists the only nodes they draw (R's data = filter_rows(...)).
export const SUBSET_TYPES = ["tip_points", "node_points", "tip_labels", "node_labels"];

function layerConfig(app, widget, layer) {
  const tree = app.tree;
  const ref = (v) => (widget ? idOf(tree, v) : tipPair(tree, v));
  const { id, type, visible } = layer;
  if (type === TREE_TYPE) return { id, type };
  const { rgba, node, nodes, ...params } = layer.params;
  if (type === "highlight" || type === "balance_highlight") return { id, type, visible, params: { ...params, node: ref(node) } };
  if (type === "clade_label") return { id, type, visible, params: { ...params, nodes: nodes.map(ref), hidden: !labelDrawable(tree, app.lay, nodes) } };
  if (type === "annotation_text") return { id, type, visible, params: { ...params, nodes: nodes.map(ref) } };
  if (type === "link") return { id, type, visible, params: { ...params, pairs: layer.params.pairs.map(([a, b]) => [ref(a), ref(b)]) } };
  if (SUBSET_TYPES.includes(type) && nodes) return { id, type, visible, params: { ...params, nodes: nodes.map(ref) } };
  return { id, type, visible, params };
}

// `stable` writes node references as node ids (a project file), not as the tip pairs a file-based session uses.
export function getConfig(app, { stable = false, portable = false } = {}) {
  const tree = app.tree;
  const { source } = app;
  const widget = stable || source.kind === "widget";
  const nodes = effectiveCollapsed(app).map((v) => (widget ? idOf(tree, v) : tipPair(tree, v)));
  const clades = [...(app.cladeIds ?? [])].sort((a, b) => a[0] - b[0]).map(([v, id]) => ({ ref: widget ? idOf(tree, v) : tipPair(tree, v), id, collapsed: !!app.collapsed[v] }));
  const height = app.collapseHeight;
  const layers = app.layers.map((l) => layerConfig(app, widget, l));
  const st = app.branchColor?.static;
  return {
    version: CONFIG_VERSION,
    ...(stable ? { nodeRefs: "id" } : {}),
    source: { ...source },
    layout: app.layout,
    openAngle: app.openAngle,
    lineWidth: app.lineWidth,
    branchLine: { ...app.branchLine },
    branchLength: { ...app.branchMode },
    timeTree: timeTreeDetected(app),
    theme: { ...app.theme },
    themeExplicit: { ...app.themeExplicit },
    font: { ...app.font },
    orientation: { ...(app.orient ?? ORIENT_DEFAULT) },
    panel: app.figure ? { ...app.figure } : null,
    collapse: {
      nodes,
      ...(clades.length ? { clades } : {}),
      shape: app.wedgeMode,
      isosceles: !!app.collapseCentered,
      style: { ...(app.wedgeStyle ?? WEDGE_DEFAULT) },
      styleExplicit: { ...app.wedgeExplicit },
      height: height.rows != null ? { rows: height.rows } : { rel: height.rel ?? FULL_HEIGHT.rel },
    },
    layers,
    branch: { colorBy: app.branchSpec ?? null, numeric: app.columnOf?.(app.branchSpec)?.kind === "num", continuous: app.branchSpec?.continuous !== false, color: st ? rgbaHex([...st]) : null },
    legend: { position: "right", titles: {}, hjust: 0, vjust: 0, titleStyle: null, hidden: [], shown: [], order: [], textSize: null, spacing: null, ...app.legend, crowded: crowdedFields(app.legends ?? []) },
    joins: joinsConfig(app, portable),
    ...localConfig(app, (v) => (widget ? idOf(tree, v) : tipPair(tree, v))),
    ...extraConfig(app),
  };
}

// Rotations, clade colours, tip label colours, collapsed-clade colours and curvature. Re-rootings are in `source.reroots`.
function localConfig(app, ref) {
  const out = {};
  const rotations = (app.rotations?.() ?? []).map(({ node, times }) => ({ ref: ref(node), times }));
  if (rotations.length) out.rotations = rotations;
  if (app.cladeColors?.length) out.cladeColors = app.cladeColors.map((r) => ({ ref: ref(r.node), color: r.color }));
  if (app.tipColors?.length) out.tipLabelColors = app.tipColors.map((r) => (r.node != null ? { ref: ref(r.node), color: r.color } : { labels: [...r.labels], color: r.color }));
  if (app.wedgeStyles?.size) out.wedgeColors = [...app.wedgeStyles].map(([v, st]) => ({ ref: ref(v), ...st }));
  if (app.curvature > 0) out.curvature = app.curvature;
  if (app.rename && app.extraData.has(app.rename.table)) out.rename = { ...app.rename };
  return out;
}

// Outer and node pie layers only: their tables and the layers that cannot be drawn (left out of the R code).
function extraConfig(app) {
  const extraData = extraDataConfig(app);
  const extraErrors = app.layers.filter((l) => (LAYER_TYPES[l.type]?.extra || LAYER_TYPES[l.type]?.data) && app.built?.get(l.id)?.error).map((l) => l.id);
  return { ...(extraData ? { extraData } : {}), ...(extraErrors.length ? { extraErrors } : {}) };
}

// Tables of the outer annotation and node pie layers, embedded so a saved configuration restores without the original files.
function extraDataConfig(app) {
  const used = new Set(app.layers.filter((l) => (LAYER_TYPES[l.type]?.extra || LAYER_TYPES[l.type]?.data) && l.params.data != null).map((l) => l.params.data));
  if (app.rename) used.add(app.rename.table);
  if (!used.size) return null;
  const out = {};
  const files = app.editedFiles?.() ?? new Map();
  for (const id of used) {
    const ds = app.extraData?.get(id);
    if (!ds) continue;
    const { table, ...rest } = ds;
    out[id] = { ...rest, ...(ds.edited ? { editedFile: files.get(id) } : {}), nrow: table.nrow, columns: table.columns.map((c) => ({ name: c.name, type: c.type, values: c.values, ...(c.levels ? { levels: c.levels } : {}) })) };
  }
  return out;
}

export function restoreExtraData(app, extraData) {
  if (!extraData) return;
  for (const [id, d] of Object.entries(extraData)) {
    const { columns, nrow, ...rest } = d;
    app.extraData.set(id, { ...rest, id, table: { columns: columns.map((c) => ({ ...c, values: Array.isArray(c.values) ? c.values : [c.values] })), nrow: nrow ?? (columns[0]?.values?.length ?? 0) } });
  }
}

// Configs from version 3 record continuous; earlier ones generate continuous = FALSE for numeric fields (solid colour).
export function branchContinuous(cfg) {
  const b = cfg.branch ?? {};
  return b.continuous ?? !((cfg.version ?? 1) < 3 && b.numeric);
}

// Data sources of the field references of a figure: the branch and layer colour mappings, the text of annotation
// layers and the fills of collapsed clades. null is the tree's own attributes.
export function fieldRefs(app) {
  const refs = [];
  if (app.branchSpec) refs.push(app.branchSpec);
  for (const l of app.layers) {
    if (l.params.colorBy) refs.push(l.params.colorBy);
    if (l.type === "annotation_text" && l.params.source === "field") refs.push({ data: l.params.data ?? null, field: l.params.field });
  }
  for (const st of app.wedgeStyles?.values() ?? []) if (st.fillBy) refs.push(st.fillBy);
  return refs;
}

// The tables the field references read, in table order, each as one add_extra_data() call: its key, where R reads it
// and the names its columns get in R. R renames a column that clashes with an earlier one with `suffix`; when ".extra"
// would clash again a numbered suffix is written, so every joined column keeps one name.
function joinsConfig(app, portable) {
  const refs = portable ? { branchSpec: app.branchSpec, layers: app.layers.filter(l => l.visible !== false), wedgeStyles: app.wedgeStyles } : app;
  const used = new Set(fieldRefs(refs).map((r) => r.data ?? null));
  const existing = new Set([...TREE_COLUMNS, ...(app.meta?.columns.keys() ?? [])]);
  const out = [];
  for (const ds of app.extraData?.values() ?? []) {
    if (!used.has(ds.id)) continue;
    const join = app.tableJoin?.(ds.id);
    if (!join?.meta) continue;
    const { treeBy, dataBy } = join.opts;
    const entry = { id: ds.id, name: ds.name, treeBy, dataBy, join: join.opts.join ?? "left" };
    if (ds.path) entry.path = ds.path;
    if (ds.builtin) entry.builtin = ds.builtin;
    if (ds.expr) entry.expr = ds.expr;
    if (ds.table?.edited) {
      entry.edited = true;
      entry.editedFile = app.editedFiles?.().get(ds.id) ?? editedFileName(ds.file ?? ds.name);
    } else if (ds.table?.sheets?.length > 1 && ds.table.sheet !== ds.table.sheets[0]) entry.sheet = ds.table.sheet;
    const columns = ds.table.columns.map((c) => c.name);
    const local = joinNames(columns, dataBy);
    const { suffix, name } = joinNames(columns, dataBy, existing);
    const fields = {};
    for (const n of columns) {
      if (n === dataBy) continue;
      const field = name(n);
      if (field !== local.name(n)) fields[local.name(n)] = field;
      existing.add(field);
    }
    if (suffix !== ".extra") entry.suffix = suffix;
    if (Object.keys(fields).length) entry.fields = fields;
    out.push(entry);
  }
  return out;
}

// Configurations before version 5 joined at most one table to the tree (`data`) and every field reference read it:
// references without a source of their own get that table, outer layers on the joined data get its key (in R code they
// keep reading the joined tree data, `extraLayers = false`).
export function migrateConfig(cfg, { extraLayers = true } = {}) {
  if ((cfg.version ?? 1) >= 5) return cfg;
  const id = cfg.data?.id ?? null;
  if (id == null) return cfg;
  const withData = (ref) => (ref && !("data" in ref) ? { ...ref, data: id } : ref);
  const layers = cfg.layers?.map((l) => {
    const p = l.params;
    if (!p) return l;
    const params = { ...p };
    if (p.colorBy) params.colorBy = withData(p.colorBy);
    if (l.type === "annotation_text" && !("data" in p)) params.data = id;
    if (extraLayers && LAYER_TYPES[l.type]?.extra && p.data == null) Object.assign(params, { data: id, treeBy: cfg.data.treeBy ?? "label", dataBy: cfg.data.dataBy ?? null });
    return { ...l, params };
  });
  return {
    ...cfg,
    ...(layers ? { layers } : {}),
    ...(cfg.branch?.colorBy ? { branch: { ...cfg.branch, colorBy: withData(cfg.branch.colorBy) } } : {}),
    ...(cfg.wedgeColors ? { wedgeColors: cfg.wedgeColors.map((w) => (w.fillBy ? { ...w, fillBy: withData(w.fillBy) } : w)) } : {}),
  };
}

export function nodeResolver(tree, source) {
  if (source.kind === "widget") {
    const byId = new Map();
    for (let v = 0; v < tree.N; v++) byId.set(idOf(tree, v), v);
    return (id) => byId.get(id) ?? -1;
  }
  const byLabel = new Map();
  for (let i = 0; i < tree.n; i++) {
    const l = labelOf(tree, i);
    if (!byLabel.has(l)) byLabel.set(l, i);
  }
  return ([a, b]) => {
    if (!byLabel.has(a) || !byLabel.has(b)) return -1;
    const lo = Math.min(byLabel.get(a), byLabel.get(b));
    const hi = Math.max(byLabel.get(a), byLabel.get(b));
    if (lo === hi) return lo;
    let v = tree.parent[lo];
    while (v >= 0 && tree.tipLo[v] + tree.tipCount[v] - 1 < hi) v = tree.parent[v];
    return v;
  };
}

function resolveNodes(tree, source, nodes) {
  const resolve = nodeResolver(tree, source);
  return nodes.map(resolve).filter((v) => v >= tree.n);
}

// Without style information the current non-annotation layers stay and the annotations are laid over them.
function withAnnotations(current, annotations = []) {
  const legacy = legacyLayers(annotations, {});
  const at = legacy.findIndex((l) => l.type === TREE_TYPE);
  return [...legacy.slice(0, at), ...current.filter((l) => !LAYER_TYPES[l.type].node), ...legacy.slice(at + 1)];
}

// Layers of a configuration with node references resolved against the tree; layers whose nodes are missing are dropped.
// Configurations before version 4 (annotations plus one style object per type) become layers in the order they were drawn.
export function resolveLayers(tree, source, cfg, current = []) {
  const resolve = nodeResolver(tree, source);
  const list = cfg.layers ?? (cfg.styles ? legacyLayers(cfg.annotations, cfg.styles) : withAnnotations(current, cfg.annotations));
  const out = [];
  for (const l of list) {
    if (l.type === TREE_TYPE) {
      if (!out.some((o) => o.type === TREE_TYPE)) out.push(treeLayer());
      continue;
    }
    if (!LAYER_TYPES[l.type]) continue;
    const params = { ...(l.params ?? {}) };
    if (!(params.rgba instanceof Uint8Array)) delete params.rgba;
    if (l.type === "highlight" || l.type === "balance_highlight") {
      const node = resolve(params.node);
      if (node < 0) continue;
      params.node = node;
    } else if (l.type === "clade_label") {
      const nodes = params.nodes.map(resolve);
      if (nodes.some((v) => v < 0)) continue;
      params.nodes = nodes;
      delete params.hidden;
    } else if (l.type === "link") {
      params.pairs = (params.pairs ?? []).map(([a, b]) => [resolve(a), resolve(b)]).filter(([a, b]) => a >= 0 && b >= 0);
      if (!params.pairs.length) continue;
    } else if (SUBSET_TYPES.includes(l.type) && params.nodes) {
      params.nodes = params.nodes.map(resolve).filter((v) => v >= 0);
    } else if (l.type === "annotation_text") {
      const nodes = (params.nodes ?? []).map(resolve);
      params.nodes = nodes.filter((v) => v >= 0);
      if (params.values) params.values = params.values.filter((_, i) => nodes[i] >= 0);
    }
    // Mapped layers whose colour is unchanged keep their existing node colours.
    const prev = current.find((c) => c.id === l.id);
    if (params.mapped && !params.rgba && prev?.params.mapped && prev.params.color === params.color) params.rgba = prev.params.rgba;
    out.push(makeLayer(l.type, params, { id: l.id ?? null, visible: l.visible !== false }));
  }
  if (!out.some((o) => o.type === TREE_TYPE)) out.splice(Math.max(0, treeIndex(out)), 0, treeLayer());
  return out;
}

// Re-rootings of a configuration that the workspace does not have yet are replayed on the loaded tree, then the rotations.
export function applyTopology(app, cfg) {
  const want = cfg.source?.reroots ?? [];
  const have = app.source.reroots ?? [];
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  if (!same(want, have)) {
    let from = 0;
    let ok = true;
    if (have.length && have.length <= want.length && same(want.slice(0, have.length), have)) from = have.length;
    else if (have.length) {
      ok = !have.some((s) => s.remove);
      if (ok) app.resetRoot();
    }
    if (ok) {
      for (const step of want.slice(from)) {
        const opts = { keepCollapse: step.keepCollapse !== false };
        if (step.remove === "tip") app.removeTipLabels(step.tips, opts);
        else if (step.remove === "keep") app.keepTipLabels(step.tips, opts);
        else if (step.remove === "clade") {
          const byTips = nodeResolver(app.tree, {});
          const byId = nodeResolver(app.tree, { kind: "widget" });
          const done = app.removeClades(step.refs.map((r) => (typeof r === "number" ? byId(r) : byTips(r))).filter((v) => v >= app.tree.n), opts);
          // The edit log keeps node numbers as given, so the next run of the same code finds this step done.
          if (done?.ok && step.refs.some((r) => typeof r === "number")) {
            const log = app.source.reroots;
            app.source = { ...app.source, reroots: [...log.slice(0, -1), { ...log.at(-1), refs: [...step.refs] }] };
          }
        } else {
          const v = nodeResolver(app.tree, app.source)(step.ref);
          if (v >= 0) app.rerootAt(v, step);
        }
      }
    }
  }
  if (cfg.source && (!!cfg.source.ladderize !== !!app.source.ladderize || (cfg.source.ladderize && !!cfg.source.right !== !!app.source.right))) app.applyLadderize(!!cfg.source.ladderize, !!cfg.source.right);
  if (!cfg.source) return;
  const resolve = nodeResolver(app.tree, cfg.nodeRefs === "id" ? { kind: "widget" } : app.source);
  app.setRotations((cfg.rotations ?? []).map(({ ref, times }) => ({ node: resolve(ref), times })).filter(({ node }) => node >= app.tree.n));
}

function applyLocalStyles(app, cfg) {
  const resolve = nodeResolver(app.tree, cfg.nodeRefs === "id" ? { kind: "widget" } : app.source);
  const internal = (ref) => {
    const v = resolve(ref);
    return v >= app.tree.n ? v : -1;
  };
  app.cladeColors = (cfg.cladeColors ?? []).map((r) => ({ node: resolve(r.ref), color: String(r.color).toUpperCase() })).filter((r) => r.node >= 0);
  app.tipColors = (cfg.tipLabelColors ?? [])
    .map((r) => (r.labels ? { labels: [...r.labels], color: r.color ? String(r.color).toUpperCase() : null } : { node: resolve(r.ref), color: r.color ? String(r.color).toUpperCase() : null }))
    .filter((r) => r.labels || r.node >= 0);
  app.tipColorCache = null;
  app.rename = cfg.rename ? { ...cfg.rename } : null;
  app.wedgeStyles = new Map((cfg.wedgeColors ?? []).map(({ ref, ...st }) => [internal(ref), st]).filter(([v]) => v >= 0));
  app.curvature = Math.min(1, Math.max(0, Number(cfg.curvature) || 0));
}

// The rotations and local styles R sends with a widget (node references are R node numbers).
export function applyLocalConfig(app, cfg) {
  const resolve = nodeResolver(app.tree, { kind: "widget" });
  app.setRotations((cfg.rotations ?? []).map(({ ref, times }) => ({ node: resolve(ref), times })).filter(({ node }) => node >= app.tree.n));
  applyLocalStyles(app, { ...cfg, nodeRefs: "id" });
  if (cfg.tipLabelNames) {
    const ids = [].concat(cfg.tipLabelNames.ids ?? []);
    const names = [].concat(cfg.tipLabelNames.names ?? []);
    const table = { nrow: ids.length, columns: [{ name: "id", type: "chr", values: ids }, { name: "name", type: "chr", values: names }] };
    app.addTable({ name: "tip_label_names", file: null, table }, "tip_label_names");
    app.rename = { table: "tip_label_names", id: "id", name: "name" };
  }
}

export function applyConfig(app, config) {
  const cfg = migrateConfig(config);
  const legacy = cfg !== config && app.extraData?.get(config.data.id);
  if (legacy && config.data.dataBy) legacy.joinOpts = { treeBy: config.data.treeBy ?? "label", dataBy: config.data.dataBy, join: config.data.join ?? "left" };
  applyTopology(app, cfg);
  app.orient = normalizeOrient(cfg.orientation);
  app.layout = cfg.layout;
  app.openAngle = cfg.openAngle ?? 15;
  app.applyLineWidth(cfg.lineWidth ?? "auto");
  app.applyBranchLine(cfg.branchLine ?? {});
  app.applyTheme(cfg.theme ?? {}, cfg.themeExplicit ?? cfg.theme ?? {});
  app.font = normalizeFont(cfg.font);
  app.applyPanel(cfg.panel ?? null);
  if (cfg.branchLength && cfg.branchLength.mode !== app.branchMode.mode) app.applyBranchMode(cfg.branchLength.mode, cfg.branchLength.value ?? null);
  app.wedgeMode = cfg.collapse.shape;
  app.collapseCentered = !!cfg.collapse.isosceles;
  app.collapseHeight = cfg.collapse.height;
  app.wedgeExplicit = { ...(cfg.collapse.styleExplicit ?? cfg.collapse.style) };
  app.wedgeStyle = { ...WEDGE_DEFAULT, ...cfg.collapse.style };
  app.renderer?.setWedgeStyle(app.wedgeStyle);
  const refs = cfg.nodeRefs === "id" ? { kind: "widget" } : app.source;
  const picked = resolveNodes(app.tree, refs, cfg.collapse.nodes);
  const resolveClade = nodeResolver(app.tree, refs);
  const clades = (cfg.collapse.clades ?? []).map((c) => ({ ...c, node: resolveClade(c.ref) })).filter((c) => c.node >= app.tree.n);
  restoreExtraData(app, cfg.extraData);
  if (cfg.source) applyLocalStyles(app, cfg);
  app.layers = resolveLayers(app.tree, refs, cfg, app.layers);
  app.activeLayer = null;
  if (cfg.legend) app.legend = { ...(cfg.legend.relative ? { relative: [...cfg.legend.relative] } : {}), position: cfg.legend.position ?? "right", titles: { ...cfg.legend.titles }, hjust: cfg.legend.hjust ?? 0, vjust: cfg.legend.vjust ?? 0, titleStyle: cfg.legend.titleStyle ? { ...cfg.legend.titleStyle } : null, hidden: [...(cfg.legend.hidden ?? [])], shown: [...(cfg.legend.shown ?? [])], order: [...(cfg.legend.order ?? [])], textSize: cfg.legend.textSize ?? null, spacing: cfg.legend.spacing ?? null };
  if (cfg.branch) {
    app.branchSpec = cfg.branch.colorBy ? { ...cfg.branch.colorBy, continuous: branchContinuous(cfg) } : null;
    if (cfg.branch.color) app.setBranchColor({ static: hexRgba(cfg.branch.color) });
    else if (!app.branchSpec && app.branchColor?.static) app.setBranchColor(null);
  }
  if (app.hasMappings) app.remap(cfg.keepColors !== true);
  app.applyCollapse(() => {
    app.collapsed.fill(0);
    app.cladeIds = new Map();
    for (const v of picked) if (v !== app.tree.root) app.collapsed[v] = 1;
    for (const c of clades) {
      app.cladeIds.set(c.node, c.id);
      if (c.collapsed && c.node !== app.tree.root) app.collapsed[c.node] = 1;
    }
  });
  app.applyFont(cfg.font);
  app.syncBranchColor();
}
