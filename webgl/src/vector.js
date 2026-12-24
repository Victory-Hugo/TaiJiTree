import { pieItems } from "./pie.js";
import { drawLegends } from "./legend.js";
import { GG_PT, pointPx, labelPx, labelLayout } from "./styles.js";
import { drawLayer2d } from "./overlay.js";
import { layersOf } from "./layers.js";
import { hexRgb } from "./theme.js";
import { LINETYPES, linetypeName } from "./linetypes.js";
import { View, figurePx } from "./view.js";
import { BRANCH_RGBA, WEDGE_DEFAULT, wedgeColors } from "./renderer.js";
import { pieceTriangles } from "./wedgefill.js";
import { BRANCH_BIT, ID_MASK } from "./geometry.js";
import { GRADIENT_STEPS, gradientStepKey } from "./colormap.js";
import { subsetTag, toUnicodeCMap } from "./pdffont.js";
import { GB1, SYMBOL } from "./pdfmetrics.js";
import { TIMES, TIMES_BOLD, TIMES_ITALIC, TIMES_BOLD_ITALIC, COURIER } from "./pdfcore14.js";
import { parseFontCss, SVG_FAMILY } from "./fonts.js";

export const CID_WIDTH = 1000;
const BASELINE = 0.35;
const IGNORABLE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufe00-\ufe0f\ufeff]/g;

const SYMBOLS = new Map();
for (let i = 0; i < SYMBOL.length; i += 3) SYMBOLS.set(SYMBOL[i], { code: SYMBOL[i + 1], width: SYMBOL[i + 2] });

function inGb1(cp) {
  let lo = 0;
  let hi = GB1.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < GB1[mid * 2]) hi = mid - 1;
    else if (cp > GB1[mid * 2 + 1]) lo = mid + 1;
    else return true;
  }
  return false;
}

export const cleanText = (s) => s.normalize("NFC").replace(IGNORABLE, "").replace(/[\t\n\r]/g, " ");

// The PDF standard fonts Times (serif) and Courier (mono), referenced by name and never embedded; their widths are in
// pdfcore14.js. Codes 32..255 of WinAnsiEncoding; the Windows-1252 block 0x80..0x9f is listed by Unicode.
const CORE_WIDTHS = { serif: [TIMES, TIMES_BOLD, TIMES_ITALIC, TIMES_BOLD_ITALIC], mono: [COURIER, COURIER, COURIER, COURIER] };
const CORE_BASE = { serif: ["Times-Roman", "Times-Bold", "Times-Italic", "Times-BoldItalic"], mono: ["Courier", "Courier-Bold", "Courier-Oblique", "Courier-BoldOblique"] };
const WIN_ANSI = new Map([[8364, 128], [8218, 130], [402, 131], [8222, 132], [8230, 133], [8224, 134], [8225, 135], [710, 136], [8240, 137], [352, 138], [8249, 139], [338, 140], [381, 142], [8216, 145], [8217, 146], [8220, 147], [8221, 148], [8226, 149], [8211, 150], [8212, 151], [732, 152], [8482, 153], [353, 154], [8250, 155], [339, 156], [382, 158], [376, 159]]);
const coreVariant = (style) => (style.bold ? 1 : 0) + (style.italic ? 2 : 0);
export const coreFont = (style) => ({ name: CORE_BASE[style.family][coreVariant(style)], res: `FC${(style.family === "mono" ? 4 : 0) + coreVariant(style)}` });
const SANS_STYLE = { family: "sans", bold: false, italic: false };

function coreGlyph(cp, style) {
  if (style.family === "sans" || !CORE_WIDTHS[style.family]) return null;
  const code = cp >= 32 && cp <= 126 ? cp : cp >= 160 && cp <= 255 ? cp : WIN_ANSI.get(cp);
  const width = code ? CORE_WIDTHS[style.family][coreVariant(style)][code - 32] : 0;
  return width ? { code, width } : null;
}

// Splits text into runs per PDF font: the standard Times / Courier for serif and mono text ("core", WinAnsi codes), the embedded Noto Sans subset ("noto", glyph ids), the standard Symbol
// font ("sym", built-in codes) and the non-embedded Adobe-GB1 font for CJK ("cid", UCS-2). A code point none of
// them can show is reported in `missing` and drawn as "?".
export function textRuns(text, font, style = SANS_STYLE) {
  const runs = [];
  const missing = [];
  const push = (kind, code, cp, width) => {
    const last = runs[runs.length - 1];
    if (last?.kind === kind) {
      last.codes.push(code);
      last.cps.push(cp);
      last.width += width;
    } else runs.push({ kind, codes: [code], cps: [cp], width });
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    const core = coreGlyph(cp, style);
    const gid = core ? 0 : font.gidOf(cp);
    if (core) push("core", core.code, cp, core.width);
    else if (gid) push("noto", gid, cp, font.advance(gid));
    else if (SYMBOLS.has(cp)) push("sym", SYMBOLS.get(cp).code, cp, SYMBOLS.get(cp).width);
    else if (cp <= 0xffff && inGb1(cp)) push("cid", cp, cp, CID_WIDTH);
    else {
      missing.push(ch);
      push("noto", font.gidOf(0x3f), 0x3f, font.advance(font.gidOf(0x3f)));
    }
  }
  return { runs, missing };
}

export function textWidth(text, size, font, style = SANS_STYLE) {
  let w = 0;
  for (const r of textRuns(text, font, style).runs) w += r.width;
  return (w * size) / 1000;
}

const SKEW = 0.2126;

// The text object of one string for the PDF writers. Serif and mono text uses the real bold and italic variants of the
// standard fonts; the embedded sans font has only a regular face, so bold is drawn with an outline (text render mode 2)
// and italic with a 12 degree shear, as browsers do for a family without those faces. `m` is the text matrix [a b c d]
// (the writers differ in how they flip y), `e` and `f` its already formatted translation.
export function pdfTextObject(runs, style, size, m, e, f, color, used) {
  const sans = style.family === "sans";
  const k = sans && style.italic ? SKEW : 0;
  const [a, b, c, d] = m;
  const pre = sans && style.bold ? `${f4(size * 0.035)} w ${color} RG 2 Tr ` : "";
  const sz = f4(size);
  const shows = runs
    .map((r) => {
      if (r.kind === "core") {
        const face = coreFont(style);
        used.core.set(face.res, face.name);
        return `/${face.res} ${sz} Tf <${hexOf(r.codes, 2)}> Tj`;
      }
      if (r.kind === "noto") {
        r.codes.forEach((g, i) => used.noto.set(g, r.cps[i]));
        return `/F1 ${sz} Tf <${hexOf(r.codes, 4)}> Tj`;
      }
      if (r.kind === "sym") {
        r.codes.forEach((code, i) => used.sym.set(code, r.cps[i]));
        return `/F3 ${sz} Tf <${hexOf(r.codes, 2)}> Tj`;
      }
      used.cid = true;
      return `/F2 ${sz} Tf <${hexOf(r.codes, 4)}> Tj`;
    })
    .join(" ");
  return `${pre}BT ${f4(a)} ${f4(b)} ${f4(c + k * a)} ${f4(d + k * b)} ${e} ${f} Tm ${shows} ET`;
}

export function parseColor(s) {
  if (Array.isArray(s)) return s;
  const str = String(s).trim().toLowerCase();
  let m = /^#([0-9a-f]{3,8})$/.exec(str);
  if (m) {
    let h = m[1];
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    if (h.length === 6 || h.length === 8) {
      const v = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
      return [...v, h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
    }
  }
  m = /^rgba?\(([^)]+)\)$/.exec(str);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length >= 3 && p.every(Number.isFinite)) return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  return null;
}

