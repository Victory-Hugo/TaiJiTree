import { parseTree, detectTreeFormat, importedMeta } from "./treeimport.js";
import { parseNewick, labelOf, idOf, randomNewick, refreshDepths, branchLengthsFor, reorderTree, autoCollapseNodes, rerootTree, extractSubtree, removeTips, tipsOfClades, planRemoval } from "./model.js";
import { layoutY, FULL_HEIGHT } from "./layout.js";
import { lodMinLevel, BRANCH_BIT, ID_MASK } from "./geometry.js";
import { createScene, LAYOUTS, CURVATURE_LAYOUTS } from "./scene.js";
import { createRenderer, WEDGE_DEFAULT } from "./renderer.js";
import { View, figurePx } from "./view.js";
import { t as tr } from "./i18n.js";
import { getConfig, applyConfig, nodeResolver } from "./config.js";
import { LINETYPES, linetypeName } from "./linetypes.js";
import { checkCladeId, cladeEntries, inheritClades, nextCladeNumber, resolveCladeMap } from "./clades.js";
import { keyString } from "./table.js";
import { buildLayerGeometry } from "./annotations.js";
import { computeMappings, mappingSignature, mapTargets, specOf } from "./mapping.js";
import { hexRgba, legendOf } from "./colormap.js";
import { arrangeLegends, dedupeLegends, drawLegends, layoutLegends } from "./legend.js";
import { drawLayer2d, roundTo, BRANCH_LENGTH_LAYOUTS } from "./overlay.js";
import { canMove, TREE_TYPE, LAYER_TYPES, defaultLayers, defaultParams, makeLayer, addLayer, removeLayer, moveLayer, setVisible, updateLayer, layerById, treeIndex } from "./layers.js";
import { searchTips, searchTexts, ancestorsToExpand, focusView } from "./search.js";
import { pointPx, pointGroup, GG_PT } from "./styles.js";
import { textTargets } from "./texts.js";
import { nodeRangeDraws } from "./ranges.js";
import { linkPaths } from "./links.js";
import { automaticColors } from "./appearance.js";
import { THEME_DEFAULT, hexRgb } from "./theme.js";
import { LINEWIDTH_PX } from "./annotations.js";
import { buildExtra, isExtra } from "./extra.js";
import { buildPie, pieRadiusPx, pieHitAt } from "./pie.js";
import { buildMeta, createJoinMemo, guessKey, joinNames, tableFromText } from "./meta.js";
import { treeStats, treeTables } from "./treedata.js";
import { treeToText, exactLength, droppedAttributes } from "./treeexport.js";
import { ORIENT_DEFAULT, LINEAR_LAYOUTS, normalizeOrient } from "./orient.js";
import { FONT_DEFAULT, TEXT_LAYER_TYPES, normalizeFont, textStyle, fontCss } from "./fonts.js";
import { displayLabels, uniqueEditedFiles } from "./datatable.js";
import { exampleOf } from "./examples.js";
import { exampleText } from "./demo.js";
import { renameTips } from "./rename.js";
import { inheritedPieces, solidPieces, rawFill, mappedPieces, packPieces, fillSpecKey } from "./wedgefill.js";
import { paintClades, withCladeColor, withTipBranchColors, withTipColor, mapCladeRules, mapTipRules, tipColorMap } from "./localstyle.js";

/* global __WORKER_SRC__ */

const tipLabelsOf = (tree, v) => {
  const lo = v < tree.n ? v : tree.tipLo[v];
  const out = [];
  for (let t = lo; t < lo + (v < tree.n ? 1 : tree.tipCount[v]); t++) out.push(labelOf(tree, t));
  return out;
};

// Join of a table to the tree as add_extra_data(): the given key, else the recommended one (left join keeps every tree node).
function joinResult(tree, table, given) {
  const memo = createJoinMemo();
  let opts = given;
  if (!opts?.dataBy) {
    try {
      opts = { ...guessKey(tree, table, memo), join: given?.join ?? "left" };
    } catch (err) {
      return { opts: null, meta: null, report: null, guess: { code: err.code, columns: err.columns } };
    }
  }
  opts = { join: "left", ...opts };
  try {
    const { meta, report } = buildMeta(tree, table, opts, memo);
    return { opts, meta, report, guess: null };
  } catch (err) {
    return { opts, meta: null, report: null, guess: null, error: err.code ?? "error" };
  }
}

// Whether layer parameters name one of `fields` (colour, value, label and size fields, column lists).
function layerReads(params, fields) {
  const hit = (v) => (typeof v === "string" ? fields.has(v) : Array.isArray(v) ? v.some(hit) : v && typeof v === "object" && !ArrayBuffer.isView(v) ? Object.values(v).some(hit) : false);
  return hit(params);
}

const PNG_DPI = 300;
// Largest side of a panel snapshot in pixels (the WebGL drawing buffer).
const MAX_SNAPSHOT_PX = 8192;
const PICK_RADIUS = 12;
const BRANCH_PICK_PX = 5;
const ZOOM_MS = 140;
const FIT_MS = 240;
const FADE_MS = 200;
const LOCATE_MS = 420;
const RING_ALL_MAX = 2000;
const SELECT_MS = 140;
const HEAVY_TIPS = 50000;
const SLOW_FRAME_MS = 30;
const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const ease = (t) => 1 - (1 - t) ** 3;
const EMPTY_HIGHLIGHT = { ranges: [0, 0, 0, 0], path: new Float32Array(0) };

function runWorker(text, geometry, options) {
  const url = URL.createObjectURL(new Blob([__WORKER_SRC__], { type: "text/javascript" }));
  const worker = new Worker(url);
  return new Promise((resolve, reject) => {
    worker.onmessage = (e) => {
      worker.terminate();
      URL.revokeObjectURL(url);
      if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data);
    };
    worker.onerror = (e) => { worker.terminate(); URL.revokeObjectURL(url); reject(e.error || new Error(e.message)); };
    worker.postMessage({ text, geometry, options });
  });
}

function centerAt(view, anchor, sx, sy) {
  const dy = (anchor.py - view.h / 2) / sy;
  return { cx: anchor.wx - ((view.flipX ? -1 : 1) * (anchor.px - view.w / 2)) / sx, cy: anchor.wy - (view.flip ? -dy : dy) };
}

const HEX_BYTE = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0").toUpperCase());

export class App {
  constructor({ canvas, overlay, panel, onSelect, onPanel, onChange, onRender }) {
    this.onRender = onRender;
    this.onSelect = onSelect;
    this.onChange = onChange;
    this.source = { kind: "newick", name: null, newick: null };
    this.onPanel = onPanel;
    this.canvas = canvas;
    this.overlay = overlay;
    this.panel = panel;
    this.renderer = createRenderer(canvas);
    this.view = new View();
    this.opts = { cull: true, lod: true };
    this.tree = null;
    this.lay = null;
    this.collapsed = null;
    this.cladeIds = new Map();
    this.cladeRev = 0;
    this.cladeDropped = [];
    this.index = null;
    this.selected = -1;
    this.collapseHeight = FULL_HEIGHT;
    this.collapseCentered = false;
    this.wedgeMode = "max";
    this.wedgeExplicit = {};
    this.wedgeStyle = { ...WEDGE_DEFAULT };
    this.layout = "rectangular";
    this.openAngle = 15;
    this.lineWidth = "auto";
    this.branchMode = { mode: "tree", value: null };
    this.branchLine = { linetype: "solid", lineend: "round" };
    this.appearance = "light";
    this.themeExplicit = {};
    this.theme = { ...THEME_DEFAULT };
    this.font = { ...FONT_DEFAULT };
    this.orient = { ...ORIENT_DEFAULT };
    this.figure = null;
    this.scene = null;
    this.layers = defaultLayers();
    this.activeLayer = null;
    this.built = new Map();
    this.branchColor = null;
    this.cladeColors = [];
    this.tipColors = [];
    this.rename = null;
    this.wedgeStyles = new Map();
    this.wedgeRev = 0;
    this.inherited = new Map();
    this.wedgeRaw = { key: null, map: new WeakMap() };
    this.piecePack = null;
    this.paint = null;
    this.curvature = 0;
    this.history = { undo: [], redo: [] };
    this.searchScope = "tips";
    this.branchSpec = null;
    this.meta = null;
    this.joinCache = new Map();
    this.legends = [];
    this.mapLegends = [];
    this.extraData = new Map();
    this.extraOuter = 0;
    this.legendScroll = [0, 0];
    this.legend = { position: "right", titles: {}, hidden: [], shown: [], order: [], textSize: null, spacing: null };
    this.coveredWedges = new Set();
    this.anim = null;
    this.ghost = null;
    this.ghostImage = null;
    this.ghostAlpha = 0;
    this.composed = false;
    this.grow = null;
    this.fade = null;
    this.search = { query: "", hits: new Int32Array(0), texts: null, kinds: null, cur: -1 };
    this.showSearch = true;
    this.ticking = false;
    this.frameMs = 0;
    this.lastClickMs = 0;
    this.frames = 0;
    this.pending = false;
    this.linkFrom = -1;
    this.bindEvents();
    this.resize();
  }

  motion(heavySensitive = false) {
    if (reducedMotion?.matches || !this.tree) return false;
    return !heavySensitive || (this.tree.n <= HEAVY_TIPS && this.frameMs < SLOW_FRAME_MS);
  }

  startTicking() {
    if (this.ticking) return;
    this.ticking = true;
    requestAnimationFrame(() => this.tick());
  }

  tick() {
    const now = performance.now();
    let active = false;
    const a = this.anim;
    if (a) {
      const k = Math.min(1, (now - a.t0) / a.dur);
      const e = ease(k);
      const v = this.view;
      if (k >= 1) Object.assign(v, a.to);
      else {
        v.sx = a.from.sx * (a.to.sx / a.from.sx) ** e;
        v.sy = a.from.sy * (a.to.sy / a.from.sy) ** e;
        if (a.anchor) Object.assign(v, centerAt(v, a.anchor, v.sx, v.sy));
        else {
          v.cx = a.from.cx + (a.to.cx - a.from.cx) * e;
          v.cy = a.from.cy + (a.to.cy - a.from.cy) * e;
        }
      }
      if (k >= 1) this.anim = null;
      else active = true;
    }
    for (const key of ["ghost", "grow", "fade"]) {
      const f = this[key];
      if (!f) continue;
      if (now - f.t0 >= f.dur) this[key] = null;
      else active = true;
    }
    if (!this.ghost) this.ghostImage = null;
    this.ghostAlpha = this.ghost ? 1 - ease((now - this.ghost.t0) / this.ghost.dur) : 0;
    this.renderer.setFrameAlpha(this.ghostAlpha);
    this.renderer.setHighlightAlpha(this.fade ? 0.25 + 0.75 * ease((now - this.fade.t0) / this.fade.dur) : 1);
    this.pending = false;
    this.renderNow();
    if (active) requestAnimationFrame(() => this.tick());
    else this.ticking = false;
  }

  tweenTo(to, dur, anchor = null) {
    const v = this.view;
    if (!(dur > 0) || !this.motion()) {
      this.anim = null;
      Object.assign(v, to);
      this.requestRender();
      return;
    }
    this.anim = { from: { sx: v.sx, sy: v.sy, cx: v.cx, cy: v.cy }, to, anchor, t0: performance.now(), dur };
    this.startTicking();
  }

  zoomBy(px, py, fx, fy) {
    const v = this.view;
    const clamp = (x) => Math.min(1e12, Math.max(1e-12, x));
    const target = this.anim ? this.anim.to : v;
    const sx = clamp(target.sx * fx);
    const sy = clamp(target.sy * fy);
    const w = v.toWorld(px, py);
    const anchor = { px, py, wx: w.x, wy: w.y };
    if (!this.motion()) {
      this.anim = null;
      v.zoomAt(px, py, sx / v.sx, sy / v.sy);
      this.requestRender();
      return;
    }
    const to = { sx, sy, ...centerAt(v, anchor, sx, sy) };
    this.tweenTo(to, ZOOM_MS, anchor);
  }

  cancelMotion() {
    this.anim = null;
    this.ghost = null;
    this.ghostImage = null;
    this.grow = null;
  }

  pixelRatio() {
    return this.exportRatio ?? this.displayRatio();
  }

  // Backing pixels per CSS pixel on screen: the device's, times the scale of a canvas viewport that shows it larger.
  displayRatio() {
    return (window.devicePixelRatio || 1) * (this.displayScale ?? 1);
  }
  setDisplayScale(k) {
    if (k === (this.displayScale ?? 1)) return;
    this.displayScale = k;
    this.renderer.setPixelRatio(k === 1 ? null : this.displayRatio());
  }

  // PNG of the current view: the plotting area (the whole canvas unless its shape is fixed), as the preview shows it.
  // A fixed shape with both sides set exports at PNG_DPI for its physical size and is stamped with it; otherwise the
  // image is `scale` x the screen.
  // `ratio` (output pixels per CSS pixel, as a canvas export at a set DPI asks) is used as it is or refused.
  snapshot(scale = 2, { ratio: exact = null } = {}) {
    const limit = MAX_SNAPSHOT_PX / Math.max(this.view.w, this.view.h);
    if (exact != null && exact > limit) throw Object.assign(new Error("tooLarge"), { code: "exportTooLarge", w: Math.round(this.view.w * exact), h: Math.round(this.view.h * exact) });
    const selected = this.selected;
    this.showSearch = false;
    const frame = this.view.frame();
    const physical = this.view.aspect ? figurePx(this.figure) : null;
    const requestedRatio = exact ?? (physical ? (physical.w / 96) * PNG_DPI / frame.w : (window.devicePixelRatio || 1) * scale);
    this.exportRatio = Math.min(requestedRatio, limit);
    const ratio = this.exportRatio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setHighlight(EMPTY_HIGHLIGHT, null);
    this.overlay.width = Math.round(this.view.w * ratio);
    this.overlay.height = Math.round(this.view.h * ratio);
    this.renderNow(true);
    const out = document.createElement("canvas");
    const legendOpts = { ...this.legend, family: this.font.family, foreground: this.theme.fgcolor, background: this.theme.bgcolor };
    const { x: left, y: top, w: width, h: height } = frame;
    const outputRatio = this.exportRatio;
    out.width = Math.max(1, Math.round(width * outputRatio));
    out.height = Math.max(1, Math.round(height * outputRatio));
    const g = out.getContext("2d");
    if (this.theme.bgcolor !== "transparent") {
      g.fillStyle = this.theme.bgcolor;
      g.fillRect(0, 0, out.width, out.height);
    }
    // Both layers are drawn through one transform so a cropped frame keeps its exact proportions.
    g.save();
    g.scale(out.width / width, out.height / height);
    g.translate(-left, -top);
    g.scale(1 / outputRatio, 1 / outputRatio);
    g.drawImage(this.canvas, 0, 0);
    g.drawImage(this.overlay, 0, 0);
    g.restore();
    drawLegends(g, out.width / width, this.legendsShown(), legendOpts, width, height);
    out.dpi = physical ? Math.round((outputRatio * width * 96) / physical.w) : null;
    this.exportRatio = null;
    this.showSearch = true;
    this.renderer.setPixelRatio((this.displayScale ?? 1) === 1 ? null : this.displayRatio());
    this.selected = selected;
    this.refreshHighlight();
    this.resize();
    this.renderNow(true);
    return out;
  }

