// Text styles. Three families are offered, each a generic family every browser, system and PDF reader provides, so
// no font has to be installed and a missing font can never break the drawing: "sans" (the default), "serif" and
// "mono". The global style (App.font) applies to every text layer, a layer overrides it with its own `family`,
// `bold`, `italic` and `fontsize` (null / "auto" follow the global style).
export const FONT_FAMILIES = ["sans", "serif", "mono"];
export const FONT_DEFAULT = { family: "sans", size: "auto", color: null, bold: false, italic: false };

const CSS_FAMILY = { sans: "sans-serif", serif: "serif", mono: "monospace" };
export const SVG_FAMILY = {
  sans: "'Noto Sans', Helvetica, Arial, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif",
  serif: "'Times New Roman', Times, 'Noto Serif', 'Songti SC', SimSun, serif",
  mono: "'Courier New', Courier, 'Noto Sans Mono', monospace",
};
// Layer types whose text follows the global style.
export const TEXT_LAYER_TYPES = ["tip_labels", "node_labels", "branch_lengths", "annotation_text", "clade_label", "scale_grid", "scale_bar"];

export function normalizeFont(font = {}) {
  const size = font.size === "auto" || font.size == null ? "auto" : Number(font.size);
  return {
    family: FONT_FAMILIES.includes(font.family) ? font.family : FONT_DEFAULT.family,
    size: size === "auto" || (Number.isFinite(size) && size > 0) ? size : "auto",
    color: typeof font.color === "string" && /^#[\da-f]{6}([\da-f]{2})?$/i.test(font.color) ? font.color.toUpperCase() : null,
    bold: !!font.bold,
    italic: !!font.italic,
  };
}

// The style a layer draws with: its own settings over the global ones.
export function textStyle(font, params = {}) {
  return {
    family: FONT_FAMILIES.includes(params.family) ? params.family : font.family,
    bold: params.bold ?? font.bold,
    italic: params.italic ?? font.italic,
    fontsize: params.fontsize == null || params.fontsize === "auto" ? font.size : params.fontsize,
  };
}

export function fontCss(style, px) {
  return `${style.italic ? "italic " : ""}${style.bold ? "bold " : ""}${px}px ${CSS_FAMILY[style.family] ?? CSS_FAMILY.sans}`;
}

// Inverse of fontCss for the vector recorder.
export function parseFontCss(css) {
  const family = /(?:^|\s)(serif|monospace)\s*$/.exec(css)?.[1];
  return {
    size: parseFloat(/([\d.]+)px/.exec(css)?.[1]) || 10,
    family: family === "serif" ? "serif" : family === "monospace" ? "mono" : "sans",
    bold: /\bbold\b/.test(css),
    italic: /\bitalic\b/.test(css),
  };
}

export const faceName = (style) => (style.bold ? (style.italic ? "bold.italic" : "bold") : style.italic ? "italic" : "plain");