// Cuts line segments (x0, y0, x1, y1 quadruples) into the dashes of a pattern given in pixels (on, off, ...), each
// segment starting its pattern anew like ggplot2's segments do.
function dashSegments(c, pattern) {
  const out = [];
  for (let i = 0; i + 3 < c.length; i += 4) {
    const [ax, ay, bx, by] = [c[i], c[i + 1], c[i + 2], c[i + 3]];
    const len = Math.hypot(bx - ax, by - ay);
    let at = 0;
    let d = 0;
    while (d < len) {
      const step = Math.min(pattern[at], len - d);
      if (at % 2 === 0 && step > 0) out.push(ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len, ax + ((bx - ax) * (d + step)) / len, ay + ((by - ay) * (d + step)) / len);
      d += step;
      at = (at + 1) % pattern.length;
    }
  }
  return out;
}

const unitColor = (c) => [c[0] * 255, c[1] * 255, c[2] * 255, c[3]];

// Records the Canvas2D calls of the overlay layers as vector text and rectangles.
export class Recorder {
  constructor(items, warnings, face) {
    this.items = items;
    this.warnings = warnings;
    this.face = face;
    this.colors = new Map();
    this.m = [1, 0, 0, 1, 0, 0];
    this.stack = [];
    this.path = [];
    Object.assign(this, { font: "10px sans-serif", textAlign: "start", textBaseline: "alphabetic", fillStyle: "#000000", strokeStyle: "#000000", lineWidth: 1, lineJoin: "miter", lineCap: "butt", dash: [] });
  }
  state() {
    const { m, font, textAlign, textBaseline, fillStyle, strokeStyle, lineWidth, lineJoin, lineCap, dash } = this;
    return { m: [...m], font, textAlign, textBaseline, fillStyle, strokeStyle, lineWidth, lineJoin, lineCap, dash };
  }
  save() {
    this.stack.push(this.state());
  }
  restore() {
    if (this.stack.length) Object.assign(this, this.stack.pop());
  }
  setTransform(a, b, c, d, e, f) {
    this.m = [a, b, c, d, e, f];
  }
  mul(a, b, c, d, e, f) {
    const [A, B, C, D, E, F] = this.m;
    this.m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
  }
  translate(x, y) {
    this.mul(1, 0, 0, 1, x, y);
  }
  rotate(r) {
    this.mul(Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0);
  }
  scale(x, y) {
    this.mul(x, 0, 0, y, 0, 0);
  }
  clearRect() {}
  setLineDash(pattern) {
    this.dash = pattern.length ? pattern : [];
  }
  beginPath() {
    this.path = [];
  }
  moveTo(x, y) {
    this.path.push([this.apply(x, y)]);
  }
  closePath() {
    const sub = this.path.at(-1);
    if (sub?.length > 1) sub.push(sub[0]);
  }
  rect(x, y, w, h) {
    this.path.push([this.apply(x, y), this.apply(x + w, y), this.apply(x + w, y + h), this.apply(x, y + h), this.apply(x, y)]);
  }
  // Rounded rectangle as a polygon: eight segments per corner.
  roundRect(x, y, w, h, r) {
    const k = Math.min(r, w / 2, h / 2);
    const corners = [[x + w - k, y + k, -Math.PI / 2], [x + w - k, y + h - k, 0], [x + k, y + h - k, Math.PI / 2], [x + k, y + k, Math.PI]];
    const pts = [];
    for (const [cx, cy, a0] of corners) {
      for (let i = 0; i <= 8; i++) {
        const a = a0 + (i / 8) * (Math.PI / 2);
        pts.push(this.apply(cx + k * Math.cos(a), cy + k * Math.sin(a)));
      }
    }
    pts.push(pts[0]);
    this.path.push(pts);
  }
  createLinearGradient(x0, y0, x1, y1) {
    const [ax, ay] = this.apply(x0, y0);
    const [bx, by] = this.apply(x1, y1);
    const stops = [];
    return { gradient: { x0: ax, y0: ay, x1: bx, y1: by, stops }, addColorStop: (offset, c) => stops.push([offset, this.color(c)]) };
  }
  fill(rule = "nonzero") {
    const g = this.fillStyle?.gradient;
    const color = g ? g.stops[0]?.[1] : this.color(this.fillStyle);
    if (!color) return;
    const polys = this.path.filter((pts) => pts.length > 2).map((pts) => pts.flat());
    if (polys.length) this.items.push({ t: "fill", polys, color, rule: rule === "evenodd" ? "evenodd" : "nonzero", ...(g ? { gradient: g } : {}) });
  }
  lineTo(x, y) {
    if (this.path.length) this.path.at(-1).push(this.apply(x, y));
    else this.moveTo(x, y);
  }
  // Dashes are cut into separate segments here, so the writers only deal with solid lines.
  stroke() {
    const color = this.color(this.strokeStyle);
    if (!color || !this.path.length) return;
    const k = Math.hypot(this.m[0], this.m[1]);
    const dash = this.dash.map((d) => d * k);
    const period = dash.reduce((a, b) => a + b, 0);
    const c = [];
    for (const pts of this.path) {
      if (!dash.length || !(period > 0)) {
        for (let i = 0; i + 1 < pts.length; i++) c.push(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
        continue;
      }
      let at = 0;
      let on = true;
      let left = dash[0];
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[i + 1];
        const len = Math.hypot(bx - ax, by - ay);
        for (let d = 0; d < len; ) {
          const step = Math.min(left, len - d);
          if (on && step > 0) c.push(ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len, ax + ((bx - ax) * (d + step)) / len, ay + ((by - ay) * (d + step)) / len);
          d += step;
          left -= step;
          if (left <= 1e-9) {
            at = (at + 1) % dash.length;
            on = at % 2 === 0;
            left = dash[at];
          }
        }
      }
    }
    if (c.length) this.items.push({ t: "lines", c, color, width: this.lineWidth * k, cap: this.lineCap });
  }
  apply(x, y) {
    const [a, b, c, d, e, f] = this.m;
    return [a * x + c * y + e, b * x + d * y + f];
  }
  color(s) {
    if (!this.colors.has(s)) {
      const c = parseColor(s);
      if (!c) this.warnings.add(`color ${s}`);
      this.colors.set(s, c);
    }
    return this.colors.get(s);
  }
  size() {
    return parseFontCss(this.font).size;
  }
  measureText(s) {
    const { size, ...style } = parseFontCss(this.font);
    return { width: textWidth(cleanText(String(s)), size, this.face, style) };
  }
  fillRect(x, y, w, h) {
    const color = this.color(this.fillStyle);
    if (!color) return;
    const poly = [this.apply(x, y), this.apply(x + w, y), this.apply(x + w, y + h), this.apply(x, y + h)].flat();
    this.items.push({ t: "fill", polys: [poly], color, rule: "nonzero" });
  }
  fillText(s, x, y) {
    const fill = this.color(this.fillStyle);
    if (fill) this.text(s, x, y, { fill });
  }
  // The white halo behind screen labels would double every label as text; the figure keeps one text object per label.
  strokeText() {}
  text(s, x, y, paint) {
    const [px, py] = this.apply(x, y);
    const k = Math.hypot(this.m[0], this.m[1]);
    const { size: base, family, bold, italic } = parseFontCss(this.font);
    const size = base * k;
    const a = this.textAlign;
    const anchor = a === "right" || a === "end" ? 1 : a === "center" ? 0.5 : 0;
    const dy = this.textBaseline === "middle" ? BASELINE * size : 0;
    const text = cleanText(String(s));
    if (text) this.items.push({ t: "text", x: px, y: py, angle: Math.atan2(this.m[1], this.m[0]), size, text, anchor, dy, family, bold, italic, ...paint });
  }
}

