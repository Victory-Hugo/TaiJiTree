import { fitAspect, fullTreeView, itemBounds, pdfShading, markPath, pdfCap, num, f4, c3, hexOf, alpha, pathOps, PDF_PATH, PX_PT, CID_WIDTH, textBox, textRuns, pdfTextObject } from "./vector.js";
import { subsetTag, toUnicodeCMap } from "./pdffont.js";

export const PAGE_SIZES = {
  A4: [595.28, 841.89],
  A3: [841.89, 1190.55],
  A2: [1190.55, 1683.78],
  A1: [1683.78, 2383.94],
  A0: [2383.94, 3370.39],
  Letter: [612, 792],
  Tabloid: [792, 1224],
};
export const PDF_MARGIN = 18;
export const MAX_PAGES = 20000;
export const WARN_PAGES = 200;
export const WARN_BYTES = 200 * 1048576;

const CHUNK = 1 << 16;
const COALESCE = 1 << 20;
const PATH_SEGMENTS = 5000;
const SLICE_MS = 40;
const enc = new TextEncoder();

// The write pipeline only awaits promises, so without a pause the event loop never runs and the page cannot
// repaint or respond for the whole export. A message-channel turn is not throttled in background tabs, unlike timers.
let channel = null;
let resume = null;
let sliceStart = 0;
async function yieldSlice() {
  if (performance.now() - sliceStart < SLICE_MS) return;
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.unref?.();
      resume();
    };
  }
  await new Promise((r) => {
    resume = r;
    channel.port1.ref?.();
    channel.port2.postMessage(0);
  });
  sliceStart = performance.now();
}

// Page layout of the export view (CSS px). "single" scales the tree geometry onto one page (text keeps its size, see
// fitSingle); "multi" keeps real size
// (1 px = 0.75 pt) and cuts the tree into a grid of printable cells, numbered row by row. "auto" orientation takes
// the larger scale (single) or the fewer pages (multi).
export function planPdf({ width, height }, { mode = "single", size = "A4", orientation = "auto" } = {}, labelPx = 0) {
  const [a, b] = Array.isArray(size) ? size : PAGE_SIZES[size] ?? PAGE_SIZES.A4;
  const make = (landscape) => {
    const pageW = landscape ? b : a;
    const pageH = landscape ? a : b;
    const cw = pageW - 2 * PDF_MARGIN;
    const ch = pageH - 2 * PDF_MARGIN;
    const single = mode === "single";
    const scale = single ? Math.min(cw / width, ch / height) : PX_PT;
    const cols = single ? 1 : Math.max(1, Math.ceil((width * scale) / cw - 1e-9));
    const rows = single ? 1 : Math.max(1, Math.ceil((height * scale) / ch - 1e-9));
    return { mode, size, landscape, pageW, pageH, cellW: cw / scale, cellH: ch / scale, scale, cols, rows, pages: cols * rows, width, height, fontPt: labelPx * PX_PT };
  };
  if (orientation === "portrait") return make(false);
  if (orientation === "landscape") return make(true);
  const p = make(false);
  const l = make(true);
  if (mode === "single") return l.scale > p.scale ? l : p;
  return l.pages < p.pages || (l.pages === p.pages && width > height) ? l : p;
}

// Rough compressed size from primitive counts, fitted to the 1M-tip runs: about 7 bytes per
// branch on one page and 16 per branch across pages (coordinates are less repetitive), labels at a conservative 20.
export function estimateBytes({ segments, marks, texts }, plan) {
  return 100000 + plan.pages * 1000 + segments * (plan.mode === "multi" ? 16 : 7) + marks * 10 + texts * 20;
}

// Page count and size of a full tree PDF before anything is collected; the page extent is the export view plus an
// allowance for the longest tip label, so the numbers are approximate.
export function estimateFullPdf(app, policy, options, shape = "layout") {
  const { view, spec, labels, labelSets } = fullTreeView(app, policy, shape);
  const { tree, scene } = app;
  let { w: width, h: height } = view;
  if (spec && labels.drawn) {
    let longest = 0;
    const shown = app.tipNames();
    for (let v = 0; v < tree.n; v++) longest = Math.max(longest, shown?.[v]?.length ?? tree.labelOff[v + 1] - tree.labelOff[v]);
    const extra = longest * spec.size * 0.55 + spec.size;
    if (scene.iso) {
      width += 2 * extra;
      height += 2 * extra;
    } else if (scene.swap) height += extra;
    else width += extra;
  }
  const plan = planPdf(fitAspect(width, height, app.view.aspect), options, spec?.size ?? 0);
  const marks = app.layers.reduce((sum, l) => sum + (l.visible ? (app.built.get(l.id)?.group?.count ?? 0) : 0), 0);
  const texts = [...labelSets.values()].reduce((sum, set) => sum + set.tips.length, 0);
  const counts = { segments: app.geom.seg.length / 4, marks, texts };
  return { plan, labels, bytes: estimateBytes(counts, plan) };
}

