// Data sources of imported geographic files (shapefiles, GeoTIFFs). A source is the figure-level record of one file: its
// identity and metadata are saved in a project, its data is read from the user's own file on this computer and held
// here only for the session. Layers refer to a source by id, so editing a layer's style never reads the file again, and
// a project opened without the file keeps its layers and reports the data as missing until the file is chosen again.
import { GeoError } from "./geoerror.js";
import { fingerprint, sniffKind } from "./geofile.js";

export const GEO_FORMATS = { vector: ".zip .shp .shx .dbf .prj .cpg", raster: ".tif .tiff" };

const MiB = 2 ** 20;
const DEFAULT_CRS = "EPSG:4326";
// Studio runs in one of two modes. "web" is the page served on the internet: files are read in the visitor's browser with
// protective limits (initial engineering values). "local" is the page R opens on the user's own
// computer (show_webgl()): the same readers, with the limits raised to what a browser can hold. The limits that keep a
// damaged or hostile file from exhausting memory (decoded chunk sizes, the cache) apply in both.
export const GEO_MODES = ["web", "local"];
export const GEO_LIMITS = {
  web: {},
  local: {
    vector: { zipBytes: 2 ** 30, unpackedBytes: 2 * 2 ** 30, features: 5_000_000, vertices: 20_000_000, entries: 64 },
    raster: { tiffBytes: 2 ** 30, cogBytes: Infinity, cacheBytes: 256 * MiB },
  },
};

const rasterSummary = (m) => ({ width: m.width, height: m.height, bands: m.bands, dtype: m.dtype, nodata: m.nodata, tiled: m.tiled, compression: m.compression, overviews: m.overviews.length, structure: m.structure, bigtiff: m.bigtiff });

export class GeoHub {
  constructor({ runtime, mode = "web", limits } = {}) {
    this.runtime = runtime;
    this.mode = GEO_MODES.includes(mode) ? mode : "web";
    limits ??= GEO_LIMITS[this.mode];
    limits = limits ?? {};
    this.limits = limits;
    this.sources = new Map();
    this.listeners = new Set();
    this.seq = 0;
  }
  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(kind, id) {
    for (const fn of this.listeners) fn(kind, id);
  }
  get(id) {
    return this.sources.get(id) ?? null;
  }
  has(id) {
    return this.sources.has(id);
  }
  list() {
    return [...this.sources.values()];
  }
  nextId() {
    for (;;) {
      const id = `geo${++this.seq}`;
      if (!this.sources.has(id)) return id;
    }
  }
  status(id) {
    return this.sources.get(id)?.status ?? "missing";
  }

  // Reads the files the user chose: a ZIP or the files of one shapefile, or one GeoTIFF. `opts`: { encoding, assumeCrs }.
  // Throws a GeoError; nothing is added then.
  async importFiles(fileList, opts = {}) {
    const files = [...fileList];
    if (!files.length) throw new GeoError("noFiles");
    const kinds = await Promise.all(files.map(sniffKind));
    if (kinds.some((k) => !k)) throw new GeoError("notGeo", { name: files[kinds.findIndex((k) => !k)].name });
    if (new Set(kinds).size > 1) throw new GeoError("mixedKinds");
    const kind = kinds[0];
    if (kind === "raster" && files.length > 1) throw new GeoError("severalRasters");
    const id = opts.id ?? this.nextId();
    const src = await this.read(id, kind, files, opts);
    this.sources.set(id, src);
    this.emit("add", id);
    return id;
  }