  // Layout size of the canvas (a scaled canvas viewport does not change it).
  resize() {
    const r = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    this.view.resize(r.width, r.height);
    const dpr = this.pixelRatio();
    this.overlay.width = Math.round(r.width * dpr);
    this.overlay.height = Math.round(r.height * dpr);
    this.requestRender();
  }

  async load(text, { worker = false, name = null, format = "auto", treeIndex = 0 } = {}) {
    const t0 = performance.now();
    const detected = format === "auto" ? detectTreeFormat(text, name ?? "") : format;
    const timings = {};
    if (worker && detected !== "phyloxml") {
      const res = await runWorker(text, this.layout === "rectangular" || this.layout === "dendrogram", { format: detected, name, treeIndex });
      this.tree = res.tree;
      this.lay = res.lay;
      this.collapsed = new Uint8Array(res.tree.N);
      this.cladeIds = new Map();
      this.prebuilt = res.geom;
      Object.assign(timings, res.timings);
      if (this.layout !== "rectangular" && this.layout !== "dendrogram") delete timings.geometry;
    } else {
      let t = performance.now();
      this.tree = parseTree(text, { format: detected, name, treeIndex }).tree;
      timings.parse = performance.now() - t;
      this.collapsed = new Uint8Array(this.tree.N);
      this.cladeIds = new Map();
      t = performance.now();
      this.lay = layoutY(this.tree, this.collapsed, this.collapseHeight, this.collapseCentered);
      timings.layout = performance.now() - t;
      this.prebuilt = null;
    }
    this.source = { kind: "newick", name, ...(detected !== "newick" ? { format: detected, treeIndex } : {}), newick: text, ladderize: false, right: false };
    return this.finish(timings, t0);
  }

  loadTree(tree) {
    const t0 = performance.now();
    this.source = { kind: "widget" };
    const timings = {};
    this.tree = tree;
    this.collapsed = new Uint8Array(tree.N);
    this.cladeIds = new Map();
    let t = performance.now();
    this.lay = layoutY(tree, this.collapsed, this.collapseHeight, this.collapseCentered);
    timings.layout = performance.now() - t;
    this.prebuilt = null;
    return this.finish(timings, t0);
  }

  finish(timings, t0) {
    // The demo's circular layout and hidden tip labels suit its outer tracks only; a newly opened tree starts
    // from the usual presentation unless the user has changed it meanwhile.
    if (this.demoState) {
      const { layout, labels } = this.demoState;
      this.demoState = null;
      if (this.layout === layout.demo) this.layout = layout.before;
      this.layers = this.layers.map((l) => (l.id === labels && !l.visible ? { ...l, visible: true } : l));
    }
    this.branchLoaded = Float32Array.from(this.tree.branch);
    this.branchMode = { mode: "tree", value: null };
    this.meta = importedMeta(this.tree);
    this.branchSpec = null;
    this.legends = [];
    this.mapLegends = [];
    // Example data belongs to the example tree; the user's own tables stay and are joined to the new tree by their recommended key.
    this.extraData = new Map([...this.extraData].filter(([, d]) => !d.example));
    for (const ds of this.extraData.values()) delete ds.joinOpts;
    this.cladeColors = [];
    this.tipColors = [];
    this.rename = null;
    this.tipColorCache = null;
    this.wedgeStyles = new Map();
    this.wedgeRev++;
    this.history = { undo: [], redo: [] };
    this.rootOrigin = null;
    this.originalTree = this.tree;
    this.onTreeLoaded?.();
    if (this.branchColor || this.paint) this.setBranchColor(null);
    this.layers = this.layers
      .filter((l) => !LAYER_TYPES[l.type].node && !LAYER_TYPES[l.type].data && !isExtra(l.type))
      .map((l) => (l.params.mapped ? { ...l, params: defaultParams(l.type) } : l));
    this.activeLayer = null;
    this.attach(createScene(this.layout, this.tree, this.lay, this.prebuilt, this.openAngle, this.curvature, this.orient));
    this.prebuilt = null;
    if (timings.geometry == null) timings.geometry = this.scene.tGeometry;
    timings.index = this.scene.tIndex;
    this.selected = -1;
    this.search = { query: "", hits: new Int32Array(0), texts: null, kinds: null, cur: -1 };
    let t = performance.now();
    this.syncGeometry();
    this.renderer.setHighlight(EMPTY_HIGHLIGHT, null);
    this.refreshLayers();
    this.scene.fit(this.view, this.extraOuter);
    timings.upload = performance.now() - t;
    this.renderer.setHighlight({ ranges: [0, 1, 0, 0], path: new Float32Array(8) }, [0, 0]);
    this.renderNow(true);
    this.renderer.setHighlight(EMPTY_HIGHLIGHT, null);
    t = performance.now();
    this.renderNow(true);
    timings.firstRender = performance.now() - t;
    timings.init = performance.now() - t0;
    this.timings = timings;
    this.updatePanel();
    this.emitChange();
    return timings;
  }

  loadRandom(nTips, seed) {
    return this.load(randomNewick(nTips, seed));
  }

  // The geometry as plain segments with their rows (built on first use for the shared kind); drawing uses gpuGeom().
  get geom() {
    return this.scene?.geom ?? null;
  }

  gpuGeom() {
    return this.scene.gpuGeom ?? this.scene.geom;
  }

  // Hands the geometry to the renderer; geometry that does not depend on collapsed clades keeps its buffers and gets the new rows.
  syncGeometry() {
    this.renderer.setGeometry(this.gpuGeom(), this.lay);
  }

  attach(scene) {
    this.scene = scene;
    this.view.flip = !!scene.flipY;
    this.view.flipX = !!scene.flipX;
    this.wedgeNodes = scene.wedgeNodes;
  }

  setBranchColor(color) {
    this.branchColor = color;
    this.syncBranchColor();
  }

  // The branch colours the renderer and the exports use: the colour mapping with the colours of clades over it.
  // The colour gradient along a branch is not drawn on curved branches (R draws the colour of the child node there).
  effectiveBranchColor() {
    const base = this.branchColor?.gradient && this.curvature > 0 && this.curvatureAvailable ? { ...this.branchColor, gradient: null } : this.branchColor;
    return paintClades(this, base);
  }

  syncBranchColor() {
    this.paint = this.effectiveBranchColor();
    this.renderer.setBranchColor(this.paint ?? { static: hexRgba(this.theme.fgcolor) });
    this.inherited.clear();
    this.wedgeRev++;
    this.requestRender();
  }

  // Node columns of a data source: null is the tree's own attributes (`meta`: from the tree file or sent by R), an id is
  // that table of `extraData` joined to the tree by its key. Every mapping names its source, so layers can read different tables.
  textMeta(p) {
    return this.metaOf(p.source === "annotation" ? null : p.data);
  }

  metaOf(data) {
    return data == null ? this.meta : (this.tableJoin(data)?.meta ?? null);
  }

  // The column a field reference { data, field } points at, or null when the table, its join or the column is missing.
  columnOf(ref) {
    return ref?.field != null ? (this.metaOf(ref.data)?.columns.get(ref.field) ?? null) : null;
  }

  // The join of table `id` to the tree: { opts, meta, report, guess, error }. The key is the one set with joinTable(),
  // else the recommended one; the result is cached per table and shared by every layer that reads it.
  tableJoin(id) {
    const ds = this.extraData.get(id);
    if (!ds || !this.tree) return null;
    const hit = this.joinCache.get(id);
    if (hit && hit.tree === this.tree && hit.table === ds.table && hit.opts === (ds.joinOpts ?? null)) return hit.result;
    const result = joinResult(this.tree, ds.table, ds.joinOpts ?? null);
    this.joinCache.set(id, { tree: this.tree, table: ds.table, opts: ds.joinOpts ?? null, result });
    return result;
  }

  // Sets the join key of table `id` (left join by default; `opts` without a key returns to the recommended one).
  // Returns { ok, report, guess } and leaves the key unchanged when the join fails.
  joinTable(id, opts = null) {
    const ds = this.extraData.get(id);
    if (!ds || !this.tree) return { ok: false };
    const res = joinResult(this.tree, ds.table, opts);
    if (!res.meta) return { ok: false, report: res.report, guess: res.guess, error: res.error };
    ds.joinOpts = opts?.dataBy ? { ...res.opts } : null;
    this.joinCache.set(id, { tree: this.tree, table: ds.table, opts: ds.joinOpts, result: res });
    this.dataChanged(id);
    return { ok: true, report: res.report, guess: res.guess };
  }

  // Field references of the figure that read table `id`: colour mappings (by target key) and collapsed-clade fills.
  dataUses(id) {
    const reads = (ref) => !!ref && (ref.data ?? null) === id;
    const mappings = mapTargets(this).filter((key) => reads(specOf(this, key)));
    const wedges = [...this.wedgeStyles].filter(([, st]) => reads(st.fillBy)).map(([v]) => v);
    const layers = this.layers.filter((l) => l.params.data === id || mappings.includes(l.id)).map((l) => l.id);
    return { mappings, wedges, layers };
  }

  // Whether node mappings read table `id` through its join (outer layers and pies read its rows by a key of their own).
  mapsFrom(id) {
    const u = this.dataUses(id);
    return u.mappings.length > 0 || u.wedges.length > 0 || this.layers.some((l) => l.type === "annotation_text" && l.params.data === id);
  }

  // After table `id` (or only its columns `fields`) changed: rebuilds the layers, colour scales and fills that read it, nothing else.
  dataChanged(id, fields = null) {
    const uses = this.dataUses(id);
    const reads = (ref) => !!ref && (ref.data ?? null) === id && (!fields || fields.has(ref.field));
    const remap = new Set(uses.mappings.filter((key) => reads(specOf(this, key))));
    const wedges = uses.wedges.some((v) => reads(this.wedgeStyles.get(v).fillBy));
    // Layers recoloured by remap() are rebuilt there; here only the layers that read the table's rows or text.
    const layers = uses.layers.filter((lid) => !remap.has(lid) || layerById(this.layers, lid).params.data === id).filter((lid) => !fields || layerReads(layerById(this.layers, lid).params, fields));
    if (wedges) {
      this.wedgeRev++;
      this.wedgeRaw.key = null;
    }
    if (layers.length) this.refreshLayers(layers);
    if (remap.size) this.remap(true, remap);
    else if (wedges) this.refreshScale();
    if (wedges) this.refreshLegends();
    this.requestRender();
    this.updatePanel();
    this.emitChange();
    return layers;
  }

  // Every table of the figure that the user can look at and edit: one registry, shared by all layers.
  dataTables() {
    const out = [...this.extraData.values()].map((ds) => ({
      id: ds.id,
      name: ds.name ?? ds.id,
      title: ds.title ?? null,
      fileName: ds.file ?? ds.name ?? ds.id,
      example: ds.example ?? null,
      builtin: ds.builtin ?? null,
      path: ds.path ?? null,
      table: ds.table,
    }));
    // Shown names: the title of example data, else the file name without its extension; repeated names get a number.
    const labels = displayLabels(out.map((x) => x.title ?? x.name), out.map((x) => !!x.title));
    return out.map((x, i) => ({ ...x, label: labels[i] }));
  }

  // The tree file's own data (nodes, branches, embedded attributes), read-only.
  treeTables() {
    return this.tree ? treeTables(this.tree, this.meta, this.source, this.branchLoaded) : [];
  }

  // Statistics of the tree file (cached per tree; lengths as loaded).
  treeStats() {
    return this.tree ? treeStats(this.tree, this.branchLoaded) : null;
  }

  editedFiles() {
    return uniqueEditedFiles(this.dataTables());
  }

  // Source file path of an imported table (browsers do not reveal it): used by the generated R code.
  setDataPath(id, path) {
    const value = String(path ?? "").trim();
    if (value && /^[A-Za-z]:\\fakepath/i.test(value)) return false;
    const ds = this.extraData.get(id);
    if (!ds) return false;
    ds.path = value || null;
    this.emitChange();
    return true;
  }

  // Adds a table to the registry (never replacing another one) and returns its id; imports and examples both come here.
  addTable(fields, id = null) {
    if (id == null) {
      let k = this.extraData.size;
      do id = `t${++k}`;
      while (this.extraData.has(id));
    }
    this.extraData.set(id, { id, sheet: null, ...fields });
    return id;
  }

  // Loads one of the example tables (examples.js) like any imported table; the tip table gets its documented key.
  loadExample(key) {
    const e = exampleOf(key);
    if (!e || !this.tree) return false;
    const table = tableFromText(exampleText(key), e.file);
    this.addTable({ name: e.file, file: e.file, format: "csv", table, builtin: e.file, example: key, title: e.title }, key);
    if (e.role === "tree") this.joinTable(key, { treeBy: e.treeBy ?? "node", dataBy: e.dataBy ?? "node", join: "left" });
    else {
      this.updatePanel();
      this.emitChange();
    }
    return true;
  }

  // Replaces the contents of a table (another sheet of the workbook): same id, so layers and the join follow it.
  replaceTable(id, table) {
    const ds = this.extraData.get(id);
    if (!ds) return false;
    ds.table = table;
    ds.sheet = table.sheet ?? null;
    ds.edited = false;
    if (ds.joinOpts && !table.columns.some((c) => c.name === ds.joinOpts.dataBy)) ds.joinOpts = null;
    this.dataChanged(id);
    return true;
  }

  // Removes a table. Layers and mappings that read it keep their reference, draw nothing from it and report that the
  // table is gone until another source is chosen; no other table takes its place.
  removeTable(id) {
    if (!this.extraData.has(id)) return false;
    if (this.rename?.table === id) this.rename = null;
    this.extraData.delete(id);
    this.joinCache.delete(id);
    this.dataChanged(id);
    return true;
  }