// Liang-Barsky clip of a segment to a rectangle; writes the clipped endpoints to `out` and returns false when
// nothing remains.
function clipSegment(x0, y0, x1, y1, rx0, ry0, rx1, ry1, out) {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const test = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };
  if (!test(-dx, x0 - rx0) || !test(dx, rx1 - x0) || !test(-dy, y0 - ry0) || !test(dy, ry1 - y0)) return false;
  out[0] = x0 + t0 * dx;
  out[1] = y0 + t0 * dy;
  out[2] = x0 + t1 * dx;
  out[3] = y0 + t1 * dy;
  return true;
}

// Sutherland-Hodgman clip of a flat polygon to a rectangle.
function clipPolygon(poly, rx0, ry0, rx1, ry1) {
  let pts = poly;
  const edges = [
    [0, rx0, 1],
    [0, rx1, -1],
    [1, ry0, 1],
    [1, ry1, -1],
  ];
  for (const [axis, bound, sign] of edges) {
    if (!pts.length) break;
    const out = [];
    const inside = (i) => (pts[i + axis] - bound) * sign >= 0;
    for (let i = 0; i < pts.length; i += 2) {
      const j = (i + 2) % pts.length;
      const a = inside(i);
      const b = inside(j);
      if (a) out.push(pts[i], pts[i + 1]);
      if (a !== b) {
        const t = (bound - pts[i + axis]) / (pts[j + axis] - pts[i + axis]);
        out.push(axis === 0 ? bound : pts[i] + t * (pts[j] - pts[i]), axis === 1 ? bound : pts[i + 1] + t * (pts[j + 1] - pts[i + 1]));
      }
    }
    pts = out;
  }
  return pts.length >= 6 ? pts : null;
}

// Calls visit(k, i, page) for every element of every item that touches the page cell, in draw order within a page.
// Segments spanning several cells are tested exactly, everything else by its bounding box.
function forEachCell(ir, plan, font, textBoxes, visit) {
  const { cols, rows, cellW, cellH } = plan;
  const range = (a0, a1, n, size) => [Math.max(0, Math.floor(a0 / size)), Math.min(n - 1, Math.floor(a1 / size))];
  const scratch = new Float64Array(4);
  const box = (k, i, x0, y0, x1, y1) => {
    const [c0, c1] = range(x0, x1, cols, cellW);
    const [r0, r1] = range(y0, y1, rows, cellH);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) visit(k, i, r * cols + c);
  };
  ir.items.forEach((it, k) => {
    if (it.t === "lines") {
      const pad = it.width + 1;
      for (let i = 0; i < it.c.length / 4; i++) {
        const [a, b, c, d] = [it.c[i * 4], it.c[i * 4 + 1], it.c[i * 4 + 2], it.c[i * 4 + 3]];
        const [c0, c1] = range(Math.min(a, c) - pad, Math.max(a, c) + pad, cols, cellW);
        const [r0, r1] = range(Math.min(b, d) - pad, Math.max(b, d) + pad, rows, cellH);
        const exact = c1 > c0 || r1 > r0;
        for (let r = r0; r <= r1; r++) {
          for (let cc = c0; cc <= c1; cc++) {
            if (exact && !clipSegment(a, b, c, d, cc * cellW - pad, r * cellH - pad, (cc + 1) * cellW + pad, (r + 1) * cellH + pad, scratch)) continue;
            visit(k, i, r * cols + cc);
          }
        }
      }
    } else if (it.t === "fill") {
      it.polys.forEach((p, i) => {
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for (let j = 0; j < p.length; j += 2) {
          x0 = Math.min(x0, p[j]);
          x1 = Math.max(x1, p[j]);
          y0 = Math.min(y0, p[j + 1]);
          y1 = Math.max(y1, p[j + 1]);
        }
        box(k, i, x0, y0, x1, y1);
      });
    } else if (it.t === "marks") {
      const r = it.px / 2 + 1;
      for (let i = 0; i < it.xy.length / 2; i++) box(k, i, it.xy[i * 2] - r, it.xy[i * 2 + 1] - r, it.xy[i * 2] + r, it.xy[i * 2 + 1] + r);
    } else if (it.t === "text") {
      if (!textBoxes.has(k)) textBoxes.set(k, textBox(it, font));
      const [x0, y0, x1, y1] = textBoxes.get(k);
      box(k, 0, x0, y0, x1, y1);
    }
  });
}

