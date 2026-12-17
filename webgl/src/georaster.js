// GeoTIFF reading and drawing for map layers, all on the user's computer. A file is opened by its header only; a view
// is drawn by finding which part of the raster it shows, choosing the overview whose resolution matches the output,
// reading just the blocks of that part (kept in a memory-bounded cache) and sampling them through the inverse of the
// map projection, so the raster lands where the map puts that place. Runs in a Web Worker (geoworker.js) or in-thread.
import GeoTIFF from "geotiff";
import { GeoError } from "./geoerror.js";
import { INVERSE_PROJECTIONS, MERCATOR_LAT, WEB_MERCATOR_EXTENT, fromWebMercator, toWebMercator } from "./geoproj.js";

const fail = (code, params) => {
  throw new GeoError(code, params);
};

const MiB = 2 ** 20;
// Initial protection limits of the web version. A tiled file with overviews (a COG) may be larger.
export const RASTER_LIMITS = { tiffBytes: 100 * MiB, cogBytes: 2 * 1024 * MiB, cacheBytes: 128 * MiB, outputPixels: 40e6, chunkPixels: 2 ** 22, stripBytes: 256 * MiB, concurrency: 3, statsPixels: 2 ** 21, maxSide: 2 ** 22 };

const COMPRESSION = { 1: "none", 5: "LZW", 6: "JPEG", 7: "JPEG", 8: "Deflate", 32946: "Deflate", 32773: "PackBits", 34887: "LERC", 50000: "ZSTD", 50001: "WebP" };
// Compression methods geotiff.js decodes.
const DECODERS = new Set([1, 5, 6, 7, 8, 32946, 32773, 34887, 50000, 50001]);
const WGS84_LIKE_EPSG = new Set([4326, 4269, 4258, 4490, 4617]);

export class ByteLRU {
  constructor(maxBytes) {
    this.max = maxBytes;
    this.bytes = 0;
    this.map = new Map();
  }
  get(key) {
    const v = this.map.get(key);
    if (v) (this.map.delete(key), this.map.set(key, v));
    return v;
  }
  set(key, value, bytes) {
    this.delete(key);
    if (bytes > this.max) return;
    this.map.set(key, { value, bytes });
    this.bytes += bytes;
    for (const [k, v] of this.map) {
      if (this.bytes <= this.max) break;
      this.map.delete(k);
      this.bytes -= v.bytes;
    }
  }
  delete(key) {
    const v = this.map.get(key);
    if (v) (this.map.delete(key), (this.bytes -= v.bytes));
  }
  clear() {
    this.map.clear();
    this.bytes = 0;
  }
}