  async read(id, kind, files, opts) {
    if (kind === "vector") {
      const r = await this.runtime.parseVector(files, { encoding: opts.encoding ?? null, layer: opts.layer ?? null, ...(this.limits.vector ? { limits: { ...this.limits.vector } } : {}) });
      const crs = r.crs;
      if (crs.kind === "unsupported") throw new GeoError("crsUnsupported", { name: crs.name ?? "", file: r.name });
      const assumed = crs.kind === "none" ? (opts.assumeCrs ?? DEFAULT_CRS) : null;
      const ok = crs.kind === "geographic" || crs.kind === "mercator" || assumed;
      return {
        id,
        kind,
        name: r.name,
        files: files.map((f) => f.name),
        size: r.size,
        fingerprint: r.fingerprint,
        format: files.length === 1 && /\.zip$/i.test(files[0].name) ? "zip" : "shp",
        crs: { kind: crs.kind, name: crs.name ?? null, epsg: crs.epsg ?? null, datumShift: !!crs.datumShift },
        assumedCrs: assumed,
        encoding: opts.encoding ?? null,
        extent: this.vectorLonLat({ ...r, crs }, assumed),
        summary: { geometry: r.geometry, n: r.n, fields: r.columns.map((c) => ({ name: c.name, type: c.type })), encoding: r.encoding, vertices: r.xy.length / 2 },
        warnings: r.warnings,
        path: null,
        status: ok ? "ready" : "crs",
        data: ok ? this.toLonLat(r, assumed ?? crs.kind) : null,
        raw: ok ? null : r,
        file: null,
        fileObjs: files,
      };
    }
    const file = files[0];
    const job = this.runtime.openRaster(id, file, { assumeCrs: opts.assumeCrs ?? DEFAULT_CRS, ...(this.limits.raster ? { limits: { ...this.limits.raster } } : {}) });
    const { meta, stats, fingerprint: fp } = await job.promise;
    if (meta.crs.kind === "unsupported") {
      this.runtime.closeRaster(id).catch(() => {});
      throw new GeoError("crsUnsupported", { name: meta.crs.name ?? (meta.crs.epsg ? `EPSG:${meta.crs.epsg}` : ""), file: file.name });
    }
    const ok = meta.crs.kind === "geographic" || meta.crs.kind === "mercator";
    return {
      id,
      kind,
      name: file.name.replace(/\.[^.]+$/, ""),
      files: [file.name],
      size: file.size,
      fingerprint: fp,
      format: "tif",
      crs: { kind: meta.crs.kind, name: meta.crs.name ?? null, epsg: meta.crs.epsg ?? null, datumShift: !!meta.crs.datumShift },
      assumedCrs: meta.crs.assumed ? (meta.crs.epsg === 3857 ? "EPSG:3857" : "EPSG:4326") : null,
      extent: meta.lonLat,
      summary: rasterSummary(meta),
      meta,
      stats,
      warnings: meta.crs.datumShift ? [{ code: "datumShift", name: meta.crs.name }] : [],
      path: null,
      status: ok ? "ready" : "crs",
      data: null,
      file,
    };
  }

