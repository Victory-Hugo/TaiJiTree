import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { cleanText, markPath, parseColor, textRuns, textWidth, toPDF, toSVG } from "../src/vector.js";
import { loadFont, subsetTag, toUnicodeCMap } from "../src/pdffont.js";
import { SHAPE_CODES } from "../src/styles.js";

const tri = (p, s) => p[1] <= 0.8 * s && p[1] >= -0.8 * s && Math.abs(p[0]) <= (0.8 * s - p[1]) * 0.577;
// Port of the MARK_FS hit test in renderer.js (unit square, y up).
function shaderHit(shape, size, p) {
  const w = Math.min(0.5, 3 / size);
  const r = Math.hypot(p[0], p[1]);
  const m = Math.max(Math.abs(p[0]), Math.abs(p[1]));
  if (shape === 16) return r <= 1;
  if (shape === 1) return r <= 1 && r >= 1 - w;
  if (shape === 17) return tri(p, 1);
  if (shape === 2) return tri(p, 1) && !tri([p[0], p[1] + 0.28 * w], 1 - 1.6 * w);
  if (shape === 15) return m <= 0.8;
  if (shape === 0) return m <= 0.8 && m >= 0.8 - w;
  if (shape === 3) return (Math.abs(p[0]) <= w * 0.5 || Math.abs(p[1]) <= w * 0.5) && m <= 0.9;
  return (Math.abs(p[0] - p[1]) <= w * 0.7 || Math.abs(p[0] + p[1]) <= w * 0.7) && m <= 0.75;
}

function winding(poly, x, y) {
  let wn = 0;
  for (let i = 0; i < poly.length; i += 2) {
    const [x0, y0, x1, y1] = [poly[i], poly[i + 1], poly[(i + 2) % poly.length], poly[(i + 3) % poly.length]];
    const cross = (x1 - x0) * (y - y0) - (x - x0) * (y1 - y0);
    if (y0 <= y && y1 > y && cross > 0) wn++;
    else if (y0 > y && y1 <= y && cross < 0) wn--;
  }
  return wn;
}

function pathHit({ parts, rule }, x, y) {
  const ws = parts.map((p) => (p.circle ? (Math.hypot(x, y) <= p.circle ? 1 : 0) : winding(p.poly, x, y)));
  return rule === "evenodd" ? ws.filter((w) => w !== 0).length % 2 === 1 : ws.reduce((a, b) => a + b, 0) !== 0;
}

test("点形状路径与着色器命中区域一致", () => {
  for (const px of [6, 14, 40]) {
    for (const shape of SHAPE_CODES) {
      const path = markPath(shape, px);
      const h = px / 2;
      let diff = 0;
      let inside = 0;
      const n = 120;
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
          const sx = ((i + 0.5) / n) * px - h;
          const sy = ((j + 0.5) / n) * px - h;
          const a = shaderHit(shape, px, [sx / h, -sy / h]);
          if (a) inside++;
          if (a !== pathHit(path, sx, sy)) diff++;
        }
      }
      assert.ok(inside > 0, `${shape}`);
      assert.ok(diff / inside < 0.03, `形状 ${shape} 在 ${px}px 下不一致 ${diff}/${inside}`);
    }
  }
});

test("颜色解析", () => {
  assert.deepEqual(parseColor("#3d4960"), [61, 73, 96, 1]);
  assert.deepEqual(parseColor("#abc"), [170, 187, 204, 1]);
  assert.deepEqual(parseColor("rgba(255,255,255,0.85)"), [255, 255, 255, 0.85]);
  assert.deepEqual(parseColor("rgb(1, 2, 3)"), [1, 2, 3, 1]);
  assert.equal(parseColor("chartreuse"), null);
});


const font = await loadFont();
const gid = (ch) => font.gidOf(ch.codePointAt(0));

test("字体解析与原始 Noto Sans v2.015 的字宽、纵向度量一致", () => {
  const ref = { A: 639, W: 930, i: 258, é: 564, α: 623, Ж: 905, ł: 258, ễ: 564, µ: 623, "?": 434, 1: 572, " ": 260 };
  for (const [ch, w] of Object.entries(ref)) assert.equal(font.advance(gid(ch)), w, `字宽 ${ch}`);
  assert.deepEqual([font.upm, font.ascent, font.descent, font.capHeight], [1000, 1069, -293, 714]);
  assert.equal(gid("Ω") > 0 && gid("☃"), 0);
});

