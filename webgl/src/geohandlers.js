// The geographic file operations, shared by the Web Worker (geoworker.js) and the in-thread fallback (georuntime.js).
import { SHP_LIMITS, readShapefileFiles } from "./geoshp.js";
import { RASTER_LIMITS, RasterEngine } from "./georaster.js";
import { fingerprint } from "./geofile.js";

const engines = new Map();

export const handlers = {
  async vector({ files, options }) {
    const out = await readShapefileFiles(files, { ...options, limits: { ...SHP_LIMITS, ...options?.limits } });
    const fp = await fingerprint(new Blob([out.fingerprintBytes]));
    const size = out.fingerprintBytes.byteLength;
    delete out.fingerprintBytes;
    return { ...out, fingerprint: fp, size };
  },
  async open({ id, file, options }, signal) {
    engines.get(id)?.close();
    const engine = new RasterEngine(file, { ...RASTER_LIMITS, ...options?.limits });
    engines.set(id, engine);
    try {
      const meta = await engine.open({ ...options, signal });
      return { meta, stats: engine.stats ?? null, fingerprint: await fingerprint(file) };
    } catch (e) {
      engine.close();
      engines.delete(id);
      throw e;
    }
  },
  async frame({ id, req }, signal) {
    const engine = engines.get(id);
    if (!engine) throw Object.assign(new Error("closed"), { code: "rasterClosed" });
    const out = await engine.frame(req, signal);
    out.info.cacheBytes = engine.cache.bytes;
    out.info.bytesRead = engine.counters.bytesRead;
    return out;
  },
  async close({ id }) {
    engines.get(id)?.close();
    engines.delete(id);
  },
  async stats({ id }) {
    const e = engines.get(id);
    return e ? { cacheBytes: e.cache.bytes, ...e.counters } : null;
  },
};

export function transferList(result) {
  const out = [];
  if (result?.xy) out.push(result.xy.buffer, result.partStart.buffer, result.featPart.buffer, result.featBox.buffer);
  if (result?.rgba) out.push(result.rgba.buffer);
  return out;
}