// Collects everything the WebGL canvas and label overlay draw for the current view, in draw order, as
// screen-space primitives (CSS px, y down). Selection highlights are not part of the figure. With `full`
// (see fullTreeView) it draws the export view instead and keeps every primitive.
export function collectVector(app, font, full = null) {
  const { scene, tree } = app;
  const view = full?.view ?? app.view;
  const W = view.w;
  const H = view.h;
  const items = [];
  const warnings = new Set();
  const X = (x) => view.screenX(x);
  const Y = (y) => view.screenY(y);
  const visible = full ? () => true : (x0, y0, x1, y1, pad) => Math.max(x0, x1) >= -pad && Math.min(x0, x1) <= W + pad && Math.max(y0, y1) >= -pad && Math.min(y0, y1) <= H + pad;

  const lines = (verts, color, width) => {
    const c = [];
    for (let i = 0; i + 3 < verts.length; i += 4) {
      const x0 = X(verts[i]);
      const y0 = Y(verts[i + 1]);
      const x1 = X(verts[i + 2]);
      const y1 = Y(verts[i + 3]);
      if (visible(x0, y0, x1, y1, width)) c.push(x0, y0, x1, y1);
    }
    if (c.length) items.push({ t: "lines", c, color, width });
  };
  const triangles = (verts, color) => {
    const polys = [];
    for (let i = 0; i + 5 < verts.length; i += 6) {
      const p = [X(verts[i]), Y(verts[i + 1]), X(verts[i + 2]), Y(verts[i + 3]), X(verts[i + 4]), Y(verts[i + 5])];
      if (visible(Math.min(p[0], p[2], p[4]), Math.min(p[1], p[3], p[5]), Math.max(p[0], p[2], p[4]), Math.max(p[1], p[3], p[5]), 1)) polys.push(p);
    }
    if (polys.length) items.push({ t: "fill", polys, color, rule: "nonzero" });
  };
  const annotations = (op) => {
    for (const d of op.draws ?? app.built.get(op.owner)?.draws ?? []) {
      if (d.lines) lines(d.verts, unitColor(d.color), d.width ?? 1);
      else triangles(d.verts, unitColor(d.color));
    }
  };

  const drawTree = () => {
    const wedges = scene.wedgeVertices(view, 0, app.wedgeMode);
    // Collapsed clades are written per colour: fixed fills by style, the pieces of multi-colour fills by piece colour.
    const byStyle = new Map();
    for (let i = 0; i < wedges.count; i++) {
      const id = wedges.ids[i];
      const st = app.wedgeStyleOf(id);
      const pieces = app.wedgePiecesOf(id);
      const key = `${pieces ? "pieces" : st.fill}|${st.border}|${st.alpha}`;
      if (!byStyle.has(key)) byStyle.set(key, { st, fixed: [], pieces: new Map(), edge: [] });
      const g = byStyle.get(key);
      const tri = wedges.fill.subarray(i * 6, i * 6 + 6);
      if (!app.coveredWedges.has(id)) {
        if (pieces) {
          pieceTriangles(tri, pieces.cum).forEach((t, k) => {
            const c = pieces.colors[k];
            const ck = c.join(",");
            if (!g.pieces.has(ck)) g.pieces.set(ck, { c, verts: [] });
            g.pieces.get(ck).verts.push(...t);
          });
        } else g.fixed.push(...tri);
      }
      g.edge.push(...wedges.edge.subarray(i * 12, i * 12 + 12));
    }
    for (const { st, fixed, pieces, edge } of byStyle.values()) {
      const wedge = wedgeColors({ ...WEDGE_DEFAULT, ...st });
      triangles(fixed, unitColor(wedge.fill));
      for (const { c, verts } of pieces.values()) triangles(verts, [c[0], c[1], c[2], (st.alpha * (c[3] ?? 255)) / 255]);
      lines(edge, unitColor(wedge.edge), 1);
    }
    const style = app.branchLine ?? { linetype: "solid", lineend: "round" };
    const dash = LINETYPES[linetypeName(style.linetype)];
    if (!dash) return;

    const width = app.lineWidth === "auto" ? 1 : app.lineWidth * GG_PT;
    const { seg, ids, swap } = scene.geom;
    const bc = app.effectiveBranchColor();
    const fixed = bc?.static ? [bc.static[0], bc.static[1], bc.static[2], (bc.static[3] ?? 255) / 255] : (app.theme?.fgcolor ? parseColor(app.theme.fgcolor) : unitColor(BRANCH_RGBA));
    const S = seg.length / 4;
    const keys = new Uint32Array(S);
    const shown = new Uint8Array(S);
    const counts = new Map();
    const end = (i, k) => (swap ? seg[i * 4 + 3 - k] : seg[i * 4 + 2 + k]);
    const grad = bc?.gradient;
    // Gradient branches are written in the same 49 segments as on screen with adjacent equal-colour segments merged; steps are [segment start index, colour key].
    // Sub-segments use butt caps, each branch end is extended by half a line width (matching the square caps on screen), and adjacent sub-segments overlap by 0.3 px to avoid antialiasing seams.
    const steps = new Map();
    const stepCounts = new Map();
    for (let i = 0; i < S; i++) {
      const x0 = X(swap ? seg[i * 4 + 1] : seg[i * 4]);
      const y0 = Y(swap ? seg[i * 4] : seg[i * 4 + 1]);
      if (!visible(x0, y0, X(end(i, 0)), Y(end(i, 1)), width)) continue;
      const id = ids[i * 2];
      if (grad && id & BRANCH_BIT && grad.values[(id & ID_MASK) * 2] > -1.5) {
        const runs = [];
        const v = id & ID_MASK;
        const flat = grad.values[v * 2 + 1] < 0 || grad.values[v * 2] === grad.values[v * 2 + 1];
        for (let k = 0; k < (flat ? 1 : GRADIENT_STEPS); k++) {
          const key = gradientStepKey(grad, v, k);
          if (runs[runs.length - 1] !== key) runs.push(k, key);
        }
        steps.set(i, runs);
        for (let r = 1; r < runs.length; r += 2) stepCounts.set(runs[r], (stepCounts.get(runs[r]) ?? 0) + 1);
        continue;
      }
      let key = 0;
      if (bc?.rgba) {
        const v = (id & ID_MASK) * 4;
        key = ((bc.rgba[v] << 24) | (bc.rgba[v + 1] << 16) | (bc.rgba[v + 2] << 8) | bc.rgba[v + 3]) >>> 0;
      }
      keys[i] = key;
      shown[i] = 1;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const groups = new Map();
    for (const [key, m] of counts) groups.set(key, { c: new Float64Array(m * 4), n: 0 });
    const stepGroups = new Map();
    for (const [key, m] of stepCounts) stepGroups.set(key, { c: new Float64Array(m * 4), n: 0 });
    for (let i = 0; i < S; i++) {
      const runs = steps.get(i);
      if (!shown[i] && !runs) continue;
      const ax = X(swap ? seg[i * 4 + 1] : seg[i * 4]);
      const ay = Y(swap ? seg[i * 4] : seg[i * 4 + 1]);
      const bx = X(end(i, 0));
      const by = Y(end(i, 1));
      if (!runs) {
        const g = groups.get(keys[i]);
        g.c[g.n++] = ax;
        g.c[g.n++] = ay;
        g.c[g.n++] = bx;
        g.c[g.n++] = by;
        continue;
      }
      const len = Math.hypot(bx - ax, by - ay);
      const ux = len > 0 ? (bx - ax) / len : 0;
      const uy = len > 0 ? (by - ay) / len : 0;
      for (let r = 0; r < runs.length; r += 2) {
        const last = r + 2 >= runs.length;
        const d0 = (runs[r] / GRADIENT_STEPS) * len - (r === 0 ? width / 2 : 0);
        const d1 = ((last ? GRADIENT_STEPS : runs[r + 2]) / GRADIENT_STEPS) * len + (last ? width / 2 : 0.3);
        const g = stepGroups.get(runs[r + 1]);
        g.c[g.n++] = ax + ux * d0;
        g.c[g.n++] = ay + uy * d0;
        g.c[g.n++] = ax + ux * d1;
        g.c[g.n++] = ay + uy * d1;
      }
    }
    const unpack = (key) => [key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, (key & 255) / 255];
    const pattern = dash.map((d) => d * Math.max(width, 1));
    for (const [key, { c }] of groups) items.push({ t: "lines", c: pattern.length ? dashSegments(c, pattern) : c, color: bc?.rgba ? unpack(key) : fixed, width, cap: style.lineend });
    if (pattern.length && stepGroups.size) warnings.add("branch line type with a gradient");
    for (const [key, { c }] of stepGroups) items.push({ t: "lines", c, color: unpack(key), width, cap: "butt" });
  };

  const spacing = scene.spacing(view);
  // Points of one size form one item; per-point sizes (mapped bubble sizes) are grouped by size.
  const marks = (op) => {
    const g = app.built.get(op.owner)?.group;
    if (!g) return;
    const base = g.fixedPx ? g.px : pointPx(g.style, spacing);
    if (!g.count || !(base > 0)) return;
    const bySize = new Map();
    for (let i = 0; i < g.count; i++) {
      const px = g.scale ? Math.round(base * g.scale[i] * 100) / 100 : base;
      if (!(px > 0)) continue;
      const x = X(g.pos[i * 2]);
      const y = Y(g.pos[i * 2 + 1]);
      if (!visible(x, y, x, y, px)) continue;
      if (!bySize.has(px)) bySize.set(px, { xy: [], colors: [] });
      const it = bySize.get(px);
      it.xy.push(x, y);
      it.colors.push(g.rgba[i * 4], g.rgba[i * 4 + 1], g.rgba[i * 4 + 2], g.rgba[i * 4 + 3] / 255);
    }
    for (const [px, it] of bySize) items.push({ t: "marks", shape: g.shape, px, ...it });
  };
  // Outer annotation cells: each cell (k quads of two triangles) is written as one polygon, grouped by colour.
  const fills = (op) => {
    const f = app.built.get(op.owner)?.fill;
    if (!f) return;
    const byColor = new Map();
    const colorKey = (c) => ((c[0] << 24) | (c[1] << 16) | (c[2] << 8) | c[3]) >>> 0;
    for (const { ring, rgba } of f.polys ?? []) {
      const poly = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < ring.length; i += 2) {
        const x = X(ring[i]);
        const y = Y(ring[i + 1]);
        poly.push(x, y);
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      if (!visible(x0, y0, x1, y1, 1)) continue;
      if (f.ordered) {
        // Overlapping translucent ridges keep their drawing order and blend as on screen: one item per polygon.
        items.push({ t: "fill", polys: [poly], color: [rgba[0], rgba[1], rgba[2], rgba[3] / 255], rule: "nonzero" });
        continue;
      }
      const key = colorKey(rgba);
      if (!byColor.has(key)) byColor.set(key, []);
      byColor.get(key).push(poly);
    }
    let o = 0;
    for (const k of f.cells) {
      const at = (q, corner) => [X(f.pos[(o + q * 6 + corner) * 2]), Y(f.pos[(o + q * 6 + corner) * 2 + 1])];
      const poly = [...at(0, 1)];
      for (let q = 0; q < k; q++) poly.push(...at(q, 2));
      for (let q = k - 1; q >= 0; q--) poly.push(...at(q, 5));
      poly.push(...at(0, 0));
      const c = o * 4;
      o += k * 6;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let i = 0; i < poly.length; i += 2) {
        x0 = Math.min(x0, poly[i]);
        x1 = Math.max(x1, poly[i]);
        y0 = Math.min(y0, poly[i + 1]);
        y1 = Math.max(y1, poly[i + 1]);
      }
      if (!visible(x0, y0, x1, y1, 1)) continue;
      const key = ((f.rgba[c] << 24) | (f.rgba[c + 1] << 16) | (f.rgba[c + 2] << 8) | f.rgba[c + 3]) >>> 0;
      if (!byColor.has(key)) byColor.set(key, []);
      byColor.get(key).push(poly);
    }
    for (const [key, polys] of byColor) items.push({ t: "fill", polys, color: [key >>> 24, (key >>> 16) & 255, (key >>> 8) & 255, (key & 255) / 255], rule: "nonzero" });
  };

  const rec = new Recorder(items, warnings, font);
  for (const op of app.layerPlan()) {
    if (op.r === "2d") drawLayer2d(app, op.layer, rec, 1, view, full);
    else if (op.kind === "tree") drawTree();
    else if (op.kind === "anno") annotations(op);
    else if (op.kind === "fills") fills(op);
    else if (op.kind === "pies") items.push(...pieItems(app.built.get(op.owner)?.pies, view, X, Y, visible));
    else marks(op);
  }
  const frame = full ? null : view.frame();
  const legendOpts = { ...app.legend, family: app.font.family, foreground: app.theme?.fgcolor, background: app.theme?.bgcolor };
  let width = W, height = H;
  let physical = null;
  if (frame) {
    drawLegends(rec, 1, app.legendsShown?.() ?? app.legends, { ...legendOpts, translate: [frame.x, frame.y] }, frame.w, frame.h);
    width = frame.w;
    height = frame.h;
    shiftItems(items, -frame.x, -frame.y);
    physical = figurePx(app.figure);
  } else {
    // Legends keep their own size: a page fit may move them with the tree but never resizes them (`g` marks their items).
    const first = items.length;
    if (full.legends !== false) drawLegends(rec, 1, app.legends, legendOpts, W, H, true, itemBounds(items, font));
    for (let i = first; i < items.length; i++) items[i].g = 1;
  }
  return { width, height, physical, items, warnings: [...warnings], tips: tree.n, font, background: app.theme?.bgcolor === "transparent" ? [0, 0, 0, 0] : hexRgb(app.theme?.bgcolor ?? "#FFFFFF") };
}