  // Replaces a table by its edited copy and refreshes only what depends on the changed columns: no layout, and only the
  // affected layers' GPU data. Returns { ok, report } with ok = false (nothing changed) when the join fails.
  applyTableEdit(id, table, changed) {
    const ds = this.extraData.get(id);
    if (!this.tree || !ds) return { ok: false };
    const before = this.tableJoin(id);
    const res = joinResult(this.tree, table, ds.joinOpts ?? null);
    // A table the figure maps from keeps a valid join: an edit that breaks it (duplicate keys) is refused.
    if (before?.meta && !res.meta && this.mapsFrom(id)) return { ok: false, report: res.report };
    ds.table = table;
    ds.edited = !!table.edited;
    this.joinCache.set(id, { tree: this.tree, table, opts: ds.joinOpts ?? null, result: res });
    const key = res.opts?.dataBy;
    const keyChanged = !before?.meta || !res.meta || changed.includes(key) || before.opts?.dataBy !== key;
    const { name } = joinNames(table.columns.map((c) => c.name), key);
    const fields = new Set(changed.flatMap((n) => [n, name(n)]));
    const ids = this.dataChanged(id, keyChanged ? null : fields);
    return { ok: true, report: res.report, layers: this.layerStatus(ids) };
  }

  layerStatus(ids) {
    return ids.map((id) => ({ id, type: layerById(this.layers, id).type, error: this.built.get(id)?.error ?? null, warnings: this.built.get(id)?.warnings ?? [] })).filter((x) => x.error || x.warnings.length);
  }

  clearColorBy(key) {
    if (key === "branch") {
      this.branchSpec = null;
      this.setBranchColor(null);
    } else this.patchLayer(key, { colorBy: null, mapped: false, rgba: null });
  }

  setColorBy(key, spec) {
    if (!spec) this.clearColorBy(key);
    else if (key === "branch") this.branchSpec = spec;
    else this.patchLayer(key, { colorBy: spec, mapped: true, rgba: null, ...("inherit" in layerById(this.layers, key).params ? { inherit: false } : {}) });
    this.remap();
    this.emitChange();
  }

  setBranchStatic(rgba) {
    this.branchSpec = null;
    this.setBranchColor(rgba ? { static: rgba } : null);
    this.remap(false);
    this.emitChange();
  }

  setWedgeStyle(patch) {
    this.wedgeRev++;
    this.wedgeExplicit = { ...this.wedgeExplicit, ...patch };
    this.wedgeStyle = { ...this.wedgeStyle, ...patch };
    if (patch.fill) this.refreshScale();
    this.renderer.setWedgeStyle(this.wedgeStyle);
    this.requestRender();
    this.emitChange();
  }

  // The shared fill goes back to the colours of the tips.
  clearWedgeFill() {
    const { fill, ...rest } = this.wedgeExplicit;
    this.wedgeExplicit = rest;
    this.wedgeRev++;
    this.applyTheme(this.theme, this.themeExplicit);
    this.refreshScale();
    this.refreshLegends();
    this.emitChange();
  }

  // Legends this panel draws itself: none when the figure gathers the legends of its panels in a legend area.
  legendsShown() {
    return this.legendExternal ? [] : this.legends;
  }

  // All legends of the figure, in display order; hidden ones stay in the list (marked) so they can be shown again.
  refreshLegends() {
    this.legends = arrangeLegends(dedupeLegends([...(this.mapLegends ?? []), ...this.wedgePack().legends, ...this.extraLegends()]), this.legend);
  }

  setLegend(patch) {
    const moved = patch.position && patch.position !== this.legend.position;
    if (moved) this.legendScroll = [0, 0];
    const { relative, ...unshifted } = this.legend;
    this.legend = { ...(moved ? unshifted : this.legend), ...patch };
    if (patch.titles) {
      this.mapLegends = (this.mapLegends ?? []).map((l) => ({ ...l, title: this.legend.titles[l.field] ?? l.field }));
      this.mapSig = mappingSignature(this.mapLegends);
    }
    this.refreshLegends();
    this.requestRender();
    this.emitChange();
  }

  // With apply=false only the legend is refreshed; colours already computed on the R side are kept. `only` (a set of
  // target keys) recolours just those targets: the mappings of other tables keep their colours and layers.
  remap(apply = true, only = null) {
    const { colors, legends, gradient } = computeMappings(this, apply ? (only ?? true) : false);
    this.mapLegends = legends;
    this.mapSig = mappingSignature(legends);
    this.refreshLegends();
    if (!apply && this.branchColor?.rgba && (gradient || this.branchColor.gradient)) this.setBranchColor({ ...this.branchColor, gradient });
    if (apply) {
      if (colors.branch) this.setBranchColor({ rgba: colors.branch, gradient });
      // A mapping whose table or column is gone draws the fixed colour until another source is chosen.
      const lost = mapTargets(this).filter((key) => (!only || only.has(key)) && !colors[key] && specOf(this, key) && !this.columnOf(specOf(this, key)));
      if (lost.includes("branch") && this.branchColor?.rgba) this.setBranchColor(null);
      for (const key of lost) if (key !== "branch" && layerById(this.layers, key).params.rgba) this.patchLayer(key, { rgba: null });
      for (const key of Object.keys(colors)) {
        if (key !== "branch") this.patchLayer(key, { rgba: colors[key], mapped: true });
      }
      this.refreshLayers([...Object.keys(colors), ...lost]);
    }
    this.requestRender();
  }

  // Whether the branches or any layer map a colour from data.
  get hasMappings() {
    return mapTargets(this).some((key) => specOf(this, key));
  }

  rebuild(keepGeometry = false) {
    this.lay = layoutY(this.tree, this.collapsed, this.collapseHeight, this.collapseCentered);
    const kept = keepGeometry && this.scene?.gpuGeom?.yref ? this.scene.gpuGeom : undefined;
    this.attach(createScene(this.layout, this.tree, this.lay, kept, this.openAngle, this.curvature, this.orient, true));
    this.syncGeometry();
    this.refreshHighlight();
    this.refreshLayers();
    this.refreshLegends();
  }

  patchLayer(id, patch) {
    this.layers = updateLayer(this.layers, id, patch);
  }

  // Rebuilds the GPU data of the geometry layers (all, or only those in `ids`) and uploads it in layer order.
  refreshLayers(ids = null) {
    const { scene, tree, lay } = this;
    this.resolveLayerColors();
    const live = new Set(this.layers.map((l) => l.id));
    for (const id of this.built.keys()) if (!live.has(id)) this.built.delete(id);
    for (const layer of this.layers) {
      if (ids && !ids.includes(layer.id) && this.built.has(layer.id)) continue;
      const type = LAYER_TYPES[layer.type];
      if (type.geometry) {
        const built = buildLayerGeometry(scene, tree, lay, layer, this.wedgeMode);
        if (built) this.built.set(layer.id, built);
        else this.built.delete(layer.id);
      } else if (layer.type === "link") {
        this.built.set(layer.id, { paths: linkPaths(scene, tree, lay, { ...layer.params, aspect: this.panelAspect() }) });
      } else if (layer.type === "node_pie") {
        this.built.set(layer.id, buildPie(this, layer));
      } else if (layer.type === "node_range") {
        this.built.set(layer.id, { draws: nodeRangeDraws(scene, tree, lay, this.meta, layer, layer.params.linewidth * LINEWIDTH_PX, this.branchMode), rings: [], covered: -1 });
      } else if (type.scope === "targets") {
        this.built.set(layer.id, { targets: textTargets(tree, lay, this.textMeta(layer.params), layer.params) });
      } else if (type.rendering === "gl") {
        const p = layer.params;
        const only = layer.type === "root_point" ? [tree.root] : (p.nodes ?? null);
        const group = pointGroup(scene, tree, lay, p, layer.type !== "tip_points", only, layer.id);
        this.built.set(layer.id, { group });
      }
    }
    // Outer tracks depend on each other (track order, shared value scales), so they are rebuilt together.
    const extraIds = this.layers.filter((l) => isExtra(l.type)).map((l) => l.id);
    if (extraIds.length && (!ids || ids.some((id) => extraIds.includes(id)))) {
      for (const id of extraIds) this.built.delete(id);
      const extra = buildExtra(this);
      for (const [id, b] of extra) this.built.set(id, b);
      this.extraOuter = extra.outer ?? 0;
    } else if (!extraIds.length) {
      this.extraOuter = 0;
      this.extraCache?.clear();
    }
    const draws = [];
    const groups = [];
    const fills = [];
    const pies = [];
    const covered = new Set();
    for (const layer of this.layers) {
      const b = this.built.get(layer.id);
      if (!b) continue;
      if (b.fill) fills.push({ owner: layer.id, fill: b.fill });
      if (b.pies) pies.push(b.pies);
      if (b.group) groups.push(b.group);
      for (const d of b.draws ?? []) draws.push({ ...d, owner: layer.id });
      for (const d of b.over ?? []) draws.push({ ...d, owner: `${layer.id}:over` });
      if (b.covered >= 0) covered.add(b.covered);
    }
    this.coveredWedges = covered;
    this.renderer.setAnnotations(draws);
    this.renderer.setMarks(groups);
    this.renderer.setFills(fills);
    this.renderer.setPies(pies);
    this.refreshLegends();
  }

  // Legends of the visible outer annotation and node pie layers, in layer order, after the mapped-colour legends.
  extraLegends() {
    const out = [];
    for (const layer of this.layers) {
      if (!(isExtra(layer.type) || layer.type === "node_pie") || !layer.visible) continue;
      for (const lg of this.built.get(layer.id)?.legends ?? []) out.push({ ...lg, extra: true, layer: layer.id, defaultTitle: lg.title, title: this.legend?.titles?.[lg.field] ?? lg.title });
    }
    return out;
  }

