// Shapefile reading in the browser: ZIP archives or the component files (.shp .shx .dbf .prj .cpg), all local. Geometry
// is kept as flat typed arrays (feature → parts → vertices) with the attributes as columns, so large files stay compact.
// Everything read here is untrusted: sizes and counts are checked against the bytes present before anything is allocated.

import { GeoError } from "./geoerror.js";

export { GeoError };
const fail = (code, params) => {
  throw new GeoError(code, params);
};

// Initial protection limits of the web version; the local version reads through terra instead.
export const SHP_LIMITS = { zipBytes: 100 * 2 ** 20, unpackedBytes: 400 * 2 ** 20, features: 500_000, vertices: 6_000_000, entries: 64 };

const SHAPES = { 1: "point", 11: "point", 21: "point", 3: "line", 13: "line", 23: "line", 5: "polygon", 15: "polygon", 25: "polygon", 8: "point", 18: "point", 28: "point" };

// ---- ZIP ----

async function inflateRaw(bytes, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      fail("zipBomb");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) (out.set(c, at), (at += c.length));
  return out;
}

const SAFE_NAME = /^(?![\\/])(?!.*(^|[\\/])\.\.([\\/]|$))(?![a-zA-Z]:)[^\0]+$/;

// The entries of a ZIP archive that are shapefile components, by their base name: Map(base → { shp, shx, dbf, prj, cpg }).
// Entries whose path is absolute or climbs out of the archive are refused; sizes are checked before and while inflating.
export async function readZip(buffer, limits = SHP_LIMITS) {
  const u8 = new Uint8Array(buffer);
  if (u8.length < 22) fail("zipInvalid");
  const dv = new DataView(buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) fail("zipInvalid");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  if (count > limits.entries * 64) fail("zipTooManyEntries", { count });
  const dec = new TextDecoder();
  const found = [];
  let total = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) fail("zipInvalid");
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    if (p + 46 + nameLen > u8.length) fail("zipInvalid");
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (!SAFE_NAME.test(name)) fail("zipUnsafePath", { name });
    const m = /\.(shp|shx|dbf|prj|cpg)$/i.exec(name);
    if (!m || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
    if (flags & 1) fail("zipEncrypted");
    if (size === 0xffffffff || csize === 0xffffffff) fail("zipTooLarge");
    total += size;
    if (total > limits.unpackedBytes) fail("zipUnpackedTooLarge", { limit: limits.unpackedBytes });
    found.push({ name, ext: m[1].toLowerCase(), method, csize, size, local });
    if (found.length > limits.entries) fail("zipTooManyEntries", { count: found.length });
  }
  const groups = new Map();
  for (const e of found) {
    if (e.local + 30 > u8.length || dv.getUint32(e.local, true) !== 0x04034b50) fail("zipInvalid");
    const start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
    if (start + e.csize > u8.length) fail("zipInvalid");
    const raw = u8.subarray(start, start + e.csize);
    let data;
    if (e.method === 0) data = raw.slice();
    else if (e.method === 8) data = await inflateRaw(raw, e.size);
    else fail("zipMethod", { method: e.method });
    if (data.length !== e.size) fail("zipInvalid");
    const base = e.name.slice(0, -4);
    if (!groups.has(base)) groups.set(base, { name: base.split("/").pop() });
    groups.get(base)[e.ext] = data.buffer;
  }
  return groups;
}

// ---- projection files ----

