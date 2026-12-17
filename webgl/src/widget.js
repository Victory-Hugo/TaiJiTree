import { App } from "./app.js";
import { onLang } from "./i18n.js";
import { getConfig } from "./config.js";
import { generateR, renderCode } from "./rcode.js";
import { initWidgetApp } from "./rplot.js";
export { decodePayload, decodeExtraData, decodeLayers, decodeStyles, branchColor } from "./rplot.js";
import { startGui } from "./gui.js";

const CODE_STYLE =
  "position:absolute;left:0;right:0;bottom:0;margin:0;padding:8px 12px;max-height:40%;overflow:auto;background:rgba(251,252,254,.97);border-top:1px solid rgba(60,70,95,.14);font:12px/1.55 ui-monospace,Menlo,Consolas,monospace;white-space:pre;user-select:text";
const CODE_COLORS =
  ".tt-code .tok-c{color:#6a737d;font-style:italic}.tt-code .tok-s{color:#0a7a3d}.tt-code .tok-k{color:#a626a4}.tt-code .tok-n{color:#b45309}.tt-code .tok-f{color:#0a6cff}.tt-code .tok-o{color:#c2410c}";

const PANEL_STYLE =
  "position:absolute;left:0;bottom:0;margin:6px;padding:6px 10px;background:rgba(255,255,255,.82);border:1px solid rgba(60,70,95,.14);border-radius:10px;box-shadow:0 1px 2px rgba(20,30,60,.06),0 4px 14px rgba(20,30,60,.07);font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;pointer-events:none;white-space:pre;max-width:90%;overflow:hidden";

export function mountGui(el, payload, { onSelect, onConfig, ...opts } = {}) {
  el.style.position = "relative";
  el.style.overflow = "hidden";
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;inset:0;";
  el.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${__GUI_CSS__}</style><div class="tt-body">${__GUI_HTML__}</div>`;
  let queued = false;
  // The page R opens on the user's own computer: Studio's "local" mode.
  const gui = startGui(root, {
    body: root.querySelector(".tt-body"),
    dropTarget: host,
    mode: "local",
    onSelect,
    onChange(a) {
      if (!onConfig || queued) return;
      queued = true;
      Promise.resolve().then(() => {
        queued = false;
        onConfig(getConfig(a));
      });
    },
  });
  if (payload) initWidgetApp(gui.app, payload, opts);
  return {
    app: gui.app,
    gui,
    resize: () => gui.app.resize(),
    destroy() {
      gui.destroy();
      el.replaceChildren();
    },
  };
}

// A figure of panels sent by R opens in the full interface.
export function mountFigure(el, doc, opts = {}) {
  const view = mountGui(el, null, opts);
  view.ready = view.gui.openDoc(doc);
  return view;
}

export function mount(el, payload, { panel = true, onSelect, onConfig, code = false, layout, collapseNodes = [], clades = [], collapseShape = "max", collapseIsosceles = false, ladderize = false, right = false, localStyles = null, openAngle = 15, lineWidth = "auto", treeExpr = null, colorExpr = null, dataExpr = null, branchLine = null, theme = null, font = null, orientation = null, figurePanel = null, layers = null, annotations = [], styles = null, meta = null, branchSpec = null, legend = null, extraData = null, branchLength = null, collapseStyle = null } = {}) {
  el.style.position = "relative";
  el.style.overflow = "hidden";
  const layer = (tag, css) => {
    const node = document.createElement(tag);
    node.style.cssText = css;
    el.appendChild(node);
    return node;
  };
  const fill = "position:absolute;left:0;top:0;width:100%;height:100%;";
  const canvas = layer("canvas", fill);
  const overlay = layer("canvas", fill + "pointer-events:none;");
  const info = layer("pre", PANEL_STYLE + (panel ? "" : "display:none;"));

  let codeEl = null;
  if (code) {
    layer("style", "").textContent = CODE_COLORS;
    codeEl = layer("pre", CODE_STYLE);
    codeEl.className = "tt-code";
  }
  let queued = false;
  const onChange = (a, { ui = false } = {}) => {
    if (ui || queued) return;
    queued = true;
    Promise.resolve().then(() => {
      queued = false;
      const cfg = getConfig(a);
      if (codeEl) renderCode(codeEl, generateR(cfg).code);
      if (onConfig) onConfig(cfg);
    });
  };
  const app = new App({ canvas, overlay, panel: info, onSelect, onChange });
  initWidgetApp(app, payload, { layout, collapseNodes, clades, collapseShape, collapseIsosceles, ladderize, right, localStyles, openAngle, lineWidth, treeExpr, colorExpr, dataExpr, branchLine, theme, font, orientation, figurePanel, layers, annotations, styles, meta, branchSpec, legend, extraData, branchLength, collapseStyle });
  onChange(app);
  const offLang = onLang(() => app.updatePanel());
  const observer = new ResizeObserver(() => app.resize());
  observer.observe(el);

  return {
    app,
    resize: () => app.resize(),
    destroy() {
      offLang();
      observer.disconnect();
      el.replaceChildren();
    },
  };
}

window.TaijitreeWebGL = { mount, mountGui, mountFigure };
