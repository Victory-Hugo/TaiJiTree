// Web Worker for geographic files: shapefile parsing and GeoTIFF reading run here, off the interface thread. Files are
// read from the Blob/File objects the page hands over (Blob.slice), never uploaded anywhere.
import { handlers, transferList } from "./geohandlers.js";

const running = new Map();

self.onmessage = async ({ data }) => {
  const { id, op } = data;
  if (op === "cancel") return running.get(data.target)?.abort();
  const ctrl = new AbortController();
  running.set(id, ctrl);
  try {
    const result = await handlers[op](data.args, ctrl.signal);
    self.postMessage({ id, result }, transferList(result));
  } catch (e) {
    self.postMessage({ id, error: { name: e?.name, code: e?.code ?? null, params: e?.params ?? {}, message: String(e?.message ?? e) } });
  } finally {
    running.delete(id);
  }
};