export const LABEL_POLICIES = ["auto", "all", "off"];
export const FULL_MAX_PX = 32768;
const FULL_DEPTH_PX = 720;
const FULL_MIN_PX = 480;
const FULL_MARGIN = 20;

export const SHAPES = ["layout", "labels"];
const REF_MIN = [640, 360];

// Export view of the whole tree, independent of the screen view and of its pan and zoom.
// shape "layout" (default) keeps the proportions of the fitted window view: the tree is laid out as `scene.fit`
// does for a stage of the current size and then scaled uniformly, by as much as the tip labels need (one label
// height + 1 px per tip, at least the screen size), so the number of tips never changes the aspect ratio. "all"
// keeps that spacing at any size; "auto" and "off" cap the long side at FULL_MAX_PX, where "auto" thins labels by
// the screen rule. shape "labels" instead fixes the depth axis (or the radial tree's larger side) at FULL_DEPTH_PX
// and lets the tip axis grow with the labels, which makes large trees very tall.
export function fullTreeView(app, policy = "auto", shape = "layout") {
  const { scene, tree, lay } = app;
  const labelLayers = layersOf(app.layers, "tip_labels").filter((l) => l.visible);
  const need = Math.max(labelPx({ fontsize: "auto" }), ...labelLayers.map((l) => labelPx(app.textStyle(l.params)))) + 1;
  const view = new View();
  view.flip = app.view.flip;
  view.flipX = app.view.flipX;
  const capped = policy !== "all";
  const ref = new View();
  ref.resize(Math.max(app.view.w, REF_MIN[0]), Math.max(app.view.h, REF_MIN[1]));
  ref.flip = app.view.flip;
  ref.flipX = app.view.flipX;
  ref.aspect = app.view.aspect;
  if (shape === "layout") {
    scene.fit(ref, app.extraOuter ?? 0);
    // The tree keeps the proportions of the screen view, including a stretch made by zooming one axis more than the other.
    if (!scene.iso) {
      const fitted = new View();
      fitted.resize(app.view.w, app.view.h);
      fitted.aspect = app.view.aspect;
      scene.fit(fitted, app.extraOuter ?? 0);
      const stretch = app.view.sy / app.view.sx / (fitted.sy / fitted.sx);
      if (stretch > 1) ref.sy *= stretch;
      else if (stretch > 0) ref.sx /= stretch;
    }
  }
  let pitch;
  if (scene.iso) {
    const [x0, y0, x1, y1] = scene.geom.box;
    const ext = Math.max(x1 - x0, y1 - y0, 1e-9);
    let s = Math.max(need / scene.geom.spacing, shape === "layout" ? ref.sx : FULL_DEPTH_PX / ext);
    if (capped) s = Math.min(s, FULL_MAX_PX / ext);
    Object.assign(view, { sx: s, sy: s, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: (x1 - x0) * s, h: (y1 - y0) * s });
    pitch = s * scene.geom.spacing;
  } else {
    const rows = Math.max(lay.rows, 1);
    const depth = Math.max(tree.maxX[tree.root], 1e-9);
    let sTip;
    let sDepth;
    if (shape === "layout") {
      const refTip = (scene.swap ? ref.sx : ref.sy) * rows;
      const refDepth = (scene.swap ? ref.sy : ref.sx) * depth;
      const k = Math.max(1, (need * rows) / refTip);
      const kc = capped ? Math.min(k, FULL_MAX_PX / Math.max(refTip, refDepth)) : k;
      sTip = (scene.swap ? ref.sx : ref.sy) * kc;
      sDepth = (scene.swap ? ref.sy : ref.sx) * kc;
    } else {
      sTip = Math.max(need, FULL_MIN_PX / rows);
      if (capped) sTip = Math.min(sTip, FULL_MAX_PX / rows);
      sDepth = FULL_DEPTH_PX / depth;
    }
    if (scene.swap) Object.assign(view, { sx: sTip, cx: rows / 2, w: rows * sTip, sy: sDepth, cy: depth / 2, h: depth * sDepth });
    else Object.assign(view, { sx: sDepth, cx: depth / 2, w: depth * sDepth, sy: sTip, cy: rows / 2, h: rows * sTip });
    pitch = sTip;
  }
  view.w += 2 * FULL_MARGIN;
  view.h += 2 * FULL_MARGIN;
  const shown = [];
  for (let t = 0; t < tree.n; t++) if (!lay.hidden[t]) shown.push(t);
  const labelSets = new Map();
  for (const layer of labelLayers) {
    const style = app.textStyle(layer.params);
    const spec = policy === "off" ? null : policy === "all" ? { size: labelPx(style, pitch), step: 1 } : labelLayout(style, pitch);
    const only = layer.params.nodes ? new Set(layer.params.nodes) : null;
    labelSets.set(layer.id, { spec, tips: spec ? Int32Array.from(shown.filter((t) => t % spec.step === 0 && (!only || only.has(t)))) : new Int32Array(0) });
  }
  const first = labelLayers.length && policy !== "off" ? labelSets.get(labelLayers[0].id) : null;
  const spec = first?.spec ?? null;
  const tips = first?.tips ?? new Int32Array(0);
  return { view, spec, tips, labelSets, shown: Int32Array.from(shown), labels: { policy, shown: labelLayers.length && policy !== "off" ? shown.length : 0, drawn: tips.length, step: spec?.step ?? 0 } };
}