// Counting sort of (item, element) references into one list per page, so pages are written in a single pass.
function bucketByPage(ir, plan, font) {
  const textBoxes = new Map();
  const start = new Int32Array(plan.pages + 1);
  forEachCell(ir, plan, font, textBoxes, (k, i, page) => start[page + 1]++);
  for (let p = 0; p < plan.pages; p++) start[p + 1] += start[p];
  const item = new Int32Array(start[plan.pages]);
  const idx = new Int32Array(start[plan.pages]);
  const next = start.slice(0, plan.pages);
  forEachCell(ir, plan, font, textBoxes, (k, i, page) => {
    const at = next[page]++;
    item[at] = k;
    idx[at] = i;
  });
  return { start, item, idx };
}

class Content {
  constructor(write) {
    this.write = write;
    this.parts = [];
    this.len = 0;
  }
  put(s) {
    this.parts.push(s);
    this.len += s.length;
  }
  async flush() {
    if (!this.len) return;
    const bytes = enc.encode(this.parts.join(""));
    this.parts = [];
    this.len = 0;
    await this.write(bytes);
    await yieldSlice();
  }
}

// Output positions are tracked in bytes; all text written through str() is ASCII.
class PdfFile {
  constructor(sink) {
    this.sink = sink;
    this.pos = 0;
    this.parts = [];
    this.len = 0;
    this.count = 0;
    this.offsets = [];
    this.buf = new Uint8Array(COALESCE);
    this.fill = 0;
  }
  alloc() {
    return ++this.count;
  }
  async out(bytes) {
    for (let at = 0; at < bytes.length; ) {
      const n = Math.min(bytes.length - at, this.buf.length - this.fill);
      this.buf.set(bytes.subarray(at, at + n), this.fill);
      this.fill += n;
      at += n;
      if (this.fill === this.buf.length) await this.drain();
    }
  }
  async drain() {
    if (!this.fill) return;
    const n = this.fill;
    this.fill = 0;
    await this.sink(this.buf.subarray(0, n));
  }
  async flushText() {
    if (!this.len) return;
    const bytes = enc.encode(this.parts.join(""));
    this.parts = [];
    this.len = 0;
    await this.out(bytes);
  }
  async str(s) {
    this.parts.push(s);
    this.len += s.length;
    this.pos += s.length;
    if (this.len >= CHUNK) await this.flushText();
  }
  async bytes(b) {
    await this.flushText();
    this.pos += b.length;
    await this.out(b);
  }
  async obj(n, body) {
    this.offsets[n] = this.pos;
    await this.str(`${n} 0 obj\n${body}\nendobj\n`);
  }
  // The stream length is an indirect object written after the data, so the content never has to be held back.
  async stream(n, dict, produce) {
    const length = this.alloc();
    const z = typeof CompressionStream !== "undefined";
    this.offsets[n] = this.pos;
    await this.str(`${n} 0 obj\n<< ${dict} /Length ${length} 0 R${z ? " /Filter /FlateDecode" : ""} >>\nstream\n`);
    const from = this.pos;
    if (!z) await produce((b) => this.bytes(b));
    else {
      const cs = new CompressionStream("deflate");
      const writer = cs.writable.getWriter();
      const reader = cs.readable.getReader();
      // A failing sink must also unblock the producer, which would otherwise wait on a full compressor.
      const pump = (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            await this.bytes(value);
          }
        } catch (e) {
          // Cancelling the readable side releases the compressor, whose pending write would block an abort.
          reader.cancel(e).catch(() => {});
          writer.abort(e).catch(() => {});
          throw e;
        }
      })();
      try {
        await produce((b) => writer.write(b));
        await writer.close();
        await pump;
      } catch (e) {
        writer.abort(e).catch(() => {});
        reader.cancel().catch(() => {});
        pump.catch(() => {});
        throw e;
      }
    }
    const size = this.pos - from;
    await this.str("\nendstream\nendobj\n");
    await this.obj(length, String(size));
  }
  async small(n, dict, data) {
    await this.stream(n, dict, (write) => write(typeof data === "string" ? enc.encode(data) : data));
  }
  async finish() {
    await this.flushText();
    await this.drain();
  }
}

