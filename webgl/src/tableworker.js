// Large text tables (CSV / TSV / TXT) are parsed in a Web Worker to keep the main thread free; everything else is the same as readTableFile().
import { extensionOf, readTableFile } from "./table.js";

export const WORKER_TABLE_BYTES = 256 * 1024;

function parseInWorker(text, ext) {
  const url = URL.createObjectURL(new Blob([__WORKER_SRC__], { type: "text/javascript" }));
  const worker = new Worker(url);
  return new Promise((resolve, reject) => {
    const done = () => {
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    worker.onmessage = (e) => {
      done();
      resolve(e.data.table);
    };
    worker.onerror = (e) => {
      done();
      reject(e.error || new Error(e.message));
    };
    worker.postMessage({ table: true, text, ext });
  });
}

export async function readTableFileAsync(file, sheet = null) {
  const ext = extensionOf(file.name);
  if (!["csv", "tsv", "txt"].includes(ext) || file.size < WORKER_TABLE_BYTES || typeof __WORKER_SRC__ === "undefined") return readTableFile(file, sheet);
  const text = await file.text();
  try {
    return { name: file.name, format: ext, sheet: null, sheets: null, ...(await parseInWorker(text, ext)) };
  } catch {
    return readTableFile(file, sheet);
  }
}
