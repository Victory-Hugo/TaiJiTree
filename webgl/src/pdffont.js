import { NOTO_SANS_SUBSET } from "./pdffont-data.js";

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const i16 = (b, o) => (u16(b, o) << 16) >> 16;
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const pad4 = (n) => (n + 3) & ~3;

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function readTables(buf) {
  const out = {};
  for (let i = 0, n = u16(buf, 4); i < n; i++) {
    const o = 12 + i * 16;
    out[String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3])] = { offset: u32(buf, o + 8), length: u32(buf, o + 12) };
  }
  return out;
}

function readCmap(buf, cmap) {
  const n = u16(buf, cmap.offset + 2);
  let sub = -1;
  for (let i = 0; i < n; i++) {
    const pid = u16(buf, cmap.offset + 4 + i * 8);
    const eid = u16(buf, cmap.offset + 6 + i * 8);
    if ((pid === 3 && eid === 1) || (pid === 0 && sub < 0)) sub = cmap.offset + u32(buf, cmap.offset + 8 + i * 8);
  }
  if (sub < 0 || u16(buf, sub) !== 4) throw new Error("字体缺少 BMP cmap（format 4）");
  const segs = u16(buf, sub + 6) / 2;
  const end = sub + 14;
  const start = end + segs * 2 + 2;
  const delta = start + segs * 2;
  const range = delta + segs * 2;
  const map = new Map();
  for (let s = 0; s < segs; s++) {
    const e = u16(buf, end + s * 2);
    const c0 = u16(buf, start + s * 2);
    const d = i16(buf, delta + s * 2);
    const ro = u16(buf, range + s * 2);
    for (let c = c0; c <= e && c < 0xffff; c++) {
      const g = ro ? u16(buf, range + s * 2 + ro + (c - c0) * 2) : 1;
      const gid = ro ? (g ? (g + d) & 0xffff : 0) : (c + d) & 0xffff;
      if (gid) map.set(c, gid);
    }
  }
  return map;
}

function components(buf, glyf, from, to) {
  if (to - from < 10 || i16(buf, glyf + from) >= 0) return [];
  const out = [];
  let o = glyf + from + 10;
  for (;;) {
    const flags = u16(buf, o);
    out.push(u16(buf, o + 2));
    o += 4 + (flags & 1 ? 4 : 2);
    if (flags & 0x8) o += 2;
    else if (flags & 0x40) o += 4;
    else if (flags & 0x80) o += 8;
    if (!(flags & 0x20)) return out;
  }
}

