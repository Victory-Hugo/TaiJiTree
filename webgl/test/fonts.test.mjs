import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { NOTO_SANS_SUBSET } from "../src/pdffont-data.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const read = (...p) => readFileSync(join(...p), "utf8");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const subset = inflateSync(Buffer.from(NOTO_SANS_SUBSET, "base64"));

function walk(dir, skip = new Set(["node_modules", ".git", "dist"])) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (skip.has(n)) return [];
    return statSync(p).isDirectory() ? walk(p, skip) : [p];
  });
}

test("随包字体数据与来源记录一致", () => {
  const data = read(root, "src/pdffont-data.js");
  assert.match(data, /Copyright 2022 The Noto Project Authors/);
  assert.match(data, /SIL Open Font License 1\.1/);
  assert.match(data, /no Reserved Font Name is declared/);
  assert.equal(/subset sha256 ([0-9a-f]{64})/.exec(data)[1], sha(subset));
  const record = read(root, "fonts/README.md");
  assert.ok(record.includes(sha(subset)), "来源记录含子集哈希");
  assert.ok(record.includes("0c34df072a3fa7efbb7cbf34950e1f971a4447cffe365d3a359e2d4089b958f5"), "来源记录含官方发布包哈希");
  assert.ok(record.includes(/source sha256 ([0-9a-f]{64})/.exec(data)[1]), "来源记录含原始字体哈希");
});

test("字体许可证全文随源码与 R 包分发，且两处一致", () => {
  const ofl = read(root, "fonts/OFL.txt");
  assert.match(ofl, /^Copyright 2022 The Noto Project Authors/);
  assert.match(ofl, /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.equal(ofl.match(/Reserved Font Name/gi).length, 1, "只有定义中提到该词，没有声明保留名称");
  assert.equal(read(repo, "inst/htmlwidgets/lib/taijitree-webgl/NotoSans-OFL.txt"), ofl);
  const copyrights = read(repo, "inst/COPYRIGHTS");
  for (const s of ["The Noto Project Authors", "SIL Open Font License", "Adobe Systems Incorporated", "UniGB-UCS2-H", "NotoSans-OFL.txt"]) assert.ok(copyrights.includes(s), s);
  assert.match(read(repo, "DESCRIPTION"), /^Copyright: inst\/COPYRIGHTS$/m);
});

test("嵌入的字体允许嵌入与子集化", () => {
  const n = subset.readUInt16BE(4);
  const tables = {};
  for (let i = 0; i < n; i++) tables[subset.toString("latin1", 12 + i * 16, 16 + i * 16)] = subset.readUInt32BE(20 + i * 16);
  const fsType = subset.readUInt16BE(tables["OS/2"] + 8);
  assert.equal(fsType & 0x0002, 0, "不得为受限许可嵌入");
  assert.equal(fsType & 0x0100, 0, "不得禁止子集化");
  assert.equal(fsType & 0x0200, 0, "不得仅允许位图嵌入");
});

test("仓库与 R 包只含上述字体数据，不含字体文件，源码不读取系统字体或联网取字体", () => {
  const FONT_EXT = new Set([".ttf", ".otf", ".ttc", ".woff", ".woff2", ".eot", ".pfb", ".pfa", ".afm"]);
  for (const base of [join(root, "src"), join(root, "fonts"), join(root, "tools"), join(repo, "inst"), join(repo, "R")]) {
    for (const f of walk(base)) assert.ok(!FONT_EXT.has(extname(f).toLowerCase()), `不应分发字体文件：${f}`);
  }
  for (const f of walk(join(root, "src")).filter((p) => p.endsWith(".js") && !p.endsWith("pdffont-data.js") && !p.endsWith("pdfmetrics.js"))) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /@font-face|FontFace\(|queryLocalFonts|local\(['"]/, `${f} 不得加载字体`);
    assert.doesNotMatch(src, /fetch\(\s*[^)]*(font|\.ttf|\.otf|\.woff)/i, `${f} 不得联网取字体`);
  }
  const ui = read(root, "ui.css");
  assert.doesNotMatch(ui, /@font-face|url\(/);
  assert.doesNotMatch(read(root, "index.html"), /fonts\.googleapis|fonts\.gstatic|<link[^>]+font/i);
});