// Single page: tree geometry (branches, fills, marks) is scaled to the page, texts and legends are not. A text sits at
// its scaled anchor and extends by its real size (1 px = PX_PT pt), so the scale is the largest one for which the
// scaled geometry plus the unscaled text and legend extents still fit the printable area. Texts may overlap.
function fitSingle(ir, plan) {
  const { font } = ir;
  const cw = plan.pageW - 2 * PDF_MARGIN;
  const ch = plan.pageH - 2 * PDF_MARGIN;
  const geometry = ir.items.filter((it) => it.t !== "text" && !it.g);
  const [gx0, gy0, gx1, gy1] = itemBounds(geometry, font);
  const legend = ir.items.filter((it) => it.g);
  const lb = legend.length ? itemBounds(legend, font) : null;
  const texts = [];
  for (const it of ir.items) if (it.t === "text" && !it.g) texts.push(it);
  // Per anchored entry: anchor x, y and the extent around it in pt.
  const e = new Float64Array((texts.length + (lb ? 1 : 0)) * 6);
  texts.forEach((it, i) => {
    const [x0, y0, x1, y1] = textBox({ ...it, x: 0, y: 0, size: it.size * PX_PT, dy: it.dy * PX_PT }, font);
    e.set([it.x, it.y, x0, y0, x1, y1], i * 6);
  });
  if (lb) e.set([lb[0], lb[1], 0, 0, (lb[2] - lb[0]) * PX_PT, (lb[3] - lb[1]) * PX_PT], texts.length * 6);
  const have = geometry.length > 0;
  const extent = (s) => {
    let x0 = have ? gx0 * s : Infinity;
    let x1 = have ? gx1 * s : -Infinity;
    let y0 = have ? gy0 * s : Infinity;
    let y1 = have ? gy1 * s : -Infinity;
    for (let i = 0; i < e.length; i += 6) {
      const ax = e[i] * s;
      const ay = e[i + 1] * s;
      if (ax + e[i + 2] < x0) x0 = ax + e[i + 2];
      if (ax + e[i + 4] > x1) x1 = ax + e[i + 4];
      if (ay + e[i + 3] < y0) y0 = ay + e[i + 3];
      if (ay + e[i + 5] > y1) y1 = ay + e[i + 5];
    }
    return { x0, x1, y0, y1 };
  };
  // A fixed plotting-area shape (width / height) grows the frame around the content to that shape.
  const frameOf = (r) => {
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    return ir.aspect ? { w: Math.max(w, h * ir.aspect), h: Math.max(h, w / ir.aspect) } : { w, h };
  };
  const fits = (s) => {
    const f = frameOf(extent(s));
    return f.w <= cw && f.h <= ch;
  };
  let hi = have && gx1 > gx0 && gy1 > gy0 ? Math.min(cw / (gx1 - gx0), ch / (gy1 - gy0)) : plan.scale;
  let s = hi;
  if (!fits(hi)) {
    let lo = 0;
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (fits(mid)) lo = mid;
      else hi = mid;
    }
    s = lo;
  }
  const r = extent(s);
  const f = frameOf(r);
  const fx = PDF_MARGIN + (cw - f.w) / 2;
  const fy = PDF_MARGIN + (ch - f.h) / 2;
  const tx = fx + (f.w - (r.x1 - r.x0)) / 2 - r.x0;
  const ty = fy + (f.h - (r.y1 - r.y0)) / 2 - r.y0;
  return { s, cx: tx, cy: plan.pageH - ty, anchor: lb ? [lb[0], lb[1]] : [0, 0], frame: [fx, plan.pageH - fy - f.h, f.w, f.h] };
}

const rg = (c) => `${c3(c[0])} ${c3(c[1])} ${c3(c[2])}`;

