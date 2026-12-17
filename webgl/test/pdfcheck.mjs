import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";

// Independent reader for the structure of files written by writeFullPdf: cross-reference table, object offsets,
// stream lengths (direct or indirect), page tree and decoded content streams.
export function parsePdf(buf) {
  const text = buf.toString("latin1");
  assert.ok(text.startsWith("%PDF-1."), "header");
  assert.ok(text.endsWith("%%EOF\n"), "end marker");
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  assert.ok(text.startsWith("xref\n", startxref), "xref position");
  const head = /^xref\n0 (\d+)\n/.exec(text.slice(startxref));
  const size = Number(head[1]);
  const entries = [];
  let at = startxref + head[0].length;
  for (let n = 0; n < size; n++, at += 20) entries.push(text.slice(at, at + 20));
  assert.equal(entries[0], "0000000000 65535 f \n");
  const trailer = /trailer\n<< \/Size (\d+) \/Root (\d+) 0 R \/Info (\d+) 0 R >>/.exec(text.slice(at));
  assert.equal(Number(trailer[1]), size);
  const objs = new Map();
  const raw = (n) => objs.get(n);
  for (let n = 1; n < size; n++) {
    assert.match(entries[n], /^\d{10} 00000 n \n$/);
    const off = Number(entries[n].slice(0, 10));
    const m = new RegExp(`^${n} 0 obj\\n`).exec(text.slice(off, off + 24));
    assert.ok(m, `object ${n} starts at its xref offset`);
    const bodyStart = off + m[0].length;
    const sIdx = text.indexOf("\nstream\n", bodyStart);
    const eIdx = text.indexOf("\nendobj\n", bodyStart);
    if (sIdx >= 0 && sIdx < eIdx) {
      const dict = text.slice(bodyStart, sIdx);
      const dataStart = sIdx + "\nstream\n".length;
      const ref = /\/Length (\d+) 0 R/.exec(dict);
      let len;
      if (ref) {
        const lo = Number(entries[Number(ref[1])].slice(0, 10));
        len = Number(new RegExp(`^${ref[1]} 0 obj\\n(\\d+)\\nendobj\\n`).exec(text.slice(lo, lo + 40))[1]);
      } else len = Number(/\/Length (\d+)/.exec(dict)[1]);
      assert.equal(text.slice(dataStart + len, dataStart + len + 18), "\nendstream\nendobj\n", `object ${n} stream length`);
      const data = buf.subarray(dataStart, dataStart + len);
      objs.set(n, { dict, data: /FlateDecode/.test(dict) ? inflateSync(data) : data });
    } else objs.set(n, { dict: text.slice(bodyStart, eIdx), data: null });
  }
  const root = Number(trailer[2]);
  const pagesRef = Number(/\/Pages (\d+) 0 R/.exec(raw(root).dict)[1]);
  const kids = [...raw(pagesRef).dict.matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  const count = Number(/\/Count (\d+)/.exec(raw(pagesRef).dict)[1]);
  assert.equal(kids.length, count);
  const pages = kids.map((k) => {
    const d = raw(k).dict;
    assert.match(d, /\/Type \/Page /);
    const media = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(d);
    const content = raw(Number(/\/Contents (\d+) 0 R/.exec(d)[1])).data.toString("latin1");
    return { width: Number(media[1]), height: Number(media[2]), content };
  });
  return { size, objs, pages, info: raw(Number(trailer[3])).dict };
}