// Axis-aligned box of a text item's rotated ascent-descent rectangle, in the item's coordinates.
export function textBox(it, font) {
  const w = textWidth(it.text, it.size, font, it);
  const cos = Math.cos(it.angle);
  const sin = Math.sin(it.angle);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const u of [-it.anchor * w, (1 - it.anchor) * w]) {
    for (const v of [it.dy - (it.size * font.ascent) / 1000, it.dy - (it.size * font.descent) / 1000]) {
      const x = it.x + u * cos - v * sin;
      const y = it.y + u * sin + v * cos;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return [x0, y0, x1, y1];
}

export function itemBounds(items, font) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const add = (x, y, r = 0) => {
    x0 = Math.min(x0, x - r);
    y0 = Math.min(y0, y - r);
    x1 = Math.max(x1, x + r);
    y1 = Math.max(y1, y + r);
  };
  for (const it of items) {
    if (it.t === "lines") for (let i = 0; i < it.c.length; i += 2) add(it.c[i], it.c[i + 1], it.width / 2);
    else if (it.t === "fill") for (const p of it.polys) for (let i = 0; i < p.length; i += 2) add(p[i], p[i + 1]);
    else if (it.t === "marks") for (let i = 0; i < it.xy.length; i += 2) add(it.xy[i], it.xy[i + 1], it.px / 2);
    else if (it.t === "text") {
      const [bx0, by0, bx1, by1] = textBox(it, font);
      add(bx0, by0);
      add(bx1, by1);
    }
  }
  return x0 <= x1 ? [x0, y0, x1, y1] : [0, 0, 0, 0];
}

export function shiftItems(items, dx, dy) {
  const shift = (a) => {
    for (let i = 0; i < a.length; i += 2) {
      a[i] += dx;
      a[i + 1] += dy;
    }
  };
  for (const it of items) {
    if (it.t === "lines") shift(it.c);
    else if (it.t === "fill") {
      it.polys.forEach(shift);
      if (it.gradient) {
        it.gradient.x0 += dx;
        it.gradient.x1 += dx;
        it.gradient.y0 += dy;
        it.gradient.y1 += dy;
      }
    }
    else if (it.t === "marks") shift(it.xy);
    else if (it.t === "text" || it.t === "image" || it.t === "clip") {
      it.x += dx;
      it.y += dy;
    }
    else if (it.t === "curves") shift(it.c);
  }
}

// Scales every coordinate and size of the items by `k` about the origin.
export function scaleItems(items, k) {
  const scale = (a) => {
    for (let i = 0; i < a.length; i++) a[i] *= k;
  };
  for (const it of items) {
    if (it.t === "lines" || it.t === "curves") {
      scale(it.c);
      it.width *= k;
      if (it.dash) it.dash = it.dash.map((d) => d * k);
    } else if (it.t === "fill") {
      it.polys.forEach(scale);
      if (it.gradient) for (const key of ["x0", "y0", "x1", "y1"]) it.gradient[key] *= k;
    } else if (it.t === "marks") {
      scale(it.xy);
      it.px *= k;
    } else if (it.t === "text") {
      it.x *= k;
      it.y *= k;
      it.size *= k;
      it.dy *= k;
    } else if (it.t === "image" || it.t === "clip") {
      it.x *= k;
      it.y *= k;
      it.w *= k;
      it.h *= k;
    }
  }
}

// Grows a page to `aspect` (width / height) by adding space on one side, so a fixed plotting area keeps its shape.
export function fitAspect(width, height, aspect) {
  if (!aspect) return { width, height };
  return width / height < aspect ? { width: height * aspect, height } : { width, height: width / aspect };
}

// The whole tree as currently configured (layout, collapsed clades, styles, annotations), without screen
// culling or LOD; the page is the bounding box of all primitives plus a margin.
export function collectFullTree(app, font, policy = "auto", shape = "layout", { legends = true } = {}) {
  const full = fullTreeView(app, policy, shape);
  full.legends = legends;
  const ir = collectVector(app, font, full);
  const [x0, y0, x1, y1] = itemBounds(ir.items, font);
  const page = fitAspect(x1 - x0 + 2 * FULL_MARGIN, y1 - y0 + 2 * FULL_MARGIN, app.view.aspect);
  const dx = FULL_MARGIN - x0 + (page.width - (x1 - x0 + 2 * FULL_MARGIN)) / 2;
  const dy = FULL_MARGIN - y0 + (page.height - (y1 - y0 + 2 * FULL_MARGIN)) / 2;
  shiftItems(ir.items, dx, dy);
  // Position of a tip (a collapsed tip stands at its visible ancestor) on the page.
  const anchor = (v) => {
    while (v >= 0 && app.lay.hidden[v]) v = app.tree.parent[v];
    if (v < 0) return null;
    const [x, y] = app.scene.point(v);
    return [full.view.screenX(x) + dx, full.view.screenY(y) + dy];
  };
  return { ...ir, width: page.width, height: page.height, aspect: app.view.aspect ?? null, labels: full.labels, labelSize: full.spec?.size ?? 0, anchor };
}