// The coordinate system a .prj describes, as far as it can be converted here: geographic degrees (the datum is noted:
// WGS 84 and the GRS 80 systems agree to well under a metre) or Web Mercator. Anything else is "unsupported".
const WGS84_LIKE = /WGS[_ ]?(19)?84|NAD[_ ]?(19)?83|ETRS[_ ]?(19)?89|CGCS[_ ]?2000|GRS[_ ]?(19)?80|EPSG["',:\s\]]+(4326|4269|4258|4490)\b/i;
export function parseCrs(wkt) {
  if (wkt == null || !String(wkt).trim()) return { kind: "none", name: null };
  const text = String(wkt).trim();
  if (/^(EPSG:)?4326$/i.test(text)) return { kind: "geographic", name: "WGS 84", epsg: 4326, datumShift: false };
  if (/^(EPSG:)?3857$/i.test(text)) return { kind: "mercator", name: "Web Mercator", epsg: 3857 };
  const name = /^(?:GEOGCS|PROJCS|GEOGCRS|PROJCRS|GEODCRS|BASEGEOGCRS)\s*\[\s*"([^"]*)"/i.exec(text)?.[1] ?? null;
  const proj = /^(PROJCS|PROJCRS)/i.test(text);
  if (proj) {
    const webMerc = /Web_Mercator|Pseudo[-_ ]Mercator|Popular_Visualisation|Mercator_Auxiliary_Sphere|EPSG["',:\s\]]+(3857|900913)\b/i.test(text);
    if (webMerc) return { kind: "mercator", name, epsg: 3857 };
    return { kind: "unsupported", name };
  }
  if (/^(GEOGCS|GEOGCRS|GEODCRS)/i.test(text)) {
    const degrees = /UNIT\s*\[\s*"(degree|Degree)"|ANGLEUNIT\s*\[\s*"(degree|Degree)"/.test(text);
    const greenwich = !/PRIMEM\s*\[\s*"(?!Greenwich)/i.test(text);
    if (!degrees || !greenwich) return { kind: "unsupported", name };
    return { kind: "geographic", name, datumShift: !WGS84_LIKE.test(text) };
  }
  return { kind: "unsupported", name };
}

// ---- DBF ----

const LDID = { 0x01: "ibm437", 0x02: "ibm850", 0x03: "windows-1252", 0x08: "ibm865", 0x09: "ibm437", 0x0a: "ibm850", 0x0b: "ibm437", 0x0d: "ibm437", 0x0e: "ibm850", 0x0f: "ibm437", 0x10: "ibm850", 0x11: "ibm437", 0x12: "ibm850", 0x13: "shift_jis", 0x14: "ibm850", 0x15: "ibm437", 0x16: "ibm850", 0x17: "ibm865", 0x18: "ibm437", 0x19: "ibm437", 0x1a: "ibm850", 0x1b: "ibm437", 0x1c: "ibm863", 0x1d: "ibm850", 0x1f: "ibm852", 0x22: "ibm852", 0x23: "ibm860", 0x24: "ibm850", 0x25: "ibm866", 0x26: "ibm866", 0x37: "ibm850", 0x40: "ibm852", 0x4d: "gbk", 0x4e: "euc-kr", 0x4f: "big5", 0x50: "windows-874", 0x57: "windows-1252", 0x58: "windows-1252", 0x59: "windows-1252", 0x64: "ibm852", 0x65: "ibm866", 0x66: "ibm865", 0x67: "ibm861", 0x6a: "ibm737", 0x6b: "ibm857", 0x78: "big5", 0x79: "euc-kr", 0x7a: "gbk", 0x7b: "shift_jis", 0x7c: "windows-874", 0x7d: "windows-1255", 0x7e: "windows-1256", 0xc8: "windows-1250", 0xc9: "windows-1251", 0xca: "windows-1254", 0xcb: "windows-1253", 0xcc: "windows-1257" };
const CPG = { "utf-8": "utf-8", utf8: "utf-8", "65001": "utf-8", gbk: "gbk", gb2312: "gbk", gb18030: "gb18030", "936": "gbk", "54936": "gb18030", big5: "big5", "950": "big5", "932": "shift_jis", shift_jis: "shift_jis", sjis: "shift_jis", "949": "euc-kr", "euc-kr": "euc-kr", "1252": "windows-1252", "iso-8859-1": "windows-1252", "iso8859-1": "windows-1252", latin1: "windows-1252", "1251": "windows-1251", "1250": "windows-1250", "437": "ibm437", "850": "ibm850", "ansi 1252": "windows-1252", "ansi_x3.4-1968": "windows-1252", ascii: "windows-1252", "iso-8859-2": "iso-8859-2", "iso-8859-15": "iso-8859-15", "28591": "windows-1252", "28592": "iso-8859-2" };

function decoderFor(label, fatal) {
  try {
    return new TextDecoder(label, { fatal });
  } catch {
    return null;
  }
}

// Text encoding of the attribute table: the .cpg, else the language-driver byte of the DBF; with neither, UTF-8 when the
// bytes are valid UTF-8, otherwise GBK when valid, else Windows-1252, and the guess is reported.
export function dbfEncoding(cpg, ldid, override) {
  if (override) {
    const label = CPG[String(override).toLowerCase()] ?? String(override).toLowerCase();
    if (!decoderFor(label, false)) fail("dbfEncoding", { encoding: override });
    return { label, source: "user" };
  }
  if (cpg) {
    const key = new TextDecoder().decode(cpg).replace(/\0/g, "").trim().toLowerCase();
    const label = CPG[key] ?? (decoderFor(key, false) ? key : null);
    if (!label) fail("dbfEncoding", { encoding: key });
    return { label, source: "cpg" };
  }
  if (LDID[ldid]) return { label: LDID[ldid], source: "ldid" };
  return { label: null, source: "guess" };
}

export function parseDbf(buffer, { cpg = null, encoding = null, maxRows = Infinity } = {}) {
  const dv = new DataView(buffer);
  const u8 = new Uint8Array(buffer);
  if (u8.length < 33) fail("dbfInvalid");
  const nrow = dv.getUint32(4, true);
  const headLen = dv.getUint16(8, true);
  const recLen = dv.getUint16(10, true);
  if (headLen < 33 || recLen < 1 || headLen > u8.length || nrow > maxRows || nrow * recLen > u8.length - headLen + recLen) fail("dbfInvalid");
  const enc = dbfEncoding(cpg, u8[29], encoding);
  const fields = [];
  for (let p = 32; p + 32 <= headLen && u8[p] !== 0x0d; p += 32) {
    let end = p;
    while (end < p + 11 && u8[end] !== 0) end++;
    fields.push({ name: new TextDecoder("latin1").decode(u8.subarray(p, end)), type: String.fromCharCode(u8[p + 11]), length: u8[p + 16], decimals: u8[p + 17], offset: 0 });
  }
  let off = 1;
  for (const f of fields) (f.offset = off, (off += f.length));
  if (off > recLen) fail("dbfInvalid");
  const warnings = [];
  let label = enc.label;
  if (!label) {
    const raw = fields.some((f) => f.type === "C") ? u8.subarray(headLen) : new Uint8Array();
    label = decoderFor("utf-8", true) && (() => { try { new TextDecoder("utf-8", { fatal: true }).decode(raw); return "utf-8"; } catch { return null; } })();
    if (!label) label = (() => { try { new TextDecoder("gbk", { fatal: true }).decode(raw); return "gbk"; } catch { return "windows-1252"; } })();
    if (label !== "utf-8" || raw.some((b) => b > 127)) warnings.push({ code: "dbfEncodingGuessed", encoding: label });
  }
  const dec = decoderFor(label, false);
  const columns = fields.map((f) => ({ name: f.name, type: f.type === "N" || f.type === "F" ? "numeric" : f.type === "L" ? "logical" : "character", values: new Array(nrow) }));
  const deleted = new Uint8Array(nrow);
  for (let i = 0; i < nrow; i++) {
    const base = headLen + i * recLen;
    if (base + recLen > u8.length) fail("dbfInvalid");
    deleted[i] = u8[base] === 0x2a ? 1 : 0;
    fields.forEach((f, j) => {
      const bytes = u8.subarray(base + f.offset, base + f.offset + f.length);
      let end = bytes.length;
      while (end > 0 && (bytes[end - 1] === 0x20 || bytes[end - 1] === 0)) end--;
      let s = dec.decode(bytes.subarray(0, end));
      if (f.type !== "C") s = s.trim();
      let v;
      if (f.type === "N" || f.type === "F") v = s === "" || /^\*+$/.test(s) ? null : Number.isFinite(Number(s)) ? Number(s) : null;
      else if (f.type === "L") v = /^[TtYy]$/.test(s) ? true : /^[FfNn]$/.test(s) ? false : null;
      else v = s;
      columns[j].values[i] = v;
    });
  }
  return { nrow, columns, deleted, encoding: label, encodingSource: enc.source, warnings };
}

// ---- SHP ----

const ringArea = (xy, a, b) => {
  let s = 0;
  for (let i = a, n = b - 1; i < n; i++) s += xy[2 * i] * xy[2 * i + 3] - xy[2 * i + 2] * xy[2 * i + 1];
  return s / 2;
};
const reverseRing = (xy, a, b) => {
  for (let i = a, j = b - 1; i < j; i++, j--) {
    const x = xy[2 * i], y = xy[2 * i + 1];
    xy[2 * i] = xy[2 * j];
    xy[2 * i + 1] = xy[2 * j + 1];
    xy[2 * j] = x;
    xy[2 * j + 1] = y;
  }
};

// Parses the .shp bytes into { geometry, n, xy, partStart, featPart, featBox, bbox }. Vertex j is xy[2j], xy[2j+1];
// part k covers vertices partStart[k]..partStart[k+1]; feature i has parts featPart[i]..featPart[i+1]. Polygon rings
// are oriented so that, filled with the non-zero rule, exterior rings fill and holes cut out whatever the file's
// orientation was (the largest ring of a feature is its exterior).
export function parseShp(buffer, limits = SHP_LIMITS) {
  const u8 = new Uint8Array(buffer);
  if (u8.length < 100) fail("shpInvalid");
  const be = new DataView(buffer);
  if (be.getInt32(0, false) !== 9994) fail("shpInvalid");
  const declared = be.getInt32(24, false) * 2;
  if (declared < 100 || declared > u8.length) fail("shpTruncated");
  const type = be.getInt32(32, true);
  if (type === 0) fail("shpEmpty");
  if (type === 31) fail("shpMultiPatch");
  const geometry = SHAPES[type];
  if (!geometry) fail("shpType", { type });
    // First pass: record offsets and totals, so allocation follows the bytes that are really there.
  const recs = [];
  let nParts = 0;
  let nVerts = 0;
  for (let p = 100; p + 8 <= declared; ) {
    const len = be.getInt32(p + 4, false) * 2;
    if (len < 4 || p + 8 + len > declared) fail("shpTruncated");
    const t = be.getInt32(p + 8, true);
    let parts = 0;
    let verts = 0;
    if (t === 0) parts = 0;
    else if (t !== type) fail("shpMixed", { type: t });
    else if (geometry === "point" && (type === 1 || type === 11 || type === 21)) (parts = 1), (verts = 1);
    else if (len < 40) fail("shpInvalid");
    else if (geometry === "point") (verts = be.getInt32(p + 8 + 36, true)), (parts = verts);
    else {
      parts = be.getInt32(p + 8 + 36, true);
      verts = be.getInt32(p + 8 + 40, true);
      if (parts < 0 || verts < 0 || 44 + parts * 4 + verts * 16 > len) fail("shpInvalid");
    }
    if (verts < 0 || (geometry === "point" && type !== 1 && type !== 11 && type !== 21 && 40 + verts * 16 > len)) fail("shpInvalid");
    nParts += parts;
    nVerts += verts;
    if (recs.length >= limits.features) fail("tooManyFeatures", { limit: limits.features });
    if (nVerts > limits.vertices) fail("tooManyVertices", { limit: limits.vertices });
    recs.push(p + 8);
    p += 8 + len;
  }
  const n = recs.length;
  const xy = new Float64Array(2 * nVerts);
  const partStart = new Uint32Array(nParts + 1);
  const featPart = new Uint32Array(n + 1);
  const featBox = new Float64Array(4 * n);
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  let part = 0;
  let vert = 0;
  for (let f = 0; f < n; f++) {
    const p = recs[f];
    const t = be.getInt32(p, true);
    featPart[f] = part;
    const v0 = vert;
    if (t !== 0) {
      if (geometry === "point" && (type === 1 || type === 11 || type === 21)) {
        partStart[part++] = vert;
        xy[2 * vert] = be.getFloat64(p + 4, true);
        xy[2 * vert + 1] = be.getFloat64(p + 12, true);
        vert++;
      } else if (geometry === "point") {
        const cnt = be.getInt32(p + 36, true);
        for (let k = 0; k < cnt; k++) {
          partStart[part++] = vert;
          xy[2 * vert] = be.getFloat64(p + 40 + 16 * k, true);
          xy[2 * vert + 1] = be.getFloat64(p + 48 + 16 * k, true);
          vert++;
        }
      } else {
        const np = be.getInt32(p + 36, true);
        const nv = be.getInt32(p + 40, true);
        const idx = p + 44;
        const pts = idx + 4 * np;
        let prev = 0;
        for (let k = 0; k < np; k++) {
          const s = be.getInt32(idx + 4 * k, true);
          if (s < prev || s > nv) fail("shpInvalid");
          prev = s;
          partStart[part++] = vert + s;
        }
        for (let k = 0; k < nv; k++) {
          xy[2 * (vert + k)] = be.getFloat64(pts + 16 * k, true);
          xy[2 * (vert + k) + 1] = be.getFloat64(pts + 16 * k + 8, true);
        }
        vert += nv;
      }
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let j = v0; j < vert; j++) {
      const x = xy[2 * j], y = xy[2 * j + 1];
      if (!Number.isFinite(x) || !Number.isFinite(y)) fail("shpCoordinate", { feature: f + 1 });
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    featBox.set(vert > v0 ? [x0, y0, x1, y1] : [NaN, NaN, NaN, NaN], 4 * f);
    if (vert > v0) {
      bbox[0] = Math.min(bbox[0], x0);
      bbox[1] = Math.min(bbox[1], y0);
      bbox[2] = Math.max(bbox[2], x1);
      bbox[3] = Math.max(bbox[3], y1);
    }
  }
  featPart[n] = part;
  partStart[nParts] = vert;
  if (geometry === "polygon") orientRings(xy, partStart, featPart, n);
  return { geometry, n, xy, partStart, featPart, featBox, bbox: n && Number.isFinite(bbox[0]) ? bbox : null };
}

function orientRings(xy, partStart, featPart, n) {
  for (let f = 0; f < n; f++) {
    let big = -1;
    let bigArea = 0;
    for (let k = featPart[f]; k < featPart[f + 1]; k++) {
      const a = ringArea(xy, partStart[k], partStart[k + 1]);
      if (Math.abs(a) > Math.abs(bigArea)) (big = k), (bigArea = a);
    }
    if (big < 0) continue;
    // Exterior rings run clockwise in a shapefile (negative area with y up) and holes counter-clockwise; when the largest
    // ring is not clockwise the whole feature was written the other way round.
    const flip = bigArea > 0;
    if (flip) for (let k = featPart[f]; k < featPart[f + 1]; k++) reverseRing(xy, partStart[k], partStart[k + 1]);
  }
}

// Reads a shapefile from its components ({ shp, dbf?, prj?, cpg? } as ArrayBuffers).
export function readShapefile(files, { limits = SHP_LIMITS, encoding = null } = {}) {
  if (!files.shp) fail("shpMissing");
  const geo = parseShp(files.shp, limits);
  const warnings = [];
  let table = { nrow: geo.n, columns: [], deleted: null };
  let enc = null;
  if (files.dbf) {
    const t = parseDbf(files.dbf, { cpg: files.cpg ? new Uint8Array(files.cpg) : null, encoding, maxRows: limits.features });
    if (t.nrow !== geo.n) fail("dbfMismatch", { shp: geo.n, dbf: t.nrow });
    table = t;
    enc = t.encoding;
    warnings.push(...t.warnings);
    // Deleted DBF records keep their shape records; they do not draw.
    if (t.deleted.some(Boolean)) {
      t.deleted.forEach((d, i) => d && geo.featBox.fill(NaN, 4 * i, 4 * i + 4));
      warnings.push({ code: "dbfDeleted", count: t.deleted.reduce((a, b) => a + b, 0) });
    }
  } else warnings.push({ code: "dbfMissing" });
  const wkt = files.prj ? new TextDecoder().decode(files.prj) : null;
  const crs = parseCrs(wkt);
  if (crs.kind === "geographic" && crs.datumShift) warnings.push({ code: "datumShift", name: crs.name });
  return { kind: "vector", ...geo, columns: table.columns, encoding: enc, crs, wkt, warnings };
}

// Picks the shapefile out of a set of loose files (File-like objects: name + arrayBuffer()) or of a ZIP.
export async function readShapefileFiles(files, options = {}) {
  const limits = options.limits ?? SHP_LIMITS;
  const groups = new Map();
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (lower.endsWith(".zip")) {
      if (f.size > limits.zipBytes) fail("zipTooLarge", { limit: limits.zipBytes, size: f.size });
      for (const [k, g] of await readZip(await f.arrayBuffer(), limits)) groups.set(`${f.name}:${k}`, g);
      continue;
    }
    const m = /^(.*)\.(shp|shx|dbf|prj|cpg)$/i.exec(f.name);
    if (!m) fail("notShapefile", { name: f.name });
    if (f.size > limits.zipBytes) fail("zipTooLarge", { limit: limits.zipBytes, size: f.size });
    const g = groups.get(m[1]) ?? { name: m[1] };
    g[m[2].toLowerCase()] = await f.arrayBuffer();
    groups.set(m[1], g);
  }
  const withShp = [...groups.values()].filter((g) => g.shp);
  if (!withShp.length) fail("shpMissing");
  if (withShp.length > 1 && !options.layer) fail("shpSeveral", { names: withShp.map((g) => g.name) });
  const g = options.layer ? withShp.find((x) => x.name === options.layer) : withShp[0];
  if (!g) fail("shpMissing");
  const out = readShapefile(g, options);
  return { ...out, name: g.name, fingerprintBytes: g.shp };
}
