// Which kind of geographic file a file really is (by its first bytes, not its name) and a cheap identity for it.
import { GeoError } from "./geoerror.js";

const HEAD = 16;

// "vector" (shapefile component or ZIP), "raster" (TIFF / BigTIFF) or null.
export async function sniffKind(file) {
  const b = new Uint8Array(await file.slice(0, HEAD).arrayBuffer());
  if (b.length >= 4) {
    const le = b[0] === 0x49 && b[1] === 0x49;
    const be = b[0] === 0x4d && b[1] === 0x4d;
    const magic = le ? b[2] | (b[3] << 8) : be ? (b[2] << 8) | b[3] : 0;
    if ((le || be) && (magic === 42 || magic === 43)) return "raster";
    if (b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5)) return "vector";
    if (b[0] === 0 && b[1] === 0 && b[2] === 0x27 && b[3] === 0x0a) return "vector";
  }
  const lower = file.name.toLowerCase();
  if (/\.(dbf|prj|cpg|shx)$/.test(lower)) return "vector";
  return null;
}

// Adler-32 of the first and last 64 KiB plus the size: "<size>-<hex>". The same value is computed by the R package, so a
// file bound later (or on another computer) can be checked against the one a project was made with.
const PART = 65536;
export function adler32(bytes, a = 1, b = 0) {
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return [a, b];
}
export async function fingerprint(blob) {
  const size = blob.size;
  const head = new Uint8Array(await blob.slice(0, Math.min(PART, size)).arrayBuffer());
  const tailStart = Math.max(Math.min(PART, size), size - PART);
  const tail = new Uint8Array(await blob.slice(tailStart, size).arrayBuffer());
  const [a, b] = adler32(tail, ...adler32(head));
  return `${size}-${(((b << 16) | a) >>> 0).toString(16).padStart(8, "0")}`;
}

export function geoMessageKey(e) {
  return e instanceof GeoError ? `geo.err.${e.code}` : null;
}