// Point shapes as filled regions, matching the fragment shader tests in renderer.js (unit square, y up).
export function markPath(shape, px) {
  const h = px / 2;
  const w = Math.min(0.5, 3 / px);
  const P = (pts) => ({ poly: pts.map((v, i) => (i % 2 ? -v * h : v * h)) });
  const circle = (r) => ({ circle: r * h });
  const tri = (s, dy = 0) => P([0, 0.8 * s - dy, -0.9232 * s, -0.8 * s - dy, 0.9232 * s, -0.8 * s - dy]);
  const sq = (s) => P([-s, -s, s, -s, s, s, -s, s]);
  const band = (d, L = 0.75) => [-L + d, -L, L, L - d, L, L, L - d, L, -L, -L + d, -L, -L];
  const mirror = (pts) => {
    const out = [];
    for (let i = pts.length - 2; i >= 0; i -= 2) out.push(-pts[i], pts[i + 1]);
    return out;
  };
  switch (shape) {
    case 16:
      return { parts: [circle(1)], rule: "nonzero" };
    case 1:
      return { parts: [circle(1), circle(1 - w)], rule: "evenodd" };
    case 17:
      return { parts: [tri(1)], rule: "nonzero" };
    case 2:
      return { parts: [tri(1), tri(1 - 1.6 * w, 0.28 * w)], rule: "evenodd" };
    case 15:
      return { parts: [sq(0.8)], rule: "nonzero" };
    case 0:
      return { parts: [sq(0.8), sq(0.8 - w)], rule: "evenodd" };
    case 3: {
      const a = w / 2;
      return { parts: [P([-a, -0.9, a, -0.9, a, 0.9, -a, 0.9]), P([-0.9, -a, 0.9, -a, 0.9, a, -0.9, a])], rule: "nonzero" };
    }
    default: {
      const b = band(0.7 * w);
      return { parts: [P(b), P(mirror(b))], rule: "nonzero" };
    }
  }
}

const K = 0.5523;
export function pathOps(parts, fmt) {
  const out = [];
  for (const p of parts) {
    if (p.poly) {
      const q = p.poly;
      out.push(fmt.move(q[0], q[1]));
      for (let i = 2; i < q.length; i += 2) out.push(fmt.line(q[i], q[i + 1]));
      out.push(fmt.close);
    } else {
      const r = p.circle;
      const k = K * r;
      out.push(fmt.move(r, 0), fmt.curve(r, k, k, r, 0, r), fmt.curve(-k, r, -r, k, -r, 0), fmt.curve(-r, -k, -k, -r, 0, -r), fmt.curve(k, -r, r, -k, r, 0), fmt.close);
    }
  }
  return out.join(" ");
}

export const pdfCap = (cap) => ({ butt: 0, round: 1 })[cap] ?? 2;

export const num = (v) => {
  const r = Math.round(v * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};
export const f4 = (v) => {
  const r = Math.round(v * 10000) / 10000;
  return Object.is(r, -0) ? "0" : String(r);
};
const hex = (c) => `#${c.slice(0, 3).map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
export const alpha = (c) => Math.min(1, Math.max(0, c[3]));
const esc = (s) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

const SVG_PATH = {
  move: (x, y) => `M${num(x)} ${num(y)}`,
  line: (x, y) => `L${num(x)} ${num(y)}`,
  curve: (a, b, c, d, e, f) => `C${[a, b, c, d, e, f].map(num).join(" ")}`,
  close: "Z",
};

function svgPaint(kind, c) {
  const a = alpha(c);
  return ` ${kind}="${hex(c)}"${a < 1 ? ` ${kind}-opacity="${f4(a)}"` : ""}`;
}

const SVG_CHUNK = 1 << 16;

// Writes the SVG as consecutive string chunks of about SVG_CHUNK characters; their concatenation is the file.
// With `consume`, each item is dropped from `ir.items` once written so its memory can be reclaimed.
export function* svgChunks(ir, { consume = false } = {}) {
  const { width: W, height: H } = ir;
  let buf = [];
  let size = 0;
  const put = (str) => {
    buf.push(str);
    size += str.length;
  };
  const take = () => {
    const out = buf.join("");
    buf = [];
    size = 0;
    return out;
  };
  const defs = [`<clipPath id="tt-clip"><rect width="${num(W)}" height="${num(H)}"/></clipPath>`];
  ir.items.forEach((it, k) => {
    if (it.t === "fill" && it.gradient) {
      const g = it.gradient;
      const stops = g.stops.map(([o, c]) => `<stop offset="${f4(o)}" stop-color="${hex(c)}"${alpha(c) < 1 ? ` stop-opacity="${f4(alpha(c))}"` : ""}/>`).join("");
      defs.push(`<linearGradient id="tt-g${k}" gradientUnits="userSpaceOnUse" x1="${num(g.x0)}" y1="${num(g.y0)}" x2="${num(g.x1)}" y2="${num(g.y1)}">${stops}</linearGradient>`);
    }
    if (it.t !== "marks") return;
    const m = markPath(it.shape, it.px);
    defs.push(`<path id="tt-m${k}" fill-rule="${m.rule}" d="${pathOps(m.parts, SVG_PATH)}"/>`);
  });
  put('<?xml version="1.0" encoding="UTF-8"?>\n');
  put(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="${ir.physical?.mm ? `${num(ir.physical.mm[0])}mm` : num(ir.physical?.w ?? W)}" height="${ir.physical?.mm ? `${num(ir.physical.mm[1])}mm` : num(ir.physical?.h ?? H)}" viewBox="0 0 ${num(W)} ${num(H)}">\n`);
  put(`<defs>${defs.join("")}</defs>\n`);
  if (ir.background?.[3] !== 0) put(`<rect width="${num(W)}" height="${num(H)}" fill="${hex(ir.background ?? [255, 255, 255])}"/>\n`);
  put(`<g clip-path="url(#tt-clip)" font-family="${SVG_FAMILY.sans}" xml:space="preserve">\n`);
  let clips = 0;
  for (let k = 0; k < ir.items.length; k++) {
    const it = ir.items[k];
    if (it.t === "clip") {
      put(`<clipPath id="tt-c${clips}"><rect x="${num(it.x)}" y="${num(it.y)}" width="${num(it.w)}" height="${num(it.h)}"/></clipPath>\n<g clip-path="url(#tt-c${clips++})">\n`);
    } else if (it.t === "unclip") {
      put("</g>\n");
    } else if (it.t === "image") {
      put(`<image x="${num(it.x)}" y="${num(it.y)}" width="${num(it.w)}" height="${num(it.h)}" preserveAspectRatio="none" xlink:href="${it.png}"/>\n`);
    } else if (it.t === "curves") {
      put(`<path fill="none"${svgPaint("stroke", it.color)} stroke-width="${num(it.width)}" stroke-linecap="round"${it.dash?.length ? ` stroke-dasharray="${it.dash.map(num).join(" ")}"` : ""} d="`);
      const c = it.c;
      for (let i = 0; i < c.length; i += 8) {
        put(`M${num(c[i])} ${num(c[i + 1])}C${num(c[i + 2])} ${num(c[i + 3])} ${num(c[i + 4])} ${num(c[i + 5])} ${num(c[i + 6])} ${num(c[i + 7])}`);
        if (size >= SVG_CHUNK) yield take();
      }
      put('"/>\n');
    } else if (it.t === "lines") {
      put(`<path fill="none"${svgPaint("stroke", it.color)} stroke-width="${num(it.width)}" stroke-linecap="${it.cap ?? "square"}" d="`);
      const c = it.c;
      for (let i = 0; i < c.length; i += 4) {
        put(`M${num(c[i])} ${num(c[i + 1])}L${num(c[i + 2])} ${num(c[i + 3])}`);
        if (size >= SVG_CHUNK) yield take();
      }
      put('"/>\n');
    } else if (it.t === "fill") {
      put(`<path stroke="none"${it.gradient ? ` fill="url(#tt-g${k})"` : svgPaint("fill", it.color)} fill-rule="${it.rule}" d="${pathOps(it.polys.map((poly) => ({ poly })), SVG_PATH)}"/>\n`);
    } else if (it.t === "marks") {
      const byColor = new Map();
      for (let i = 0; i < it.xy.length / 2; i++) {
        const key = `${it.colors[i * 4]},${it.colors[i * 4 + 1]},${it.colors[i * 4 + 2]},${it.colors[i * 4 + 3]}`;
        if (!byColor.has(key)) byColor.set(key, []);
        byColor.get(key).push(i);
      }
      for (const [key, idx] of byColor) {
        put(`<g${svgPaint("fill", key.split(",").map(Number))}>`);
        for (const i of idx) {
          put(`<use xlink:href="#tt-m${k}" x="${num(it.xy[i * 2])}" y="${num(it.xy[i * 2 + 1])}"/>`);
          if (size >= SVG_CHUNK) yield take();
        }
        put("</g>\n");
      }
    } else if (it.t === "text") {
      const rot = it.angle ? ` rotate(${num((it.angle * 180) / Math.PI)})` : "";
      const anchor = it.anchor === 1 ? "end" : it.anchor === 0.5 ? "middle" : "start";
      const face = `${it.family && it.family !== "sans" ? ` font-family="${SVG_FAMILY[it.family]}"` : ""}${it.bold ? ' font-weight="bold"' : ""}${it.italic ? ' font-style="italic"' : ""}`;
      put(`<text transform="translate(${num(it.x)} ${num(it.y)})${rot}" y="${num(it.dy)}" font-size="${num(it.size)}"${face} text-anchor="${anchor}"${svgPaint("fill", it.fill)}>${esc(it.text)}</text>\n`);
    }
    if (consume) ir.items[k] = null;
    if (size >= SVG_CHUNK) yield take();
  }
  put("</g>\n</svg>\n");
  yield take();
}