test("文字分级：嵌入 Noto Sans、标准 Symbol、不嵌入 GB1，其余明确报告", () => {
  const kinds = (t) => textRuns(t, font).runs.map((r) => r.kind).join(",");
  assert.equal(kinds("Homo sapiens"), "noto");
  assert.equal(kinds("α-proteobacteria βγδ ΔΩ μm"), "noto");
  assert.equal(kinds("Привет мир"), "noto");
  assert.equal(kinds("Łódź Nguyễn İstanbul Đorđe ğş ő ı"), "noto");
  assert.equal(kinds("≤ ≥ ≠ ≈ ∞ → ← ↔ √ ∑"), `${"sym,noto,".repeat(9)}sym`);
  assert.equal(kinds("大肠杆菌 coli"), "cid,noto");
  assert.equal(kinds("日本語ひらがなカタカナ，。"), "cid");
  const lost = textRuns("한국어 العربية עברית ไทย 🌳 𠀀", font);
  assert.equal(lost.missing.filter((c) => c !== " ").length, [..."한국어العربيةעבריתไทย🌳𠀀"].length);
  assert.ok(lost.runs.every((r) => r.kind === "noto"), "不可显示的字符一律画成 ?");
  assert.deepEqual(textRuns("a ≤ b", font).runs.find((r) => r.kind === "sym").codes, [0xa3]);
});

test("希腊与西里尔字母按比例字宽排版，不再占全角", () => {
  assert.equal(textWidth("αβγ", 10, font), ((623 + font.advance(gid("β")) + font.advance(gid("γ"))) * 10) / 1000);
  assert.ok(textWidth("αβγ", 10, font) < 25);
  assert.ok(textWidth("Привет", 10, font) < 45);
  assert.equal(textWidth("智人", 12, font), 24);
  assert.equal(textWidth("A≤", 10, font), ((639 + 549) * 10) / 1000);
});

test("文字清理：NFC 合成、去除不可见格式字符与换行", () => {
  assert.equal(cleanText("e\u0301"), "é");
  assert.equal(cleanText("a\u200bb\u00adc\ufe0f\ufeffd"), "abcd");
  assert.equal(cleanText("a\nb\tc"), "a b c");
  assert.equal(cleanText("Łódź"), "Łódź");
});

