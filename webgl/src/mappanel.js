import { CHINA, COUNTRIES, GEO_TYPES, PROJECTIONS, autoMeridian, buildSites, degreeLabel, extentBox, graticuleStep, migrateMapState, normalizeExtent, normalizeMapLayer, projectedBox, shapePoints, shiftRing, symbolFills, symbolShapes, symbolSizes, wrapLon, MAP_GLYPHS } from "./map.js";
import { t } from "./i18n.js";
import { GeoError } from "./geoerror.js";
import { drawVector, projectVector, splitLine } from "./geovector.js";
import { cssColor, rasterRequestStyle, vectorColors } from "./geostyle.js";
import { GG_PT } from "./styles.js";
import { Recorder, parseColor } from "./vector.js";
import { LEGEND_CORNERS, drawLegends, fmtNum, layoutLegends, markHidden } from "./legend.js";
import { fontCss } from "./fonts.js";

const PT_PX = 96 / 72;
const MARGIN = 16;
const CIRCLE_STEPS = 48;
const PICK_PAD = 3;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 400;

export { MAP_GLYPHS };
export const MAP_STYLE = { land: "#e6e6e6", landBorder: "#a8a8a8", ocean: "#ffffff", graticule: false, graticuleLabels: true };
export const MAP_DEFAULT = { extent: { kind: "sites", value: null }, projection: "natural_earth", centralMeridian: "auto", centralParallel: "auto", basemap: "offline" };
// Legend of a map panel: inside a corner of the map, or outside it on the right or at the bottom (the map gives up that
// room); sizes in points as the tree legends; `relative` is a manual shift as a share of the panel size.
export const MAP_LEGEND_POSITIONS = [...LEGEND_CORNERS, "right", "bottom", "none"];
export const MAP_LEGEND = { position: "topright", direction: null, ncol: null, textSize: null, titleSize: null, keySize: null, spacing: null, relative: null };
export const BASEMAPS = ["offline", "osm"];
// OpenStreetMap standard tiles (Web Mercator, 256 px), only when the user turns the online base map on. Usage follows the
// tile usage policy: attribution on the map and in exports, tiles cached for the session, no prefetching.
export const OSM_URL = (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";
const OSM_MAX_ZOOM = 19;
const TILE_PX = 256;
const GRATICULE = "#bdbdbd";
const GRATICULE_LABEL = "#555555";
const GRATICULE_PX = 10;
const LEGEND_GAP = 4;
// Raster layers are drawn for export at this many pixels per CSS pixel (300 dpi), up to the pixel cap.
export const RASTER_EXPORT_SCALE = 300 / 96;
const RASTER_SCREEN_SCALE = 2;
const RASTER_EXPORT_PIXELS = 48e6;
const RASTER_DEBOUNCE_MS = 80;

// ggplot2 point size (mm) to a radius in CSS pixels, as the tree's point marks.
export const sizeRadius = (size) => (size * GG_PT * PT_PX) / 2;
const rgba = (hex, a) => {
  const c = parseColor(hex) ?? [0, 0, 0, 1];
  return `rgba(${c[0]},${c[1]},${c[2]},${a * (c[3] ?? 1)})`;
};
const rgba255 = (hex, a) => {
  const c = parseColor(hex) ?? [0, 0, 0, 1];
  return [c[0], c[1], c[2], Math.round(255 * a * (c[3] ?? 1))];
};

// Layout of the panel's legends (the legends themselves belong to the layers).
export function normalizeLegend(l = {}) {
  const pos = MAP_LEGEND_POSITIONS.includes(l.position) ? l.position : MAP_LEGEND.position;
  const num = (v, lo, hi) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Math.min(hi, Math.max(lo, Number(v))));
  const rel = Array.isArray(l.relative) && l.relative.length === 2 && l.relative.every(Number.isFinite) ? [...l.relative] : null;
  return {
    position: pos,
    direction: l.direction === "vertical" || l.direction === "horizontal" ? l.direction : null,
    ncol: num(l.ncol, 1, 20) && Math.round(num(l.ncol, 1, 20)),
    textSize: num(l.textSize, 1, 72),
    titleSize: num(l.titleSize, 1, 72),
    keySize: num(l.keySize, 1, 72),
    spacing: num(l.spacing, 0, 200),
    relative: rel,
  };
}

// A map panel: the offline base map in a projection, layers of points, bubbles and pies over it with their legends,
// zoom, pan and selection. Drawing goes through one routine for the screen and for vector export, so both show the same
// figure. Layers refer to datasets by id (`resolve` gives the figure's dataset) and keep their own column choices.
export class MapPanel {
  constructor({ canvas, overlay, onChange, onRender, resolve, sharedPalette, geo }) {
    this.kind = "map";
    this.geo = geo ?? null;
    this.vecCache = new Map();
    this.geoMarks = new Map();
    this.rasters = new Map();
    this.exportFrames = new Map();
    this.exportNotes = [];
    this.offGeo = this.geo?.on(() => this.geoChanged());
    this.canvas = canvas;
    this.overlay = overlay;
    this.onChange = onChange;
    this.onRender = onRender;
    this.resolve = resolve ?? (() => null);
    this.sharedPalette = sharedPalette ?? (() => undefined);
    this.extent = { ...MAP_DEFAULT.extent };
    this.projection = MAP_DEFAULT.projection;
    this.centralMeridian = MAP_DEFAULT.centralMeridian;
    this.centralParallel = MAP_DEFAULT.centralParallel;
    this.basemap = MAP_DEFAULT.basemap;
    this.tiles = new Map();
    this.style = { ...MAP_STYLE };
    this.legend = normalizeLegend();
    this.layers = [];
    this.activeLayer = null;
    this.built = new Map();
    this.markCache = new Map();
    this.anchorCache = null;
    this.selected = -1;
    this.size = { w: 1, h: 1 };
    this.view = { cx: 0, cy: 0, s: 1, w: 1, h: 1, ox: 0, oy: 0 };
    this.pending = false;
    this.land = null;
    this.china = null;
    this.theme = { bgcolor: "#ffffff" };
    this.legendBox = null;
    this.bind();
    this.resize();
    this.project();
    this.fit();
  }

  get ready() {
    return true;
  }