const aborted = (signal) => {
  if (signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
};

// Reads slices of a Blob/File with Blob.slice(), so a file is never copied whole.
class BlobSource {
  constructor(blob) {
    this.blob = blob;
    this.fileSize = blob.size;
  }
  async fetch(slices) {
    return Promise.all(slices.map((s) => this.blob.slice(s.offset, s.offset + s.length).arrayBuffer()));
  }
  async close() {}
}

const dtypeOf = (bits, format) => {
  if (format === 3) return bits === 32 ? "float32" : bits === 64 ? "float64" : null;
  if (format === 2) return { 8: "int8", 16: "int16", 32: "int32" }[bits] ?? null;
  return { 8: "uint8", 16: "uint16", 32: "uint32" }[bits] ?? null;
};
const bytesOf = (dtype) => ({ uint8: 1, int8: 1, uint16: 2, int16: 2, uint32: 4, int32: 4, float32: 4, float64: 8 })[dtype];

function crsOf(keys, assume) {
  if (!keys) return assume ? assumed(assume) : { kind: "none" };
  const model = keys.GTModelTypeGeoKey;
  if (model === 2) {
    const epsg = keys.GeographicTypeGeoKey;
    const units = keys.GeogAngularUnitsGeoKey ?? 9102;
    if (units !== 9102) return { kind: "unsupported", name: keys.GeogCitationGeoKey ?? `angular unit ${units}` };
    const cite = String(keys.GeogCitationGeoKey ?? "");
    const known = WGS84_LIKE_EPSG.has(epsg) || /WGS[_ ]?84|NAD[_ ]?83|ETRS[_ ]?89|CGCS[_ ]?2000/i.test(cite);
    return { kind: "geographic", epsg: epsg && epsg !== 32767 ? epsg : null, name: cite || (epsg ? `EPSG:${epsg}` : null), datumShift: !known };
  }
  if (model === 1) {
    const epsg = keys.ProjectedCSTypeGeoKey;
    if ([3857, 900913, 3785].includes(epsg)) return { kind: "mercator", epsg: 3857, name: keys.GTCitationGeoKey ?? "Web Mercator" };
    return { kind: "unsupported", epsg: epsg && epsg !== 32767 ? epsg : null, name: keys.GTCitationGeoKey ?? null };
  }
  return assume ? assumed(assume) : { kind: "none" };
}
const assumed = (c) => (c === "EPSG:3857" ? { kind: "mercator", epsg: 3857, name: "Web Mercator", assumed: true } : { kind: "geographic", epsg: 4326, name: "WGS 84", datumShift: false, assumed: true });

const TypedLength = (a) => a.length * a.BYTES_PER_ELEMENT;

export class RasterEngine {
  constructor(blob, limits = RASTER_LIMITS) {
    this.blob = blob;
    this.limits = limits;
    this.cache = new ByteLRU(limits.cacheBytes);
    this.counters = { bytesRead: 0, chunksDecoded: 0, chunksCached: 0 };
  }

  // Anything that goes wrong while reading a damaged file is reported as a problem of the file.
  async open(options = {}) {
    try {
      return await this.readHeader(options);
    } catch (e) {
      if (e instanceof GeoError || e?.name === "AbortError") throw e;
      return fail("rasterInvalid", { message: String(e?.message ?? e) });
    }
  }

  async readHeader({ assumeCrs = null, signal } = {}) {
    const blob = this.blob;
    const source = new BlobSource(blob);
    const read = source.fetch.bind(source);
    source.fetch = async (slices) => {
      const out = await read(slices);
      for (const b of out) this.counters.bytesRead += b.byteLength;
      return out;
    };
    let tiff;
    try {
      tiff = await GeoTIFF.fromSource(source, undefined, signal);
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      fail("rasterInvalid", { message: String(e?.message ?? e) });
    }
    this.tiff = tiff;
    const count = await tiff.getImageCount();
    if (count > 1024) fail("rasterInvalid", { message: "too many image directories" });
    const images = [];
    for (let i = 0; i < count; i++) {
      aborted(signal);
      const im = await tiff.getImage(i);
      const sub = im.fileDirectory.getValue?.("NewSubfileType") ?? 0;
      if (sub & 4) {
        (this.hasMask = true);
        continue;
      }
      images.push(im);
    }
    const im0 = images[0];
    if (!im0) fail("rasterInvalid", { message: "no image" });
    const fd = im0.fileDirectory;
    const val = (k, d = undefined) => {
      try {
        return fd.getValue(k) ?? d;
      } catch {
        return d;
      }
    };
    const width = im0.getWidth();
    const height = im0.getHeight();
    if (!(width > 0 && height > 0) || width > this.limits.maxSide || height > this.limits.maxSide) fail("rasterDimensions", { width, height });
    const bands = im0.getSamplesPerPixel();
    const bits = im0.getBitsPerSample(0);
    const format = im0.getSampleFormat(0);
    for (let s = 1; s < bands; s++) if (im0.getBitsPerSample(s) !== bits || im0.getSampleFormat(s) !== format) fail("rasterMixedBands");
    const dtype = dtypeOf(bits, format);
    if (!dtype) fail("rasterBits", { bits, format });
    const comp = val("Compression", 1);
    if (!DECODERS.has(comp)) fail("rasterCompression", { code: comp });
    // JPEG and WebP blocks decode through the browser, which gives 8-bit samples only.
    if ([6, 7, 50001].includes(comp) && bits !== 8) fail("rasterCompression", { code: comp });
    const photometric = val("PhotometricInterpretation", 1);
    if ([5, 6, 8].includes(photometric) && comp !== 7) fail("rasterPhotometric", { code: photometric });
    const tiled = !!val("TileWidth");
    const tileSize = [im0.getTileWidth(), im0.getTileHeight()];
    const rowsPerStrip = tiled ? null : val("RowsPerStrip", height);
    if (!tiled && rowsPerStrip * width * bytesOf(dtype) * bands > this.limits.stripBytes) fail("rasterNotChunked");
    // Georeferencing: one tiepoint and a pixel scale (or an unrotated transformation).
    const tm = val("ModelTransformation");
    if (tm && (Math.abs(tm[1]) > 1e-12 || Math.abs(tm[4]) > 1e-12)) fail("rasterRotated");
    if (val("ModelTiepoint") && val("ModelTiepoint").length > 6) fail("rasterGcps");
    let origin, res;
    try {
      origin = im0.getOrigin();
      res = im0.getResolution();
    } catch {
      fail("rasterNoGeoref");
    }
    if (!Number.isFinite(origin[0]) || !Number.isFinite(origin[1]) || !(Math.abs(res[0]) > 0) || !(Math.abs(res[1]) > 0)) fail("rasterNoGeoref");
    let keys = null;
    try {
      keys = im0.getGeoKeys?.() ?? null;
    } catch {
      keys = null;
    }
    const pixelIsPoint = keys?.GTRasterTypeGeoKey === 2;
    const rx = Math.abs(res[0]);
    const ry = Math.abs(res[1]);
    let ox = origin[0];
    let oy = origin[1];
    if (pixelIsPoint) (ox -= rx / 2), (oy += ry / 2);
    const crs = crsOf(keys, assumeCrs);
    const extent = [ox, oy - ry * height, ox + rx * width, oy];
    const nodata = (() => {
      const v = im0.getGDALNoData();
      return v == null || Number.isNaN(v) ? null : v;
    })();
    const extra = val("ExtraSamples");
    const alphaBand = extra && extra.length && bands >= 2 && [1, 2].includes(extra[extra.length - 1]) ? bands - 1 : null;
    const colorMap = photometric === 3 ? val("ColorMap") : null;
    // Levels: the full resolution image and the overviews, finest first; each must share the extent of the first.
    const levels = [];
    for (const im of images) {
      const w = im.getWidth();
      const h = im.getHeight();
      if (w > width || h > height || im.getSamplesPerPixel() !== bands || im.getBitsPerSample(0) !== bits) continue;
      if (levels.length && w >= levels.at(-1).width) continue;
      levels.push({ image: im, width: w, height: h, rx: (rx * width) / w, ry: (ry * height) / h, tiled: !!im.fileDirectory.getValue?.("TileWidth"), tw: im.getTileWidth(), th: im.getTileHeight(), rows: im.fileDirectory.getValue?.("RowsPerStrip") ?? h });
    }
    const big = blob.size > this.limits.tiffBytes;
    if (big) {
      if (!tiled || blob.size > this.limits.cogBytes) fail("rasterTooLarge", { size: blob.size, limit: tiled ? this.limits.cogBytes : this.limits.tiffBytes, tiled });
      if (levels.length < 2 && width * height > 4096 * 4096) fail("rasterNoOverviews", { size: blob.size });
    }
    this.levels = levels;
    this.geo = { ox, oy, rx, ry };
    this.fileNodata = nodata;
    this.nodata = nodata;
    this.dtype = dtype;
    this.bands = bands;
    this.crs = crs;
    this.photometric = photometric;
    this.colorMap = colorMap;
    this.alphaBand = alphaBand;
    this.extent = extent;
    this.meta = {
      size: blob.size,
      width,
      height,
      bands,
      dtype,
      bits,
      nodata,
      crs,
      extent,
      lonLat: this.lonLatBox(),
      pixel: [rx, ry],
      tiled,
      tileSize: tiled ? tileSize : null,
      compression: COMPRESSION[comp] ?? String(comp),
      photometric,
      colorMap: !!colorMap,
      alphaBand,
      overviews: levels.slice(1).map((l) => [l.width, l.height]),
      structure: tiled && levels.length > 1 ? "cog" : tiled ? "tiled" : "striped",
      bigtiff: !!tiff.bigTiff,
      pixelIsPoint,
      masks: !!this.hasMask,
    };
    this.meta.suggest = this.suggest();
    if (crs.kind === "geographic" || crs.kind === "mercator") this.stats = await this.estimateStats(signal);
    return this.meta;
  }

  lonLatBox() {
    const e = this.extent;
    if (this.crs.kind === "geographic") return [...e];
    if (this.crs.kind === "mercator") {
      const a = fromWebMercator(e[0], Math.max(e[1], -WEB_MERCATOR_EXTENT));
      const b = fromWebMercator(e[2], Math.min(e[3], WEB_MERCATOR_EXTENT));
      return [a[0], a[1], b[0], b[1]];
    }
    return null;
  }

  suggest() {
    const m = { bands: [0], mode: "continuous" };
    if (this.photometric === 3 && this.colorMap) return { mode: "categorical", bands: [0] };
    if (this.bands >= 3 && this.dtype === "uint8") return { mode: "rgb", bands: [0, 1, 2] };
    return m;
  }

  // ---- reading ----
  chunkDims(level, stride) {
    const lim = this.limits.chunkPixels;
    let cw, ch;
    if (level.tiled) {
      cw = level.tw * Math.max(1, Math.round(512 / level.tw));
      ch = level.th * Math.max(1, Math.round(512 / level.th));
      while (cw * ch > lim && (cw > level.tw || ch > level.th)) {
        if (cw >= ch && cw > level.tw) cw -= level.tw;
        else if (ch > level.th) ch -= level.th;
        else break;
      }
    } else {
      cw = level.width;
      const rows = Math.max(level.rows, Math.floor(lim / level.width / level.rows) * level.rows);
      ch = Math.min(level.height, rows);
    }
    const up = (n) => Math.ceil(n / stride) * stride;
    return [up(cw), up(ch)];
  }

  async chunk(li, ci, cj, stride, samples, kind, cw, ch, signal) {
    const level = this.levels[li];
    const key = `${li}:${ci}:${cj}:${stride}:${samples.join(",")}:${kind}:${cw}x${ch}`;
    const hit = this.cache.get(key);
    if (hit) return (this.counters.chunksCached++, hit.value);
    const x0 = ci * cw;
    const y0 = cj * ch;
    const x1 = Math.min(level.width, x0 + cw);
    const y1 = Math.min(level.height, y0 + ch);
    aborted(signal);
    const w = x1 - x0;
    const h = y1 - y0;
    let data;
    // Strips thinner than half the step: only the strips holding the sampled rows are decoded (cell values as they are,
    // taken from the middle of each step), not the rows in between.
    if (!level.tiled && stride >= 2 && level.rows * 2 <= stride) {
      const ow = Math.ceil(w / stride);
      const oh = Math.ceil(h / stride);
      const Arr = this.typedFor();
      data = samples.map(() => new Arr(ow * oh));
      for (let j = 0; j < oh; j++) {
        aborted(signal);
        const y = y0 + Math.min(h - 1, j * stride + (stride >> 1));
        const row = await level.image.readRasters({ window: [x0, y, x1, y + 1], samples, interleave: false, signal });
        for (let k = 0; k < samples.length; k++) for (let i = 0; i < ow; i++) data[k][j * ow + i] = row[k][Math.min(w - 1, i * stride + (stride >> 1))];
      }
    } else {
      const r = await level.image.readRasters({ window: [x0, y0, x1, y1], samples, interleave: false, signal });
      aborted(signal);
      data = samples.map((_, k) => (stride === 1 ? r[k] : this.decimate(r[k], w, h, stride, kind)));
    }
    this.counters.chunksDecoded++;
    const value = { w: Math.ceil(w / stride), h: Math.ceil(h / stride), data };
    this.cache.set(key, value, data.reduce((a, d) => a + TypedLength(d), 0));
    return value;
  }

  // Block average of the valid values for continuous data and RGB, the block's centre cell for classes.
  decimate(src, w, h, stride, kind) {
    const ow = Math.ceil(w / stride);
    const oh = Math.ceil(h / stride);
    const out = kind === "nearest" ? new src.constructor(ow * oh) : new Float32Array(ow * oh);
    const nd = this.nodata;
    const hasNd = nd != null;
    for (let j = 0; j < oh; j++) {
      for (let i = 0; i < ow; i++) {
        if (kind === "nearest") {
          out[j * ow + i] = src[Math.min(h - 1, j * stride + (stride >> 1)) * w + Math.min(w - 1, i * stride + (stride >> 1))];
          continue;
        }
        let sum = 0;
        let n = 0;
        const ye = Math.min(h, (j + 1) * stride);
        const xe = Math.min(w, (i + 1) * stride);
        for (let y = j * stride; y < ye; y++) {
          for (let x = i * stride; x < xe; x++) {
            const v = src[y * w + x];
            if (v !== v || (hasNd && v === nd) || v === Infinity || v === -Infinity) continue;
            sum += v;
            n++;
          }
        }
        out[j * ow + i] = n ? sum / n : hasNd ? nd : NaN;
      }
    }
    return out;
  }

  // The window [x0, x1) × [y0, y1) of a level (pixels) at a stride, assembled from cached blocks, as { ax, ay, w, h, data }.
  async window(li, x0, y0, x1, y1, stride, samples, kind, signal) {
    const level = this.levels[li];
    const [cw, ch] = this.chunkDims(level, stride);
    const ci0 = Math.floor(x0 / cw);
    const ci1 = Math.floor((x1 - 1) / cw);
    const cj0 = Math.floor(y0 / ch);
    const cj1 = Math.floor((y1 - 1) / ch);
    const ax = ci0 * cw;
    const ay = cj0 * ch;
    const w = Math.ceil((Math.min(level.width, (ci1 + 1) * cw) - ax) / stride);
    const h = Math.ceil((Math.min(level.height, (cj1 + 1) * ch) - ay) / stride);
    const Arr = kind === "nearest" || stride === 1 ? this.typedFor() : Float32Array;
    const data = samples.map(() => new Arr(w * h));
    const jobs = [];
    for (let cj = cj0; cj <= cj1; cj++) for (let ci = ci0; ci <= ci1; ci++) jobs.push([ci, cj]);
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const [ci, cj] = jobs[next++];
        const c = await this.chunk(li, ci, cj, stride, samples, kind, cw, ch, signal);
        const ox = (ci * cw - ax) / stride;
        const oy = (cj * ch - ay) / stride;
        for (let k = 0; k < samples.length; k++) {
          const dst = data[k];
          const s = c.data[k];
          for (let y = 0; y < c.h; y++) dst.set(s.subarray(y * c.w, (y + 1) * c.w), (oy + y) * w + ox);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.limits.concurrency, jobs.length) }, worker));
    return { ax, ay, w, h, data, stride };
  }

  typedFor() {
    return { uint8: Uint8Array, int8: Int8Array, uint16: Uint16Array, int16: Int16Array, uint32: Uint32Array, int32: Int32Array, float32: Float32Array, float64: Float64Array }[this.dtype];
  }

  // Minimum, maximum and the class values per band, estimated without decoding the whole file: the coarsest overview is
  // read whole when it is small (an overview is what the file offers for this); otherwise a few blocks spread over the
  // image are decoded (a file without overviews is never read in full to learn its range).
  async estimateStats(signal) {
    const li = this.levels.length - 1;
    const level = this.levels[li];
    const px = level.width * level.height;
    const samples = Array.from({ length: this.bands }, (_, k) => k);
    const nd = this.nodata;
    const arrays = [];
    let sampled = null;
    if (px <= this.limits.statsPixels * 4) {
      const stride = Math.max(1, Math.ceil(Math.sqrt(px / this.limits.statsPixels)));
      const win = await this.window(li, 0, 0, level.width, level.height, stride, samples, "nearest", signal);
      arrays.push(win.data);
    } else {
      // A 4 x 4 grid of small windows (one tile each, or a few strips): about as many pixels as a small overview.
      const wpx = 2 ** 18;
      const pick = (n, k) => Array.from({ length: k }, (_, i) => Math.min(n - 1, Math.floor(((i + 0.5) * n) / k)));
      const ww = level.tiled ? level.tw : level.width;
      const wh = level.tiled ? level.th : Math.max(level.rows, Math.floor(wpx / level.width / level.rows) * level.rows);
      const nx = Math.ceil(level.width / ww);
      const ny = Math.ceil(level.height / wh);
      let count = 0;
      for (const cj of new Set(pick(ny, Math.min(ny, 4)))) {
        for (const ci of new Set(pick(nx, Math.min(nx, 4)))) {
          aborted(signal);
          const r = await level.image.readRasters({ window: [ci * ww, cj * wh, Math.min(level.width, (ci + 1) * ww), Math.min(level.height, (cj + 1) * wh)], samples, interleave: false, signal });
          this.counters.chunksDecoded++;
          arrays.push(samples.map((_, k) => r[k]));
          count++;
        }
      }
      sampled = { chunks: count, of: nx * ny };
    }
    const out = { level: li, sampled, bands: [] };
    for (let k = 0; k < samples.length; k++) {
      let lo = Infinity;
      let hi = -Infinity;
      const uniq = new Map();
      for (const data of arrays) {
        const d = data[k];
        for (let i = 0; i < d.length; i++) {
          const v = d[i];
          if (v !== v || v === nd || v === Infinity || v === -Infinity) continue;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          if (uniq.size <= 256 && Number.isInteger(v)) uniq.set(v, (uniq.get(v) ?? 0) + 1);
        }
      }
      out.bands.push({ min: Number.isFinite(lo) ? lo : null, max: Number.isFinite(hi) ? hi : null, classes: uniq.size <= 256 && this.dtype.indexOf("float") < 0 ? [...uniq.keys()].sort((a, b) => a - b) : null });
    }
    // A single integer band with few values is a classification.
    const b0 = out.bands[0];
    if (this.bands === 1 && b0.classes && b0.classes.length <= 64 && this.meta.suggest.mode === "continuous") this.meta.suggest = { mode: "categorical", bands: [0] };
    if (this.meta.suggest.mode === "categorical" && this.colorMap) out.colorMap = this.paletteClasses(b0.classes);
    return out;
  }

  // Classes of an embedded colour table: [[value, r, g, b, a], ...] for the values present.
  paletteClasses(values) {
    const cm = this.colorMap;
    if (!cm) return null;
    const n = cm.length / 3;
    return (values ?? Array.from({ length: n }, (_, i) => i)).filter((v) => v >= 0 && v < n).map((v) => [v, cm[v] >> 8, cm[n + v] >> 8, cm[2 * n + v] >> 8, 255]);
  }

  // ---- drawing ----
  // Pixels of a view. request: { view: {w, h, cx, cy, s}, projection, lon0, scale, style } — see rasterRequest().
  async frame(req, signal) {
    try {
      return await this.drawFrame(req, signal);
    } catch (e) {
      if (e instanceof GeoError || e?.name === "AbortError") throw e;
      return fail("rasterRead", { message: String(e?.message ?? e) });
    }
  }

  async drawFrame(req, signal) {
    const t0 = performance.now();
    const { view, projection, lon0 = 0, style } = req;
    // A NoData value the layer states replaces the file's; blocks are averaged without it, so the cache starts over.
    const nd = style.nodata ?? this.fileNodata;
    if (nd !== this.nodata) {
      this.nodata = nd;
      this.cache.clear();
    }
    const inv = INVERSE_PROJECTIONS[projection];
    if (!inv) fail("rasterProjection", { projection });
    if (!this.stats) fail("rasterCrs", { kind: this.crs.kind, name: this.crs.name });
    let scale = req.scale ?? 1;
    const cap = Math.min(req.maxPixels ?? this.limits.outputPixels, this.limits.outputPixels);
    if (view.w * view.h * scale * scale > cap) scale = Math.sqrt(cap / (view.w * view.h));
    const W = Math.max(1, Math.round(view.w * scale));
    const H = Math.max(1, Math.round(view.h * scale));
    const sx = W / view.w;
    const sy = H / view.h;
    const crs = this.crs.kind;
    const ext = this.extent;
    // Position in the file's coordinates of an output pixel centre (NaN outside the projection or the raster's extent).
    const out2 = [0, 0];
    const toFile = (i, j) => {
      const px = ((i + 0.5) / sx - view.w / 2) / view.s + view.cx;
      const py = view.cy - ((j + 0.5) / sy - view.h / 2) / view.s;
      const g = inv(px, py);
      let lon = g[0];
      const lat = g[1];
      if (!(lat === lat) || !(lon === lon)) return NaN;
      lon = ((((lon + lon0 + 180) % 360) + 360) % 360) - 180;
      if (crs === "geographic") {
        if (ext[2] > 180 && lon < ext[0]) lon += 360;
        else if (ext[0] < -180 && lon > ext[2]) lon -= 360;
        out2[0] = lon;
        out2[1] = lat;
        return 0;
      }
      if (Math.abs(lat) > MERCATOR_LAT) return NaN;
      const m = toWebMercator(lon, lat);
      out2[0] = m[0];
      out2[1] = m[1];
      return 0;
    };
    // Pass 1, on a coarse grid: the part of the file the view shows and the file units per output pixel. A raster smaller
    // than the grid is looked for again on a finer one.
    let step = Math.max(1, Math.round(Math.min(W, H) / 48));
    let bx0, by0, bx1, by1, gaps, pad;
    for (let attempt = 0; attempt < 2; attempt++) {
      bx0 = by0 = Infinity;
      bx1 = by1 = -Infinity;
      gaps = [];
      let prevRow = null;
      for (let j = 0; j < H + step; j += step) {
        const jj = Math.min(H - 1, j);
        const row = [];
        for (let i = 0; i < W + step; i += step) {
          const ii = Math.min(W - 1, i);
          if (toFile(ii, jj) === 0) {
            const x = out2[0], y = out2[1];
            row.push([x, y, ii, jj]);
            if (x >= ext[0] - 1e-9 && x <= ext[2] + 1e-9 && y >= ext[1] - 1e-9 && y <= ext[3] + 1e-9) {
              if (x < bx0) bx0 = x;
              if (x > bx1) bx1 = x;
              if (y < by0) by0 = y;
              if (y > by1) by1 = y;
            }
          } else row.push(null);
        }
        if (prevRow) {
          for (let k = 1; k < row.length; k++) {
            const a = row[k - 1], b = row[k], c = prevRow[k];
            if (a && b && b[2] > a[2]) gaps.push(Math.hypot(b[0] - a[0], b[1] - a[1]) / (b[2] - a[2]));
            if (a && c && a[3] > c[3]) gaps.push(Math.hypot(a[0] - c[0], a[1] - c[1]) / (a[3] - c[3]));
          }
        }
        prevRow = row;
      }
      if (bx1 >= bx0 || step === 1) break;
      step = Math.max(1, Math.floor(step / 4));
    }
    const rgba = new Uint8ClampedArray(W * H * 4);
    const info = { width: W, height: H, scale, level: null, stride: 1, window: null, ms: 0, chunksDecoded: 0, chunksCached: 0 };
    if (!(bx1 >= bx0) || !gaps.length) return { width: W, height: H, rgba, info: { ...info, ms: performance.now() - t0 }, empty: true };
    gaps.sort((a, b) => a - b);
    const need = gaps[gaps.length >> 1];
    // Extend the box by the coarse step so edge pixels between grid samples are still inside the window.
    pad = gaps.at(-1) * step;
    bx0 = Math.max(ext[0], bx0 - pad);
    bx1 = Math.min(ext[2], bx1 + pad);
    by0 = Math.max(ext[1], by0 - pad);
    by1 = Math.min(ext[3], by1 + pad);
    let li = 0;
    for (let k = 0; k < this.levels.length; k++) if (this.levels[k].rx <= need * 1.0001) li = k;
    const L = this.levels[li];
    const { ox, oy } = this.geo;
    const wx0 = Math.max(0, Math.floor((bx0 - ox) / L.rx));
    const wx1 = Math.min(L.width, Math.ceil((bx1 - ox) / L.rx) + 1);
    const wy0 = Math.max(0, Math.floor((oy - by1) / L.ry));
    const wy1 = Math.min(L.height, Math.ceil((oy - by0) / L.ry) + 1);
    if (wx1 <= wx0 || wy1 <= wy0) return { width: W, height: H, rgba, info: { ...info, ms: performance.now() - t0 }, empty: true };
    const budget = Math.min(2 ** 24, Math.max(2 ** 22, 2 * W * H));
    // A power of two, so that views a little apart read the same blocks (the cache is keyed by the stride).
    let stride = 2 ** Math.max(0, Math.floor(Math.log2(Math.max(1, need / L.rx))));
    while (((wx1 - wx0) / stride) * ((wy1 - wy0) / stride) > budget) stride *= 2;
    const mode = style.mode;
    const kind = mode === "categorical" ? "nearest" : "average";
    const samples = mode === "rgb" ? [...style.bands.slice(0, 3), ...(this.alphaBand != null ? [this.alphaBand] : [])] : [style.bands[0] ?? 0];
    const before = { d: this.counters.chunksDecoded, c: this.counters.chunksCached };
    const win = await this.window(li, wx0, wy0, wx1, wy1, stride, samples, kind, signal);
    aborted(signal);
    Object.assign(info, { level: li, stride, window: [wx0, wy0, wx1, wy1], chunksDecoded: this.counters.chunksDecoded - before.d, chunksCached: this.counters.chunksCached - before.c });
    this.colorize(rgba, W, H, toFile, out2, win, L, style, mode, signal);
    info.ms = performance.now() - t0;
    info.cacheBytes = this.cache.bytes;
    return { width: W, height: H, rgba, info };
  }

  colorize(rgba, W, H, toFile, out2, win, L, style, mode, signal) {
    const nd = this.nodata;
    const hasNd = nd != null;
    const { ox, oy } = this.geo;
    const ns = win.data.length;
    const opacity = style.opacity ?? 1;
    const bilinear = style.resample === "bilinear" && mode !== "categorical";
    const stats = this.stats.bands;
    const band0 = style.bands[0] ?? 0;
    let lo = style.range?.[0];
    let hi = style.range?.[1];
    if (mode === "continuous") {
      lo = Number.isFinite(lo) ? lo : (stats[band0]?.min ?? 0);
      hi = Number.isFinite(hi) ? hi : (stats[band0]?.max ?? 1);
    }
    const lut = style.lut;
    const classMap = mode === "categorical" ? new Map((style.classes ?? []).map((c) => [c[0], c])) : null;
    const other = style.other ?? null;
    const rgbLo = [0, 0, 0];
    const rgbHi = [255, 255, 255];
    if (mode === "rgb" && this.dtype !== "uint8") {
      for (let k = 0; k < 3; k++) {
        rgbLo[k] = Number.isFinite(style.range?.[0]) ? style.range[0] : (stats[style.bands[k]]?.min ?? 0);
        rgbHi[k] = Number.isFinite(style.range?.[1]) ? style.range[1] : (stats[style.bands[k]]?.max ?? 1);
      }
    }
    const valid = (v) => v === v && v !== Infinity && v !== -Infinity && !(hasNd && v === nd);
    const stride = win.stride;
    const sample = (k, fx, fy) => {
      // Nearest cell, or bilinear weights over the valid cells around the point (fx, fy in window cells).
      const d = win.data[k];
      if (!bilinear) {
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        if (ix < 0 || iy < 0 || ix >= win.w || iy >= win.h) return NaN;
        const v = d[iy * win.w + ix];
        return valid(v) ? v : NaN;
      }
      // A cell without a value stays without one: interpolation never fills NoData.
      const cx = Math.floor(fx);
      const cy = Math.floor(fy);
      if (cx < 0 || cy < 0 || cx >= win.w || cy >= win.h || !valid(d[cy * win.w + cx])) return NaN;
      const gx = fx - 0.5;
      const gy = fy - 0.5;
      const x0 = Math.floor(gx);
      const y0 = Math.floor(gy);
      const tx = gx - x0;
      const ty = gy - y0;
      let sum = 0;
      let wsum = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const x = Math.min(win.w - 1, Math.max(0, x0 + dx));
          const y = Math.min(win.h - 1, Math.max(0, y0 + dy));
          const v = d[y * win.w + x];
          if (!valid(v)) continue;
          const wgt = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty);
          sum += v * wgt;
          wsum += wgt;
        }
      }
      return wsum > 0 ? sum / wsum : NaN;
    };
    const alphaIdx = mode === "rgb" && this.alphaBand != null ? 3 : -1;
    for (let j = 0; j < H; j++) {
      if ((j & 63) === 0) aborted(signal);
      for (let i = 0; i < W; i++) {
        if (toFile(i, j) !== 0) continue;
        const X = out2[0], Y = out2[1];
        const u = (X - ox) / L.rx;
        const v = (oy - Y) / L.ry;
        if (u < 0 || v < 0 || u >= L.width || v >= L.height) continue;
        const fx = (u - win.ax) / stride;
        const fy = (v - win.ay) / stride;
        const p = (j * W + i) * 4;
        if (mode === "continuous") {
          const val = sample(0, fx, fy);
          if (val !== val) continue;
          const t = hi > lo ? (val - lo) / (hi - lo) : 0.5;
          const q = Math.round(Math.min(1, Math.max(0, t)) * 255) * 4;
          rgba[p] = lut[q];
          rgba[p + 1] = lut[q + 1];
          rgba[p + 2] = lut[q + 2];
          rgba[p + 3] = lut[q + 3] * opacity;
        } else if (mode === "categorical") {
          const val = sample(0, fx, fy);
          if (val !== val) continue;
          const c = classMap.get(val) ?? other;
          if (!c) continue;
          const o = c === other ? 0 : 1;
          rgba[p] = c[o];
          rgba[p + 1] = c[o + 1];
          rgba[p + 2] = c[o + 2];
          rgba[p + 3] = (c[o + 3] ?? 255) * opacity;
        } else {
          const r = sample(0, fx, fy);
          const g = sample(1, fx, fy);
          const b = sample(2, fx, fy);
          if (r !== r && g !== g && b !== b) continue;
          let a = 255;
          if (alphaIdx > 0 && ns > alphaIdx) {
            const av = sample(alphaIdx, fx, fy);
            if (av !== av) continue;
            a = this.dtype === "uint8" ? av : (255 * av) / (this.stats.bands[this.alphaBand]?.max || 1);
          }
          const scaleBand = (x, k) => (this.dtype === "uint8" ? x : ((x - rgbLo[k]) / (rgbHi[k] - rgbLo[k] || 1)) * 255);
          rgba[p] = scaleBand(r, 0);
          rgba[p + 1] = scaleBand(g, 1);
          rgba[p + 2] = scaleBand(b, 2);
          rgba[p + 3] = a * opacity;
        }
      }
    }
  }

  close() {
    this.cache.clear();
    this.tiff?.close?.();
  }
}

export async function openRaster(blob, options = {}) {
  const engine = new RasterEngine(blob, options.limits ?? RASTER_LIMITS);
  const meta = await engine.open(options);
  return { engine, meta, stats: engine.stats };
}