function checksum(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) sum = (sum + (((bytes[i] << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>> 0;
  return sum;
}

function sfnt(tables) {
  const tags = Object.keys(tables).sort();
  const dir = 12 + tags.length * 16;
  const sizes = tags.map((t) => pad4(tables[t].length));
  const out = new Uint8Array(dir + sizes.reduce((a, b) => a + b, 0));
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x00010000);
  view.setUint16(4, tags.length);
  const entry = 2 ** Math.floor(Math.log2(tags.length));
  view.setUint16(6, entry * 16);
  view.setUint16(8, Math.log2(entry));
  view.setUint16(10, (tags.length - entry) * 16);
  let off = dir;
  tags.forEach((t, i) => {
    const o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = t.charCodeAt(k);
    view.setUint32(o + 4, checksum(tables[t]));
    view.setUint32(o + 8, off);
    view.setUint32(o + 12, tables[t].length);
    out.set(tables[t], off);
    off += sizes[i];
  });
  const head = 12 + tags.indexOf("head") * 16;
  view.setUint32(view.getUint32(head + 8) + 8, (0xb1b0afba - checksum(out)) >>> 0);
  return out;
}

function parseFont(buf) {
  const t = readTables(buf);
  const upm = u16(buf, t.head.offset + 18);
  const locaLong = i16(buf, t.head.offset + 50) === 1;
  const numGlyphs = u16(buf, t.maxp.offset + 4);
  const hMetrics = u16(buf, t.hhea.offset + 34);
  const cmap = readCmap(buf, t.cmap);
  const k = 1000 / upm;
  const loca = (g) => (locaLong ? u32(buf, t.loca.offset + g * 4) : u16(buf, t.loca.offset + g * 2) * 2);
  const advance = (g) => u16(buf, t.hmtx.offset + Math.min(g, hMetrics - 1) * 4) * k;
  const os2 = t["OS/2"];

  function subset(gids) {
    const keep = new Set([0, ...gids]);
    for (const g of keep) for (const c of components(buf, t.glyf.offset, loca(g), loca(g + 1))) keep.add(c);
    const count = Math.max(...keep) + 1;
    const offsets = new Uint8Array((count + 1) * 4);
    const ov = new DataView(offsets.buffer);
    const parts = [];
    let pos = 0;
    for (let g = 0; g < count; g++) {
      ov.setUint32(g * 4, pos);
      const len = keep.has(g) ? loca(g + 1) - loca(g) : 0;
      if (!len) continue;
      parts.push(buf.subarray(t.glyf.offset + loca(g), t.glyf.offset + loca(g) + len));
      pos += pad4(len);
    }
    ov.setUint32(count * 4, pos);
    const glyf = new Uint8Array(pos);
    let o = 0;
    for (const p of parts) {
      glyf.set(p, o);
      o += pad4(p.length);
    }
    const head = buf.slice(t.head.offset, t.head.offset + t.head.length);
    head.set([0, 0, 0, 0], 8);
    head.set([0, 1], 50);
    const copy = (name) => buf.slice(t[name].offset, t[name].offset + t[name].length);
    const long = Math.min(hMetrics, count);
    const hhea = copy("hhea");
    hhea.set([long >> 8, long & 255], 34);
    const maxp = copy("maxp");
    maxp.set([count >> 8, count & 255], 4);
    const hmtx = buf.slice(t.hmtx.offset, t.hmtx.offset + long * 4 + (count - long) * 2);
    return sfnt({ glyf, head, hhea, hmtx, loca: offsets, maxp });
  }

  return {
    upm,
    numGlyphs,
    ascent: i16(buf, t.hhea.offset + 4) * k,
    descent: i16(buf, t.hhea.offset + 6) * k,
    capHeight: os2 && u16(buf, os2.offset) >= 2 ? i16(buf, os2.offset + 88) * k : 700,
    bbox: [i16(buf, t.head.offset + 36), i16(buf, t.head.offset + 38), i16(buf, t.head.offset + 40), i16(buf, t.head.offset + 42)].map((v) => v * k),
    gidOf: (cp) => cmap.get(cp) ?? 0,
    advance,
    subset,
  };
}

let loaded;
export function loadFont() {
  loaded ??= (async () => {
    const bin = atob(NOTO_SANS_SUBSET);
    return parseFont(await inflate(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  })();
  return loaded;
}

export function subsetTag(gids) {
  let h = 2166136261;
  for (const g of [...gids].sort((a, b) => a - b)) h = Math.imul(h ^ g, 16777619) >>> 0;
  let tag = "";
  for (let i = 0; i < 6; i++, h = Math.floor(h / 26)) tag += String.fromCharCode(65 + (h % 26));
  return tag;
}

const hex16 = (cp) => {
  if (cp <= 0xffff) return cp.toString(16).padStart(4, "0").toUpperCase();
  const v = cp - 0x10000;
  return ((0xd800 + (v >> 10)).toString(16) + (0xdc00 + (v & 0x3ff)).toString(16)).toUpperCase();
};

// ToUnicode CMap for `bytes`-wide codes; entries are [code, unicode code point] pairs.
export function toUnicodeCMap(entries, bytes) {
  const w = bytes * 2;
  const hex = (n) => n.toString(16).padStart(w, "0").toUpperCase();
  const blocks = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map(([code, cp]) => `<${hex(code)}> <${hex16(cp)}>`).join("\n")}\nendbfchar`);
  }
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<${"0".repeat(w)}> <${"F".repeat(w)}>
endcodespacerange
${blocks.join("\n")}
endcmap
CMapName currentdict /CMap defineresource pop
end
end
`;
}