// Writes the full tree as a PDF to `sink(bytes)`. plan comes from planPdf; vector content is the same for every
// page, only the cell, the clipping and the page transform differ. With `consume` (single page only) each item is
// dropped once written.
export async function writeFullPdf(ir, sink, { plan, title = "TaiJiTree Studio", consume = false } = {}) {
  sliceStart = performance.now();
  const { font } = ir;
  const file = new PdfFile(sink);
  const usedNoto = new Map();
  const usedSym = new Map();
  const used = { noto: usedNoto, sym: usedSym, core: new Map(), cid: false };
  const missing = new Set();
  const alphas = new Map();
  const forms = new Map();
  const patterns = [];
  const gs = (a) => {
    if (a >= 0.9995) return "";
    const key = f4(a);
    if (!alphas.has(key)) alphas.set(key, `GA${alphas.size}`);
    return ` /${alphas.get(key)} gs`;
  };

  const catalog = file.alloc();
  const pages = file.alloc();
  const info = file.alloc();
  const resources = file.alloc();
  await file.str("%PDF-1.4\n");
  await file.bytes(Uint8Array.of(0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a));

  const { cols, rows, cellW, cellH, pageW, pageH } = plan;
  const multi = plan.mode === "multi";
  const fit = multi ? { s: plan.scale, anchor: [0, 0] } : fitSingle(ir, plan);
  const s = fit.s;
  const buckets = multi ? bucketByPage(ir, plan, font) : null;
  const scratch = new Float64Array(4);

  async function emitRun(out, it, k, at, count, x) {
    const { cx, cy, rect } = x;
    // Legend items scale about their anchor point by the real size PX_PT instead of the geometry scale.
    const q = it.g ? PX_PT : s;
    const ox = it.g ? cx + fit.anchor[0] * (s - PX_PT) : cx;
    const oy = it.g ? cy - fit.anchor[1] * (s - PX_PT) : cy;
    const X = (v) => num(v * q + ox);
    const Y = (v) => num(oy - v * q);
    const each = (fn) => {
      for (let j = 0; j < count; j++) fn(at ? at(j) : j);
    };
    if (it.t === "lines") {
      out.put(`q ${rg(it.color)} RG${gs(alpha(it.color))} ${num(it.width * q)} w ${pdfCap(it.cap)} J\n`);
      const pad = it.width + 1;
      let n = 0;
      for (let j = 0; j < count; j++) {
        const i = at ? at(j) : j;
        let [a, b, c, d] = [it.c[i * 4], it.c[i * 4 + 1], it.c[i * 4 + 2], it.c[i * 4 + 3]];
        if (rect) {
          if (!clipSegment(a, b, c, d, rect[0] - pad, rect[1] - pad, rect[2] + pad, rect[3] + pad, scratch)) continue;
          [a, b, c, d] = scratch;
        }
        out.put(`${X(a)} ${Y(b)} m ${X(c)} ${Y(d)} l\n`);
        if (++n % PATH_SEGMENTS === 0) out.put("S\n");
        if (out.len >= CHUNK) await out.flush();
      }
      out.put("S Q\n");
    } else if (it.t === "fill") {
      const body = [];
      each((i) => {
        let p = it.polys[i];
        if (rect) p = clipPolygon(p, rect[0] - 1, rect[1] - 1, rect[2] + 1, rect[3] + 1);
        if (!p) return;
        body.push(`${X(p[0])} ${Y(p[1])} m`);
        for (let q = 2; q < p.length; q += 2) body.push(`${X(p[q])} ${Y(p[q + 1])} l`);
        body.push("h");
      });
      if (body.length && it.gradient) {
        // The shading pattern's coordinates are the page's, so each page and item gets its own.
        const id = patterns.length;
        patterns.push(pdfShading(it.gradient, (gx, gy) => [gx * q + ox, oy - gy * q]));
        out.put(`q /Pattern cs /Pa${id} scn${gs(alpha(it.color))}\n${body.join("\n")}\n${it.rule === "evenodd" ? "f*" : "f"} Q\n`);
      } else if (body.length) out.put(`q ${rg(it.color)} rg${gs(alpha(it.color))}\n${body.join("\n")}\n${it.rule === "evenodd" ? "f*" : "f"} Q\n`);
    } else if (it.t === "marks") {
      if (!forms.has(k)) forms.set(k, { name: `Mk${forms.size}`, shape: it.shape, px: it.px });
      const name = forms.get(k).name;
      for (let j = 0; j < count; j++) {
        const i = at ? at(j) : j;
        const c = [it.colors[i * 4], it.colors[i * 4 + 1], it.colors[i * 4 + 2], it.colors[i * 4 + 3]];
        out.put(`q ${rg(c)} rg${gs(alpha(c))} ${f4(q)} 0 0 ${f4(-q)} ${X(it.xy[i * 2])} ${Y(it.xy[i * 2 + 1])} cm /${name} Do Q\n`);
        if (out.len >= CHUNK) await out.flush();
      }
    } else if (it.t === "text") {
      const { runs, missing: miss } = textRuns(it.text, font, it);
      miss.forEach((ch) => missing.add(ch));
      // The anchor follows the geometry; alignment offsets and the font size are in real pt.
      const w = (runs.reduce((a, r) => a + r.width, 0) * it.size * PX_PT) / 1000;
      const cos = Math.cos(it.angle);
      const sin = Math.sin(it.angle);
      const dx = -it.anchor * w;
      const dy = it.dy * PX_PT;
      const px = it.x * q + ox + dx * cos - dy * sin;
      const py = oy - it.y * q - (dx * sin + dy * cos);
      out.put(`q ${rg(it.fill)} rg${gs(alpha(it.fill))} ${pdfTextObject(runs, it, it.size * PX_PT, [cos, -sin, sin, cos], num(px), num(py), rg(it.fill), used)} Q\n`);
      if (out.len >= CHUNK) await out.flush();
    }
  }

  const pageIds = [];
  for (let page = 0; page < plan.pages; page++) {
    const r = Math.floor(page / cols);
    const c = page % cols;
    // Page transform: x_pt = x_px * s + cx, y_pt = cy - y_px * s; `clip` is the printable area in pt (y up).
    let x;
    let clip;
    if (multi) {
      const cw = cellW * s;
      const ch = cellH * s;
      x = { cx: PDF_MARGIN - c * cellW * s, cy: pageH - PDF_MARGIN + r * cellH * s, rect: [c * cellW, r * cellH, (c + 1) * cellW, (r + 1) * cellH] };
      clip = [PDF_MARGIN, pageH - PDF_MARGIN - ch, cw, ch];
    } else {
      x = { cx: fit.cx, cy: fit.cy, rect: null };
      clip = fit.frame;
    }
    const pageObj = file.alloc();
    const contents = file.alloc();
    await file.stream(contents, "", async (write) => {
      const out = new Content(write);
      const bg = ir.background ?? [255, 255, 255];
      if (bg[3] !== 0 && bg.some((c) => c !== 255)) out.put(`q ${rg(bg)} rg ${clip.map(num).join(" ")} re f Q\n`);
      out.put(`q ${clip.map(num).join(" ")} re W n 1 j\n`);
      if (multi) {
        const { start, item, idx } = buckets;
        for (let a = start[page]; a < start[page + 1]; ) {
          const k = item[a];
          let b = a;
          while (b < start[page + 1] && item[b] === k) b++;
          await emitRun(out, ir.items[k], k, (j) => idx[a + j], b - a, x);
          a = b;
        }
      } else {
        for (let k = 0; k < ir.items.length; k++) {
          const it = ir.items[k];
          const count = it.t === "lines" ? it.c.length / 4 : it.t === "fill" ? it.polys.length : it.t === "marks" ? it.xy.length / 2 : 1;
          await emitRun(out, it, k, null, count, x);
          if (consume) ir.items[k] = null;
        }
      }
      out.put("Q\n");
      await out.flush();
    });
    await file.obj(pageObj, `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${f4(pageW)} ${f4(pageH)}] /Contents ${contents} 0 R /Resources ${resources} 0 R >>`);
    pageIds.push(pageObj);
  }

  let fonts = "";
  if (usedNoto.size) {
    const gids = [...usedNoto.keys()].sort((a, b) => a - b);
    const ttf = font.subset(gids);
    const name = `${subsetTag(gids)}+NotoSans-Regular`;
    const fileObj = file.alloc();
    await file.small(fileObj, `/Length1 ${ttf.length}`, ttf);
    const [x0, y0, x1, y1] = font.bbox.map(Math.round);
    const desc = file.alloc();
    await file.obj(desc, `<< /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [${x0} ${y0} ${x1} ${y1}] /ItalicAngle 0 /Ascent ${Math.round(font.ascent)} /Descent ${Math.round(font.descent)} /CapHeight ${Math.round(font.capHeight)} /StemV 80 /FontFile2 ${fileObj} 0 R >>`);
    const widths = gids.map((g) => `${g} [${f4(font.advance(g))}]`).join(" ");
    const cid = file.alloc();
    await file.obj(cid, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${widths}] >>`);
    const unicode = file.alloc();
    await file.small(unicode, "", toUnicodeCMap([...usedNoto].sort((a, b) => a[0] - b[0]), 2));
    const f1 = file.alloc();
    await file.obj(f1, `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`);
    fonts += ` /F1 ${f1} 0 R`;
  }
  if (usedSym.size) {
    const unicode = file.alloc();
    await file.small(unicode, "", toUnicodeCMap([...usedSym].sort((a, b) => a[0] - b[0]), 1));
    const f3 = file.alloc();
    await file.obj(f3, `<< /Type /Font /Subtype /Type1 /BaseFont /Symbol /ToUnicode ${unicode} 0 R >>`);
    fonts += ` /F3 ${f3} 0 R`;
  }
  for (const [res, name] of used.core) {
    const obj = file.alloc();
    await file.obj(obj, `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`);
    fonts += ` /${res} ${obj} 0 R`;
  }
  if (used.cid) {
    const desc = file.alloc();
    await file.obj(desc, "<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>");
    const cid = file.alloc();
    await file.obj(cid, `<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor ${desc} 0 R /DW ${CID_WIDTH} >>`);
    const f2 = file.alloc();
    await file.obj(f2, `<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light-UniGB-UCS2-H /Encoding /UniGB-UCS2-H /DescendantFonts [${cid} 0 R] >>`);
    fonts += ` /F2 ${f2} 0 R`;
  }
  const xobjects = [];
  for (const { name, shape, px } of forms.values()) {
    const m = markPath(shape, px);
    const rr = num(px / 2 + 1);
    const n = file.alloc();
    await file.small(n, `/Type /XObject /Subtype /Form /BBox [-${rr} -${rr} ${rr} ${rr}]`, `${pathOps(m.parts, PDF_PATH)} ${m.rule === "evenodd" ? "f*" : "f"}`);
    xobjects.push(`/${name} ${n} 0 R`);
  }
  const patternRefs = [];
  for (let i = 0; i < patterns.length; i++) {
    const n = file.alloc();
    await file.obj(n, `<< /PatternType 2 /Shading ${patterns[i]} >>`);
    patternRefs.push(`/Pa${i} ${n} 0 R`);
  }
  const ext = [...alphas].map(([a, name]) => `/${name} << /Type /ExtGState /ca ${a} /CA ${a} >>`).join(" ");
  await file.obj(resources, `<< /Font << ${fonts} >> /ExtGState << ${ext} >> /XObject << ${xobjects.join(" ")} >> /Pattern << ${patternRefs.join(" ")} >> >>`);
  await file.obj(pages, `<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
  await file.obj(catalog, `<< /Type /Catalog /Pages ${pages} 0 R >>`);
  const utf16 = [...title].flatMap((ch) => {
    const cp = ch.codePointAt(0);
    if (cp <= 0xffff) return [cp];
    const v = cp - 0x10000;
    return [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)];
  });
  await file.obj(info, `<< /Title <FEFF${hexOf(utf16, 4)}> /Producer (TaiJiTree Studio) >>`);

  const xref = file.pos;
  const lines = [`xref\n0 ${file.count + 1}\n0000000000 65535 f \n`];
  for (let n = 1; n <= file.count; n++) lines.push(`${String(file.offsets[n]).padStart(10, "0")} 00000 n \n`);
  await file.str(lines.join(""));
  await file.str(`trailer\n<< /Size ${file.count + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  await file.finish();
  return { bytes: file.pos, pages: plan.pages, missing: [...missing] };
}

export async function fullPdfBlob(ir, opts) {
  const parts = [];
  const result = await writeFullPdf(ir, async (b) => void parts.push(new Blob([b])), opts);
  return { ...result, blob: new Blob(parts, { type: "application/pdf" }) };
}

// Streams into a FileSystemWritableFileStream; on any error the write is aborted so no partial file replaces the target.
export async function writeFullPdfFile(ir, writable, opts) {
  try {
    const result = await writeFullPdf(ir, (b) => writable.write(b), opts);
    await writable.close();
    return result;
  } catch (e) {
    await writable.abort().catch(() => {});
    throw e;
  }
}
