// How the page talks to the geographic file operations: a Web Worker built from the bundled worker source (the readers
// are loaded only there, so the page itself carries none of them). Tests pass `handlers` to run the same operations
// in-thread.
import { GeoError } from "./geoerror.js";

/* global __GEO_WORKER_SRC__ */
const revive = (err) => (err.code && err.code !== "rasterClosed" ? new GeoError(err.code, err.params) : Object.assign(new Error(err.message), { name: err.name, code: err.code }));

export function createGeoRuntime({ worker = true, handlers = null } = {}) {
  let seq = 0;
  let w = null;
  const pending = new Map();
  if (worker && typeof Worker !== "undefined" && typeof __GEO_WORKER_SRC__ !== "undefined") {
    try {
      w = new Worker(URL.createObjectURL(new Blob([__GEO_WORKER_SRC__], { type: "text/javascript" })));
      w.onmessage = ({ data }) => {
        const p = pending.get(data.id);
        if (!p) return;
        pending.delete(data.id);
        if (data.error) p.reject(revive(data.error));
        else p.resolve(data.result);
      };
      w.onerror = (e) => {
        for (const p of pending.values()) p.reject(new GeoError("workerFailed", { message: e.message }));
        pending.clear();
        w = null;
      };
    } catch {
      w = null;
    }
  }
  // Returns { promise, cancel }.
  function call(op, args) {
    const id = ++seq;
    if (w) {
      const promise = new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        w.postMessage({ id, op, args });
      });
      return { promise, cancel: () => w?.postMessage({ op: "cancel", target: id }) };
    }
    if (!handlers) return { promise: Promise.reject(new GeoError("workerFailed", { message: "Web Workers are not available" })), cancel() {} };
    const ctrl = new AbortController();
    return { promise: Promise.resolve().then(() => handlers[op](args, ctrl.signal)), cancel: () => ctrl.abort() };
  }
  return {
    get inWorker() {
      return !!w;
    },
    call,
    parseVector: (files, options) => call("vector", { files, options }).promise,
    openRaster: (id, file, options) => call("open", { id, file, options }),
    frame: (id, req) => call("frame", { id, req }),
    closeRaster: (id) => call("close", { id }).promise,
    stats: (id) => call("stats", { id }).promise,
    dispose() {
      w?.terminate();
      w = null;
    },
  };
}