  // ---- layers ----
  // Layer: { id, type, name, visible, source: { dataset, spec }, symbol, legend: { hidden, shown, titles } } (map.js); the
  // sites of each layer are built from its dataset and kept apart from the saved settings.
  layer(id = this.activeLayer) {
    return this.layers.find((l) => l.id === id) ?? null;
  }
  layerData(id = this.activeLayer) {
    return this.built.get(id) ?? { table: null, result: null };
  }
  hasData() {
    return this.layers.some((l) => this.built.get(l.id)?.result || (GEO_TYPES.includes(l.type) && l.visible));
  }
  nextLayerId() {
    for (let k = 1; ; k++) if (!this.layers.some((l) => l.id === `layer${k}`)) return `layer${k}`;
  }
  // Builds (or rebuilds after a change of its table or columns) the sites of one layer.
  buildLayer(l) {
    const table = l.source ? (this.resolve(l.source.dataset)?.table ?? null) : null;
    const prev = this.built.get(l.id);
    if (prev && prev.table === table && prev.source === l.source) return;
    this.built.set(l.id, { table, source: l.source, result: table ? buildSites(table, l.source.spec) : null });
    this.anchorCache = null;
  }
  // A new layer of `type` reads the dataset and columns of the current layer unless `init` names its own.
  addLayer(type, init = {}) {
    const from = this.layer();
    const l = normalizeMapLayer({ type, source: from?.source ? structuredClone(from.source) : null, ...init, id: this.nextLayerId() });
    this.layers = [l, ...this.layers];
    this.activeLayer = l.id;
    this.buildLayer(l);
    this.layersChanged();
    return l.id;
  }
  removeLayer(id) {
    if (!this.layer(id)) return;
    this.layers = this.layers.filter((l) => l.id !== id);
    this.built.delete(id);
    this.rasters.get(id)?.job?.cancel();
    this.rasters.delete(id);
    this.exportFrames.delete(id);
    this.anchorCache = null;
    if (this.activeLayer === id) this.activeLayer = this.layers[0]?.id ?? null;
    this.layersChanged();
  }
  // `delta` -1 moves the layer up the list (drawn above the next one), +1 down.
  moveLayer(id, delta) {
    const i = this.layers.findIndex((l) => l.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.layers.length) return;
    const next = [...this.layers];
    [next[i], next[j]] = [next[j], next[i]];
    this.layers = next;
    this.layersChanged();
  }
  setActiveLayer(id) {
    if (!this.layer(id)) return;
    this.activeLayer = id;
    this.onChange?.(this, { ui: true });
  }
  // Settings of a layer: { name, visible, source, symbol (merged), legend (merged) }.
  updateLayer(id, patch) {
    const l = this.layer(id);
    if (!l) return;
    const next = normalizeMapLayer({ ...l, ...patch, symbol: patch.symbol ? { ...l.symbol, ...patch.symbol } : l.symbol, legend: patch.legend ? { ...l.legend, ...patch.legend } : l.legend, style: patch.style ? { ...l.style, ...patch.style } : l.style, geo: patch.geo ? { ...l.geo, ...patch.geo } : l.geo });
    this.layers = this.layers.map((x) => (x.id === id ? next : x));
    if (patch.source !== undefined) this.buildLayer(next);
    this.layersChanged(patch.source !== undefined || patch.geo !== undefined);
  }
  setLayerSource(id, source) {
    this.updateLayer(id, { source });
  }
  setLayerSpec(id, patch) {
    const l = this.layer(id);
    if (l?.source) this.updateLayer(id, { source: { ...l.source, spec: { ...l.source.spec, ...patch } } });
  }
  setLayerSymbol(id, patch) {
    this.updateLayer(id, { symbol: patch });
  }
  layersChanged(refit = false) {
    this.selected = Math.min(this.selected, this.sites.length - 1);
    this.project();
    if (refit && this.extent.kind === "sites") this.fit();
    this.changed();
  }
  // Rebuilds the layers that read a dataset whose table changed (an edit, another sheet, a removal).
  refreshData() {
    for (const l of this.layers) {
      this.built.delete(l.id);
      this.buildLayer(l);
    }
    this.anchorCache = null;
    if (this.selected >= this.sites.length) this.selected = -1;
    this.project();
  }
  datasets() {
    return [...new Set(this.layers.map((l) => l.source?.dataset).filter((d) => d != null))];
  }

  // Sampling sites of the panel, independent of the layers that draw them: one per site id over all layers (shown or
  // not), with its coordinates and the counts of every layer that has it. A site id given different coordinates by
  // different layers is listed once per position, so links to it are reported as ambiguous instead of guessed.
  get sites() {
    if (this.anchorCache) return this.anchorCache;
    const out = [];
    const byId = new Map();
    for (const l of this.layers) {
      for (const s of this.built.get(l.id)?.result?.sites ?? []) {
        const same = (byId.get(s.id) ?? []).find((a) => a.lon === s.lon && a.lat === s.lat);
        if (same) {
          for (const [c, k] of s.counts) same.counts.set(c, (same.counts.get(c) ?? 0) + k);
          same.layers.push(l.id);
          continue;
        }
        const a = { id: s.id, lon: s.lon, lat: s.lat, counts: new Map(s.counts), n: s.n, layers: [l.id] };
        byId.set(s.id, [...(byId.get(s.id) ?? []), a]);
        out.push(a);
      }
    }
    this.anchorCache = out;
    return out;
  }
  keys() {
    return this.sites.map((s) => s.id);
  }
  // Index of a site id among the sites (-1 when absent or ambiguous).
  siteIndex(id) {
    const i = this.sites.findIndex((s) => s.id === id);
    return i >= 0 && this.sites.findIndex((s, k) => k > i && s.id === id) < 0 ? i : -1;
  }

