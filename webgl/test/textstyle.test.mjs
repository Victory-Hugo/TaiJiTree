import test from "node:test";
import assert from "node:assert/strict";
import { App } from "../src/app.js";
import { FONT_DEFAULT, FONT_FAMILIES, normalizeFont, textStyle, fontCss, parseFontCss } from "../src/fonts.js";
import { generateR } from "../src/rcode.js";
import { getConfig, applyConfig } from "../src/config.js";
import { makeLayer, defaultLayers, treeLayer } from "../src/layers.js";
import { parseNewick } from "../src/model.js";
import { layoutY, FULL_HEIGHT } from "../src/layout.js";
import { labelPx } from "../src/styles.js";
import { loadFont } from "../src/pdffont.js";
import { textRuns, textWidth, toPDF, toSVG } from "../src/vector.js";
import { TIMES, TIMES_BOLD, COURIER } from "../src/pdfcore14.js";
import { inflateSync } from "node:zlib";

const font = await loadFont();
const NEWICK = "(((a:1,b:1)x:1,(c:1,d:1)y:1)z:1,(e:1,f:1)w:1,g:2);";

test("global text style: normalisation, defaults and layer precedence", () => {
  assert.deepEqual(normalizeFont(), FONT_DEFAULT);
  assert.deepEqual(normalizeFont({ family: "comic", size: -3, color: "red", bold: 1 }), { family: "sans", size: "auto", color: null, bold: true, italic: false });
  assert.equal(normalizeFont({ color: "#aa00bb" }).color, "#AA00BB");
  const global = normalizeFont({ family: "serif", size: 9, bold: true });
  assert.deepEqual(textStyle(global, { fontsize: "auto" }), { family: "serif", bold: true, italic: false, fontsize: 9 });
  assert.deepEqual(textStyle(global, { fontsize: 5, family: "mono", bold: false, italic: true }), { family: "mono", bold: false, italic: true, fontsize: 5 });
  assert.deepEqual(textStyle(global, { family: "unknown" }).family, "serif");
  assert.equal(labelPx(textStyle(global, {}), 40), 9 * (96 / 72));
});

test("CSS font strings use only generic families and read back", () => {
  for (const family of FONT_FAMILIES) {
    for (const bold of [false, true]) {
      for (const italic of [false, true]) {
        const css = fontCss({ family, bold, italic }, 12.5);
        assert.deepEqual(parseFontCss(css), { size: 12.5, family, bold, italic });
        assert.match(css, /(sans-serif|serif|monospace)$/);
      }
    }
  }
  assert.equal(fontCss({ family: "sans" }, 10), "10px sans-serif");
  assert.equal(parseFontCss("bold 7px serif").family, "serif");
});

test("App.textStyle() merges the layer over the global style", () => {
  const app = Object.create(App.prototype);
  app.font = normalizeFont({ family: "mono", size: 6, italic: true });
  const layer = makeLayer("tip_labels", { bold: true });
  const s = app.textStyle(layer.params);
  assert.equal(s.family, "mono");
  assert.equal(s.bold, true);
  assert.equal(s.italic, true);
  assert.equal(s.fontsize, 6);
  const own = app.textStyle(makeLayer("node_labels", { fontsize: 3, family: "serif", italic: false }).params);
  assert.deepEqual([own.family, own.italic, own.fontsize], ["serif", false, 3]);
});

test("automatic text colour follows the global colour, an explicit layer colour does not", () => {
  const app = Object.create(App.prototype);
  app.font = normalizeFont({ color: "#AA0000" });
  app.theme = { fgcolor: "#000000", bgcolor: "#FFFFFF" };
  app.layers = [treeLayer(), makeLayer("tip_labels"), makeLayer("node_labels", { color: "#0000FF", colorRgba: [0, 0, 255, 255] }), makeLayer("tip_points")];
  app.resolveLayerColors();
  assert.equal(app.layers[1].params.color, "#AA0000");
  assert.deepEqual(app.layers[1].params.colorRgba, [170, 0, 0, 255]);
  assert.equal(app.layers[2].params.color, "#0000FF");
  assert.equal(app.layers[3].params.color, "#000000", "points are not text");
  app.font = normalizeFont({});
  app.resolveLayerColors();
  assert.equal(app.layers[1].params.color, "#000000");
});