export function toSVG(ir) {
  return Array.from(svgChunks(ir)).join("");
}

const SVG_BYTES = 1 << 20;

// UTF-8 encodes the chunks into one reused buffer and yields it each time it is full; the consumer must copy
// the bytes before resuming, so no string or buffer larger than SVG_BYTES is kept.
function* svgBytes(ir, opts) {
  const enc = new TextEncoder();
  const buf = new Uint8Array(SVG_BYTES);
  let n = 0;
  for (let chunk of svgChunks(ir, opts)) {
    for (;;) {
      const { read, written } = enc.encodeInto(chunk, buf.subarray(n));
      n += written;
      if (read === chunk.length) break;
      yield buf.subarray(0, n);
      n = 0;
      chunk = chunk.slice(read);
    }
  }
  if (n) yield buf.subarray(0, n);
}

// The SVG text never exists as one string; the Blob data (the whole file) is still held by the browser until
// the download finishes.
export function svgBlob(ir, opts) {
  const parts = [];
  for (const bytes of svgBytes(ir, opts)) parts.push(new Blob([bytes]));
  return new Blob(parts, { type: "image/svg+xml" });
}

// Streams the SVG into a FileSystemWritableFileStream; on any error the write is aborted so no partial file
// replaces the target.
export async function writeSvgFile(ir, writable, opts) {
  try {
    for (const bytes of svgBytes(ir, opts)) await writable.write(bytes);
    await writable.close();
  } catch (e) {
    await writable.abort().catch(() => {});
    throw e;
  }
}

export const PDF_PATH = {
  move: (x, y) => `${num(x)} ${num(y)} m`,
  line: (x, y) => `${num(x)} ${num(y)} l`,
  curve: (a, b, c, d, e, f) => `${[a, b, c, d, e, f].map(num).join(" ")} c`,
  close: "h",
};
export const PX_PT = 0.75;

// Axial shading dictionary of a linear gradient (stops are [offset, [r, g, b, a]], alpha is applied by the caller).
// `map` converts the gradient's end points to the coordinates of the content that uses it.
export function pdfShading(g, map = (x, y) => [x, y]) {
  const [x0, y0] = map(g.x0, g.y0);
  const [x1, y1] = map(g.x1, g.y1);
  const rgb = (c) => `${c3(c[0])} ${c3(c[1])} ${c3(c[2])}`;
  const piece = (a, b) => `<< /FunctionType 2 /Domain [0 1] /C0 [${rgb(a[1])}] /C1 [${rgb(b[1])}] /N 1 >>`;
  const stops = g.stops;
  const fn =
    stops.length === 2
      ? piece(stops[0], stops[1])
      : `<< /FunctionType 3 /Domain [0 1] /Functions [${stops.slice(1).map((s, i) => piece(stops[i], s)).join(" ")}] /Bounds [${stops.slice(1, -1).map((s) => f4(s[0])).join(" ")}] /Encode [${stops.slice(1).map(() => "0 1").join(" ")}] >>`;
  return `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${num(x0)} ${num(y0)} ${num(x1)} ${num(y1)}] /Function ${fn} /Extend [true true] >>`;
}
export const c3 = (v) => String(Math.round((v / 255) * 1000) / 1000);
export const hexOf = (codes, digits) => codes.map((c) => c.toString(16).padStart(digits, "0")).join("").toUpperCase();