  // Replaces the layer stack; `rebuild` lists the layers whose geometry changed.
  setLayers(layers, rebuild = null) {
    this.layers = layers;
    if (this.activeLayer && !layerById(layers, this.activeLayer)) this.activeLayer = null;
    this.refreshLayers(rebuild);
    if (this.hasMappings) this.remap();
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  addLayer(type, params = {}, { visible = true, at } = {}) {
    const layer = makeLayer(type, params, { visible });
    this.activeLayer = layer.id;
    this.setLayers(addLayer(this.layers, layer, at), [layer.id]);
    return layer;
  }

  removeLayer(id) {
    this.setLayers(removeLayer(this.layers, id));
  }

  moveLayer(id, dir) {
    if (!canMove(this.layers, id, dir)) return;
    const layers = this.layers.map(l => isExtra(l.type) && l.params.track == null && this.built.get(l.id)?.track != null
      ? { ...l, params: { ...l.params, track: this.built.get(l.id).track } } : l);
    this.setLayers(moveLayer(layers, id, dir), []);
  }

  setLayerVisible(id, visible) {
    this.setLayers(setVisible(this.layers, id, visible), [id]);
  }

  // Selecting a layer only changes the GUI: the plot, its configuration and the R code stay as they are.
  selectLayer(id) {
    this.activeLayer = id && layerById(this.layers, id) ? id : null;
    this.emitChange({ ui: true });
  }

  // Parameter change of one layer: geometry layers are rebuilt, overlay layers only repainted.
  setLayerParams(id, patch) {
    if ("color" in patch || "colorRgba" in patch) patch = { ...patch, autoColor: false };
    if ("boxFill" in patch || "boxRgba" in patch) patch = { ...patch, autoBoxFill: false };
    this.patchLayer(id, patch);
    if (this.hasMappings && "inherit" in patch) this.remap();
    this.refreshLayers([id]);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  layersAt(v, type) {
    const key = LAYER_TYPES[type].nodeKey;
    return this.layers.filter((l) => l.type === type && (key === "node" ? l.params.node === v : key === "pairs" ? l.params.pairs.some((p) => p.includes(v)) : l.params.nodes.length === 1 && l.params.nodes[0] === v));
  }

  // The layer the node popover edits: the selected layer when it sits at the node, else the topmost one there.
  layerAt(v, type) {
    const here = this.layersAt(v, type);
    return here.find((l) => l.id === this.activeLayer) ?? here.at(-1) ?? null;
  }

  // A visible internal node with exactly two children (add_balance_highlight needs one).
  isBinary(v) {
    const t = this.tree;
    if (!(v >= t.n) || this.lay.hidden[v] || this.collapsed[v]) return false;
    const a = t.firstChild[v];
    return a >= 0 && t.nextSibling[a] >= 0 && t.nextSibling[t.nextSibling[a]] < 0;
  }

  addHighlight(v, style = {}) {
    if (v < 0) return null;
    return this.addLayer("highlight", { ...style, node: v });
  }

  addCladeLabel(v, label, style = {}) {
    if (v < 0) return null;
    return this.addLayer("clade_label", { ...style, nodes: [v], label });
  }

  // adjust_tree_rotation(): the picture is turned clockwise by `angle` degrees and then mirrored; only the layout is rebuilt.
  applyOrientation(orient) {
    this.orient = normalizeOrient(orient);
    if (!this.tree) return;
    this.cancelMotion();
    this.rebuild();
    this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
  }

  setOrientation(patch) {
    const next = normalizeOrient({ ...this.orient, ...patch });
    if (next.angle === this.orient.angle && next.mirror === this.orient.mirror) return;
    this.applyOrientation(next);
    this.emitChange();
  }

  setLayout(name) {
    if (!LAYOUTS.includes(name) || name === this.layout) return;
    this.layout = name;
    // The rectangular family turns in quarter turns only.
    if (LINEAR_LAYOUTS.includes(name)) this.orient = normalizeOrient({ ...this.orient, angle: Math.round(this.orient.angle / 90) * 90 });
    if (!this.tree) return;
    this.cancelMotion();
    this.rebuild();
    this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  applyLineWidth(w) {
    this.lineWidth = w > 0 ? w : "auto";
    this.renderer.setLineWidth(this.lineWidth === "auto" ? 0 : this.lineWidth * GG_PT);
    this.requestRender();
  }

  // adjust_size(): the plotting area's size (R keeps 50 by 50 mm unless it is set); here only its shape matters, as the
  // aspect of the area the fitted tree fills, and as the panel the links' curves are bent in.
  applyPanel(panel) {
    this.figure = panel && (panel.width || panel.height) ? { width: panel.width ?? null, height: panel.height ?? null, unit: panel.unit ?? "mm" } : null;
    const p = this.figure;
    this.view.aspect = p?.width && p?.height ? p.width / p.height : null;
  }

  panelAspect() {
    return this.view.aspect ?? 1;
  }

  setPanel(panel) {
    this.applyPanel(panel);
    if (!this.tree) return;
    this.cancelMotion();
    this.refreshLayers(this.layers.filter((l) => l.type === "link").map((l) => l.id));
    this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  resolveLayerColors() {
    for (const { type, params: p } of this.layers) {
      if (p.autoColor && !p.mapped && !p.colorBy) {
        p.color = (TEXT_LAYER_TYPES.includes(type) && this.font.color) || (this.theme ?? THEME_DEFAULT).fgcolor;
        p.colorRgba = hexRgba(p.color);
      }
      if (p.autoBoxFill) {
        p.boxFill = (this.theme ?? THEME_DEFAULT).bgcolor;
        p.boxRgba = p.boxFill === "transparent" ? [0, 0, 0, 0] : [...hexRgb(p.boxFill), 255];
      }
    }
  }

  refreshThemeColors() {
    this.resolveLayerColors();
    for (const layer of this.layers) {
      if (layer.type !== "clade_label") continue;
      const built = this.built.get(layer.id);
      if (!built) continue;
      const p = layer.params;
      for (const text of built.texts ?? []) {
        text.rgba = p.colorRgba;
        text.box = p.box ? p.boxRgba : null;
      }
      if (!p.barRgba && p.autoColor) for (const d of built.draws ?? []) {
        const c = p.colorRgba.map(v => v / 255);
        for (let i = 0; i < 4; i++) d.color[i] = c[i];
      }
    }
    this.renderer.updateMarkColors();
    this.requestRender();
  }

  // The global text style (family, size, colour, bold, italic); layers override it with their own settings.
  applyFont(font) {
    this.font = normalizeFont(font);
    if (this.tree) this.refreshThemeColors();
    else this.requestRender();
  }

  setFont(patch) {
    const before = JSON.stringify(this.font);
    this.applyFont({ ...this.font, ...patch });
    if (JSON.stringify(this.font) !== before) this.emitChange();
  }

  // What a text layer draws with: its settings over the global style (size "auto" and a missing colour follow it).
  textStyle(params) {
    return { ...params, ...textStyle(this.font, params) };
  }

  fontCss(style, px) {
    return fontCss(style, px);
  }

  applyTheme(theme, explicit = theme) {
    this.themeExplicit = { ...explicit };
    this.theme = { ...THEME_DEFAULT, ...theme, ...automaticColors(this.appearance, this.themeExplicit) };
    const darkCanvas = automaticColors(this.appearance, { bgcolor: this.theme.bgcolor }).fgcolor === "#F2F3F5";
    this.wedgeStyle = { ...WEDGE_DEFAULT, ...(darkCanvas ? { fill: "#707681", border: "#C5CAD3" } : {}), ...this.wedgeExplicit };
    this.renderer.setWedgeStyle(this.wedgeStyle);
    this.renderer.setBackground(this.theme.bgcolor === "transparent" ? [0, 0, 0, 0] : hexRgb(this.theme.bgcolor));
    if (!this.branchColor) this.syncBranchColor();
    this.requestRender();
  }

  setAppearance(actual) {
    this.appearance = actual;
    this.applyTheme(this.theme, this.themeExplicit);
    if (this.tree) this.refreshThemeColors();
    if (this.tree) this.emitChange();
  }

  setTheme(patch) {
    this.applyTheme({ ...this.theme, ...patch }, { ...this.themeExplicit, ...patch });
    if (this.tree) this.refreshThemeColors();
    this.emitChange();
  }

  applyBranchLine(style) {
    this.branchLine = { linetype: "solid", lineend: "round", ...style };
    this.renderer.setBranchStyle({ dash: LINETYPES[linetypeName(this.branchLine.linetype)], cap: this.branchLine.lineend });
    this.requestRender();
  }

  setBranchLine(patch) {
    this.applyBranchLine({ ...this.branchLine, ...patch });
    this.emitChange();
  }

  setLineWidth(w) {
    const prev = this.lineWidth;
    this.applyLineWidth(w);
    if (this.lineWidth !== prev) this.emitChange();
  }

  // Everything indexed by node follows the nodes to their places in `next`, the edited tree. nodeMap[old] is the new index
  // of a node (-1: the node is gone), from[new] the old node whose annotation record the new node takes (-1: none) and
  // keep[old] the new index of a node whose clade is unchanged (-1: changed). `loaded` replaces the loaded branch lengths.
  remapState(next, nodeMap, from, keep = nodeMap, loaded = null) {
    const oldN = this.tree.N;
    const newN = next.N;
    const record = (arr, w = 1, fill = 0) => {
      const out = new arr.constructor(newN * w);
      if (fill !== 0) out.fill(fill);
      for (let u = 0; u < newN; u++) {
        const src = from[u];
        if (src >= 0) for (let k = 0; k < w; k++) out[u * w + k] = arr[src * w + k];
      }
      return out;
    };
    const bound = (arr) => {
      const out = new arr.constructor(newN);
      for (let v = 0; v < oldN; v++) if (keep[v] >= 0) out[keep[v]] = arr[v];
      return out;
    };
    this.collapsed = bound(this.collapsed);
    this.cladeIds = new Map([...this.cladeIds].map(([v, id]) => [keep[v], id]).filter(([v]) => v >= 0));
    this.cladeRev++;
    this.branchLoaded = loaded ?? record(this.branchLoaded);
    if (this.branchColor?.rgba) this.branchColor = { ...this.branchColor, rgba: record(this.branchColor.rgba, 4), gradient: null };
    const recordMeta = (meta) => {
      const columns = new Map();
      for (const [name, col] of meta.columns) {
        const c = { ...col };
        for (const key of ["num", "lo", "hi"]) if (col[key]) c[key] = record(col[key], 1, NaN);
        if (col.str) c.str = record(col.str, 1, null);
        if (col.raw) c.raw = record(col.raw, 1, null);
        columns.set(name, c);
      }
      return { ...meta, columns };
    };
    if (this.meta) this.meta = recordMeta(this.meta);
    // Joined tables follow their nodes as well (R joins before the topology edits), so a node-number key keeps its rows.
    const joins = new Map();
    for (const [id, hit] of this.joinCache) {
      if (hit.tree === this.tree && hit.result.meta) joins.set(id, { ...hit, tree: next, result: { ...hit.result, meta: recordMeta(hit.result.meta) } });
    }
    this.joinCache = joins;
    const to = (v) => nodeMap[v];
    const layers = [];
    for (const l of this.layers) {
      const p = { ...l.params };
      if (p.rgba) p.rgba = record(p.rgba, 4);
      let gone = false;
      if (typeof p.node === "number" && p.node >= 0) {
        p.node = to(p.node);
        gone = p.node < 0;
      }
      if (Array.isArray(p.nodes)) {
        const mapped = p.nodes.map(to);
        const kept = mapped.map((v) => v >= 0);
        if (p.values) p.values = p.values.filter((_, i) => kept[i]);
        p.nodes = mapped.filter((v) => v >= 0);
        if (l.type === "clade_label" && p.nodes.length !== mapped.length) gone = true;
      }
      if (Array.isArray(p.pairs)) {
        p.pairs = p.pairs.map(([a, b]) => [to(a), to(b)]).filter(([a, b]) => a >= 0 && b >= 0);
        if (!p.pairs.length) gone = true;
      }
      if (!gone) layers.push({ ...l, params: p });
    }
    this.layers = layers;
    if (this.activeLayer && !layerById(layers, this.activeLayer)) this.activeLayer = null;
    this.cladeColors = mapCladeRules(this.cladeColors, (v) => keep[v]);
    this.tipColors = mapTipRules(this.tipColors, (v) => keep[v]);
    this.tipColorCache = null;
    this.wedgeStyles = new Map([...this.wedgeStyles].map(([v, st]) => [keep[v], st]).filter(([v]) => v >= 0));
    this.selected = this.selected >= 0 ? nodeMap[this.selected] : -1;
    this.search = { query: "", hits: new Int32Array(0), texts: null, kinds: null, cur: -1 };
    this.tree = next;
  }

  // Everything indexed by node follows the nodes to their new places after the tree was reordered.
  permuteState(next, perm) {
    const from = new Int32Array(perm.length);
    for (let v = 0; v < perm.length; v++) from[perm[v]] = v;
    this.remapState(next, perm, from, perm);
  }

  // ape::ladderize(): children ordered by clade size (right = TRUE: largest first); off restores the loaded order.
  applyLadderize(on, right = false) {
    const mode = on ? (right ? "right" : "left") : "original";
    const { tree: next, perm } = reorderTree(this.tree, mode);
    this.permuteState(next, perm);
    this.source = { ...this.source, ladderize: on, right };
  }

  setLadderize(on, right = this.source.right ?? false) {
    if (!this.tree || (!!on === !!this.source.ladderize && !!right === !!this.source.right)) return;
    this.cancelMotion();
    this.applyLadderize(on, right);
    this.rebuild();
    if (this.hasMappings) this.remap(false);
    this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  // ---- Topology edits, local styles and their history ----

  // How the children are ordered (see reorderTree): ladderize on top of the loaded order.
  orderMode() {
    return this.source.ladderize ? (this.source.right ? "right" : "left") : "original";
  }

  // A reference to node v for the configuration and the R code: its id in a widget session, otherwise two tips whose
  // most recent common ancestor it is.
  nodeRef(v) {
    const t = this.tree;
    if (this.source.kind === "widget") return idOf(t, v);
    const lo = v < t.n ? v : t.tipLo[v];
    const hi = v < t.n ? v : lo + t.tipCount[v] - 1;
    return [labelOf(t, lo), labelOf(t, hi)];
  }

  // The references used by the edit log are resolved against the tree as it was at that step.
  resolveRef(ref) {
    return nodeResolver(this.tree, this.source)(ref);
  }

  // Everything an edit changes, by reference (the arrays are replaced, not changed in place), for undo and redo.
  snapshotEdit() {
    return {
      tree: this.tree,
      collapsed: this.collapsed,
      branchLoaded: this.branchLoaded,
      branchMode: { ...this.branchMode },
      branchColor: this.branchColor,
      meta: this.meta,
      joinCache: this.joinCache,
      layers: this.layers,
      activeLayer: this.activeLayer,
      selected: this.selected,
      cladeColors: this.cladeColors,
      tipColors: this.tipColors,
      rename: this.rename,
      wedgeStyles: this.wedgeStyles,
      cladeIds: this.cladeIds,
      curvature: this.curvature,
      source: this.source,
    };
  }

  // kind "tree" restores the tree and everything bound to its nodes; "style" only the local styles and the curvature.
  restoreEdit(snap, kind) {
    this.cancelMotion();
    this.cladeRev++;
    if (kind === "style") {
      Object.assign(this, { cladeColors: snap.cladeColors, tipColors: snap.tipColors, rename: snap.rename, wedgeStyles: snap.wedgeStyles, cladeIds: snap.cladeIds, curvature: snap.curvature });
      this.tipColorCache = null;
      this.refreshScale();
      this.afterStyleEdit(true);
      return;
    }
    Object.assign(this, { tree: snap.tree, collapsed: snap.collapsed, branchLoaded: snap.branchLoaded, branchColor: snap.branchColor, meta: snap.meta, joinCache: snap.joinCache, layers: snap.layers, activeLayer: snap.activeLayer, selected: snap.selected, cladeColors: snap.cladeColors, tipColors: snap.tipColors, rename: snap.rename, wedgeStyles: snap.wedgeStyles, cladeIds: snap.cladeIds, curvature: snap.curvature, source: snap.source });
    this.tipColorCache = null;
    this.search = { query: "", hits: new Int32Array(0), texts: null, kinds: null, cur: -1 };
    this.afterTreeEdit(snap.branchMode, false);
  }

  record(kind, before, after) {
    const h = this.history;
    h.undo.push({ kind, before, after });
    if (h.undo.length > 50) h.undo.shift();
    h.redo.length = 0;
    this.onHistory?.();
  }

  // Records a style edit that was previewed step by step (a colour or slider being dragged) as one history step.
  commitStyleEdit(before) {
    this.record("style", before, this.snapshotEdit());
  }

  get canUndo() {
    return this.history.undo.length > 0;
  }

  get canRedo() {
    return this.history.redo.length > 0;
  }

  undo() {
    const step = this.history.undo.pop();
    if (!step) return false;
    this.history.redo.push(step);
    this.restoreEdit(step.before, step.kind);
    this.onHistory?.();
    return true;
  }

  redo() {
    const step = this.history.redo.pop();
    if (!step) return false;
    this.history.undo.push(step);
    this.restoreEdit(step.after, step.kind);
    this.onHistory?.();
    return true;
  }

  // After the tree was edited: depths for the branch-length mode, geometry, annotation legends and view.
  afterTreeEdit(mode, fit = true) {
    this.branchMode = { mode: mode.mode, value: mode.value };
    refreshDepths(this.tree, branchLengthsFor(this.tree, this.branchLoaded, mode.mode, mode.value, this.meta));
    this.rebuild();
    // The new root and the node added on a branch have no annotation record: their colours come from the mapping again.
    if (this.hasMappings) this.remap(true);
    this.syncBranchColor();
    if (fit) this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  // Colours of clades and tip labels only repaint: no layout, no geometry.
  afterStyleEdit(rebuildScene = false) {
    if (rebuildScene && this.tree) this.rebuildScene();
    this.syncBranchColor();
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  // adjust_rotate(): the first child of internal node v moves to the end.
  rotateNode(v, times = 1) {
    const t = this.tree;
    if (!(v >= t.n && v < t.N)) return false;
    const kids = this.childCount(v);
    if (kids < 2) return false;
    const before = this.snapshotEdit();
    this.cancelMotion();
    const rot = new Int32Array(t.N);
    if (t.rot) rot.set(t.rot);
    rot[v] = (((rot[v] + times) % kids) + kids) % kids;
    const { tree: next, perm } = reorderTree({ ...t, rot }, this.orderMode());
    this.permuteState(next, perm);
    this.afterTreeEdit(this.branchMode, false);
    this.record("tree", before, this.snapshotEdit());
    return true;
  }

  childCount(v) {
    let kids = 0;
    for (let c = this.tree.firstChild[v]; c >= 0; c = this.tree.nextSibling[c]) kids++;
    return kids;
  }

  // Sets the rotations of the internal nodes ([{ node, times }]) and reorders the children; no rebuild.
  setRotations(list) {
    const t = this.tree;
    const rot = new Int32Array(t.N);
    for (const { node, times } of list) {
      const kids = this.childCount(node);
      if (kids >= 2) rot[node] = ((times % kids) + kids) % kids;
    }
    const same = t.rot ? t.rot.every((x, v) => x === rot[v]) : rot.every((x) => x === 0);
    if (same) return false;
    const { tree: next, perm } = reorderTree({ ...t, rot }, this.orderMode());
    this.permuteState(next, perm);
    return true;
  }

  // Rotation counts of the internal nodes that have one, as node indices.
  rotations() {
    const out = [];
    const rot = this.tree?.rot;
    if (rot) for (let v = this.tree.n; v < this.tree.N; v++) if (rot[v]) out.push({ node: v, times: rot[v] });
    return out;
  }

  // The tree after an edit in the display order of the current settings, with the maps from the old tree (see remapState).
  // `keepCollapse`: true locates every clade again from the tips it keeps, false gives a tree without collapsed clades;
  // left out, clades whose tips are unchanged follow their nodes (a re-rooting moves no tip out of a clade it keeps).
  adoptEdit(edited, keepCollapse) {
    const { tree: shown, perm } = reorderTree(edited.tree, this.orderMode());
    const oldN = this.tree.N;
    const nodeMap = new Int32Array(oldN);
    const keep = new Int32Array(oldN);
    for (let v = 0; v < oldN; v++) {
      nodeMap[v] = edited.alive[v] >= 0 ? perm[edited.alive[v]] : -1;
      keep[v] = edited.keep[v] >= 0 ? perm[edited.keep[v]] : -1;
    }
    const from = new Int32Array(edited.tree.N);
    const loaded = new Float32Array(edited.tree.N);
    for (let b = 0; b < edited.tree.N; b++) {
      from[perm[b]] = edited.from[b];
      loaded[perm[b]] = edited.loaded[b];
    }
    // Tip colours given to a clade whose tips change keep their tips.
    const t = this.tree;
    this.tipColors = this.tipColors.map((r) => (r.node != null && keep[r.node] < 0 ? { labels: tipLabelsOf(t, r.node), color: r.color } : r));
    const inherited = keepCollapse ? inheritClades(t, shown, nodeMap, this.cladeRecords()) : null;
    const styles = this.wedgeStyles;
    this.remapState(shown, nodeMap, from, keep, loaded);
    this.cladeDropped = inherited?.dropped ?? [];
    if (keepCollapse === undefined) return;
    this.collapsed = new Uint8Array(shown.N);
    this.cladeIds = new Map();
    for (const c of inherited?.clades ?? []) {
      this.cladeIds.set(c.node, c.id);
      if (c.collapsed) this.collapsed[c.node] = 1;
      const style = styles.get(c.from);
      if (style) this.wedgeStyles.set(c.node, style);
    }
  }

  // ---- Clades: the ID of each collapsed node, kept while it is expanded so that collapsing it again finds the same ID ----

  // Every collapsed node has an ID: new ones are numbered in preorder past the highest one in use.
  syncCladeIds() {
    const { n, N } = this.tree;
    let next = 0;
    for (let v = n; v < N; v++) {
      if (!this.collapsed[v] || this.cladeIds.has(v)) continue;
      next ||= nextCladeNumber(this.cladeIds.values());
      this.cladeIds.set(v, `Clade_${next++}`);
    }
    this.cladeRev++;
  }

  // In preorder, with their state: what the clade logic reads.
  cladeRecords() {
    return [...this.cladeIds].sort((a, b) => a[0] - b[0]).map(([node, id]) => ({ node, id, collapsed: !!this.collapsed[node] }));
  }

  // The clades listed to the user: collapsed ones, also inside another collapsed one, and one kept on the root.
  clades() {
    return this.tree ? cladeEntries(this.tree, this.collapsed, this.cladeIds) : [];
  }

  cladeIdOf(v) {
    return this.cladeIds.get(v) ?? null;
  }

  // The effect of a table of tips and Clade IDs on this tree, without doing it.
  previewCladeMap(rows, options) {
    const { root } = this.tree;
    return resolveCladeMap(this.tree, rows, this.cladeRecords().map((c) => ({ node: c.node, id: c.id, listed: c.collapsed || c.node === root })), options);
  }

  // Applies the table as a whole, or, with a conflict, not at all, as one step of the history. Returns the report. With
  // `rows.colors` the tips get the branch colours of the file as tip rules of the clade colours, only where the colour drawn
  // after collapsing differs, so the mapping and its legend stay as they are; `rows.fills` give clades their fixed fill.
  applyCladeMap(rows, options) {
    const plan = this.previewCladeMap(rows, options);
    if (!plan.ok) return plan;
    const before = this.snapshotEdit();
    const collapsed = Uint8Array.from(this.collapsed);
    const ids = new Map(this.cladeIds);
    let styles = this.wedgeStyles;
    for (const c of plan.clades) {
      for (const [v, id] of ids) if (id === c.id && v !== c.node) ids.delete(v);
      ids.set(c.node, c.id);
      if (!c.root) collapsed[c.node] = 1;
      if (c.fill && !c.root) {
        if (styles === this.wedgeStyles) styles = new Map(styles);
        const { fillBy, ...own } = styles.get(c.node) ?? {};
        styles.set(c.node, { ...own, fill: c.fill });
      }
    }
    this.applyCollapse(() => {
      this.collapsed = collapsed;
      this.cladeIds = ids;
      if (styles !== this.wedgeStyles) {
        this.wedgeStyles = styles;
        this.wedgeRev++;
      }
    });
    if (this.wedgeStyles !== before.wedgeStyles) this.refreshLegends();
    const tc = plan.tipColors;
    if (tc?.nodes.length) {
      const now = this.tipBranchHex();
      const nodes = [];
      const hex = [];
      for (let i = 0; i < tc.nodes.length; i++) {
        if (now[tc.nodes[i]] === tc.hex[i]) continue;
        nodes.push(tc.nodes[i]);
        hex.push(tc.hex[i]);
      }
      plan.recolored = nodes.length;
      if (nodes.length) {
        this.cladeColors = withTipBranchColors(this.cladeColors, nodes, hex);
        this.afterStyleEdit();
      }
    }
    this.record("tree", before, this.snapshotEdit());
    return plan;
  }

  // The branch colour drawn for every tip, hidden tips included: "#RRGGBB", or "#RRGGBBAA" when not opaque.
  tipBranchHex() {
    const { n } = this.tree;
    const paint = this.paint;
    const text = (r, g, b, a) => `#${HEX_BYTE[r]}${HEX_BYTE[g]}${HEX_BYTE[b]}${a === 255 ? "" : HEX_BYTE[a]}`;
    const out = new Array(n);
    if (paint?.rgba) {
      const c = paint.rgba;
      for (let v = 0; v < n; v++) out[v] = text(c[v * 4], c[v * 4 + 1], c[v * 4 + 2], c[v * 4 + 3]);
    } else {
      const f = paint?.static ?? hexRgba(this.theme.fgcolor);
      out.fill(text(f[0], f[1], f[2], f[3] ?? 255));
    }
    return out;
  }

  // The fixed fill of the clade at v ("#RRGGBB"), or null when it is made of its tips' colours or mapped from data.
  wedgeFixedFill(v) {
    if (this.wedgeFillMode(v) !== "fixed") return null;
    const fill = this.wedgeStyles.get(v)?.fill ?? this.wedgeStyle.fill;
    return fill ? String(fill).toUpperCase() : null;
  }

  // Tip columns of every table the figure reads, for exporting with the clades: { data, field, kind, text(v) }; `data` is
  // null for the tree's own attributes. Values are written as the data hub shows them, so 001 stays 001.
  tipFields() {
    const out = [];
    const add = (data, meta) => {
      for (const [field, col] of meta?.columns ?? []) {
        if (col.kind === "num") out.push({ data, field, kind: "num", text: (v) => keyString("num", col.num[v]) ?? "" });
        else if (col.kind === "cat") out.push({ data, field, kind: "cat", text: (v) => (col.str[v] == null ? "" : String(col.str[v])) });
      }
    };
    add(null, this.meta);
    for (const id of this.extraData.keys()) add(id, this.tableJoin(id)?.meta);
    return out;
  }

  // A new ID for the clade at v: null when done, otherwise why not ("empty", "invalid", "duplicate").
  renameClade(v, id) {
    if (!this.cladeIds.has(v)) return "invalid";
    if (this.cladeIds.get(v) === id) return null;
    const problem = checkCladeId(id);
    if (problem) return problem;
    const { root } = this.tree;
    for (const [u, other] of this.cladeIds) if (other === id && u !== v && (this.collapsed[u] || u === root)) return "duplicate";
    const before = this.snapshotEdit();
    const ids = new Map(this.cladeIds);
    for (const [u, other] of ids) if (other === id) ids.delete(u);
    ids.set(v, id);
    this.cladeIds = ids;
    this.cladeRev++;
    this.afterStyleEdit();
    this.record("style", before, this.snapshotEdit());
    return null;
  }

  // The columns of the tips in table `data` (null: the attributes of the tree) for the clade summaries.
  cladeFields(data = null) {
    const meta = this.metaOf(data);
    if (!meta) return [];
    const out = [];
    for (const [name, col] of meta.columns) {
      if (col.kind === "num") out.push({ name, kind: "num", at: (v) => col.num[v] });
      else if (col.kind === "cat") out.push({ name, kind: "cat", at: (v) => col.str[v] ?? null });
    }
    return out;
  }

  // adjust_reroot(): the root moves to internal node v, or onto the branch above v (`position` of its length stays on
  // the side of v). Returns false when nothing changes.
  rerootAt(v, { branch = false, position = 0.5 } = {}) {
    if (!this.tree || !(v >= 0 && v < this.tree.N)) return false;
    const ref = this.nodeRef(v);
    let edited;
    try {
      edited = rerootTree(this.tree, this.branchLoaded, v, { branch, position });
    } catch {
      return false;
    }
    if (!edited) return false;
    const before = this.snapshotEdit();
    const log = this.source.reroots ?? [];
    const lastReroot = log.findLastIndex((s) => !s.remove);
    if (lastReroot < 0 || lastReroot < log.length - 1) this.rootOrigin = before;
    this.cancelMotion();
    this.adoptEdit(edited);
    this.tree.rootEdge = null;
    this.source = { ...this.source, reroots: [...(this.source.reroots ?? []), { ref, branch, position }] };
    this.afterTreeEdit(this.branchMode);
    this.record("tree", before, this.snapshotEdit());
    return true;
  }

  // remove_tip() / remove_clade(): tips given by label (or by index) and clades given by internal nodes are deleted for
  // good; nodes left with one child are merged into the child below them. Returns { ok } or { ok: false, error }.
  tipsByLabel(labels) {
    const t = this.tree;
    const want = new Set(labels);
    const index = new Map();
    const dup = new Set();
    for (let v = 0; v < t.n; v++) {
      const l = labelOf(t, v);
      if (!want.has(l)) continue;
      if (index.has(l)) dup.add(l);
      else index.set(l, v);
    }
    return { drop: new Set(index.values()), missing: labels.filter((l) => !index.has(l)), duplicated: [...dup] };
  }

  // The effect of deleting `labels` without doing it: { removed, remaining, merged } or { error, ... }.
  previewRemoval(labels) {
    if (!this.tree) return { error: "removeNone" };
    const found = this.tipsByLabel(labels);
    const base = { missing: found.missing, duplicated: found.duplicated };
    if (found.duplicated.length) return { ...base, error: "removeDuplicated" };
    if (!found.drop.size) return { ...base, error: "removeNone" };
    try {
      const plan = planRemoval(this.tree, found.drop);
      return { ...base, removed: plan.removed, remaining: plan.remaining, merged: plan.merged };
    } catch (e) {
      return { ...base, error: e.code ?? "removeNone" };
    }
  }

  removeTipLabels(labels, opts) {
    if (!this.tree) return { ok: false, error: "removeNone" };
    const found = this.tipsByLabel(labels);
    if (found.duplicated.length) return { ok: false, error: "removeDuplicated" };
    return this.applyRemoval(found.drop, { remove: "tip", tips: [...found.drop].sort((a, b) => a - b).map((v) => labelOf(this.tree, v)) }, opts);
  }

  // The tips not named in `labels`; the labels themselves must all be found.
  tipsExcept(labels) {
    const found = this.tipsByLabel(labels);
    const drop = new Set();
    for (let v = 0; v < this.tree.n; v++) if (!found.drop.has(v)) drop.add(v);
    return { ...found, keep: found.drop, drop };
  }

  // remove_tip_except(): only the tips given by label stay; the rest is removed like remove_tip().
  previewKeep(labels) {
    if (!this.tree) return { error: "removeNone" };
    const found = this.tipsExcept(labels);
    const base = { missing: found.missing, duplicated: found.duplicated };
    if (found.duplicated.length) return { ...base, error: "removeDuplicated" };
    if (!found.drop.size) return { ...base, error: "keepAll" };
    try {
      const plan = planRemoval(this.tree, found.drop);
      return { ...base, removed: plan.removed, remaining: plan.remaining, merged: plan.merged };
    } catch (e) {
      return { ...base, error: e.code === "removeAll" ? "keepFew" : (e.code ?? "removeNone") };
    }
  }

  keepTipLabels(labels, opts) {
    if (!this.tree) return { ok: false, error: "removeNone" };
    const found = this.tipsExcept(labels);
    if (found.duplicated.length) return { ok: false, error: "removeDuplicated" };
    if (!found.drop.size) return { ok: false, error: "keepAll" };
    const r = this.applyRemoval(found.drop, { remove: "keep", tips: [...found.keep].sort((a, b) => a - b).map((v) => labelOf(this.tree, v)) }, opts);
    return r.ok || r.error !== "removeAll" ? r : { ok: false, error: "keepFew" };
  }

  removeTips(tips, opts) {
    return this.removeTipLabels(tips.map((v) => labelOf(this.tree, v)), opts);
  }

  removeClades(nodes, opts) {
    const t = this.tree;
    if (!t) return { ok: false, error: "removeNone" };
    let drop;
    try {
      drop = tipsOfClades(t, nodes);
    } catch (e) {
      return { ok: false, error: e.code ?? "removeNone" };
    }
    const refs = [...new Set(nodes)].map((v) => [labelOf(t, t.tipLo[v]), labelOf(t, t.tipLo[v] + t.tipCount[v] - 1)]);
    return this.applyRemoval(drop, { remove: "clade", refs }, opts);
  }

  // With `derive` the tree that remains becomes a tree of its own, like adjust_prune(); otherwise it replaces the tree
  // in place and the edit is logged in `source.reroots`.
  applyRemoval(drop, entry, { derive = false, keepCollapse = true } = {}) {
    if (!keepCollapse) entry = { ...entry, keepCollapse: false };
    let edited;
    try {
      edited = removeTips(this.tree, this.branchLoaded, drop);
    } catch (e) {
      return { ok: false, error: e.code ?? "removeNone" };
    }
    if (derive) {
      this.deriveTree(edited, { removal: entry }, keepCollapse);
      return { ok: true, removed: drop.size, dropped: this.cladeDropped };
    }
    const before = this.snapshotEdit();
    this.cancelMotion();
    this.adoptEdit(edited, keepCollapse);
    this.rootOrigin = null;
    this.source = { ...this.source, reroots: [...(this.source.reroots ?? []), entry] };
    this.afterTreeEdit(this.branchMode);
    this.record("tree", before, this.snapshotEdit());
    return { ok: true, removed: drop.size, dropped: this.cladeDropped };
  }

  // The tree of a tree-file export: "original" is the tree as first supplied, "current" the tree after re-rooting and
  // subtree extraction. Collapsing, rotations, mirroring and colours are not part of either.
  treeForExport(scope) {
    const orig = this.originalTree;
    if (!this.tree || !orig) return null;
    if (scope !== "current" || !(this.topologyEdited || this.source.kind === "subtree")) return { tree: orig, length: exactLength(orig), single: false };
    const t = this.tree;
    const loaded = this.branchLoaded;
    const has = t.hasLength;
    const intrinsic = this.meta ? metaAttributes(this.meta, t.N) : null;
    const length = orig.lengthCount === 0 ? () => null : (v) => (has && !has[v] ? null : loaded[v]);
    return { tree: { ...t, attributes: intrinsic }, length, single: true };
  }

  treeFileText(format, scope) {
    const e = this.treeForExport(scope);
    return e ? treeToText(e.tree, format, e) : null;
  }

  treeFileDropped(format, scope) {
    const e = this.treeForExport(scope);
    return e ? droppedAttributes(e.tree, format) : [];
  }

  // The tree as it was before the first re-rooting.
  resetRoot() {
    const origin = this.rootOrigin;
    if (!origin || !this.rerooted) return false;
    const before = this.snapshotEdit();
    this.restoreEdit(origin, "tree");
    this.record("tree", before, this.snapshotEdit());
    return true;
  }

  get rerooted() {
    return !!this.source.reroots?.some((s) => !s.remove);
  }

  get topologyEdited() {
    return !!this.source.reroots?.length;
  }

  // adjust_prune(): the subtree below internal node v becomes the tree of the workspace. The layers, colours and rotations
  // inside it go along; the view it was taken from is described in `source.parent` for the R code.
  enterSubtree(v, { keepCollapse = true } = {}) {
    const t = this.tree;
    if (!(v >= t.n && v < t.N)) return false;
    const ref = this.nodeRef(v);
    this.deriveTree(extractSubtree(t, this.branchLoaded, v), { ref, ...(keepCollapse ? {} : { keepCollapse: false }) }, keepCollapse);
    return true;
  }

  // The tree of the workspace becomes `edited`, a tree derived from the current one by adjust_prune() (`link.ref`) or by
  // remove_tip()/remove_clade() (`link.removal`); the current view is described in `source.parent`.
  deriveTree(edited, link, keepCollapse = true) {
    const parent = getConfig(this);
    const name = this.source.name ?? null;
    this.cancelMotion();
    this.adoptEdit(edited, keepCollapse);
    this.source = {
      kind: "subtree",
      name,
      ladderize: !!parent.source.ladderize,
      right: !!parent.source.right,
      ...link,
      parent: { source: parent.source, branchLength: parent.branchLength, rotations: parent.rotations ?? [] },
    };
    this.history = { undo: [], redo: [] };
    this.rootOrigin = null;
    this.afterTreeEdit(this.branchMode);
  }

  // adjust_clade_color(): colour (or, with null, clear the colour) of the branches of the clade at internal node v.
  setCladeColor(v, color, { record = true } = {}) {
    if (!(v >= this.tree.n && v < this.tree.N)) return false;
    const before = record ? this.snapshotEdit() : null;
    this.cladeColors = withCladeColor(this.cladeColors, v, color);
    this.afterStyleEdit();
    if (record) this.record("style", before, this.snapshotEdit());
    return true;
  }

  cladeColorOf(v) {
    return this.cladeColors.find((r) => r.node === v)?.color ?? null;
  }

  // adjust_tip_label_color(): colour of the tip label of tip v, or of all tip labels of the clade at internal node v.
  setTipLabelColor(v, color, { record = true } = {}) {
    if (!(v >= 0 && v < this.tree.N)) return false;
    const before = record ? this.snapshotEdit() : null;
    const target = v < this.tree.n ? { labels: [labelOf(this.tree, v)] } : { node: v };
    this.tipColors = withTipColor(this.tree, this.tipColors, target, color);
    this.tipColorCache = null;
    this.afterStyleEdit();
    if (record) this.record("style", before, this.snapshotEdit());
    return true;
  }

  // The local colour of every tip label (hex or null), after all rules.
  tipLabelColors() {
    return tipColorMap(this.tree, this.tipColors);
  }

  tipLabelColorOf(v) {
    if (!this.tree || !(v >= 0)) return null;
    if (v < this.tree.n) return this.tipLabelColors()[v];
    return this.tipColors.find((r) => r.node === v)?.color ?? null;
  }

  // adjust_rename_label(): `spec` = { table, id, name } (a table of `extraData` and two of its columns), or null to restore
  // the original labels. Only the shown text of the tip labels changes.
  setRename(spec, { record = true } = {}) {
    if (!this.tree) return false;
    const before = record ? this.snapshotEdit() : null;
    this.rename = spec ? { table: spec.table, id: spec.id, name: spec.name } : null;
    this.afterStyleEdit();
    if (record) this.record("style", before, this.snapshotEdit());
    return true;
  }

  // Shown text of every tip (null where the original label stays) and the match report; cached until the tree, the
  // setting or the table changes.
  renaming() {
    const spec = this.rename;
    const table = spec && this.extraData.get(spec.table)?.table;
    if (!table || !this.tree) return { names: null, report: spec ? { error: "table" } : null };
    const c = this.renameCache;
    if (c && c.tree === this.tree && c.spec === spec && c.table === table) return c.result;
    const result = renameTips(this.tree, table, spec);
    this.renameCache = { tree: this.tree, spec, table, result };
    return result;
  }

  tipNames() {
    return this.renaming().names;
  }

  // adjust_branch_curvature(): 0 keeps the elbow branches, 1 rounds them most.
  get curvatureAvailable() {
    return CURVATURE_LAYOUTS.includes(this.layout);
  }

  setCurvature(k, { record = true } = {}) {
    k = Math.min(1, Math.max(0, Number(k) || 0));
    if (k === this.curvature) return;
    const before = record ? this.snapshotEdit() : null;
    this.curvature = k;
    if (this.tree && this.curvatureAvailable) {
      this.cancelMotion();
      this.rebuildScene();
      this.syncBranchColor();
      this.renderNow();
    }
    this.emitChange();
    if (record) this.record("style", before, this.snapshotEdit());
  }

  // New branch geometry only: the node positions, and so every layer, are unchanged.
  rebuildScene() {
    this.attach(createScene(this.layout, this.tree, this.lay, undefined, this.openAngle, this.curvature, this.orient, true));
    this.syncGeometry();
    this.refreshHighlight();
    this.requestRender();
  }

  // The clades R's automatic collapsing picks for `collapse_min` and `collapse_max`, collapsed.
  autoCollapse(min, max) {
    const nodes = autoCollapseNodes(this.tree, min, max);
    this.applyCollapse(() => {
      this.collapsed.fill(0);
      for (const v of nodes) this.collapsed[v] = 1;
    });
    return nodes.length;
  }

  // `taijitree(branch.length = )`: the loaded lengths, a cladogram, one length for all branches or a numeric column.
  applyBranchMode(mode, value = null) {
    this.branchMode = { mode, value };
    refreshDepths(this.tree, branchLengthsFor(this.tree, this.branchLoaded, mode, value, this.meta));
  }

  setBranchMode(mode, value = null) {
    if (!this.tree || (mode === this.branchMode.mode && value === this.branchMode.value)) return;
    this.cancelMotion();
    this.applyBranchMode(mode, value);
    this.rebuild();
    if (this.hasMappings) this.remap(false);
    this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  setOpenAngle(deg) {
    if (!(deg >= 0 && deg < 360) || deg === this.openAngle) return;
    this.openAngle = deg;
    if (!this.tree || this.layout !== "fan") return;
    this.cancelMotion();
    this.rebuild();
    this.scene.fit(this.view, this.extraOuter);
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  // The old frame fades out over the new one. When GL and canvas layers interleave the overlay holds the composite
  // and the old frame is kept as an image; otherwise the GL canvas alone is captured on the GPU.
  captureGhost() {
    this.ghost = null;
    this.ghostImage = null;
    this.renderer.setFrameAlpha(0);
    this.renderNow();
    if (this.composed) {
      const image = document.createElement("canvas");
      image.width = this.overlay.width;
      image.height = this.overlay.height;
      image.getContext("2d").drawImage(this.overlay, 0, 0);
      this.ghostImage = image;
    } else this.renderer.captureFrame();
  }

  applyCollapse(mutate, anchor = -1) {
    const animate = this.motion(true);
    this.anim = null;
    if (animate) this.captureGhost();
    const [x0, y0] = anchor >= 0 ? this.scene.point(anchor) : [0, 0];
    mutate();
    this.syncCladeIds();
    this.rebuild(true);
    if (this.hasMappings && this.mapSig !== mappingSignature(computeMappings(this, false, false).legends)) this.remap();
    if (anchor >= 0) {
      const [x1, y1] = this.scene.point(anchor);
      this.view.cx += x1 - x0;
      this.view.cy += y1 - y0;
    } else this.scene.fit(this.view, this.extraOuter);
    if (animate) {
      const t0 = performance.now();
      this.ghost = { t0, dur: FADE_MS };
      this.ghostAlpha = 1;
      this.renderer.setFrameAlpha(1);
      this.grow = anchor >= 0 && this.collapsed[anchor] ? { v: anchor, t0, dur: FADE_MS } : null;
      this.startTicking();
    }
    this.updatePanel();
    this.renderNow();
    this.emitChange();
  }

  exportConfig() {
    return getConfig(this);
  }

  importConfig(cfg) {
    applyConfig(this, cfg);
  }

  emitChange({ ui = false } = {}) {
    if (this.onChange) this.onChange(this, { ui });
  }

  // The clicked node, or else the current search hit, so a search never takes over the user's selection.
  highlightNode() {
    if (this.selected >= 0) return this.selected;
    const { hits, cur } = this.search;
    return cur >= 0 ? hits[cur] : -1;
  }

  refreshHighlight() {
    if (this.selected >= 0 && this.lay.hidden[this.selected]) this.selected = -1;
    const v = this.highlightNode();
    if (v < 0 || this.lay.hidden[v]) {
      this.renderer.setHighlight(EMPTY_HIGHLIGHT, null);
    } else {
      this.renderer.setHighlight(this.scene.highlight(v), this.scene.point(v));
    }
  }

  fadeSelection() {
    if (this.highlightNode() < 0 || !this.motion(true)) {
      this.fade = null;
      this.renderer.setHighlightAlpha(1);
      return;
    }
    this.fade = { t0: performance.now(), dur: SELECT_MS };
    this.renderer.setHighlightAlpha(0.25);
    this.startTicking();
  }

  select(v) {
    this.selected = v;
    this.pieHit = null;
    this.refreshHighlight();
    this.fadeSelection();
    this.updatePanel();
    this.notify();
  }

  notify() {
    if (!this.onSelect) return;
    const v = this.selected;
    const t = this.tree;
    this.onSelect(v < 0 ? null : { id: idOf(t, v), label: labelOf(t, v), isTip: v < t.n, tips: t.tipCount[v], branchLength: t.branch[v], depth: t.x[v] });
  }

  toggleCollapse(v) {
    if (v < this.tree.n || v === this.tree.root) return;
    this.applyCollapse(() => {
      this.collapsed[v] ^= 1;
    }, v);
  }

  toggleSelected() {
    if (this.selected >= 0) this.toggleCollapse(this.selected);
  }

  setCollapseHeight(height) {
    this.collapseHeight = height;
    this.applyCollapse(() => {}, -1);
  }

  setCollapseCentered(on) {
    this.collapseCentered = on;
    this.applyCollapse(() => {}, -1);
  }

  setWedgeMode(mode) {
    this.wedgeMode = mode;
    this.refreshLayers();
    this.renderNow();
    this.emitChange();
  }

  expandAll() {
    this.applyCollapse(() => this.collapsed.fill(0));
  }

  collapseBySize(maxTips) {
    const { n, N, root, parent, tipCount } = this.tree;
    this.applyCollapse(() => {
      const covered = new Uint8Array(N);
      for (let v = n; v < N; v++) {
        if (v === root) continue;
        const p = parent[v];
        covered[v] = covered[p] | this.collapsed[p];
        if (!covered[v] && tipCount[v] <= maxTips) this.collapsed[v] = 1;
      }
    });
  }

  // `searchScope`: "tips" searches the tip labels of the tree, "shown" every text the visible layers draw (see shownTexts()).
  find(query) {
    let hits = new Int32Array(0);
    let texts = null;
    let kinds = null;
    if (this.tree && this.searchScope === "shown") {
      const all = this.shownTexts();
      const at = searchTexts(all.lower, query, true);
      hits = Int32Array.from(at, (k) => all.nodes[k]);
      texts = Array.from(at, (k) => all.texts[k]);
      kinds = Array.from(at, (k) => all.kinds[k]);
    } else if (this.tree) hits = searchTips(this.tree, query);
    this.search = { query, hits, texts, kinds, cur: -1 };
    if (this.tree) this.refreshHighlight();
    this.requestRender();
    return hits;
  }

  // The shown texts change with the layers: the same query again, keeping the current hit when it is still found.
  refreshSearch() {
    const { query, hits, texts, cur } = this.search;
    if (!query.trim()) return;
    const node = cur >= 0 ? hits[cur] : -1;
    const text = cur >= 0 ? texts?.[cur] : null;
    this.find(query);
    if (node < 0) return;
    const s = this.search;
    const i = s.hits.findIndex((v, k) => v === node && (s.texts?.[k] ?? null) === (text ?? null));
    s.cur = i;
    this.refreshHighlight();
  }

  setSearchScope(scope) {
    this.searchScope = scope === "shown" ? "shown" : "tips";
  }

  // Every text the visible layers draw, with its node and layer type: tip labels (as renamed), node labels, annotation
  // texts, clade labels and branch lengths. Texts inside collapsed clades count as well (locating a hit expands them).
  // A second layer drawing the same texts (another tip label layer, branch lengths with the same digits) adds nothing.
  // The list and its lowercased copy are kept until a text-relevant setting changes, so a query is one scan.
  shownTexts() {
    const t = this.tree;
    const names = this.tipNames();
    const token = (o) => {
      if (o == null) return 0;
      this.textTokens ??= new WeakMap();
      if (!this.textTokens.has(o)) this.textTokens.set(o, (this.textTokenCount = (this.textTokenCount ?? 0) + 1));
      return this.textTokens.get(o);
    };
    const parts = [];
    for (const { type, visible, params: p } of this.layers) {
      if (!visible) continue;
      if (type === "tip_labels" || type === "node_labels") parts.push(p.nodes ? `${type}:${token(p.nodes)}` : type);
      else if (type === "branch_lengths" && BRANCH_LENGTH_LAYOUTS.includes(this.layout)) parts.push(`${type}:${p.digits}`);
      else if (type === "annotation_text") parts.push(JSON.stringify([type, p.scope, p.nodes, p.source, p.text, p.field, p.annotation, p.digits, p.left, p.right, p.sep, p.values, token(this.textMeta(p))]));
      else if (type === "clade_label") parts.push(JSON.stringify([type, p.nodes[0], p.label]));
    }
    const key = JSON.stringify([token(t), token(names), this.branchMode, [...new Set(parts)]]);
    if (this.textIndex?.key === key) return this.textIndex;
    const nodes = [];
    const texts = [];
    const kinds = [];
    const add = (v, text, kind) => {
      if (v == null || v < 0 || text == null || text === "") return;
      nodes.push(v);
      texts.push(String(text));
      kinds.push(kind);
    };
    const open = { hidden: new Uint8Array(t.N) };
    const done = new Set();
    for (const { type, visible, params: p } of this.layers) {
      if (!visible) continue;
      const part = type === "branch_lengths" ? `${type}:${p.digits}` : type === "tip_labels" || type === "node_labels" ? (p.nodes ? `${type}:${token(p.nodes)}` : type) : null;
      if (part && done.has(part)) continue;
      if (part) done.add(part);
      const drawn = p.nodes ? new Set(p.nodes) : null;
      if (type === "tip_labels") {
        for (let v = 0; v < t.n; v++) if (!drawn || drawn.has(v)) add(v, names?.[v] ?? labelOf(t, v), type);
      } else if (type === "node_labels") {
        for (let v = t.n; v < t.N; v++) {
          if (drawn && !drawn.has(v)) continue;
          const s = labelOf(t, v);
          add(v, s !== "" ? s : String(idOf(t, v)), type);
        }
      } else if (type === "annotation_text") {
        const tg = textTargets(t, open, this.textMeta(p), p);
        tg.nodes.forEach((v, i) => add(v, tg.labels[i], type));
      } else if (type === "clade_label") add(p.nodes[0], p.label, type);
      else if (type === "branch_lengths" && BRANCH_LENGTH_LAYOUTS.includes(this.layout)) {
        for (let v = 0; v < t.N; v++) if (v !== t.root) add(v, roundTo(t.branch[v], p.digits), type);
      }
    }
    this.textIndex = { key, nodes: Int32Array.from(nodes), texts, lower: texts.map((x) => x.toLowerCase()), kinds };
    return this.textIndex;
  }

  clearSearch() {
    this.search = { query: "", hits: new Int32Array(0), texts: null, kinds: null, cur: -1 };
    if (this.tree) this.refreshHighlight();
    this.requestRender();
  }

  // Centres hit `i`, expanding collapsed ancestors first. Only the view, selection and collapse state change.
  locate(i) {
    const { hits } = this.search;
    if (!this.tree || !(i >= 0 && i < hits.length)) return -1;
    this.search.cur = i;
    return this.centreNode(hits[i]);
  }

  // Centres node `v` and expands collapsed ancestors first; the selection is not changed.
  centreNode(v) {
    const from = { cx: this.view.cx, cy: this.view.cy, sx: this.view.sx, sy: this.view.sy };
    const open = this.lay.hidden[v] ? ancestorsToExpand(this.tree, this.collapsed, v) : [];
    if (open.length) {
      this.applyCollapse(() => {
        for (const u of open) this.collapsed[u] = 0;
      });
      Object.assign(this.view, from);
    }
    this.refreshHighlight();
    this.fadeSelection();
    this.tweenTo(focusView(this.scene, this.tree, this.lay, this.view, v), LOCATE_MS);
    return v;
  }

  locateNode(v) {
    return this.tree && v >= 0 && v < this.tree.N ? this.centreNode(v) : -1;
  }

  fit(animate = false) {
    this.anim = null;
    if (!animate) {
      this.scene.fit(this.view, this.extraOuter);
      this.requestRender();
      return;
    }
    const target = Object.assign(new View(), this.view);
    this.scene.fit(target, this.extraOuter);
    this.tweenTo({ sx: target.sx, sy: target.sy, cx: target.cx, cy: target.cy }, FIT_MS);
  }

  pickAt(px, py) {
    const pie = pieHitAt(this, px, py);
    this.pieHit = pie;
    this.branchHit = null;
    if (pie) return pie.node;
    const w = this.scene.wedgeHit(this.view, px, py, this.wedgeMode);
    if (w >= 0) return w;
    const node = this.scene.pick(this.view, px, py, PICK_RADIUS);
    if (node >= 0) return node;
    this.branchHit = this.branchAt(px, py);
    return this.branchHit ? this.branchHit.v : -1;
  }

  // The branch (or connecting line) of the straight-segment layouts under the point, within a few pixels: { v, share }
  // where `share` is the part of the branch length between the point and node v (null where the branch is curved or
  // drawn in several pieces).
  branchAt(px, py) {
    const { seg, ids, swap } = this.gpuGeom() ?? {};
    if (!seg || this.scene.iso) return null;
    const view = this.view;
    const t = this.tree;
    const X = (x, y) => view.screenX(swap ? y : x);
    const Y = (x, y) => view.screenY(swap ? x : y);
    const reach = BRANCH_PICK_PX;
    let best = null;
    let bestD = reach;
    for (let i = 0; i < seg.length / 4; i++) {
      const x0 = X(seg[i * 4], seg[i * 4 + 1]);
      const y0 = Y(seg[i * 4], seg[i * 4 + 1]);
      const x1 = X(seg[i * 4 + 2], seg[i * 4 + 3]);
      const y1 = Y(seg[i * 4 + 2], seg[i * 4 + 3]);
      if (px < Math.min(x0, x1) - reach || px > Math.max(x0, x1) + reach || py < Math.min(y0, y1) - reach || py > Math.max(y0, y1) + reach) continue;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const len2 = dx * dx + dy * dy;
      const k = len2 > 0 ? Math.min(1, Math.max(0, ((px - x0) * dx + (py - y0) * dy) / len2)) : 0;
      const d = Math.hypot(px - (x0 + k * dx), py - (y0 + k * dy));
      if (d >= bestD) continue;
      const id = ids[i * 2];
      const v = id & ID_MASK;
      if (this.lay.hidden[v]) continue;
      const whole = id & BRANCH_BIT && Math.abs(seg[i * 4] - t.x[t.parent[v]]) < 1e-7 && Math.abs(seg[i * 4 + 2] - t.x[v]) < 1e-7;
      best = { v, share: whole ? 1 - k : null };
      bestD = d;
    }
    return best;
  }

  // Link mode: the next clicked node ends a link that starts at `v`.
  startLink(v) {
    this.linkFrom = v;
    this.onLinkMode?.(true);
  }

  cancelLink() {
    if (this.linkFrom < 0) return;
    this.linkFrom = -1;
    this.onLinkMode?.(false);
  }

  handleClick(px, py) {
    const t0 = performance.now();
    const v = this.pickAt(px, py);
    if (this.linkFrom >= 0 && v >= 0 && v !== this.linkFrom) {
      const from = this.linkFrom;
      this.cancelLink();
      this.addLayer("link", { pairs: [[from, v]] });
      return v;
    }
    const t1 = performance.now();
    this.selected = v;
    this.refreshHighlight();
    this.fadeSelection();
    const t2 = performance.now();
    this.updatePanel();
    this.notify();
    this.renderNow(true);
    const t3 = performance.now();
    this.lastClickMs = t3 - t0;
    this.clickPhases = { pick: t1 - t0, highlight: t2 - t1, render: t3 - t2, node: v, subtreeTips: v >= 0 ? this.tree.tipCount[v] : 0 };
    return v;
  }

  handleDoubleClick(px, py) {
    const v = this.pickAt(px, py);
    if (v >= this.tree.n) {
      this.selected = v;
      this.toggleCollapse(v);
      this.notify();
    }
  }

  requestRender() {
    if (this.pending || this.ticking) return;
    this.pending = true;
    requestAnimationFrame(() => {
      if (!this.pending) return;
      this.pending = false;
      this.renderNow();
    });
  }

  wedgeBatch(minLevel) {
    const w = this.scene.wedgeVertices(this.view, minLevel, this.wedgeMode);
    const flags = new Float32Array(w.count).fill(1);
    const seg = new Float32Array(w.count * 2);
    const slots = this.wedgePack().slots;
    const grow = this.grow;
    for (let i = 0; i < w.count; i++) {
      const id = w.ids[i];
      if (this.coveredWedges.has(id)) flags[i] = 0;
      const slot = slots.get(id);
      if (slot) {
        seg[i * 2] = slot.offset;
        seg[i * 2 + 1] = slot.count;
      }
      if (grow && id === grow.v) {
        const e = 0.15 + 0.85 * ease((performance.now() - grow.t0) / grow.dur);
        const o = i * 6;
        for (const j of [2, 4]) {
          w.fill[o + j] = w.fill[o] + (w.fill[o + j] - w.fill[o]) * e;
          w.fill[o + j + 1] = w.fill[o + 1] + (w.fill[o + j + 1] - w.fill[o + 1]) * e;
        }
      }
    }
    w.flags = flags;
    w.seg = seg;
    return this.styleWedges(w);
  }

  // The border and alpha of collapsed clade v, and its fixed fill unless the fill is made of pieces (see wedgePiecesOf()).
  wedgeStyleOf(v) {
    return { ...this.wedgeStyle, ...this.wedgeStyles.get(v) };
  }

  // Where the fill of collapsed clade v comes from: its own fixed colour or data mapping, else the shared fixed colour, else the branch colours of its tips.
  wedgeFillMode(v) {
    const own = this.wedgeStyles.get(v);
    if (own?.fill) return "fixed";
    if (own?.fillBy && this.columnOf(own.fillBy)) return "mapped";
    return this.wedgeExplicit.fill ? "fixed" : "auto";
  }

  // The pieces of the fill of collapsed clade v (area shares of colours, see wedgefill.js); null for a fixed colour.
  wedgePiecesOf(v) {
    return this.wedgePack().pieces.get(v) ?? null;
  }

  // Setting a wedge fill moves tips in or out of the colour scale of the branches.
  refreshScale() {
    if (this.hasMappings && this.mapSig !== mappingSignature(computeMappings(this, false, false).legends)) this.remap();
  }

  // The hidden-node mask of the colour scale of the branches: tips under collapsed clades with an inherited fill are not hidden.
  scaleHidden() {
    const hidden = this.lay?.hidden;
    if (!hidden || !this.wedgeNodes?.length) return hidden;
    let out = null;
    for (const v of this.wedgeNodes) {
      if (this.wedgeFillMode(v) !== "auto") continue;
      out ??= hidden.slice();
      out.fill(0, this.tree.tipLo[v], this.tree.tipLo[v] + this.tree.tipCount[v]);
    }
    return out ?? hidden;
  }

  inheritedPiecesOf(v) {
    let p = this.inherited.get(v);
    if (!p) {
      const paint = this.paint;
      const fixed = paint?.static ?? hexRgba(this.theme.fgcolor);
      p = paint?.rgba ? inheritedPieces(this.tree, v, paint.rgba) : solidPieces(fixed.length > 3 ? fixed : [...fixed, 255]);
      this.inherited.set(v, p);
    }
    return p;
  }

  // Raw per-clade values of a data mapping; they stay valid until the tree or the table changes.
  rawFillOf(col, spec, v) {
    const raw = this.wedgeRaw;
    if (raw.key?.tree !== this.tree) {
      raw.key = { tree: this.tree };
      raw.map = new WeakMap();
    }
    // Values are kept per column object: an edited or re-joined table brings new columns.
    let per = raw.map.get(col);
    if (!per) raw.map.set(col, (per = new Map()));
    const key = `${fillSpecKey(spec, col.kind === "num")}|${v}`;
    let r = per.get(key);
    if (!r) per.set(key, (r = rawFill(this.tree, col, spec, v)));
    return r;
  }

  // Pieces of all collapsed clades with a computed fill, as a texture for the renderer. Rebuilt when colours, mappings or the collapsed set change.
  wedgePack() {
    const nodes = this.wedgeNodes ?? [];
    const cur = this.piecePack;
    if (cur && cur.nodes === nodes && cur.rev === this.wedgeRev) return cur;
    const pieces = new Map();
    const mapped = new Map();
    for (const v of nodes) {
      const mode = this.wedgeFillMode(v);
      if (mode === "auto") pieces.set(v, this.inheritedPiecesOf(v));
      else if (mode === "mapped") {
        const spec = this.wedgeStyles.get(v).fillBy;
        const col = this.columnOf(spec);
        if (!col) continue;
        const key = fillSpecKey(spec, col.kind === "num");
        if (!mapped.has(key)) mapped.set(key, { spec, col, raws: new Map() });
        const g = mapped.get(key);
        g.raws.set(v, this.rawFillOf(g.col, spec, v));
      }
    }
    const legends = [];
    for (const g of mapped.values()) {
      const m = mappedPieces(g.col, g.spec, g.raws);
      for (const [v, p] of m.pieces) pieces.set(v, p);
      const lg = legendOf(g.col, g.spec, m.stats);
      legends.push({ ...lg, keys: [], defaultTitle: lg.title, title: this.legend?.titles?.[lg.field] ?? lg.title, wedge: true });
    }
    const packed = packPieces([...pieces]);
    this.renderer.setWedgePieces(packed);
    this.piecePack = { nodes, rev: this.wedgeRev, slots: packed.slots, pieces, legends };
    return this.piecePack;
  }

  // Wedges with colours of their own are drawn in separate groups: the batch is reordered so that each group is contiguous.
  styleWedges(w) {
    if (!this.wedgeStyles.size) return w;
    const groups = new Map();
    for (let i = 0; i < w.count; i++) {
      const st = this.wedgeStyleOf(w.ids[i]);
      const key = `${w.seg[i * 2 + 1] > 0 ? "pieces" : st.fill}|${st.border}|${st.alpha}`;
      if (!groups.has(key)) groups.set(key, { style: st, rows: [] });
      groups.get(key).rows.push(i);
    }
    const fill = new Float32Array(w.fill.length);
    const edge = new Float32Array(w.edge.length);
    const flags = new Float32Array(w.count);
    const seg = new Float32Array(w.count * 2);
    const ids = new Int32Array(w.count);
    const out = [];
    let at = 0;
    for (const g of groups.values()) {
      out.push({ first: at, count: g.rows.length, style: g.style });
      for (const i of g.rows) {
        fill.set(w.fill.subarray(i * 6, i * 6 + 6), at * 6);
        edge.set(w.edge.subarray(i * 12, i * 12 + 12), at * 12);
        seg.set(w.seg.subarray(i * 2, i * 2 + 2), at * 2);
        flags[at] = w.flags[i];
        ids[at++] = w.ids[i];
      }
    }
    return { ...w, fill, edge, flags, seg, ids, groups: out };
  }

  // Fixed fill, data mapping and border of the wedge of collapsed clade v; null for a value restores the default (the colours of its tips for the fill).
  setWedgeColors(v, patch, { record = true } = {}) {
    if (!(v >= this.tree.n && v < this.tree.N)) return false;
    const before = record ? this.snapshotEdit() : null;
    const next = { ...this.wedgeStyles.get(v), ...patch };
    if (patch.fill) delete next.fillBy;
    if (patch.fillBy) delete next.fill;
    for (const k of ["fill", "border", "fillBy"]) if (next[k] == null) delete next[k];
    const styles = new Map(this.wedgeStyles);
    if (Object.keys(next).length) styles.set(v, next);
    else styles.delete(v);
    this.wedgeStyles = styles;
    this.wedgeRev++;
    this.refreshScale();
    this.updatePanel();
    this.refreshLegends();
    this.renderNow();
    this.emitChange();
    if (record) this.record("style", before, this.snapshotEdit());
    return true;
  }

  // The draw order of the visible layers as renderer operations: { r: "gl" | "2d", layer, ... }. Every renderer
  // (screen, PNG, SVG, PDF) walks this list, so the stacking is the layer order and nothing else.
  layerPlan() {
    const ops = [];
    // Column names and value axes of the outer tracks sit outside the tracks' start edge; drawing them after every
    // layer keeps the GL layers in one pass instead of compositing the canvas once per outer layer.
    const late = [];
    for (const layer of this.layers) {
      if (!layer.visible) continue;
      const id = layer.id;
      switch (layer.type) {
        case TREE_TYPE:
          ops.push({ r: "gl", kind: "tree", layer });
          break;
        case "node_range":
          if (this.built.get(id)?.draws.length) ops.push({ r: "gl", kind: "anno", owner: id, layer });
          break;
        case "highlight":
        case "balance_highlight": {
          const b = this.built.get(id);
          if (!b) break;
          if (b.surface) {
            ops.push({ r: "2d", layer });
            break;
          }
          ops.push({ r: "gl", kind: "anno", owner: id, layer });
          if (b.rings?.length) ops.push({ r: "2d", layer });
          break;
        }
        case "clade_label":
          if (this.built.get(id)) ops.push({ r: "gl", kind: "anno", owner: id, layer }, { r: "2d", layer });
          break;
        case "tip_points":
        case "node_points":
        case "root_point":
          ops.push({ r: "gl", kind: "marks", owner: id, layer });
          break;
        case "node_pie":
          if (this.built.get(id)?.pies?.count) ops.push({ r: "gl", kind: "pies", owner: id, layer, radiusPx: pieRadiusPx });
          break;
        case "extra_heatmap":
        case "extra_tile":
        case "extra_absolute_bar":
        case "extra_relative_bar":
        case "extra_point":
        case "extra_line":
        case "extra_boxplot":
        case "extra_violin":
        case "extra_ridge": {
          const b = this.built.get(id);
          if (!b || b.error) break;
          if (b.draws?.length) ops.push({ r: "gl", kind: "anno", owner: id, layer });
          if (b.fill && (b.fill.rects ? b.fill.rects.length : b.fill.pos.length)) ops.push({ r: "gl", kind: "fills", owner: id, layer });
          if (b.over?.length) ops.push({ r: "gl", kind: "anno", owner: `${id}:over`, layer, draws: b.over });
          if (b.group?.count) ops.push({ r: "gl", kind: "marks", owner: id, layer });
          if (b.texts?.length || b.guide || b.paths?.length) late.push({ r: "2d", layer });
          break;
        }
        default:
          ops.push({ r: "2d", layer });
      }
    }
    ops.push(...late);
    // Tip counts on collapsed wedges are a Studio annotation without an R layer; they sit above every layer.
    ops.push({ r: "2d", layer: this.layers.find((l) => l.type === TREE_TYPE) });
    return ops;
  }

  renderNow(sync = false) {
    if (this.disposed) return;
    if (!this.tree) return;
    this.frames++;
    const t0 = performance.now();
    const g = this.gpuGeom();
    const minLevel = lodMinLevel(g.e0 * (g.iso || g.swap ? this.view.sx : this.view.sy), this.opts.lod);
    this.renderer.setWedges(this.wedgeBatch(minLevel));
    const spacing = this.scene.spacing(this.view);
    for (const b of this.built.values()) if (b.group && !b.group.fixedPx) b.group.px = pointPx(b.group.style, spacing);
    const plan = this.layerPlan();
    const ctx = this.overlay.getContext("2d");
    const dpr = this.pixelRatio();
    const v = this.view;
    const firstTwo = plan.findIndex((o) => o.r === "2d");
    const stacked = firstTwo < 0 || plan.slice(firstTwo).every((o) => o.r === "2d");
    this.composed = !stacked;
    if (stacked) {
      // GL layers all lie below the canvas layers: the GL canvas shows through the transparent overlay.
      this.renderer.draw(v, this.opts, [...plan.filter((o) => o.r === "gl"), { kind: "interaction" }]);
      if (sync) this.renderer.finish();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, v.w, v.h);
      for (const op of plan) if (op.r === "2d") drawLayer2d(this, op.layer, ctx, dpr, v, null);
    } else {
      this.compose(ctx, dpr, v, plan, sync);
    }
    this.drawChrome(ctx, dpr, v);
    this.onRender?.(this);
    this.frameMs = performance.now() - t0;
  }

  // Layers of both renderers interleave: the overlay becomes the composite, each run of GL layers is rendered on
  // a transparent canvas and drawn into it at its place in the order.
  compose(ctx, dpr, v, plan, sync) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);
    ctx.fillStyle = this.theme.bgcolor;
    ctx.fillRect(0, 0, this.overlay.width, this.overlay.height);
    let i = 0;
    while (i < plan.length) {
      const gl = plan[i].r === "gl";
      let j = i;
      while (j < plan.length && (plan[j].r === "gl") === gl) j++;
      const run = plan.slice(i, j);
      if (gl) {
        const ops = j === plan.length ? [...run, { kind: "interaction" }] : run;
        this.renderer.draw(v, this.opts, ops, true);
        if (sync) this.renderer.finish();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(this.canvas, 0, 0, this.overlay.width, this.overlay.height);
      } else {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        for (const op of run) drawLayer2d(this, op.layer, ctx, dpr, v, null);
      }
      i = j;
    }
    if (plan.at(-1)?.r !== "gl") {
      this.renderer.draw(v, this.opts, [{ kind: "interaction" }], true);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(this.canvas, 0, 0, this.overlay.width, this.overlay.height);
    }
    if (this.ghostImage && this.ghostAlpha > 0 && this.exportRatio == null) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = this.ghostAlpha;
      ctx.drawImage(this.ghostImage, 0, 0, this.overlay.width, this.overlay.height);
      ctx.globalAlpha = 1;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Legend and search markers sit above every layer.
  drawChrome(ctx, dpr, v) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!this.exportRatio) {
      const f = v.frame();
      drawLegends(ctx, dpr, this.legendsShown(), { ...this.legend, scroll: this.legendScroll, family: this.font.family, foreground: this.theme.fgcolor, background: this.theme.bgcolor, translate: [f.x, f.y] }, f.w, f.h);
    }
    if (this.showSearch) this.drawSearch(ctx, dpr, v);
  }

  drawSearch(ctx, dpr, v) {
    const { hits, cur } = this.search;
    if (!hits.length) return;
    const scene = this.scene;
    const hidden = this.lay.hidden;
    const at = (t) => {
      const [x, y] = scene.point(t);
      return [v.screenX(x), v.screenY(y)];
    };
    const inside = (px, py) => px > -20 && px < v.w + 20 && py > -20 && py < v.h + 20;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (hits.length <= RING_ALL_MAX) {
      ctx.strokeStyle = "rgba(255,140,0,0.9)";
      ctx.lineWidth = 2;
      for (let i = 0; i < hits.length; i++) {
        if (i === cur || hidden[hits[i]]) continue;
        const [px, py] = at(hits[i]);
        if (!inside(px, py)) continue;
        ctx.beginPath();
        ctx.arc(px, py, 5, 0, 2 * Math.PI);
        ctx.stroke();
      }
    }
    const t = cur >= 0 ? hits[cur] : -1;
    if (t >= 0 && !hidden[t]) {
      const [px, py] = at(t);
      if (inside(px, py)) {
        ctx.lineWidth = 6;
        ctx.strokeStyle = "rgba(255,255,255,0.95)";
        ctx.beginPath();
        ctx.arc(px, py, 10, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.lineWidth = 3;
        ctx.strokeStyle = "#e6007a";
        ctx.stroke();
        const text = labelOf(this.tree, t) || String(idOf(this.tree, t));
        ctx.font = "600 12px sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const w = ctx.measureText(text).width;
        const bx = Math.min(Math.max(px + 16, 4), v.w - w - 16);
        const by = Math.min(Math.max(py - 20, 14), v.h - 14);
        ctx.fillStyle = "#e6007a";
        ctx.beginPath();
        ctx.roundRect(bx - 6, by - 11, w + 12, 22, 6);
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.fillText(text, bx, by);
      }
    }
    ctx.restore();
  }

  updatePanel() {
    if (!this.tree) return;
    const t = this.tree;
    const s = this.selected;
    const renderer = this.renderer.info();
    const lines = [
      tr("panel.counts", { tips: t.n, nodes: t.N, rows: this.lay.rows }),
      tr("panel.renderer", { renderer }),
    ];
    if (this.renderer.isSoftware()) lines.push(tr("panel.softwareRenderer"));
    let node = null;
    if (s >= 0) {
      node = {
        v: s,
        id: idOf(t, s),
        isTip: s < t.n,
        label: labelOf(t, s),
        tips: t.tipCount[s],
        branch: t.branch[s],
        rootDist: t.x[s],
        collapsed: s >= t.n && this.collapsed[s] === 1,
        pie: this.pieHit?.node === s ? this.pieHit : null,
      };
      lines.push(
        tr("panel.node", { id: node.id, kind: tr(node.isTip ? "props.tip" : "props.internal") }),
        tr("panel.label", { label: node.label || tr("props.none") }),
        tr("panel.subtree", { tips: node.tips, branch: node.branch.toFixed(4), root: node.rootDist.toFixed(4) })
      );
    }
    this.panel.textContent = lines.join("\n");
    if (this.onPanel) this.onPanel({ tips: t.n, nodes: t.N, rows: this.lay.rows, renderer, node });
  }

  memoryMB() {
    let bytes = 0;
    for (const o of [this.tree, this.lay, this.gpuGeom(), this.scene.index]) {
      if (!o) continue;
      for (const v of Object.values(o)) if (ArrayBuffer.isView(v)) bytes += v.byteLength;
    }
    return bytes / 1048576;
  }

  // The legends' layout in the figure frame, as drawn on screen (the legend never leaves the frame).
  legendLayout() {
    const ctx = this.overlay.getContext("2d");
    const frame = this.view.frame();
    return layoutLegends(this.legendsShown(), { ...this.legend, scroll: this.legendScroll }, frame.w, frame.h, (text, px, f) => {
      ctx.font = fontCss({ family: this.font.family, bold: f?.bold, italic: f?.italic }, px);
      return ctx.measureText(text).width;
    });
  }

  // Folds the shift the canvas edge applies to the legend into its stored offset, so a legend dragged against the edge
  // follows the pointer back at once.
  settleLegend() {
    const [kx, ky] = this.legendLayout()?.clamp ?? [0, 0];
    if (!kx && !ky) return;
    const f = this.view.frame();
    const [x, y] = this.legend.relative ?? [0, 0];
    this.setLegend({ relative: [x + kx / f.w, y - ky / f.h] });
  }

  // The layout when the canvas point lies on the legend box, else null.
  legendAt(px, py) {
    const lay = this.legendLayout();
    const f = this.view.frame();
    const b = lay?.box;
    return b && px >= b.x + f.x && px <= b.x + f.x + b.w && py >= b.y + f.y && py <= b.y + f.y + b.h ? lay : null;
  }

  bindEvents() {
    const c = this.canvas;
    let drag = null;
    c.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      c.setPointerCapture(e.pointerId);
      const legend = !!this.legendAt(e.offsetX, e.offsetY);
      if (legend) this.settleLegend();
      drag = { x: e.offsetX, y: e.offsetY, moved: false, legend };
    });
    c.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.offsetX - drag.x;
      const dy = e.offsetY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        this.anim = null;
        if (drag.legend) {
          const [x, y] = this.legend.relative ?? [0, 0];
          const f = this.view.frame();
          this.setLegend({ relative: [x + dx / f.w, y - dy / f.h] });
          this.settleLegend();
        } else this.view.pan(dx, dy);
        drag.x = e.offsetX;
        drag.y = e.offsetY;
        this.requestRender();
      }
    });
    c.addEventListener("pointerup", (e) => {
      const d = drag;
      drag = null;
      if (d && !d.legend && !d.moved && this.tree) this.handleClick(e.offsetX, e.offsetY);
    });
    c.addEventListener("dblclick", (e) => this.handleDoubleClick(e.offsetX, e.offsetY));
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (!this.scene) return;
        let d = e.deltaY || e.deltaX;
        if (!d) return;
        if (e.deltaMode === 1) d *= 16;
        else if (e.deltaMode === 2) d *= this.view.h;
        d = Math.max(-240, Math.min(240, d));
        const lg = this.legendAt(e.offsetX, e.offsetY);
        if (lg?.overflow.some((v) => v > 0)) {
          const [sx, sy] = this.legendScroll;
          const [mx, my] = lg.overflow;
          this.legendScroll = my > 0 ? [sx, Math.min(my, Math.max(0, sy + d))] : [Math.min(mx, Math.max(0, sx + d)), sy];
          this.requestRender();
          return;
        }
        const f = Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015));
        const iso = this.scene.iso;
        const fx = !iso && e.shiftKey ? 1 : f;
        const fy = iso ? f : e.altKey ? 1 : f;
        if (this.scene.swap) this.zoomBy(e.offsetX, e.offsetY, fy, fx);
        else this.zoomBy(e.offsetX, e.offsetY, fx, fy);
      },
      { passive: false }
    );
    this.onWindowResize = () => this.resize();
    window.addEventListener("resize", this.onWindowResize);
  }

  // Releases a panel's engine: no further frames, window listeners or GPU resources.
  dispose() {
    this.disposed = true;
    this.cancelMotion();
    this.pending = false;
    this.onRender = this.onChange = this.onPanel = this.onSelect = null;
    window.removeEventListener("resize", this.onWindowResize);
    this.canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

// Annotation columns of the loaded tree as per-node arrays (null: no value); ranges stay two-value arrays.
function metaAttributes(meta, N) {
  const out = {};
  for (const [name, col] of meta.columns) {
    if (col.kind === "num") out[name] = Array.from(col.num, (x) => (Number.isNaN(x) ? null : x));
    else if (col.kind === "cat") out[name] = Array.from(col.str, (x) => x ?? null);
    else if (col.kind === "range") out[name] = Array.from({ length: N }, (_, i) => (Number.isNaN(col.lo[i]) ? null : [col.lo[i], col.hi[i]]));
  }
  return Object.keys(out).length ? out : null;
}