function fakeApp(tree) {
  const app = {
    tree,
    source: { kind: "newick", name: "t", newick: NEWICK },
    layout: "rectangular",
    openAngle: 15,
    lineWidth: "auto",
    applyLineWidth() {},
    wedgeMode: "max",
    layers: defaultLayers(),
    branchLine: { linetype: "solid", lineend: "round" },
    branchMode: { mode: "tree", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 },
    font: { ...FONT_DEFAULT },
    applyFont(f) {
      this.font = normalizeFont(f);
    },
    figure: null,
    applyBranchLine() {},
    applyBranchMode() {},
    applyTheme() {},
    applyPanel() {},
    collapseHeight: FULL_HEIGHT,
    collapsed: new Uint8Array(tree.N),
    selected: -1,
    view: { cx: 0 },
    cladeColors: [],
    tipColors: [],
    wedgeStyles: new Map(),
    curvature: 0,
    rotations: () => [],
    setRotations() {},
    syncBranchColor() {},
    applyCollapse(mutate) {
      mutate();
    },
  };
  app.lay = layoutY(tree, app.collapsed, app.collapseHeight);
  return app;
}

test("the configuration keeps the global style and layer typefaces through a round trip", () => {
  const tree = parseNewick(NEWICK);
  const app = fakeApp(tree);
  app.font = normalizeFont({ family: "serif", size: 8, color: "#112233", bold: true });
  app.layers = [treeLayer(), makeLayer("tip_labels", { family: "mono", italic: true })];
  const cfg = JSON.parse(JSON.stringify(getConfig(app)));
  assert.deepEqual(cfg.font, { family: "serif", size: 8, color: "#112233", bold: true, italic: false });
  const other = fakeApp(tree);
  applyConfig(other, cfg);
  assert.deepEqual(other.font, app.font);
  assert.equal(other.layers.find((l) => l.type === "tip_labels").params.family, "mono");
  assert.equal(other.layers.find((l) => l.type === "tip_labels").params.bold, null);
  assert.deepEqual(JSON.parse(JSON.stringify(getConfig(other))).font, cfg.font);
});

const baseCfg = (over) => ({
  version: 4,
  source: { kind: "newick", name: null, newick: NEWICK, ladderize: true, right: false },
  layout: "rectangular",
  collapse: { nodes: [], shape: "max", height: { rel: 1 } },
  ...over,
});

test("R code: adjust_font() carries the global style, layer arguments only the overrides", () => {
  const layers = [
    { id: "tree", type: "tree" },
    makeLayer("tip_labels", { family: "mono", bold: false, color: "#AA0000", colorRgba: [170, 0, 0, 255], autoColor: true }),
    makeLayer("node_labels", { fontsize: 4, italic: true, color: "#AA0000", colorRgba: [170, 0, 0, 255], autoColor: true }),
    makeLayer("branch_lengths", { family: "serif" }),
    makeLayer("annotation_text", { nodes: [], scope: "tips", source: "label", bold: true }),
  ];
  const { code } = generateR(baseCfg({ font: { family: "serif", size: 8, color: "#AA0000", bold: false, italic: true }, layers }));
  assert.match(code, /adjust_font\(family = "serif", fontsize = 8, color = "#AA0000", italic = TRUE\) \|>/);
  assert.match(code, /add_tip_labels\(font_family = "mono", bold = FALSE\)/);
  assert.match(code, /add_node_labels\(fontsize = 4, italic = TRUE\)/);
  assert.match(code, /add_branch_lengths\(font_family = "serif"\)/);
  assert.match(code, /add_annotation_text\(label = label, data = filter_rows\(isTip\), bold = TRUE\)/);
  assert.ok(code.indexOf("adjust_font") < code.indexOf("add_tip_labels"));
  assert.doesNotMatch(generateR(baseCfg({ layers })).code, /adjust_font/);
  assert.doesNotMatch(generateR(baseCfg({ font: FONT_DEFAULT, layers: [{ id: "tree", type: "tree" }, makeLayer("tip_labels")] })).code, /adjust_font|font_family|bold|italic/);
});

test("R code: an explicit layer colour is kept when it differs from the global colour", () => {
  const layers = [{ id: "tree", type: "tree" }, makeLayer("tip_labels", { color: "#0000FF", colorRgba: [0, 0, 255, 255], autoColor: false })];
  assert.match(generateR(baseCfg({ font: { ...FONT_DEFAULT, color: "#AA0000" }, layers })).code, /add_tip_labels\(color = "#0000FF"\)/);
});