async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Minimal PDF 1.4 writer: one page, vector paths and Form XObjects for point marks. Text uses a subset of Noto
// Sans embedded as CIDFontType2 (F1), the Adobe-GB1 CJK font STSong-Light, not embedded (F2), and the standard
// Symbol font (F3); each carries a ToUnicode map except F2, whose CMap already maps UCS-2 to Unicode.
export async function toPDF(ir, { title = "TaiJiTree Studio" } = {}) {
  const { width: W, height: H, font } = ir;
  const usedNoto = new Map();
  const usedSym = new Map();
  const used = { noto: usedNoto, sym: usedSym, core: new Map(), cid: false };
  const missing = new Set();
  const alphas = new Map();
  const gs = (a) => {
    const key = f4(a);
    if (!alphas.has(key)) alphas.set(key, `GA${alphas.size}`);
    return `/${alphas.get(key)} gs`;
  };
  const rg = (c) => `${c3(c[0])} ${c3(c[1])} ${c3(c[2])}`;
  const forms = [];
  const images = [];
  const shadings = [];
  const pageW = (ir.physical?.w ?? W) * PX_PT, pageH = (ir.physical?.h ?? H) * PX_PT;
  const ops = [`${(pageW / W).toFixed(7)} 0 0 ${(-pageH / H).toFixed(7)} 0 ${f4(pageH)} cm`, ...(ir.background?.[3] === 0 ? [] : [`${(ir.background ?? [255, 255, 255]).slice(0, 3).map(c3).join(" ")} rg 0 0 ${num(W)} ${num(H)} re f`]), `0 0 ${num(W)} ${num(H)} re W n`, "1 j"];

  for (const it of ir.items) {
    if (it.t === "clip") {
      ops.push(`q ${num(it.x)} ${num(it.y)} ${num(it.w)} ${num(it.h)} re W n`);
    } else if (it.t === "unclip") {
      ops.push("Q");
    } else if (it.t === "image") {
      images.push(it);
      ops.push(`q ${num(it.w)} 0 0 ${num(-it.h)} ${num(it.x)} ${num(it.y + it.h)} cm /Im${images.length - 1} Do Q`);
    } else if (it.t === "curves") {
      const body = [`q ${rg(it.color)} RG ${gs(alpha(it.color))} ${num(it.width)} w 1 J${it.dash?.length ? ` [${it.dash.map(num).join(" ")}] 0 d` : ""}`];
      const c = it.c;
      for (let i = 0; i < c.length; i += 8) body.push(`${num(c[i])} ${num(c[i + 1])} m ${num(c[i + 2])} ${num(c[i + 3])} ${num(c[i + 4])} ${num(c[i + 5])} ${num(c[i + 6])} ${num(c[i + 7])} c`);
      body.push("S Q");
      ops.push(body.join("\n"));
    } else if (it.t === "lines") {
      const body = [`q ${rg(it.color)} RG ${gs(alpha(it.color))} ${num(it.width)} w ${pdfCap(it.cap)} J`];
      for (let i = 0; i < it.c.length; i += 4) body.push(`${num(it.c[i])} ${num(it.c[i + 1])} m ${num(it.c[i + 2])} ${num(it.c[i + 3])} l`);
      body.push("S Q");
      ops.push(body.join("\n"));
    } else if (it.t === "fill" && it.gradient) {
      const name = `Sh${shadings.length}`;
      shadings.push({ name, dict: pdfShading(it.gradient) });
      ops.push(`q ${gs(alpha(it.color))}\n${pathOps(it.polys.map((poly) => ({ poly })), PDF_PATH)}\nW n /${name} sh Q`);
    } else if (it.t === "fill") {
      ops.push(`q ${rg(it.color)} rg ${gs(alpha(it.color))}\n${pathOps(it.polys.map((poly) => ({ poly })), PDF_PATH)}\n${it.rule === "evenodd" ? "f*" : "f"} Q`);
    } else if (it.t === "marks") {
      const m = markPath(it.shape, it.px);
      const name = `Mk${forms.length}`;
      const r = num(it.px / 2 + 1);
      forms.push({ name, bbox: `[-${r} -${r} ${r} ${r}]`, content: `${pathOps(m.parts, PDF_PATH)} ${m.rule === "evenodd" ? "f*" : "f"}` });
      const body = [];
      for (let i = 0; i < it.xy.length / 2; i++) {
        const c = it.colors.slice(i * 4, i * 4 + 4);
        body.push(`q ${rg(c)} rg ${gs(alpha(c))} 1 0 0 1 ${num(it.xy[i * 2])} ${num(it.xy[i * 2 + 1])} cm /${name} Do Q`);
      }
      ops.push(body.join("\n"));
    } else if (it.t === "text") {
      const { runs, missing: miss } = textRuns(it.text, font, it);
      miss.forEach((ch) => missing.add(ch));
      const w = (runs.reduce((a, r) => a + r.width, 0) * it.size) / 1000;
      const cos = Math.cos(it.angle);
      const sin = Math.sin(it.angle);
      const dx = -it.anchor * w;
      const e = it.x + dx * cos - it.dy * sin;
      const f = it.y + dx * sin + it.dy * cos;
      ops.push(`q ${rg(it.fill)} rg ${gs(alpha(it.fill))} ${pdfTextObject(runs, it, it.size, [cos, sin, sin, -cos], num(e), num(f), rg(it.fill), used)} Q`);
    }
  }

  const enc = new TextEncoder();
  const objects = [];
  const obj = (body) => objects.push(body);
  const stream = async (dict, content) => {
    const raw = typeof content === "string" ? enc.encode(content) : content;
    const z = await deflate(raw);
    const data = z ?? raw;
    return { dict: `<< ${dict} /Length ${data.length}${z ? " /Filter /FlateDecode" : ""} >>`, data };
  };
  const catalog = obj("<< /Type /Catalog /Pages 2 0 R >>");
  obj("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  const page = obj(null);
  const contents = obj(await stream("", ops.join("\n")));
  let fonts = "";
  if (usedNoto.size) {
    const gids = [...usedNoto.keys()].sort((a, b) => a - b);
    const ttf = font.subset(gids);
    const name = `${subsetTag(gids)}+NotoSans-Regular`;
    const file = obj(await stream(`/Length1 ${ttf.length}`, ttf));
    const [x0, y0, x1, y1] = font.bbox.map(Math.round);
    const desc = obj(`<< /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [${x0} ${y0} ${x1} ${y1}] /ItalicAngle 0 /Ascent ${Math.round(font.ascent)} /Descent ${Math.round(font.descent)} /CapHeight ${Math.round(font.capHeight)} /StemV 80 /FontFile2 ${file} 0 R >>`);
    const widths = gids.map((g) => `${g} [${f4(font.advance(g))}]`).join(" ");
    const cid = obj(`<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${widths}] >>`);
    const unicode = obj(await stream("", toUnicodeCMap([...usedNoto].sort((a, b) => a[0] - b[0]), 2)));
    fonts += ` /F1 ${obj(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${unicode} 0 R >>`)} 0 R`;
  }
  if (usedSym.size) {
    const unicode = obj(await stream("", toUnicodeCMap([...usedSym].sort((a, b) => a[0] - b[0]), 1)));
    fonts += ` /F3 ${obj(`<< /Type /Font /Subtype /Type1 /BaseFont /Symbol /ToUnicode ${unicode} 0 R >>`)} 0 R`;
  }
  for (const [res, name] of used.core) fonts += ` /${res} ${obj(`<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`)} 0 R`;
  if (used.cid) {
    const desc = obj("<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>");
    const cid = obj(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> /FontDescriptor ${desc} 0 R /DW ${CID_WIDTH} >>`);
    const t0 = obj(`<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light-UniGB-UCS2-H /Encoding /UniGB-UCS2-H /DescendantFonts [${cid} 0 R] >>`);
    fonts += ` /F2 ${t0} 0 R`;
  }
  const xobjects = [];
  for (const [k, im] of images.entries()) {
    // Transparent pixels (NoData of a raster) go in a soft mask.
    const mask = im.alpha ? ` /SMask ${obj(await stream(`/Type /XObject /Subtype /Image /Width ${im.pw} /Height ${im.ph} /ColorSpace /DeviceGray /BitsPerComponent 8`, im.alpha))} 0 R` : "";
    xobjects.push(`/Im${k} ${obj(await stream(`/Type /XObject /Subtype /Image /Width ${im.pw} /Height ${im.ph} /ColorSpace /DeviceRGB /BitsPerComponent 8${mask}`, im.rgb))} 0 R`);
  }
  for (const fm of forms) xobjects.push(`/${fm.name} ${obj(await stream(`/Type /XObject /Subtype /Form /BBox ${fm.bbox}`, fm.content))} 0 R`);
  const ext = [...alphas].map(([a, name]) => `/${name} << /Type /ExtGState /ca ${a} /CA ${a} >>`).join(" ");
  const shading = shadings.map((sh) => `/${sh.name} ${sh.dict}`).join(" ");
  objects[page - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f4(pageW)} ${f4(pageH)}] /Contents ${contents} 0 R /Resources << /Font << ${fonts} >> /ExtGState << ${ext} >> /XObject << ${xobjects.join(" ")} >> /Shading << ${shading} >> >> >>`;
  const utf16 = [...title].flatMap((ch) => {
    const cp = ch.codePointAt(0);
    if (cp <= 0xffff) return [cp];
    const v = cp - 0x10000;
    return [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)];
  });
  const info = obj(`<< /Title <FEFF${hexOf(utf16, 4)}> /Producer (TaiJiTree Studio) >>`);

  const chunks = [Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a)];
  let pos = chunks[0].length;
  const add = (x) => {
    const b = typeof x === "string" ? enc.encode(x) : x;
    chunks.push(b);
    pos += b.length;
  };
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(pos);
    add(`${i + 1} 0 obj\n`);
    if (typeof body === "string") add(body);
    else {
      add(`${body.dict}\nstream\n`);
      add(body.data);
      add("\nendstream");
    }
    add("\nendobj\n");
  });
  const xref = pos;
  add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const bytes = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) {
    bytes.set(c, o);
    o += c.length;
  }
  return { bytes, missing: [...missing] };
}