  // ---- geographic layers ----
  // Vector and raster layers refer to a data source of the figure (geosource.js) and hold only their style. Vector data is
  // projected once per projection and central meridian; raster views are read from the file for the shown part of the map.
  geoSource(l) {
    return this.geo?.get(l.geo?.source) ?? null;
  }
  isGeo(l) {
    return GEO_TYPES.includes(l.type);
  }
  addGeoLayer(type, sourceId, init = {}) {
    const l = normalizeMapLayer({ type, geo: { source: sourceId }, ...init, id: this.nextLayerId() });
    this.layers = [l, ...this.layers];
    this.activeLayer = l.id;
    this.layersChanged(true);
    return l.id;
  }
  geoName(l) {
    return l.name ?? this.geoSource(l)?.name ?? l.id;
  }
  // Longitude/latitude box of the shown geographic layers (clamped to the map), or null.
  geoBox() {
    let b = null;
    for (const l of this.layers) {
      const e = l.visible && this.isGeo(l) ? this.geoSource(l)?.extent : null;
      if (!e) continue;
      const c = [Math.max(-180, e[0]), Math.max(-90, e[1]), Math.min(180, e[2]), Math.min(90, e[3])];
      if (!(c[0] < c[2] && c[1] < c[3])) continue;
      b = b ? [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[2]), Math.max(b[3], c[3])] : c;
    }
    return b;
  }
  // The sites the "sites" extent fits: those of the layers, else the corners of the geographic layers' box.
  get fitSites() {
    const s = this.sites;
    if (s.length) return s;
    const b = this.geoBox();
    return b ? [{ lon: b[0], lat: b[1] }, { lon: b[2], lat: b[3] }] : s;
  }
  // Sets the extent to the box of a geographic layer.
  fitLayer(id) {
    const e = this.geoSource(this.layer(id) ?? {})?.extent;
    if (!e) return;
    this.setExtent({ kind: "custom", value: [Math.max(-180, e[0]), Math.max(-90, e[1]), Math.min(180, e[2]), Math.min(90, e[3])].map((v) => Math.round(v * 1000) / 1000) });
  }
  geoChanged() {
    this.vecCache.clear();
    this.geoMarks.clear();
    for (const st of this.rasters.values()) (st.job?.cancel(), clearTimeout(st.timer));
    this.rasters.clear();
    this.exportFrames.clear();
    this.layersChanged(this.extent.kind === "sites");
    this.onChange?.(this, { ui: true });
  }
  // Layers whose data cannot be drawn now: [{ layer, name, code }] (code: missing, crs, unreadable).
  geoIssues() {
    const out = [];
    for (const l of this.layers) {
      if (!l.visible || !this.isGeo(l)) continue;
      const s = this.geoSource(l);
      if (!s) out.push({ layer: l.id, name: this.geoName(l), code: "missing" });
      else if (s.status !== "ready") out.push({ layer: l.id, name: this.geoName(l), code: s.status });
      else if (l.type === "raster" && this.rasters.get(l.id)?.error) out.push({ layer: l.id, name: this.geoName(l), code: "unreadable", error: this.rasters.get(l.id).error });
    }
    return out;
  }

  vectorFor(src) {
    const lon0 = this.projected?.lon0 ?? 0;
    const key = `${src.fingerprint}|${this.projection}|${lon0}`;
    const hit = this.vecCache.get(src.id);
    if (hit?.key === key && hit.data === src.data) return hit.pv;
    const pv = projectVector(src.data, this.projection, lon0);
    this.vecCache.set(src.id, { key, data: src.data, pv });
    return pv;
  }
  // Colours and legends of a layer over its source, kept until the layer's style or the source changes.
  geoMarksOf(l) {
    const src = this.geoSource(l);
    const key = JSON.stringify([l.style, l.legend, l.name, src?.fingerprint, src?.status, src?.assumedCrs]);
    const hit = this.geoMarks.get(l.id);
    if (hit?.key === key) return hit.value;
    const title = l.legend.titles.color ?? (l.type === "vector" && l.style.field ? l.style.field : this.geoName(l));
    let value = { colors: null, legends: [], issues: [] };
    if (src?.status === "ready") {
      if (l.type === "vector") {
        const c = vectorColors(src.data, l.style, title);
        value = { colors: c.colors, legends: c.legend ? [{ ...c.legend, glyph: "square" }] : [], issues: c.missingField ? [{ code: "field", field: c.missingField }] : [] };
      } else {
        const r = rasterRequestStyle(src, l.style, title);
        value = { colors: null, legends: r.legend ? [{ ...r.legend, glyph: "square" }] : [], issues: r.issues, style: r.style };
      }
      // Discrete keys are drawn from `rgba` (the layer's opacity applied), as the legends of the symbol layers.
      const alpha = l.style.alpha;
      value.legends = markHidden(
        value.legends.map((lg) => ({ ...lg, ...(lg.kind === "discrete" ? { items: lg.items.map((i) => ({ label: i.label, rgba: rgba255(i.color, alpha) })) } : {}), layer: l.id })),
        l.legend
      );
    }
    this.geoMarks.set(l.id, { key, value });
    return value;
  }

  drawGeoLayer(ctx, l, screen) {
    const src = this.geoSource(l);
    if (!src || src.status !== "ready") return;
    if (l.type === "vector") return this.drawVectorLayer(ctx, l, src);
    return this.drawRasterLayer(ctx, l, src, screen);
  }
  drawVectorLayer(ctx, l, src) {
    if (!src.data?.n) return;
    const st = l.style;
    const marks = this.geoMarksOf(l);
    const pv = this.vectorFor(src);
    const geometry = src.data.geometry;
    const color = geometry === "line" ? cssColor(st.color, st.alpha) : cssColor(st.color, st.alpha);
    const vector = !!ctx.items;
    drawVector(ctx, pv, this.view, { fill: color, border: st.border, lineWidth: st.linewidth * GG_PT, shape: st.shape, radius: sizeRadius(st.size) }, marks.colors, vector ? 0.05 : 0.35);
  }

  rasterKey(l, src, scale) {
    const v = this.view;
    return JSON.stringify([src.id, src.fingerprint, src.assumedCrs, [v.w, v.h, v.cx, v.cy, v.s], this.projection, this.projected?.lon0 ?? 0, scale, l.style]);
  }
  rasterArgs(l, src, scale, maxPixels) {
    const v = this.view;
    const marks = this.geoMarksOf(l);
    return { view: { w: v.w, h: v.h, cx: v.cx, cy: v.cy, s: v.s }, projection: this.projection, lon0: this.projected?.lon0 ?? 0, scale, maxPixels, style: marks.style };
  }
  frameCanvas(res) {
    const c = document.createElement("canvas");
    c.width = res.width;
    c.height = res.height;
    c.getContext("2d").putImageData(new ImageData(res.rgba, res.width, res.height), 0, 0);
    return c;
  }
  // Starts reading the raster layer's pixels for the current view unless they are being read or have been read.
  ensureRaster(l, src) {
    const scale = Math.min(RASTER_SCREEN_SCALE, this.canvas.width / this.size.w || 1);
    const key = this.rasterKey(l, src, scale);
    let st = this.rasters.get(l.id);
    if (!st) this.rasters.set(l.id, (st = { key: null, want: null, frame: null, job: null, timer: 0, error: null }));
    if (st.key === key || st.want === key) return;
    st.job?.cancel();
    clearTimeout(st.timer);
    st.want = key;
    const run = () => {
      if (this.disposed) return;
      const job = this.geo.runtime.frame(src.id, this.rasterArgs(l, src, scale, 12e6));
      st.job = job;
      job.promise.then(
        (res) => {
          if (st.want !== key || this.disposed) return;
          const v = this.view;
          st.frame = { canvas: this.frameCanvas(res), view: { cx: v.cx, cy: v.cy, s: v.s, w: v.w, h: v.h }, projection: this.projection, lon0: this.projected?.lon0 ?? 0, info: res.info };
          st.key = key;
          st.job = null;
          st.error = null;
          this.requestRender();
          this.onChange?.(this, { ui: true });
        },
        (err) => {
          if (st.want !== key || err?.name === "AbortError") return;
          st.job = null;
          st.error = err;
          this.requestRender();
          this.onChange?.(this, { ui: true });
        }
      );
    };
    if (st.frame) st.timer = setTimeout(run, RASTER_DEBOUNCE_MS);
    else run();
  }
  drawRasterLayer(ctx, l, src, screen) {
    const v = this.view;
    if (ctx.items || !screen) {
      const ef = this.exportFrames.get(l.id);
      if (!ef || ef.key !== this.rasterKey(l, src, ef.scale)) throw new GeoError("exportNotReady", { layer: this.geoName(l) });
      if (ctx.items) ctx.items.push(this.imageItem(ef, v));
      else ctx.drawImage(ef.canvas, 0, 0, v.w, v.h);
      return;
    }
    this.ensureRaster(l, src);
    const f = this.rasters.get(l.id)?.frame;
    if (!f || f.projection !== this.projection || f.lon0 !== (this.projected?.lon0 ?? 0)) return;
    // Until the pixels for this view arrive, the last ones are moved and scaled to it.
    const k = v.s / f.view.s;
    ctx.save();
    ctx.translate((f.view.cx - v.cx) * v.s + v.w / 2, (v.cy - f.view.cy) * v.s + v.h / 2);
    ctx.scale(k, k);
    ctx.translate(-f.view.w / 2, -f.view.h / 2);
    ctx.drawImage(f.canvas, 0, 0, f.view.w, f.view.h);
    ctx.restore();
  }
  imageItem(ef, v) {
    if (!ef.item) {
      const { rgba, width: W, height: H } = ef.res;
      const rgb = new Uint8Array(W * H * 3);
      const alpha = new Uint8Array(W * H);
      let opaque = true;
      for (let i = 0, k = 0, a = 0; i < rgba.length; i += 4, a++) {
        rgb[k++] = rgba[i];
        rgb[k++] = rgba[i + 1];
        rgb[k++] = rgba[i + 2];
        alpha[a] = rgba[i + 3];
        if (rgba[i + 3] !== 255) opaque = false;
      }
      ef.item = { t: "image", pw: W, ph: H, rgb, ...(opaque ? {} : { alpha }), png: ef.canvas.toDataURL("image/png") };
    }
    return { ...ef.item, x: 0, y: 0, w: v.w, h: v.h };
  }
  // Reads every shown raster layer for the current view at export resolution (`scale` pixels per CSS pixel) before a
  // PNG, SVG or PDF is made from the panel. A layer whose data is not available stops the export instead of leaving
  // the layer out.
  async prepareExport(scale = RASTER_EXPORT_SCALE) {
    this.exportNotes = [];
    const shown = this.layers.filter((l) => l.visible && this.isGeo(l));
    for (const l of shown) if (this.geoSource(l)?.derived) this.exportNotes.push({ code: "derived", layer: this.geoName(l) });
    const problems = shown.filter((l) => this.geoSource(l)?.status !== "ready").map((l) => this.geoName(l));
    if (problems.length) throw new GeoError("exportMissing", { layers: problems.join(", ") });
    this.exportFrames.clear();
    for (const l of shown) {
      if (l.type !== "raster") continue;
      const src = this.geoSource(l);
      const res = await this.geo.runtime.frame(src.id, this.rasterArgs(l, src, scale, RASTER_EXPORT_PIXELS)).promise;
      if (res.info.scale < scale * 0.999) this.exportNotes.push({ code: "rasterScale", layer: this.geoName(l), scale: res.info.scale });
      this.exportFrames.set(l.id, { key: this.rasterKey(l, src, scale), scale, res, canvas: this.frameCanvas(res), info: res.info });
    }
  }
  drawGeoNotice(ctx) {
    const issues = this.geoIssues();
    if (!issues.length) return;
    ctx.save();
    ctx.font = `${GRATICULE_PX + 1}px sans-serif`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    issues.forEach((it, i) => {
      const text = `! ${it.name}`;
      const w = ctx.measureText(text).width;
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fillRect(4, 4 + i * 16, w + 8, 15);
      ctx.fillStyle = "#b45309";
      ctx.fillText(text, 8, 6 + i * 16);
    });
    ctx.restore();
  }

  // ---- setters of the panel ----
  setStyle(patch) {
    this.style = { ...this.style, ...patch };
    this.changed();
  }
  setLegend(patch) {
    this.legend = normalizeLegend({ ...this.legend, ...patch });
    this.changed();
  }
  setExtent(extent) {
    this.extent = { ...normalizeExtent(extent) };
    this.fit();
    this.changed();
  }
  // "auto" or a longitude in degrees.
  setCentralMeridian(v) {
    this.centralMeridian = v === "auto" ? "auto" : wrapLon(Number(v) || 0);
    this.project();
    this.fit();
    this.changed();
  }
  lon0() {
    return this.centralMeridian === "auto" ? autoMeridian(this.sites.map((s) => s.lon)) : this.centralMeridian;
  }
  // "auto" (the middle of the extent) or a latitude kept at the vertical centre of the panel.
  setCentralParallel(v) {
    this.centralParallel = v === "auto" ? "auto" : Math.max(-85, Math.min(85, Number(v) || 0));
    this.fit();
    this.changed();
  }
  // "offline" (bundled Natural Earth) or "osm" (online OpenStreetMap tiles, which are Web Mercator).
  setBasemap(b) {
    this.basemap = b === "osm" && window.confirm(t("map2.consent")) ? "osm" : "offline";
    if (this.basemap === "osm") this.projection = "mercator";
    this.project();
    this.fit();
    this.changed();
  }
  setProjection(name) {
    if (this.basemap === "osm") name = "mercator";
    if (!PROJECTIONS[name]) return;
    this.projection = name;
    this.project();
    this.fit();
    this.changed();
  }
  changed() {
    this.layoutFrame();
    this.requestRender();
    this.onChange?.(this);
  }

  // ---- symbols and legends ----
  // A layer's symbol with the shared palette in place of its own when it shares one with a tree mapping.
  effectiveSymbol(id = this.activeLayer) {
    const sym = this.layer(id)?.symbol;
    if (!sym?.share) return sym;
    const shared = this.sharedPalette(sym.share);
    return shared === undefined ? sym : { ...sym, palette: shared };
  }
  // Default legend titles of a layer: the mapped columns (n for counts).
  layerTitles(l) {
    const sp = l.source?.spec ?? {};
    const sym = l.symbol;
    const cat = sp.mode === "wide" ? "category" : sp.category ?? "category";
    return {
      color: l.legend.titles.color ?? (l.type === "pie" || sym.colorBy === "category" ? cat : sp.value ?? "value"),
      size: l.legend.titles.size ?? (sym.sizeBy === "count" ? "n" : sp.value ?? "value"),
      shape: l.legend.titles.shape ?? cat,
    };
  }
  // Fills, sizes, shapes and legends of a layer's sites, recomputed when its data or settings change.
  layerMarks(id) {
    const l = this.layer(id);
    const r = this.built.get(id)?.result;
    if (!l || !r) return null;
    const shared = l.symbol.share ? JSON.stringify(this.sharedPalette(l.symbol.share)) : null;
    const hit = this.markCache.get(id);
    if (hit && hit.layer === l && hit.result === r && hit.shared === shared) return hit.value;
    const glyph = l.type;
    const sym = this.effectiveSymbol(id);
    const titles = this.layerTitles(l);
    const sites = r.sites;
    const cats = r.categories;
    const { fills, legend: colorLegend } = symbolFills(sites, sym, glyph, cats, { title: titles.color });
    const { sizes, skipped, legend: sizeLegend } = symbolSizes(sites, sym, glyph, { title: titles.size });
    const { shapes, legend: shapeLegend } = symbolShapes(sites, sym, glyph, cats, { title: titles.shape });
    const legends = [];
    const keyColor = sym.colorBy === "none" && glyph !== "pie" ? sym.color : "#7F7F7F";
    if (colorLegend?.kind === "discrete") legends.push({ field: "color", title: titles.color, kind: "discrete", glyph: "circle", items: colorLegend.items.map((i) => ({ label: i.label, rgba: rgba255(i.color, sym.alpha) })) });
    else if (colorLegend) legends.push({ ...colorLegend, title: titles.color });
    if (sizeLegend) legends.push({ field: "size", title: titles.size, kind: "size", items: sizeLegend.breaks.map((b) => ({ label: fmtNum(b.value), px: 2 * sizeRadius(b.size), rgba: rgba255(keyColor, sym.alpha) })) });
    if (shapeLegend) legends.push({ field: "shape", title: titles.shape, kind: "discrete", items: shapeLegend.items.map((i) => ({ label: i.label, glyph: i.shape, rgba: rgba255(keyColor, sym.alpha) })) });
    const value = { glyph, sym, sites, fills, shapes, radii: sizes.map(sizeRadius), skipped, legends: markHidden(legends.map((lg) => ({ ...lg, layer: id })), l.legend) };
    this.markCache.set(id, { layer: l, result: r, shared, value });
    return value;
  }
  legendOpts() {
    const l = this.legend;
    return { position: l.position, direction: l.direction, ncol: l.ncol, keySize: l.keySize, textSize: l.textSize, spacing: l.spacing, relative: l.relative, titleStyle: l.titleSize ? { fontsize: l.titleSize } : null, family: "sans", foreground: "#1c2433", background: "rgba(255,255,255,0.85)" };
  }
  // Legends of the shown layers, the top layer's first; a figure that gathers the legends of its panels draws them
  // itself (`external`).
  legends() {
    return this.layers.filter((l) => l.visible).flatMap((l) => this.layerLegends(l.id));
  }
  // Legends of one layer (hidden ones marked), whatever its kind.
  layerLegends(id) {
    const l = this.layer(id);
    if (!l) return [];
    return GEO_TYPES.includes(l.type) ? this.geoMarksOf(l).legends : (this.layerMarks(id)?.legends ?? []);
  }

  // The map takes the panel less the room of a legend placed outside it (right or bottom).
  layoutFrame() {
    const { w: W, h: H } = this.size;
    let fw = W;
    let fh = H;
    const pos = this.legend.position;
    if (!this.external && (pos === "right" || pos === "bottom") && this.hasData()) {
      const ctx = this.canvas.getContext("2d");
      const lay = layoutLegends(this.legends(), { ...this.legendOpts(), relative: null }, W, H, (s, px, f) => {
        ctx.font = fontCss({ family: "sans", bold: f?.bold, italic: f?.italic }, px);
        return ctx.measureText(s).width;
      });
      if (lay && pos === "right") fw = Math.max(1, W - lay.box.w - LEGEND_GAP);
      if (lay && pos === "bottom") fh = Math.max(1, H - lay.box.h - LEGEND_GAP);
    }
    const v = this.view;
    if (fw !== v.w || fh !== v.h) {
      // A map shown at its fitted extent is fitted again; a zoomed or panned one keeps its centre and scale.
      const refit = !(v.w > 1 && v.h > 1) || v.s === v.fit;
      v.w = fw;
      v.h = fh;
      if (refit) this.fit();
    }
  }

  // ---- geometry ----
  project() {
    const f = PROJECTIONS[this.projection];
    const lon0 = this.lon0();
    this.projected = { lon0 };
    const proj = (r) => {
      const out = new Float64Array(r.length);
      for (let i = 0; i < r.length; i += 2) [out[i], out[i + 1]] = f(r[i], r[i + 1]);
      return out;
    };
    const rings = (list) => list.flatMap((r) => shiftRing(r, lon0)).map(proj);
    const lines = (list) => list.flatMap((r) => splitLine(r, lon0)).map(proj);
    this.land = COUNTRIES.filter((c) => c.iso !== "CHN").map((c) => rings(c.rings));
    this.china = { nation: rings(CHINA.nation), provinces: rings(CHINA.provinces), tenDash: lines(CHINA.tenDash), undetermined: lines(CHINA.undetermined) };
  }
  fit() {
    const b = projectedBox(extentBox(this.extent, this.fitSites, this.projected?.lon0 ?? 0), this.projection);
    const v = this.view;
    v.cx = (b[0] + b[2]) / 2;
    v.cy = (b[1] + b[3]) / 2;
    let hy = (b[3] - b[1]) / 2;
    if (this.centralParallel !== "auto") {
      v.cy = PROJECTIONS[this.projection](0, this.centralParallel)[1];
      hy = Math.max(Math.abs(b[3] - v.cy), Math.abs(v.cy - b[1]));
    }
    v.s = Math.min((v.w - 2 * MARGIN) / (b[2] - b[0]), (v.h - 2 * MARGIN) / (2 * hy));
    v.fit = v.s;
    this.requestRender();
  }
  // Layout size of the canvas (a scaled canvas viewport does not change it); backing pixels follow its display scale.
  resize() {
    const keep = this.size.w > 1 && this.size.h > 1;
    this.size = { w: Math.max(1, this.canvas.clientWidth), h: Math.max(1, this.canvas.clientHeight) };
    const dpr = (window.devicePixelRatio || 1) * (this.displayScale ?? 1);
    this.canvas.width = Math.round(this.size.w * dpr);
    this.canvas.height = Math.round(this.size.h * dpr);
    if (!keep) this.view.w = this.view.h = 1;
    this.layoutFrame();
    this.requestRender();
  }
  setDisplayScale(k) {
    this.displayScale = k;
  }
  // Panel position (CSS pixels) of a longitude and latitude.
  screen(lon, lat) {
    const [x, y] = PROJECTIONS[this.projection](wrapLon(lon, this.projected?.lon0 ?? 0), lat);
    const v = this.view;
    return [(x - v.cx) * v.s + v.w / 2, v.h / 2 - (y - v.cy) * v.s];
  }
  // Panel position of a site (by its index among the panel's sites), whether or not a layer shows it.
  anchor(i) {
    const s = this.sites[i];
    if (!s) return null;
    return this.screen(s.lon, s.lat);
  }
  // The site under a point: the symbols of the shown layers are tried from the top layer down, so the pick is the
  // symbol drawn on top. Returns the index among the panel's sites and sets `pickedLayer`.
  pick(px, py) {
    for (const l of this.layers) {
      if (!l.visible) continue;
      const m = this.layerMarks(l.id);
      if (!m) continue;
      let best = -1;
      let bestD = Infinity;
      m.sites.forEach((s, i) => {
        if (!(m.radii[i] > 0)) return;
        const [x, y] = this.screen(s.lon, s.lat);
        const d = Math.hypot(x - px, y - py);
        if (d <= Math.max(m.radii[i], 3) + PICK_PAD && d < bestD) (best = i), (bestD = d);
      });
      if (best >= 0) {
        this.pickedLayer = l.id;
        const s = m.sites[best];
        return this.sites.findIndex((a) => a.id === s.id && a.lon === s.lon && a.lat === s.lat);
      }
    }
    this.pickedLayer = null;
    return -1;
  }
  select(i) {
    this.selected = i;
    this.requestRender();
    this.onSelect?.(i >= 0 ? this.sites[i] : null);
  }

  // ---- drawing ----
  // `dpr` is the device pixels per CSS pixel of `ctx` (legends set their own transform).
  draw(ctx, screen, tiles = true, dpr = 1) {
    const v = this.view;
    const st = this.style;
    const osm = this.basemap === "osm";
    const vector = !!ctx.items;
    if (v.w < this.size.w || v.h < this.size.h) {
      ctx.fillStyle = this.theme.bgcolor;
      ctx.fillRect(0, 0, this.size.w, this.size.h);
    }
    // The map is clipped to its frame (a legend outside it keeps its room).
    if (vector) ctx.items.push({ t: "clip", x: 0, y: 0, w: v.w, h: v.h });
    else {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, v.w, v.h);
      ctx.clip();
    }
    // In a vector export the tiles are an image item placed before this drawing.
    if (!osm || tiles) {
      ctx.fillStyle = st.ocean;
      ctx.fillRect(0, 0, v.w, v.h);
    }
    if (osm && tiles) this.drawTiles(ctx, screen ? this.canvas.width / this.size.w : 2);
    if (!osm) this.drawLand(ctx);
    if (st.graticule) this.drawGraticule(ctx);
    this.drawLayers(ctx, screen);
    if (screen) this.drawGeoNotice(ctx);
    if (osm) {
      ctx.font = `${GRATICULE_PX}px sans-serif`;
      ctx.textAlign = "right";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      const w = ctx.measureText(OSM_ATTRIBUTION).width;
      ctx.fillRect(v.w - w - 6, v.h - GRATICULE_PX - 5, w + 6, GRATICULE_PX + 5);
      ctx.fillStyle = "#333333";
      ctx.fillText(OSM_ATTRIBUTION, v.w - 3, v.h - 4);
    }
    if (vector) ctx.items.push({ t: "unclip" });
    else ctx.restore();
    if (!this.external) this.drawLegend(ctx, dpr);
  }

  // Web Mercator tiles at the zoom whose tile pixels match the device pixels; x wraps around the world.
  tileZoom(ratio) {
    return Math.max(0, Math.min(OSM_MAX_ZOOM, Math.round(Math.log2((this.view.s * ratio * 2 * Math.PI) / TILE_PX))));
  }
  visibleTiles(ratio) {
    const v = this.view;
    const z = this.tileZoom(ratio);
    const n = 2 ** z;
    const lon0 = ((this.projected?.lon0 ?? 0) * Math.PI) / 180;
    const xAt = (sx) => ((v.cx + (sx - v.w / 2) / v.s + lon0 + Math.PI) / (2 * Math.PI)) * n;
    const yAt = (sy) => ((Math.PI - (v.cy - (sy - v.h / 2) / v.s)) / (2 * Math.PI)) * n;
    const out = [];
    for (let i = Math.floor(xAt(0)); i <= Math.floor(xAt(v.w)); i++) {
      for (let j = Math.max(0, Math.floor(yAt(0))); j <= Math.min(n - 1, Math.floor(yAt(v.h))); j++) {
        const x0 = (((2 * Math.PI * i) / n - Math.PI - lon0 - v.cx) * v.s) + v.w / 2;
        const y0 = v.h / 2 - ((Math.PI - (2 * Math.PI * j) / n) - v.cy) * v.s;
        const size = (2 * Math.PI * v.s) / n;
        out.push({ key: `${z}/${((i % n) + n) % n}/${j}`, x: x0, y: y0, size });
      }
    }
    return out;
  }
  tile(key) {
    let t = this.tiles.get(key);
    if (t) return t;
    const [z, x, y] = key.split("/").map(Number);
    const img = new Image();
    img.crossOrigin = "anonymous";
    t = { img, state: "loading" };
    t.done = new Promise((resolve) => {
      img.onload = () => ((t.state = "ok"), this.requestRender(), resolve());
      img.onerror = () => ((t.state = "failed"), this.requestRender(), resolve());
    });
    img.src = OSM_URL(z, x, y);
    this.tiles.set(key, t);
    return t;
  }
  drawTiles(ctx, ratio) {
    for (const v of this.visibleTiles(ratio)) {
      const t = this.tile(v.key);
      if (t.state === "ok") ctx.drawImage(t.img, v.x, v.y, v.size, v.size);
    }
  }
  // Resolves when the tiles of the current view (at `ratio`) have loaded or failed; returns the failed count.
  async tilesReady(ratio = 2) {
    if (this.basemap !== "osm") return 0;
    const list = this.visibleTiles(ratio).map((v) => this.tile(v.key));
    await Promise.all(list.map((t) => t.done));
    return list.filter((t) => t.state === "failed").length;
  }

  // The countries, then China on top: its outline, the provinces, the ten-dash line and the undetermined boundary.
  drawLand(ctx) {
    const v = this.view;
    const st = this.style;
    const trace = (list, close) => {
      ctx.beginPath();
      for (const r of list) {
        for (let i = 0; i < r.length; i += 2) {
          const x = (r[i] - v.cx) * v.s + v.w / 2;
          const y = v.h / 2 - (r[i + 1] - v.cy) * v.s;
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        if (close) ctx.closePath();
      }
    };
    const stroke = (width, dash = []) => {
      ctx.lineWidth = width;
      ctx.strokeStyle = st.landBorder;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    trace(this.land.flat(), true);
    ctx.fillStyle = st.land;
    ctx.fill();
    stroke(0.5);
    const cn = this.china;
    trace(cn.nation, true);
    ctx.fill("evenodd");
    trace(cn.provinces, true);
    stroke(0.3);
    trace(cn.nation, true);
    stroke(0.5);
    trace(cn.tenDash, false);
    stroke(0.5);
    trace(cn.undetermined, false);
    stroke(0.5, [2, 1.5]);
  }

  // The layers from the bottom of the list up, each with its own symbols; then the selected site.
  drawLayers(ctx, screen) {
    const v = this.view;
    const poly = (x, y, rad, a0, a1, center) => {
      const n = Math.max(2, Math.ceil((CIRCLE_STEPS * (a1 - a0)) / (2 * Math.PI)));
      ctx.beginPath();
      if (center) ctx.moveTo(x, y);
      for (let k = 0; k <= n; k++) {
        const a = a0 + ((a1 - a0) * k) / n;
        const px = x + rad * Math.sin(a);
        const py = y - rad * Math.cos(a);
        if (k || center) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
      ctx.closePath();
    };
    const outline = (shape, x, y, rad) => {
      const pts = shapePoints(shape, x, y, rad);
      if (!pts) return poly(x, y, rad, 0, 2 * Math.PI, false);
      ctx.beginPath();
      for (let k = 0; k < pts.length; k += 2) (k ? ctx.lineTo(pts[k], pts[k + 1]) : ctx.moveTo(pts[k], pts[k + 1]));
      ctx.closePath();
    };
    for (let li = this.layers.length - 1; li >= 0; li--) {
      const l = this.layers[li];
      if (!l.visible) continue;
      if (GEO_TYPES.includes(l.type)) {
        this.drawGeoLayer(ctx, l, screen);
        continue;
      }
      const m = this.layerMarks(l.id);
      if (!m) continue;
      const { glyph, sym, fills, radii, shapes, sites } = m;
      const border = sym.linewidth * GG_PT;
      // Larger symbols first, so small ones of the same layer stay visible on top.
      const order = sites.map((_, i) => i).sort((a, b) => radii[b] - radii[a] || a - b);
      for (const i of order) {
        const s = sites[i];
        const rad = radii[i];
        if (!(rad > 0)) continue;
        const [x, y] = this.screen(s.lon, s.lat);
        if (x < -2 * rad || y < -2 * rad || x > v.w + 2 * rad || y > v.h + 2 * rad) continue;
        const f = fills[i];
        if (glyph === "pie") {
          const total = f.slices.reduce((a, sl) => a + sl[1], 0);
          if (!(total > 0)) continue;
          let a = 0;
          for (const [, k, color] of f.slices) {
            const b = a + (2 * Math.PI * k) / total;
            poly(x, y, rad, a, b, f.slices.length > 1);
            ctx.fillStyle = rgba(color, sym.alpha);
            ctx.fill();
            a = b;
          }
          if (border > 0) poly(x, y, rad, 0, 2 * Math.PI, false);
        } else {
          outline(shapes[i], x, y, rad);
          ctx.fillStyle = rgba(f.color, sym.alpha);
          ctx.fill();
        }
        if (border > 0) {
          ctx.lineWidth = border;
          ctx.strokeStyle = sym.border;
          ctx.stroke();
        }
      }
    }
    if (screen && this.selected >= 0 && this.sites[this.selected]) {
      const s = this.sites[this.selected];
      const [x, y] = this.screen(s.lon, s.lat);
      const r = Math.max(0, ...this.layers.filter((l) => l.visible).map((l) => {
        const m = this.layerMarks(l.id);
        const i = m ? m.sites.findIndex((t) => t.id === s.id && t.lon === s.lon && t.lat === s.lat) : -1;
        return i >= 0 ? m.radii[i] : 0;
      }));
      poly(x, y, Math.max(r, 3) + 3, 0, 2 * Math.PI, false);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#d62728";
      ctx.stroke();
    }
  }

  // Meridians and parallels every graticuleStep() degrees of the shown span; labels at the left and bottom edges.
  drawGraticule(ctx) {
    const v = this.view;
    const f = PROJECTIONS[this.projection];
    const lon0 = this.projected?.lon0 ?? 0;
    const at = (x, y) => [(x - v.cx) * v.s + v.w / 2, v.h / 2 - (y - v.cy) * v.s];
    const latAt = (py) => {
      const target = v.cy - (py - v.h / 2) / v.s;
      let lo = -90, hi = 90;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (f(0, mid)[1] < target) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    const top = latAt(0);
    const bottom = latAt(v.h);
    const [wx0] = f(-180, 0);
    const [wx1] = f(180, 0);
    const lonSpan = Math.min(360, (360 * v.w) / v.s / (wx1 - wx0));
    const step = graticuleStep(Math.max(lonSpan, top - bottom));
    ctx.beginPath();
    for (let x = -180; x <= 180; x += step) {
      for (let k = 0; k <= 90; k++) {
        const [px, py] = at(...f(x, -90 + 2 * k));
        if (k) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
    }
    for (let y = -90 + step; y < 90; y += step) {
      for (let k = 0; k <= 180; k++) {
        const [px, py] = at(...f(-180 + 2 * k, y));
        if (k) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
      }
    }
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = GRATICULE;
    ctx.stroke();
    if (!this.style.graticuleLabels) return;
    ctx.font = `${GRATICULE_PX}px sans-serif`;
    ctx.fillStyle = GRATICULE_LABEL;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let y = -90 + step; y < 90; y += step) {
      const py = at(0, f(0, y)[1])[1];
      if (py > GRATICULE_PX && py < v.h - 2 * GRATICULE_PX) ctx.fillText(degreeLabel(y, "lat"), 3, py);
    }
    ctx.textAlign = "center";
    const latB = latAt(v.h - GRATICULE_PX);
    for (let x = -180; x <= 180; x += step) {
      const [px] = at(...f(x, latB));
      if (px > 4 * GRATICULE_PX && px < v.w - 2 * GRATICULE_PX) ctx.fillText(degreeLabel(wrapLon(x + lon0), "lon"), px, v.h - GRATICULE_PX / 2 - 2);
    }
  }

  drawLegend(ctx, dpr) {
    const legends = this.legends();
    if (!legends.some((lg) => !lg.hidden)) return void (this.legendBox = null);
    const { w: W, h: H } = this.size;
    const opts = this.legendOpts();
    const lay = layoutLegends(legends, opts, W, H, (s, px, f) => {
      ctx.font = fontCss({ family: "sans", bold: f?.bold, italic: f?.italic }, px);
      return ctx.measureText(s).width;
    });
    this.legendBox = lay?.box ?? null;
    drawLegends(ctx, dpr, legends, opts, W, H);
  }

  requestRender() {
    if (this.pending || this.disposed) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.renderNow();
    });
  }
  renderNow() {
    if (this.disposed) return;
    const ctx = this.canvas.getContext("2d");
    const dpr = this.canvas.width / this.size.w;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw(ctx, true, true, dpr);
    this.onRender?.(this);
  }

  // Export: the same drawing recorded as vector items (no selection), or rendered at `scale`.
  vector(font) {
    const items = [];
    const warnings = new Set();
    if (this.basemap === "osm") {
      const scale = 2;
      const c = document.createElement("canvas");
      c.width = Math.round(this.view.w * scale);
      c.height = Math.round(this.view.h * scale);
      const g = c.getContext("2d");
      g.scale(scale, scale);
      g.fillStyle = this.style.ocean;
      g.fillRect(0, 0, this.view.w, this.view.h);
      this.drawTiles(g, scale);
      const data = g.getImageData(0, 0, c.width, c.height).data;
      const rgb = new Uint8Array(c.width * c.height * 3);
      for (let i = 0, k = 0; i < data.length; i += 4) (rgb[k++] = data[i]), (rgb[k++] = data[i + 1]), (rgb[k++] = data[i + 2]);
      items.push({ t: "image", x: 0, y: 0, w: this.view.w, h: this.view.h, pw: c.width, ph: c.height, rgb, png: c.toDataURL("image/png") });
      if (this.visibleTiles(scale).some((t) => this.tile(t.key).state !== "ok")) warnings.add("OpenStreetMap tiles not loaded");
    }
    this.draw(new Recorder(items, warnings, font), false, false, 1);
    return { width: this.size.w, height: this.size.h, physical: null, items, warnings: [...warnings], font, background: parseColor(this.theme.bgcolor) };
  }
  snapshot(scale = 2) {
    const out = document.createElement("canvas");
    out.width = Math.round(this.size.w * scale);
    out.height = Math.round(this.size.h * scale);
    const ctx = out.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.draw(ctx, false, true, scale);
    return out;
  }

  // Saved state: the panel (extent, projection, base map, legend layout, view) and its layers.
  state() {
    return { extent: { ...this.extent }, projection: this.projection, centralMeridian: this.centralMeridian, centralParallel: this.centralParallel, basemap: this.basemap, style: { ...this.style }, legend: structuredClone(this.legend), layers: structuredClone(this.layers), activeLayer: this.activeLayer, view: { cx: this.view.cx, cy: this.view.cy, s: this.view.s, w: this.view.w, h: this.view.h } };
  }
  restore(st) {
    this.extent = { ...MAP_DEFAULT.extent, ...normalizeExtent(st.extent) };
    this.projection = PROJECTIONS[st.projection] ? st.projection : MAP_DEFAULT.projection;
    this.centralParallel = st.centralParallel == null || st.centralParallel === "auto" ? "auto" : Math.max(-85, Math.min(85, Number(st.centralParallel) || 0));
    this.basemap = "offline";
    if (st.basemap === "osm") {
      this.projection = "mercator";
      if (window.confirm(t("map2.consent"))) this.basemap = "osm";
    }
    this.centralMeridian = st.centralMeridian === undefined || st.centralMeridian === "auto" ? "auto" : wrapLon(Number(st.centralMeridian) || 0);
    const m = migrateMapState(st);
    const style = m.style ?? {};
    this.style = { ...MAP_STYLE };
    for (const k of ["land", "landBorder", "ocean"]) if (typeof style[k] === "string") this.style[k] = style[k];
    for (const k of ["graticule", "graticuleLabels"]) if (typeof style[k] === "boolean") this.style[k] = style[k];
    this.legend = normalizeLegend(m.legend);
    const ids = new Set();
    this.layers = (m.layers ?? []).map((l, i) => normalizeMapLayer(l, `layer${i + 1}`)).filter((l) => !ids.has(l.id) && ids.add(l.id));
    this.activeLayer = this.layer(m.activeLayer) ? m.activeLayer : (this.layers[0]?.id ?? null);
    this.built.clear();
    this.markCache.clear();
    this.refreshData();
    this.selected = -1;
    this.fit();
    this.changed();
  }
  applyView(saved) {
    if (!saved?.s) return;
    const k = Math.min(this.view.w / saved.w, this.view.h / saved.h);
    Object.assign(this.view, { cx: saved.cx, cy: saved.cy, s: saved.s * (Number.isFinite(k) && k > 0 ? k : 1) });
    this.requestRender();
  }

  bind() {
    const c = this.canvas;
    let drag = null;
    const inLegend = (x, y) => {
      const b = this.legendBox;
      return b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    };
    c.addEventListener("pointerdown", (e) => {
      const legend = !this.external && inLegend(e.offsetX, e.offsetY);
      drag = { x: e.offsetX, y: e.offsetY, cx: this.view.cx, cy: this.view.cy, moved: false, legend, rel: this.legend.relative ?? [0, 0] };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener("pointermove", (e) => {
      if (!drag) {
        c.style.cursor = !this.external && inLegend(e.offsetX, e.offsetY) ? "move" : "";
        return;
      }
      const dx = e.offsetX - drag.x;
      const dy = e.offsetY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      // A legend moves by a share of the panel, so it keeps its place when the panel is resized.
      if (drag.legend) {
        this.legend = { ...this.legend, relative: [drag.rel[0] + dx / this.size.w, drag.rel[1] - dy / this.size.h] };
        this.requestRender();
        return;
      }
      this.view.cx = drag.cx - dx / this.view.s;
      this.view.cy = drag.cy + dy / this.view.s;
      this.requestRender();
    });
    c.addEventListener("pointerup", (e) => {
      if (drag && !drag.moved) this.select(drag.legend ? -1 : this.pick(e.offsetX, e.offsetY));
      if (drag?.legend && drag.moved) this.changed();
      drag = null;
    });
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomBy(e.offsetX, e.offsetY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
      },
      { passive: false }
    );
  }
  zoomBy(px, py, f) {
    const v = this.view;
    const fit = v.fit ?? v.s;
    const s = Math.min(fit * ZOOM_MAX, Math.max(fit * ZOOM_MIN, v.s * f));
    const wx = v.cx + (px - v.w / 2) / v.s;
    const wy = v.cy - (py - v.h / 2) / v.s;
    v.s = s;
    v.cx = wx - (px - v.w / 2) / s;
    v.cy = wy + (py - v.h / 2) / s;
    this.requestRender();
  }
  dispose() {
    this.disposed = true;
    this.offGeo?.();
    for (const st of this.rasters.values()) st.job?.cancel();
    this.onChange = this.onRender = null;
  }
}