const text = (over) => ({ t: "text", x: 20, y: 20, angle: 0, size: 10, text: "Hello", anchor: 0, dy: 0, fill: [0, 0, 0, 1], family: "sans", bold: false, italic: false, ...over });
const streamOf = async (ir) => {
  const bytes = (await toPDF(ir)).bytes;
  const raw = Buffer.from(bytes).toString("latin1");
  const m = [...raw.matchAll(/stream\n/g)];
  let content = "";
  for (const s of m) {
    const start = s.index + s[0].length;
    const end = raw.indexOf("\nendstream", start);
    const data = Buffer.from(raw.slice(start, end), "latin1");
    try {
      const out = inflateSync(data).toString("latin1");
      if (out.includes(" Tm ")) content = out;
    } catch {}
  }
  return { raw, content };
};

test("SVG: family, weight and style are written per text, the default stays unchanged", () => {
  const svg = toSVG({ width: 100, height: 50, font, items: [text({}), text({ family: "serif", bold: true }), text({ family: "mono", italic: true })] });
  assert.equal((svg.match(/<text /g) || []).length, 3);
  assert.match(svg, /<text [^>]*font-size="10" text-anchor="start"[^>]*>Hello<\/text>/);
  assert.match(svg, /font-family="'Times New Roman', Times, 'Noto Serif', 'Songti SC', SimSun, serif" font-weight="bold"/);
  assert.match(svg, /font-family="'Courier New', Courier, 'Noto Sans Mono', monospace" font-style="italic"/);
});

test("PDF: serif and mono text use the standard fonts with real bold and italic, sans uses the embedded face", async () => {
  const ir = { width: 200, height: 60, font, items: [text({ family: "serif" }), text({ family: "serif", bold: true, y: 30 }), text({ family: "mono", italic: true, y: 40 }), text({ y: 50 })] };
  const { raw, content } = await streamOf(ir);
  assert.match(raw, /\/BaseFont \/Times-Roman \/Encoding \/WinAnsiEncoding/);
  assert.match(raw, /\/BaseFont \/Times-Bold /);
  assert.match(raw, /\/BaseFont \/Courier-Oblique /);
  assert.doesNotMatch(raw, /\/BaseFont \/Courier-Bold/);
  assert.match(raw, /\/BaseFont \/[A-Z]{6}\+NotoSans-Regular/);
  assert.match(content, /\/FC0 10 Tf <48656C6C6F> Tj/);
  assert.match(content, /\/FC1 10 Tf/);
  assert.match(content, /\/FC6 10 Tf/);
});

test("PDF: bold sans is outlined, italic sans is sheared, widths follow the AFM tables", async () => {
  const { content } = await streamOf({ width: 100, height: 40, font, items: [text({ bold: true, italic: true })] });
  assert.match(content, / 2 Tr BT /);
  assert.match(content, /BT 1 0 0\.2126 -1 /, "the up vector of the glyphs leans to the right");
  const w = (s, f) => textWidth(s, 10, font, f);
  const afm = (table, s) => [...s].reduce((a, c) => a + table[c.charCodeAt(0) - 32], 0);
  assert.equal(w("Hello", { family: "serif", bold: false, italic: false }), (afm(TIMES, "Hello") * 10) / 1000);
  assert.equal(w("Hello", { family: "serif", bold: true, italic: false }), (afm(TIMES_BOLD, "Hello") * 10) / 1000);
  assert.equal(w("Hello", { family: "mono", bold: false, italic: false }), (5 * COURIER[0] * 10) / 1000);
  assert.ok(w("Hello", { family: "serif", bold: true, italic: false }) > w("Hello", { family: "serif", bold: false, italic: false }));
});

test("PDF: characters outside the standard font encoding fall back to the embedded face and are never lost", () => {
  const { runs, missing } = textRuns("é–Жα", font, { family: "serif", bold: false, italic: false });
  assert.deepEqual(missing, []);
  assert.deepEqual(runs.map((r) => r.kind), ["core", "noto"]);
  assert.equal(runs[0].codes.length, 2, "é and the en dash are WinAnsi");
});