  // Shapefile coordinates as longitude/latitude: Web Mercator metres are converted vertex by vertex (the stored copy
  // keeps the file's degrees only for geographic data).
  toLonLat(r, kind) {
    const mercator = kind === "mercator" || kind === "EPSG:3857";
    if (!mercator) return r;
    const R = 6378137;
    const xy = new Float64Array(r.xy.length);
    for (let i = 0; i < xy.length; i += 2) {
      xy[i] = (r.xy[i] / R) * (180 / Math.PI);
      xy[i + 1] = (2 * Math.atan(Math.exp(r.xy[i + 1] / R)) - Math.PI / 2) * (180 / Math.PI);
    }
    const featBox = new Float64Array(r.featBox.length);
    for (let f = 0; f < r.n; f++) {
      for (let k = 0; k < 4; k += 2) {
        featBox[4 * f + k] = (r.featBox[4 * f + k] / R) * (180 / Math.PI);
        featBox[4 * f + k + 1] = (2 * Math.atan(Math.exp(r.featBox[4 * f + k + 1] / R)) - Math.PI / 2) * (180 / Math.PI);
      }
    }
    const bbox = r.bbox && [(r.bbox[0] / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(r.bbox[1] / R)) - Math.PI / 2) * (180 / Math.PI), (r.bbox[2] / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(r.bbox[3] / R)) - Math.PI / 2) * (180 / Math.PI)];
    return { ...r, xy, featBox, bbox };
  }
  vectorLonLat(r, assumed) {
    if (!r.bbox) return null;
    const kind = assumed ?? r.crs.kind;
    if (kind === "geographic" || kind === "EPSG:4326") return [...r.bbox];
    if (kind === "mercator" || kind === "EPSG:3857") {
      const t = this.toLonLat({ xy: new Float64Array(0), featBox: new Float64Array(0), n: 0, bbox: r.bbox }, kind);
      return t.bbox;
    }
    return null;
  }

  // Sets the CRS of a source whose file lacks one (or states an unsupported one), or changes the one assumed earlier.
  async assumeCrs(id, crs) {
    const s = this.sources.get(id);
    if (!s || (s.status !== "crs" && !s.assumedCrs)) return;
    if (s.kind === "vector" && s.raw) {
      s.assumedCrs = crs;
      s.data = this.toLonLat(s.raw, crs);
      s.extent = this.vectorLonLat(s.raw, crs);
      s.raw = null;
      s.status = "ready";
    } else if (s.kind === "vector") {
      const next = await this.read(id, "vector", s.fileObjs, { encoding: s.encoding, assumeCrs: crs });
      this.sources.set(id, { ...next, path: s.path });
    } else {
      if (s.kind === "raster") this.runtime.closeRaster(id).catch(() => {});
      const next = await this.read(id, "raster", [s.file], { assumeCrs: crs });
      this.sources.set(id, { ...next, path: s.path });
    }
    this.emit("change", id);
  }

  // Reads a vector source again from the files it was made from, with other settings (the attribute encoding).
  async reread(id, opts) {
    const s = this.sources.get(id);
    if (!s?.fileObjs) throw new GeoError("noFiles");
    const next = await this.read(id, s.kind, s.fileObjs, { assumeCrs: s.assumedCrs, ...opts });
    this.sources.set(id, { ...next, path: s.path });
    this.emit("change", id);
  }

  remove(id) {
    const s = this.sources.get(id);
    if (!s) return;
    if (s.kind === "raster") this.runtime.closeRaster(id).catch(() => {});
    this.sources.delete(id);
    this.emit("remove", id);
  }

  // ---- project ----
  state() {
    return this.list().map((s) => ({ id: s.id, kind: s.kind, name: s.name, files: s.files, size: s.size, fingerprint: s.fingerprint, format: s.format, crs: s.crs, assumedCrs: s.assumedCrs, encoding: s.encoding ?? null, extent: s.extent, summary: s.summary, ...(s.path ? { path: s.path } : {}) }));
  }
  // Sources of an opened project: their records without data. A source of this session that is the same file (same id,
  // kind and identity) keeps its data, so opening the project again does not ask for the file again.
  restore(list = []) {
    const keep = new Set();
    for (const r of list) {
      const s = this.sources.get(r?.id);
      if (s && s.status === "ready" && r.fingerprint && s.fingerprint === r.fingerprint && s.kind === r.kind) keep.add(r.id);
    }
    for (const id of [...this.sources.keys()]) if (!keep.has(id)) this.remove(id);
    for (const r of list) {
      if (!r || typeof r.id !== "string" || !["vector", "raster"].includes(r.kind)) continue;
      const num = Number(/^geo(\d+)$/.exec(r.id)?.[1]);
      if (num > this.seq) this.seq = num;
      if (keep.has(r.id)) continue;
      this.sources.set(r.id, { ...r, files: r.files ?? [], path: r.path ?? null, status: "missing", data: null, file: null, warnings: [] });
    }
    this.emit("restore");
  }

  // A source whose data came with the project document that R opened (show_webgl()): `rec.embedded.files` are
  // { name, data (base64) }. The source keeps the identity of the original file (`rec`), so a project saved from here
  // refers to the original; `rec.embedded.derived` says the data is a reduced copy made for display.
  async importEmbedded(rec) {
    const files = [];
    for (const f of rec.embedded.files) files.push(new File([await (await fetch(`data:application/octet-stream;base64,${f.data}`)).blob()], f.name));
    const s = await this.read(rec.id, rec.kind, files, { assumeCrs: rec.assumedCrs ?? null, encoding: rec.encoding ?? null });
    const derived = rec.embedded.derived ?? null;
    this.sources.set(rec.id, { ...s, path: rec.path ?? null, size: rec.size ?? s.size, fingerprint: rec.fingerprint ?? s.fingerprint, derived, warnings: [...s.warnings, ...(derived ? [{ code: "derived", ...derived }] : [])] });
    this.emit("change", rec.id);
  }

  // The source a script's geographic layer refers to: one already here for the same file name (its data kept), else a
  // new record without data. `rec`: { kind, name, files, path, assumedCrs, encoding, format }.
  adopt(rec) {
    const same = this.list().find((s) => s.kind === rec.kind && (s.path === rec.path || s.files[0] === rec.files[0] || (s.name === rec.name && s.kind === rec.kind)) && (s.assumedCrs ?? null) === (rec.assumedCrs ?? null));
    if (same) return same.id;
    const id = this.nextId();
    this.sources.set(id, { id, kind: rec.kind, name: rec.name, files: rec.files, size: null, fingerprint: null, format: rec.format, crs: { kind: "unknown", name: null, epsg: null }, assumedCrs: rec.assumedCrs ?? null, encoding: rec.encoding ?? null, extent: null, summary: null, path: rec.path, status: "missing", data: null, file: null, warnings: [] });
    this.emit("add", id);
    return id;
  }

  // Binds the file(s) the user chose to a source whose data is missing; the file must be the one the source records.
  async bind(id, fileList, opts = {}) {
    const old = this.sources.get(id);
    if (!old) throw new GeoError("noSource");
    const files = [...fileList];
    const kinds = await Promise.all(files.map(sniffKind));
    if (!kinds.length || kinds.some((k) => k !== old.kind)) throw new GeoError("wrongKind", { expected: old.kind });
    const next = await this.read(id, old.kind, files, { encoding: old.encoding, assumeCrs: old.assumedCrs, ...opts });
    if (old.fingerprint && next.fingerprint !== old.fingerprint) {
      if (next.kind === "raster") this.runtime.closeRaster(id).catch(() => {});
      throw new GeoError("fingerprintMismatch", { expected: old.fingerprint, found: next.fingerprint, name: old.name });
    }
    this.sources.set(id, { ...next, path: old.path });
    this.emit("change", id);
  }

  // Names of the sources whose data is not available (missing, or waiting for a CRS).
  unavailable(ids) {
    return ids.filter((id) => this.status(id) !== "ready");
  }
}

export { fingerprint };