const readSfnt = (b) => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const t = {};
  for (let i = 0; i < v.getUint16(4); i++) {
    const o = 12 + i * 16;
    t[String.fromCharCode(...b.subarray(o, o + 4))] = { offset: v.getUint32(o + 8), length: v.getUint32(o + 12), sum: v.getUint32(o + 4) };
  }
  return { v, t };
};
const sum32 = (b) => {
  let s = 0;
  for (let i = 0; i < b.length; i += 4) s = (s + (((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0)) >>> 0;
  return s;
};

test("字体子集：表齐全、校验和正确、只保留所需字形及其组合部件", () => {
  const want = [gid("é"), gid("A"), gid("Ж")];
  const ttf = font.subset(want);
  const { v, t } = readSfnt(ttf);
  assert.deepEqual(Object.keys(t).sort(), ["glyf", "head", "hhea", "hmtx", "loca", "maxp"]);
  assert.equal(sum32(ttf), 0xb1b0afba, "整体校验和");
  for (const [tag, e] of Object.entries(t)) {
    if (tag !== "head") assert.equal(sum32(ttf.subarray(e.offset, e.offset + e.length)), e.sum, tag);
  }
  const n = v.getUint16(t.maxp.offset + 4);
  const last = Math.max(...want, gid("e"), gid("\u00b4"));
  assert.equal(n, last + 1, "字形表截到最大已用字形");
  assert.equal(v.getUint16(t.hhea.offset + 34), n);
  assert.equal(t.hmtx.length, n * 4);
  assert.equal(v.getInt16(t.head.offset + 50), 1, "loca 为长格式");
  const len = (g) => v.getUint32(t.loca.offset + (g + 1) * 4) - v.getUint32(t.loca.offset + g * 4);
  for (const g of [gid("é"), gid("e"), gid("\u00b4"), gid("A"), gid("Ж"), 0]) assert.ok(len(g) > 0, `字形 ${g} 应保留（含 é 的部件 e 与重音）`);
  assert.equal(len(gid("B")), 0);
  const kept = Array.from({ length: n }, (_, g) => g).filter((g) => len(g) > 0).length;
  assert.equal(kept, 6, "仅 é、e、´、A、Ж 与 .notdef");
  const latin = font.subset([gid("A"), gid("e")]);
  assert.ok(latin.length < 6 * 1024, `仅拉丁字母的子集为 ${latin.length} 字节`);
});

test("ToUnicode：定宽代码、补充平面用代理对、每块不超过 100 项", () => {
  const cmap = toUnicodeCMap([[1, 0x41], [2, 0x1f600], [0x1a2, 0x3b1]], 2);
  assert.match(cmap, /<0000> <FFFF>/);
  assert.match(cmap, /<0001> <0041>/);
  assert.match(cmap, /<0002> <D83DDE00>/);
  assert.match(cmap, /<01A2> <03B1>/);
  const big = toUnicodeCMap(Array.from({ length: 250 }, (_, i) => [i, 0x41]), 1);
  assert.deepEqual([...big.matchAll(/(\d+) beginbfchar/g)].map((m) => Number(m[1])), [100, 100, 50]);
  assert.equal(subsetTag([5, 9, 1]), subsetTag([1, 5, 9]));
  assert.match(subsetTag([1, 2]), /^[A-Z]{6}$/);
});

const IR = {
  width: 400,
  height: 300,
  font,
  items: [
    { t: "fill", polys: [[20, 20, 200, 20, 110, 120]], color: [204, 102, 119, 0.4], rule: "nonzero" },
    { t: "lines", c: [10, 150, 380, 150, 10, 150, 10, 30], color: [31, 36, 51, 1], width: 2 },
    { t: "marks", shape: 2, px: 14, xy: [40, 180, 80, 180], colors: [0, 102, 204, 1, 0, 102, 204, 0.5] },
    { t: "text", x: 20, y: 220, angle: 0, size: 14, text: "Homo <sapiens> & 智人 α≤β", anchor: 0, dy: 4.9, fill: [0, 136, 0, 1] },
    { t: "text", x: 380, y: 250, angle: -Math.PI / 6, size: 12, text: "end", anchor: 1, dy: 4.2, fill: [0, 0, 0, 0.85] },
  ],
};

test("SVG 为矢量图元与转义文字，每个标签只有一个文字对象", () => {
  const svg = toSVG(IR);
  assert.match(svg, /^<\?xml/);
  assert.doesNotMatch(svg, /<image/);
  assert.match(svg, /font-family="'Noto Sans', Helvetica, Arial,/);
  assert.match(svg, /<path fill="none" stroke="#1f2433" stroke-width="2" stroke-linecap="square" d="M10 150L380 150M10 150L10 30"\/>/);
  assert.match(svg, /fill="#cc6677" fill-opacity="0.4"/);
  assert.match(svg, />Homo &lt;sapiens&gt; &amp; 智人 α≤β<\/text>/);
  assert.equal((svg.match(/<text /g) || []).length, 2);
  assert.doesNotMatch(svg, /stroke-linejoin="round"/);
  assert.match(svg, /text-anchor="end" fill="#000000" fill-opacity="0.85"/);
  assert.equal((svg.match(/<use /g) || []).length, 2);
  assert.match(svg, /rotate\(-30\)/);
});

const streamsOf = async (bytes) => {
  const text = Buffer.from(bytes).toString("latin1");
  const out = [];
  for (const m of text.matchAll(/(\d+) 0 obj\n<< ([^\n]*?)\/Length (\d+)( \/Filter \/FlateDecode)? >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    const raw = bytes.subarray(start, start + Number(m[3]));
    out.push({ obj: Number(m[1]), dict: m[2], data: m[4] ? inflateSync(raw) : Buffer.from(raw) });
  }
  return { text, streams: out };
};

test("PDF：xref 偏移、嵌入的 Noto Sans 子集、ToUnicode 与按需引用字体", async () => {
  const { bytes, missing } = await toPDF(IR, { title: "t" });
  const { text, streams } = await streamsOf(bytes);
  assert.ok(text.startsWith("%PDF-1.4"));
  const xref = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.equal(text.slice(xref, xref + 4), "xref");
  const entries = text.slice(xref).split("\n").slice(3).filter((l) => / 00000 n $/.test(l));
  entries.forEach((l, i) => assert.equal(text.slice(Number(l.slice(0, 10)), Number(l.slice(0, 10)) + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`));
  assert.deepEqual(missing, []);
  assert.doesNotMatch(text, /\/BaseFont \/Helvetica/);
  assert.match(text, /\/BaseFont \/[A-Z]{6}\+NotoSans-Regular/);
  assert.match(text, /\/CIDToGIDMap \/Identity/);
  assert.match(text, /\/FontFile2 \d+ 0 R/);
  assert.match(text, /\/BaseFont \/Symbol \/ToUnicode/);
  assert.match(text, /\/BaseFont \/STSong-Light-UniGB-UCS2-H/);
  assert.doesNotMatch(text, /\/Subtype \/Image/);
  const ff2 = streams.find((s) => s.dict.includes("/Length1"));
  assert.equal(sum32(ff2.data), 0xb1b0afba);
  assert.equal(Number(/\/Length1 (\d+)/.exec(ff2.dict)[1]), ff2.data.length);
  assert.ok(text.includes(` ${gid("H")} [${font.advance(gid("H"))}]`), "W 数组含已用字形的真实字宽");
  const cmaps = streams.filter((s) => s.data.toString("latin1").includes("beginbfchar")).map((s) => s.data.toString("latin1"));
  assert.ok(cmaps.some((c) => c.includes(`<${gid("H").toString(16).toUpperCase().padStart(4, "0")}> <0048>`)));
  assert.ok(cmaps.some((c) => /<[0-9A-F]{2}> <2264>/.test(c)), "Symbol 的 ToUnicode 含 ≤");
  const content = streams.find((s) => s.data.toString("latin1").includes(" Tm "));
  const ops = content.data.toString("latin1");
  assert.match(ops, /\/F1 14 Tf <[0-9A-F]+> Tj \/F2 14 Tf <667A4EBA> Tj \/F1 14 Tf <[0-9A-F]+> Tj \/F3 14 Tf <A3> Tj/);
  assert.match(ops, /10 150 m 380 150 l/);
  assert.match(ops, /\/Mk0 Do/);
  assert.doesNotMatch(ops, / [12] Tr/);
});

test("PDF：不用的字体不写入；无法显示的字符被报告", async () => {
  const one = { width: 10, height: 10, font, items: [{ t: "text", x: 1, y: 1, angle: 0, size: 5, text: "abc", anchor: 0, dy: 0, fill: [0, 0, 0, 1] }] };
  const text = Buffer.from((await toPDF(one)).bytes).toString("latin1");
  assert.doesNotMatch(text, /STSong|\/Symbol/);
  assert.match(text, /NotoSans-Regular/);
  const bad = { ...one, items: [{ ...one.items[0], text: "x 🌳 한" }] };
  assert.deepEqual((await toPDF(bad)).missing, ["🌳", "한"]);
  const none = { ...one, items: [] };
  assert.doesNotMatch(Buffer.from((await toPDF(none)).bytes).toString("latin1"), /NotoSans/);
});

test("右对齐与居中文字的偏移使用嵌入字体的真实字宽", async () => {
  const mk = (anchor) => ({ width: 100, height: 20, font, items: [{ t: "text", x: 50, y: 10, angle: 0, size: 10, text: "AW", anchor, dy: 0, fill: [0, 0, 0, 1] }] });
  const w = ((639 + 930) * 10) / 1000;
  const content = async (anchor) => {
    const { streams } = await streamsOf((await toPDF(mk(anchor))).bytes);
    return streams.find((s) => s.data.toString("latin1").includes(" Tm ")).data.toString("latin1");
  };
  const xOf = async (anchor) => Number(/ -1 ([\d.-]+) [\d.-]+ Tm /.exec(await content(anchor))[1]);
  assert.equal(await xOf(0), 50);
  assert.ok(Math.abs((await xOf(1)) - (50 - w)) < 0.01);
  assert.ok(Math.abs((await xOf(0.5)) - (50 - w / 2)) < 0.01);
});
