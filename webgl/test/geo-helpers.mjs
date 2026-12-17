// Helpers of the geographic tests: fixtures, File objects and hand-made ZIP archives.
import { readFileSync, existsSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures/geo");
export const bytes = (name) => readFileSync(join(FIXTURES, name));
export const arrayBuffer = (name) => {
  const b = bytes(name);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
export const file = (name, data = bytes(name)) => new File([data], name);
export const shpFiles = (stem) => ["shp", "shx", "dbf", "prj", "cpg"].filter((e) => existsSync(join(FIXTURES, `${stem}.${e}`))).map((e) => file(`${stem}.${e}`));
export const shpParts = (stem) => Object.fromEntries(["shp", "dbf", "prj", "cpg"].filter((e) => existsSync(join(FIXTURES, `${stem}.${e}`))).map((e) => [e, arrayBuffer(`${stem}.${e}`)]));

const crc32 = (() => {
  const table = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  return (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

// A ZIP of { name, data, method = 8, declared } entries; `declared` overrides the uncompressed size written in the headers.
export function zip(entries) {
  const parts = [];
  const dir = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const raw = Buffer.from(e.data);
    const method = e.method ?? 8;
    const body = method === 8 ? deflateRawSync(raw) : raw;
    const size = e.declared ?? raw.length;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(method, 8);
    head.writeUInt32LE(crc32(raw), 14);
    head.writeUInt32LE(body.length, 18);
    head.writeUInt32LE(size, 22);
    head.writeUInt16LE(name.length, 26);
    parts.push(head, name, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc32(raw), 16);
    cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(size, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(offset, 42);
    dir.push(cd, name);
    offset += head.length + name.length + body.length;
  }
  const cdBytes = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cdBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBytes, end]);
}
