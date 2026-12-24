import { FIGURE_DEFAULT, LINK_DEFAULT, LINK_HIGHLIGHT, MAX_PANELS, clampSplit, mergeLegends, normalizeFigure, inRect, keyIndex, linkColors, linkCubic, matchLinks, normalizeLinkStyle, panelRects, readRelations, reserveLegend, tipKeys } from "./figure.js";
import { keyString } from "./table.js";
import { colorValue, setColorValue } from "./colorpicker.js";
import { GG_PT } from "./styles.js";
import { LINETYPES } from "./linetypes.js";
import { Recorder, collectFullTree, collectVector, itemBounds, parseColor, scaleItems, shiftItems } from "./vector.js";
import { drawLegends, layoutLegends } from "./legend.js";
import { fontCss } from "./fonts.js";
import { CANVAS_DEFAULT, clampZoom, contentBox, dragBox, fitToPage, fitZoom, initialLayout, mmToPx, normalizeCanvas, outsidePage, pxToMm, snapBox, templateLayout } from "./canvas.js";

// Largest PNG the browsers draw reliably (side and area of a 2D canvas).
const MAX_PNG_SIDE = 32767;
const MAX_PNG_AREA = 268435456;
// Pixels of the screen handles and of the snapping distance, whatever the viewport scale.
const HANDLE = 8;
const SNAP_PX = 6;
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

const GAP = 6;
const SPLIT_STEP = 0.02;
const REPORT_NAMES = 5;
// An anchor within this many pixels outside its panel still counts as shown (marks at the very edge).
const EDGE = 1;

// Resizes a panel's engine to its canvas. A fixed-shape plotting area keeps what it shows; otherwise the tree keeps its
// place from the top left. Sizes are layout sizes, which a viewport scale of the canvas does not change.
export function resizeKeeping(app) {
  const r = { width: app.canvas.clientWidth, height: app.canvas.clientHeight };
  const v = app.view;
  const before = v.region();
  if (app.tree && !v.aspect && v.w && r.width !== v.w) v.cx += (r.width - v.w) / (2 * v.sx);
  if (app.tree && !v.aspect && v.h && r.height !== v.h) v.cy += ((v.flip ? -1 : 1) * (r.height - v.h)) / (2 * v.sy);
  app.resize();
  if (app.tree && v.aspect) {
    const after = v.region();
    v.sx *= after.w / before.w;
    v.sy *= after.h / before.h;
  }
}

// Screen position (canvas pixels) of a tip; a tip inside a collapsed clade is shown by the clade.
function tipAnchor(app, v) {
  const { lay, tree } = app;
  while (v >= 0 && lay.hidden[v]) v = tree.parent[v];
  if (v < 0) return null;
  const [x, y] = app.scene.point(v);
  return [app.view.screenX(x), app.view.screenY(y)];
}

const inSubtree = (tree, s, u) => s >= 0 && u >= tree.tipLo[s] && u < tree.tipLo[s] + tree.tipCount[s];

// What links need from a panel, by panel type: whether it has data, its object identifiers, the canvas position of an
// object and whether an object is selected.
export const hasData = (p) => (p.type === "map" ? p.app.hasData() : !!p.app.tree);
const keysOf = (p) => (p.type === "map" ? p.app.keys() : tipKeys(p.app.tree));
const dataOf = (p) => (p.type === "map" ? p.app.sites : p.app.tree);
const anchorOf = (p, i) => (p.type === "map" ? p.app.anchor(i) : tipAnchor(p.app, i));
const isHot = (p, i) => (p.type === "map" ? p.app.selected === i : inSubtree(p.app.tree, p.app.selected, i));
// Above this many links, "auto" display draws only the links of the selected objects.
export const LINK_AUTO_LIMIT = 5000;

// Cubic control points (figure coordinates) of the links shown in the current views, highlighted ones last.
export function collectLinks(panels, rects, link, arrange, all = false, anchors = null) {
  const out = { cubics: [], ks: [], hot: [], total: 0 };
  const m = link?.match;
  if (!m || panels.length < 2) return out;
  const [A, B] = panels;
  if (!hasData(A) || !hasData(B) || (A.type === "tree" && !A.app.scene) || (B.type === "tree" && !B.app.scene)) return out;
  const st = link.style;
  const [ra, rb] = rects;
  const near = (r, p) => p && inRect({ x: r.x - EDGE, y: r.y - EDGE, w: r.w + 2 * EDGE, h: r.h + 2 * EDGE }, p[0] + r.x, p[1] + r.y);
  const cold = [];
  const hot = [];
  out.total = m.from.length;
  const keep = link.keep;
  out.limited = !all && st.mode !== "all" && (keep ? keep.count : m.from.length) > LINK_AUTO_LIMIT;
  for (let k = 0; k < m.from.length; k++) {
    if (keep && !keep.has[k]) continue;
    const h = isHot(A, m.from[k]) || isHot(B, m.to[k]);
    if (out.limited && !h) continue;
    const a = anchors ? anchors[0](m.from[k]) : anchorOf(A, m.from[k]);
    const b = anchors ? anchors[1](m.to[k]) : anchorOf(B, m.to[k]);
    if (!near(ra, a) || !near(rb, b)) continue;
    const c = linkCubic(a[0] + ra.x, a[1] + ra.y, b[0] + rb.x, b[1] + rb.y, arrange, st.shape, st.curvature);
    (h ? hot : cold).push([c, k]);
  }
  const both = cold.concat(hot);
  out.cubics = both.map((x) => x[0]);
  out.ks = both.map((x) => x[1]);
  out.hot = cold.length;
  return out;
}

export function setupFigure({ $, t, stage, primary, createApp, createMap, activate, resolve, datasets, openData, showError, onChange, mapping }) {
  const panels = [{ id: "tree1", type: "tree", app: primary, canvas: $("gl"), overlay: $("labels") }];
  const figure = normalizeFigure(FIGURE_DEFAULT);
  // The canvas (physical page, millimetres) and the viewport that shows it on screen (scale and offset in CSS pixels).
  let cv = normalizeCanvas(CANVAS_DEFAULT);
  const vp = { zoom: 1, x: 0, y: 0 };
  let editMode = "layout";
  let guides = [];
  const page = document.createElement("div");
  page.className = "fig-page";
  let legendSig = "";
  let legendBox = null;
  const linkCanvas = $("figLinks");
  const chrome = $("figChrome");
  let active = 0;
  let rects = [];
  let link = null;
  let queued = false;
  let shown = { count: 0, total: 0 };

  const nextId = (type) => {
    for (let i = 1; ; i++) if (!panels.some((p) => p.id === `${type}${i}`)) return `${type}${i}`;
  };

  // Adding or removing a panel and changing the arrangement fit every tree to its new area; dragging the divider keeps
  // the views.
  function relayout() {
    layout();
    for (const p of panels) if (p.type === "map" || p.app.tree) p.app.fit();
    drawLinks();
  }

  // ---- figure legend area ----
  // With a legend area the panels draw no legends; the figure draws theirs (merged when asked) on the right or at the
  // bottom, and the panels share the rest of the figure.
  const gathered = () => panels.length > 1 && figure.legend !== "panels";
  function figureLegends() {
    const list = [];
    for (const p of panels) {
      if (!hasData(p)) continue;
      for (const lg of p.type === "map" ? p.app.legends() : p.app.legends) if (!lg.hidden) list.push({ ...lg, panel: p.id });
    }
    return figure.mergeLegends ? mergeLegends(list) : list;
  }
  const legendOpts = () => {
    const st = figure.legendStyle ?? {};
    return { position: figure.legend, textSize: st.textSize, spacing: st.spacing, titleStyle: st.titleSize ? { fontsize: st.titleSize } : null, family: "sans", foreground: "#1c2433", background: "rgba(255,255,255,0)" };
  };
  const sigOf = (list) => JSON.stringify([figure.legend, figure.mergeLegends, figure.legendStyle, list.map((l) => [l.title, l.kind, l.items?.map((i) => [i.label, i.px ?? 0]), l.lo, l.hi])]);
  function legendLayout(list, W, H) {
    const ctx = linkCanvas.getContext("2d");
    return layoutLegends(list, legendOpts(), W, H, (text, px, f) => {
      ctx.font = fontCss({ family: "sans", bold: f?.bold, italic: f?.italic }, px);
      return ctx.measureText(text).width;
    });
  }

  function layout() {
    const W = stage.clientWidth;
    const H = stage.clientHeight;
    const n = panels.length;
    let PW = W;
    let PH = H;
    legendBox = null;
    if (cv.enabled) return layoutCanvas();
    const outside = gathered();
    for (const p of panels) {
      if (p.type === "map") p.app.external = outside;
      else p.app.legendExternal = outside;
    }
    if (outside) {
      const list = figureLegends();
      legendSig = sigOf(list);
      legendBox = legendLayout(list, W, H)?.box ?? null;
      if (legendBox && figure.legend === "right") PW = Math.max(1, W - legendBox.w - GAP);
      if (legendBox && figure.legend === "bottom") PH = Math.max(1, H - legendBox.h - GAP);
    }
    rects = panelRects(PW, PH, figure, n, n > 1 ? GAP : 0);
    panels.forEach((p, i) => {
      const r = rects[i];
      const css = n > 1 ? { inset: "auto", left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` } : { inset: "", left: "", top: "", width: "", height: "" };
      for (const c of [p.canvas, p.overlay]) Object.assign(c.style, css);
      if (p.type === "map") p.app.resize();
      else {
        resizeKeeping(p.app);
        p.app.requestRender();
      }
    });
    const dpr = window.devicePixelRatio || 1;
    linkCanvas.width = Math.max(1, Math.round(W * dpr));
    linkCanvas.height = Math.max(1, Math.round(H * dpr));
    renderChrome();
    drawLinks();
  }

  // ---- canvas ----
  // On the canvas the panels sit in a page element of the page's size in CSS pixels at 100%; the viewport only scales and
  // moves that element, so panel sizes, text and line widths are those of the page whatever the scale.
  const pagePx = () => ({ W: mmToPx(cv.width), H: mmToPx(cv.height) });
  const boxOf = (p) => cv.layout[p.id] ?? contentBox(cv);
  const rectPx = (b) => ({ x: mmToPx(b.x), y: mmToPx(b.y), w: Math.max(1, mmToPx(b.w)), h: Math.max(1, mmToPx(b.h)) });
  // Backing pixels per CSS pixel follow the viewport scale (up to 3), so a zoomed page stays sharp.
  const displayScale = () => (cv.enabled ? Math.min(3, Math.max(1, vp.zoom)) : 1);

  function mount() {
    const parts = [...panels.flatMap((p) => [p.canvas, p.overlay]), linkCanvas];
    if (cv.enabled) {
      if (page.parentNode !== stage) stage.insertBefore(page, stage.firstChild);
      for (const el of parts) page.append(el);
    } else if (page.parentNode) {
      for (const el of parts) stage.insertBefore(el, page);
      page.remove();
    }
    stage.classList.toggle("canvas-mode", cv.enabled);
  }

  function layoutCanvas() {
    const { W, H } = pagePx();
    const outside = gathered();
    for (const p of panels) {
      if (p.type === "map") p.app.external = outside;
      else p.app.legendExternal = outside;
    }
    if (outside) {
      const list = figureLegends();
      legendSig = sigOf(list);
      legendBox = legendLayout(list, W, H)?.box ?? null;
    }
    rects = panels.map((p) => reserveLegend(rectPx(boxOf(p)), legendBox, figure.legend, W, H, GAP));
    Object.assign(page.style, { width: `${W}px`, height: `${H}px`, background: cv.background });
    applyViewport(false);
    const k = displayScale();
    panels.forEach((p, i) => {
      const r = rects[i];
      for (const c of [p.canvas, p.overlay]) Object.assign(c.style, { inset: "auto", left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      p.app.setDisplayScale?.(k);
      if (p.type === "map") p.app.resize();
      else {
        resizeKeeping(p.app);
        p.app.requestRender();
      }
    });
    const dpr = (window.devicePixelRatio || 1) * k;
    Object.assign(linkCanvas.style, { inset: "auto", left: "0px", top: "0px", width: `${W}px`, height: `${H}px` });
    linkCanvas.width = Math.max(1, Math.round(W * dpr));
    linkCanvas.height = Math.max(1, Math.round(H * dpr));
    renderChrome();
    drawLinks();
  }

  // Screen position (stage CSS pixels) of a point of the page or of the free figure.
  const toStage = (x, y) => (cv.enabled ? [vp.x + x * vp.zoom, vp.y + y * vp.zoom] : [x, y]);
  function applyViewport(render = true) {
    page.style.transform = `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})`;
    if (render) {
      renderChrome();
      scheduleSharpness();
      syncCanvasUi();
    }
  }
  let sharpTimer = 0;
  let sharpAt = 1;
  // After the scale settles, the panels re-render with backing pixels for it.
  function scheduleSharpness() {
    clearTimeout(sharpTimer);
    sharpTimer = setTimeout(() => {
      if (displayScale() !== sharpAt) {
        sharpAt = displayScale();
        layout();
      }
    }, 150);
  }
  function setZoom(z, at = null) {
    if (!Number.isFinite(z) || z <= 0) return;
    const nz = clampZoom(z);
    const [ax, ay] = at ?? [stage.clientWidth / 2, stage.clientHeight / 2];
    vp.x = ax - ((ax - vp.x) * nz) / vp.zoom;
    vp.y = ay - ((ay - vp.y) * nz) / vp.zoom;
    vp.zoom = nz;
    applyViewport();
  }
  function fitPage() {
    const { W, H } = pagePx();
    vp.zoom = fitZoom(cv, stage.clientWidth, stage.clientHeight);
    vp.x = (stage.clientWidth - W * vp.zoom) / 2;
    vp.y = (stage.clientHeight - H * vp.zoom) / 2;
    applyViewport();
  }

  // Changes of the canvas settings. Switching it on the first time places the panels as the free view shows them;
  // switching it off keeps the page and the boxes for the next time.
  function setCanvas(patch, notify = true) {
    const was = cv.enabled;
    const sizeBefore = [cv.width, cv.height];
    cv = normalizeCanvas({ ...cv, ...patch, layout: { ...cv.layout, ...(patch.layout ?? {}) } });
    const ids = panels.map((p) => p.id);
    if (cv.enabled && ids.some((id) => !cv.layout[id])) {
      const init = initialLayout(cv, ids, figure.arrange, figure.split);
      cv.layout = { ...cv.layout, ...Object.fromEntries(ids.filter((id) => !cv.layout[id]).map((id) => [id, init[id]])) };
    }
    mount();
    if (cv.enabled !== was) {
      layout();
      if (cv.enabled) fitPage();
      for (const p of panels) if (p.type === "map" || p.app.tree) p.app.fit();
    } else if (cv.enabled) {
      layout();
      if (sizeBefore[0] !== cv.width || sizeBefore[1] !== cv.height) fitPage();
    }
    syncCanvasUi();
    drawLinks();
    if (notify) onChange();
  }
  function setPanelBox(id, box, { fit = true, notify = true } = {}) {
    cv.layout = { ...cv.layout, [id]: { ...box } };
    layout();
    const p = panels.find((x) => x.id === id);
    if (fit && p && (p.type === "map" || p.app.tree)) p.app.fit();
    syncCanvasUi();
    if (notify) onChange();
  }
  function applyTemplate(name) {
    cv.layout = templateLayout(cv, name, panels.map((p) => p.id));
    layout();
    for (const p of panels) if (p.type === "map" || p.app.tree) p.app.fit();
    syncCanvasUi();
    onChange();
  }
  function fitPanelsToPage() {
    cv.layout = fitToPage(cv, Object.fromEntries(panels.map((p) => [p.id, boxOf(p)])));
    layout();
    for (const p of panels) if (p.type === "map" || p.app.tree) p.app.fit();
    syncCanvasUi();
    onChange();
  }

  // Move and resize on the canvas: a press on a panel frame (layout editing) moves it, a press on a handle resizes it.
  function startBoxDrag(e, i, mode) {
    e.preventDefault();
    e.stopPropagation();
    setActive(i);
    const p = panels[i];
    const start = { ...boxOf(p) };
    const x0 = e.clientX;
    const y0 = e.clientY;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    boxDrag = true;
    let moved = false;
    let queued = 0;
    let latest = null;
    const others = panels.filter((q) => q !== p).map(boxOf);
    const move = (ev) => {
      const k = vp.zoom * mmToPx(1);
      let box = dragBox(start, mode, (ev.clientX - x0) / k, (ev.clientY - y0) / k);
      guides = [];
      if (cv.snap && !ev.altKey) {
        const snapped = snapBox(cv, box, others, mode, SNAP_PX / k);
        box = snapped.box;
        if (cv.guides) guides = snapped.guides;
      }
      moved = true;
      latest = box;
      queued ||= requestAnimationFrame(() => {
        queued = 0;
        cv.layout = { ...cv.layout, [p.id]: latest };
        // Moving keeps the panel's size, so its engine is not resized; resizing re-renders at the new size.
        if (mode === "move") {
          rects[i] = rectPx(latest);
          for (const c of [p.canvas, p.overlay]) Object.assign(c.style, { left: `${rects[i].x}px`, top: `${rects[i].y}px` });
          renderChrome();
          drawLinks();
        } else layout();
        syncCanvasUi();
      });
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      cancelAnimationFrame(queued);
      guides = [];
      boxDrag = false;
      if (moved && latest) setPanelBox(p.id, latest, { fit: mode !== "move" });
      else renderChrome();
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  }

  // Viewport: the wheel over the workspace (or anywhere while editing the layout, or with Ctrl) scales the page about
  // the pointer; dragging the workspace moves it. In content editing the panels get their own wheel and drags.
  stage.addEventListener(
    "wheel",
    (e) => {
      if (!cv.enabled) return;
      const onPanel = panels.some((p) => p.canvas === e.target);
      if (onPanel && editMode === "content" && !e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      const box = stage.getBoundingClientRect();
      setZoom(vp.zoom * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), [e.clientX - box.left, e.clientY - box.top]);
    },
    { passive: false, capture: true }
  );
  stage.addEventListener("pointerdown", (e) => {
    if (!cv.enabled || !(e.target === stage || e.target === page || e.target === linkCanvas || e.target === chrome) || e.button !== 0) return;
    const x0 = e.clientX - vp.x;
    const y0 = e.clientY - vp.y;
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("panning");
    const move = (ev) => {
      vp.x = ev.clientX - x0;
      vp.y = ev.clientY - y0;
      applyViewport();
    };
    const up = () => {
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerup", up);
      stage.classList.remove("panning");
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerup", up);
  });

  // Toolbar of the canvas (size, scale, fit, editing mode) and the canvas settings of the side bar.
  function syncCanvasUi() {
    const on = cv.enabled;
    $("canvasBar").hidden = !on;
    if (!on) setCanvasPanel(false);
    $("canvasToggleText").textContent = t(on ? "canvas.off" : "canvas.on");
    if (!on) return;
    $("canvasSize").textContent = canvasName();
    $("canvasZoom").textContent = `${Math.round(vp.zoom * 100)}%`;
    for (const b of $("canvasMode").querySelectorAll("button")) {
      const sel = b.dataset.value === editMode;
      b.classList.toggle("on", sel);
      b.setAttribute("aria-pressed", String(sel));
    }
    $("canvasPreset").value = cv.preset;
    for (const b of $("canvasOrient").querySelectorAll("button")) {
      const sel = b.dataset.value === cv.orientation;
      b.classList.toggle("on", sel);
      b.setAttribute("aria-pressed", String(sel));
      b.disabled = cv.preset === "custom";
    }
    const idle = (id, v) => document.activeElement !== $(id) && ($(id).value = String(Math.round(v * 100) / 100));
    idle("canvasWidth", cv.width);
    idle("canvasHeight", cv.height);
    idle("canvasMargin", cv.margin);
    setColorValue($("canvasBg"), cv.background);
    $("canvasSnap").checked = cv.snap;
    $("canvasGuides").checked = cv.guides;
    const p = panels[active];
    const b = boxOf(p);
    $("canvasPanelName").textContent = panelName(active);
    for (const [id, key] of [["canvasX", "x"], ["canvasY", "y"], ["canvasW", "w"], ["canvasH", "h"]]) idle(id, b[key]);
    const out = panels.filter((q) => outsidePage(cv, boxOf(q))).map((q) => panelName(panels.indexOf(q)));
    $("canvasOutside").hidden = !out.length;
    $("canvasOutside").textContent = out.length ? t("canvas.outside", { panels: out.join(", ") }) : "";
  }
  const canvasName = () => (cv.preset === "custom" ? `${Math.round(cv.width * 10) / 10} × ${Math.round(cv.height * 10) / 10} mm` : `${cv.preset} ${t(`canvas.${cv.orientation}`)}`);

  // While a frame is dragged it keeps its element (it holds the pointer); only the geometry and the guides change.
  let boxDrag = false;
  function placeFrames() {
    const k = cv.enabled ? vp.zoom : 1;
    [...chrome.querySelectorAll(".fig-frame")].forEach((frame, i) => {
      const r = rects[i];
      if (!r) return;
      const [x, y] = toStage(r.x, r.y);
      Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${r.w * k}px`, height: `${r.h * k}px` });
      frame.classList.toggle("outside", cv.enabled && outsidePage(cv, boxOf(panels[i])));
      const size = frame.querySelector(".fig-size");
      if (size) size.textContent = `${Math.round(boxOf(panels[i]).w * 10) / 10} × ${Math.round(boxOf(panels[i]).h * 10) / 10} mm`;
    });
    for (const g of chrome.querySelectorAll(".fig-guide")) g.remove();
    drawGuides();
  }
  function drawGuides() {
    for (const g of guides) {
      const line = document.createElement("div");
      line.className = `fig-guide ${g.axis}`;
      const [gx, gy] = toStage(mmToPx(g.axis === "x" ? g.at : 0), mmToPx(g.axis === "y" ? g.at : 0));
      Object.assign(line.style, g.axis === "x" ? { left: `${gx}px` } : { top: `${gy}px` });
      chrome.insertBefore(line, split);
    }
  }

  function renderChrome() {
    if (boxDrag) return placeFrames();
    const framed = panels.length > 1 || cv.enabled;
    chrome.hidden = !framed;
    for (const f of chrome.querySelectorAll(".fig-frame, .fig-guide")) f.remove();
    $("figGroup").hidden = panels.length < 2;
    $("linkGroup").hidden = panels.length < 2;
    $("figCurrent").hidden = panels.length < 2;
    $("figCurrent").textContent = panels.length < 2 ? "" : t("fig.current", { panel: panelName(active) });
    $("figAddMenu").disabled = panels.length >= MAX_PANELS;
    split.hidden = cv.enabled || panels.length < 2;
    chrome.classList.toggle("layout-edit", cv.enabled && editMode === "layout");
    if (!framed) return;
    panels.forEach((p, i) => {
      const r = rects[i];
      const [x, y] = toStage(r.x, r.y);
      const k = cv.enabled ? vp.zoom : 1;
      const frame = document.createElement("div");
      frame.className = `fig-frame${i === active ? " on" : ""}${cv.enabled && outsidePage(cv, boxOf(p)) ? " outside" : ""}`;
      Object.assign(frame.style, { left: `${x}px`, top: `${y}px`, width: `${r.w * k}px`, height: `${r.h * k}px` });
      const tag = document.createElement("span");
      tag.className = "fig-tag";
      tag.textContent = panelName(i);
      frame.append(tag);
      if (cv.enabled && editMode === "layout") {
        frame.addEventListener("pointerdown", (e) => e.button === 0 && startBoxDrag(e, i, "move"));
        if (i === active) {
          const b = boxOf(p);
          const size = document.createElement("span");
          size.className = "fig-size";
          size.textContent = `${Math.round(b.w * 10) / 10} × ${Math.round(b.h * 10) / 10} mm`;
          frame.append(size);
          for (const h of HANDLES) {
            const handle = document.createElement("span");
            handle.className = `fig-handle ${h}`;
            handle.dataset.handle = h;
            handle.addEventListener("pointerdown", (e) => e.button === 0 && startBoxDrag(e, i, h));
            frame.append(handle);
          }
        }
      }
      if (!hasData(p)) {
        const empty = document.createElement("div");
        empty.className = "fig-empty";
        empty.textContent = t(p.type === "map" ? "fig.emptyMap" : "fig.empty");
        frame.append(empty);
      }
      chrome.insertBefore(frame, split);
    });
    drawGuides();
    if (cv.enabled) return syncGroup();
    const vertical = figure.arrange === "vertical";
    split.className = `fig-split ${vertical ? "v" : "h"}${dragging ? " drag" : ""}`;
    split.setAttribute("aria-orientation", vertical ? "horizontal" : "vertical");
    split.setAttribute("aria-label", t("fig.split"));
    split.title = t("fig.split");
    const r1 = rects[1];
    Object.assign(split.style, vertical ? { left: "0", top: `${r1.y - GAP}px`, width: "100%", height: `${GAP}px` } : { left: `${r1.x - GAP}px`, top: "0", width: `${GAP}px`, height: "100%" });
    syncGroup();
  }

  // The divider between the panels; it stays the same element while dragged.
  const split = document.createElement("div");
  let dragging = false;
  split.setAttribute("role", "separator");
  split.tabIndex = 0;
  chrome.append(split);
  split.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    split.setPointerCapture(e.pointerId);
    dragging = true;
    split.classList.add("drag");
    const box = stage.getBoundingClientRect();
    const vertical = figure.arrange === "vertical";
    const move = (ev) => setSplit(vertical ? (ev.clientY - box.top - GAP / 2) / (box.height - GAP) : (ev.clientX - box.left - GAP / 2) / (box.width - GAP), false);
    const up = () => {
      dragging = false;
      split.classList.remove("drag");
      split.removeEventListener("pointermove", move);
      split.removeEventListener("pointerup", up);
      split.removeEventListener("pointercancel", up);
      onChange();
    };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", up);
    split.addEventListener("pointercancel", up);
  });
  split.addEventListener("keydown", (e) => {
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    setSplit(figure.split + d * SPLIT_STEP);
  });

  function panelName(i) {
    return t("fig.panelName", { n: i + 1, type: t(`fig.type.${panels[i].type}`) });
  }

  function setSplit(s, notify = true) {
    figure.split = clampSplit(s);
    layout();
    if (notify) onChange();
  }

  function setArrange(a) {
    if (a === figure.arrange) return;
    figure.arrange = a;
    relayout();
    onChange();
  }

  function setActive(i) {
    if (!panels[i] || i === active) return;
    active = i;
    activate(panels[i].app, panels[i].type);
    renderChrome();
  }

  function addPanel(type = "tree", { focus = true } = {}) {
    if (panels.length >= MAX_PANELS) return null;
    const canvas = document.createElement("canvas");
    const overlay = document.createElement("canvas");
    overlay.style.pointerEvents = "none";
    linkCanvas.parentNode.insertBefore(canvas, linkCanvas);
    linkCanvas.parentNode.insertBefore(overlay, linkCanvas);
    let app;
    try {
      app = type === "map" ? createMap(canvas, overlay) : createApp(canvas, overlay);
    } catch {
      canvas.remove();
      overlay.remove();
      showError("error.webgl");
      return null;
    }
    panels.push({ id: nextId(type), type, app, canvas, overlay });
    // On the canvas a new panel takes the right half (or the lower half of a vertical figure) of the margins' box.
    const id = panels.at(-1).id;
    if (cv.enabled && !cv.layout[id]) cv.layout = { ...cv.layout, ...templateLayout(cv, figure.arrange === "vertical" ? "tb" : "lr", panels.map((x) => x.id)) };
    relayout();
    if (focus) setActive(panels.length - 1);
    onChange();
    return app;
  }

  function removePanel(i = panels.length - 1) {
    if (i < 1 || !panels[i]) return;
    const [p] = panels.splice(i, 1);
    if (active === i || active >= panels.length) {
      active = 0;
      activate(panels[0].app, panels[0].type);
    }
    p.app.dispose();
    p.canvas.remove();
    p.overlay.remove();
    const { [p.id]: _, ...rest } = cv.layout;
    cv.layout = rest;
    link = null;
    relayout();
    syncGroup();
    onChange();
  }

  // ---- links ----

  // The columns whose values name most objects of each panel; the from and to columns differ.
  function guessColumns(table) {
    const keys = panels.map((p) => new Set(hasData(p) ? keysOf(p) : []));
    const score = (c, set) => {
      let hits = 0;
      for (let i = 0; i < table.nrow; i++) if (set.has(keyString(c.type, c.values[i]))) hits++;
      return hits;
    };
    const cols = table.columns;
    const best = (set, skip) => cols.filter((c) => c.name !== skip).reduce((a, c) => (score(c, set) > (a ? score(a, set) : -1) ? c : a), null)?.name ?? null;
    const from = best(keys[0]);
    return { from, to: best(keys[1], from) };
  }

  function matchNow() {
    if (!link) return;
    link.table = resolve(link.dataset)?.table ?? null;
    link.trees = panels.map(dataOf);
    link.rel = link.table ? readRelations(link.table, link.fromCol, link.toCol) : { error: "dataset" };
    link.match = null;
    link.keep = null;
    if (link.rel.error || panels.length < 2 || !hasData(panels[0]) || !hasData(panels[1])) return;
    link.match = matchLinks(link.rel.pairs, keyIndex(keysOf(panels[0])), keyIndex(keysOf(panels[1])));
    filterNow();
  }

  // Filter: links whose either end is named `filter`, or whose site holds that category. The relations stay.
  function filterNow() {
    const f = link?.style.filter?.trim();
    const m = link?.match;
    if (!m || !f) return void (link && (link.keep = null));
    const [A, B] = panels;
    const ka = keysOf(A);
    const kb = keysOf(B);
    const holds = (p, i) => p.type === "map" && (p.app.sites[i]?.counts.get(f) ?? 0) > 0;
    const has = new Uint8Array(m.from.length);
    let count = 0;
    for (let k = 0; k < m.from.length; k++) {
      if (ka[m.from[k]] === f || kb[m.to[k]] === f || holds(A, m.from[k]) || holds(B, m.to[k])) (has[k] = 1), count++;
    }
    link.keep = { has, count };
  }

  // spec: { dataset, fromCol, toCol, style }; the relation table is a dataset of the figure. Without columns the ones
  // naming most objects of each panel are taken.
  function setLink(spec) {
    if (!spec) {
      link = null;
    } else {
      const table = resolve(spec.dataset)?.table;
      const guess = (spec.fromCol && spec.toCol) || !table ? null : guessColumns(table);
      link = { from: spec.from ?? panels[0].id, to: spec.to ?? panels[1]?.id, dataset: spec.dataset, fromCol: spec.fromCol ?? guess?.from ?? null, toCol: spec.toCol ?? guess?.to ?? null, style: normalizeLinkStyle(spec.style) };
      matchNow();
    }
    syncGroup();
    drawLinks();
  }

  const names = (list) => list.slice(0, REPORT_NAMES).join(", ") + (list.length > REPORT_NAMES ? ` … (+${list.length - REPORT_NAMES})` : "");

  function reportText() {
    const r = link.rel;
    if (r.error === "dataset") return [t("fig.err.noDataset")];
    if (r.error === "sameColumn") return [t("fig.err.sameColumn")];
    if (r.error) return [t("fig.err.missingColumns", { columns: r.columns.join(", ") })];
    const m = link.match;
    const out = [];
    if (!m) return [t("fig.linkNeedTrees")];
    out.push(t("fig.linkMatched", { linked: m.from.length, total: r.pairs.length, rows: r.nrow, shown: shown.count }));
    if (link.keep) out.push(t("fig.linkFiltered", { n: link.keep.count }));
    if (shown.limited) out.push(t("fig.linkLimited", { n: LINK_AUTO_LIMIT }));
    if (r.missing.length) out.push(t("fig.linkMissingRows", { rows: names(r.missing) }));
    if (r.repeated.length) out.push(t("fig.linkRepeatedRows", { rows: names(r.repeated) }));
    if (m.unmatchedFrom.length) out.push(t("fig.linkUnmatched", { panel: panelName(0), ids: names(m.unmatchedFrom) }));
    if (m.unmatchedTo.length) out.push(t("fig.linkUnmatched", { panel: panelName(1), ids: names(m.unmatchedTo) }));
    if (m.ambiguousFrom.length) out.push(t("fig.linkAmbiguous", { panel: panelName(0), ids: names(m.ambiguousFrom) }));
    if (m.ambiguousTo.length) out.push(t("fig.linkAmbiguous", { panel: panelName(1), ids: names(m.ambiguousTo) }));
    return out;
  }

  function syncGroup() {
    if (panels.length < 2) return;
    const seg = $("figActive");
    if (seg.childElementCount !== panels.length || seg.dataset.lang !== t("fig.type.tree")) {
      seg.dataset.lang = t("fig.type.tree");
      seg.replaceChildren(
        ...panels.map((p, i) => {
          const b = document.createElement("button");
          b.type = "button";
          b.dataset.value = String(i);
          b.textContent = panelName(i);
          return b;
        })
      );
    }
    for (const b of seg.querySelectorAll("button")) {
      const on = Number(b.dataset.value) === active;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    for (const b of $("figArrange").querySelectorAll("button")) {
      const on = b.dataset.value === figure.arrange;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    $("figLegendArea").value = figure.legend;
    $("figLegendOpts").hidden = figure.legend === "panels";
    $("figLegendMerge").checked = figure.mergeLegends;
    for (const [id, key] of [["figLegendText", "textSize"], ["figLegendTitle", "titleSize"], ["figLegendSpacing", "spacing"]]) if (document.activeElement !== $(id)) $(id).value = figure.legendStyle?.[key] ?? "";
    const list = datasets();
    const data = $("figLinkData");
    const want = ["", ...list.map((d) => d.id)];
    const text = (id) => (id ? list.find((d) => d.id === id).label : t("fig.linkNone"));
    if ([...data.options].map((o) => `${o.value}\u0001${o.textContent}`).join("\u0000") !== want.map((id) => `${id}\u0001${text(id)}`).join("\u0000")) {
      data.replaceChildren(...want.map((id) => Object.assign(document.createElement("option"), { value: id, textContent: text(id) })));
    }
    data.value = link?.dataset ?? "";
    if (link && data.value !== link.dataset) {
      data.append(Object.assign(document.createElement("option"), { value: link.dataset, textContent: t("fig.linkGone") }));
      data.value = link.dataset;
    }
    $("figLinkOpts").hidden = !link;
    if (!link) return;
    $("figLinkFromText").textContent = t("fig.linkFrom", { panel: panelName(0) });
    $("figLinkToText").textContent = t("fig.linkTo", { panel: panelName(1) });
    for (const [id, value] of [["figLinkFrom", link.fromCol], ["figLinkTo", link.toCol]]) {
      const sel = $(id);
      const want = link.table?.columns.map((c) => c.name) ?? [];
      if ([...sel.options].map((o) => o.value).join("\u0000") !== want.join("\u0000")) sel.replaceChildren(...want.map((n) => Object.assign(document.createElement("option"), { value: n, textContent: n })));
      sel.value = value ?? "";
    }
    const st = link.style;
    $("figLinkShow").checked = st.show;
    $("figLinkAll").checked = st.mode === "all";
    if (document.activeElement !== $("figLinkFilter")) $("figLinkFilter").value = st.filter ?? "";
    $("figLinkLinetype").value = st.linetype;
    $("figLinkShape").value = st.shape;
    $("figLinkCurvatureRow").hidden = st.shape !== "curve";
    $("figLinkCurvature").value = st.curvature;
    $("figLinkCurvatureValue").textContent = st.curvature.toFixed(2);
    syncLinkColor(st);
    setColorValue($("figLinkColor"), st.color);
    if (document.activeElement !== $("figLinkWidth")) $("figLinkWidth").value = st.linewidth;
    if (document.activeElement !== $("figLinkAlpha")) $("figLinkAlpha").value = st.alpha;
    const rep = $("figLinkReport");
    const lines = reportText();
    rep.textContent = lines.join("\n");
    const issues = link.rel.error || !link.match || link.rel.missing.length || link.rel.repeated.length || link.match.unmatchedFrom.length || link.match.unmatchedTo.length || link.match.ambiguousFrom.length || link.match.ambiguousTo.length;
    rep.classList.toggle("warn", !!issues);
  }

  const linkColumn = () => link?.table?.columns.find((c) => c.name === link.style.colorBy) ?? null;
  const linkKind = () => (linkColumn()?.type === "num" ? "continuous" : "discrete");
  // Levels of a categorical mapping, in order of first appearance among the linked relations.
  const linkLevels = () => {
    const col = linkColumn();
    if (!col || !link.match) return [];
    const seen = new Set();
    for (const k of link.match.rel) {
      const v = col.values[link.rel.rows[k] - 1];
      if (v != null && v !== "") seen.add(String(v));
    }
    return [...seen].map((label) => ({ label }));
  };
  const isCustomPalette = (p) => p != null && typeof p === "object";

  function syncLinkColor(st) {
    const names = link.table?.columns.map((c) => c.name) ?? [];
    const sel = $("figLinkColorBy");
    const sig = [t("fig.linkColorFixed"), ...names].join("\u0000");
    if (sel.dataset.sig !== sig) {
      const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
      sel.replaceChildren(option("", t("fig.linkColorFixed")), ...names.map((n) => option(n, n)));
      sel.dataset.sig = sig;
    }
    const mapped = !!linkColumn();
    sel.value = mapped ? st.colorBy : "";
    $("figLinkColorRow").hidden = mapped;
    $("figLinkPaletteRow").hidden = !mapped;
    $("figLinkNaRow").hidden = !mapped;
    if (!mapped) return;
    const kind = linkKind();
    const pal = $("figLinkPalette");
    const psig = [kind, JSON.stringify(st.palette), t("map.paletteDefault"), mapping.paletteRev()].join("|");
    if (pal.dataset.sig !== psig) {
      mapping.fillPalette(pal, { palette: st.palette }, kind);
      pal.dataset.sig = psig;
    }
    pal.value = isCustomPalette(st.palette) ? "__custom" : st.palette ?? "";
    mapping.paintPalette(pal);
    setColorValue($("figLinkNa"), st.naColor);
  }

  function setStyle(patch) {
    if (!link) return;
    link.style = normalizeLinkStyle({ ...link.style, ...patch });
    syncGroup();
    drawLinks();
    onChange();
  }

  function drawLinks() {
    const ctx = linkCanvas.getContext("2d");
    const dpr = linkCanvas.width / Math.max(1, figSize().W);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, linkCanvas.width, linkCanvas.height);
    if (link && panels.length > 1 && (link.trees?.[0] !== dataOf(panels[0]) || link.trees?.[1] !== dataOf(panels[1]))) {
      matchNow();
      syncGroup();
    }
    const on = !!link?.match && link.style.show && panels.length > 1;
    let list = null;
    if (gathered()) {
      list = figureLegends();
      if (sigOf(list) !== legendSig) return void layout();
    }
    linkCanvas.hidden = !on && !list?.length;
    const before = shown;
    shown = { count: 0, total: link?.match?.from.length ?? 0, limited: false };
    if (on) {
      const st = link.style;
      const { cubics, ks, hot, limited } = collectLinks(panels, rects, link, figure.arrange);
      shown.count = cubics.length;
      shown.limited = limited;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = "round";
      const stroke = (idx, color, alpha, width, dash) => {
        if (!idx.length) return;
        ctx.beginPath();
        for (const i of idx) {
          const c = cubics[i];
          ctx.moveTo(c[0], c[1]);
          ctx.bezierCurveTo(c[2], c[3], c[4], c[5], c[6], c[7]);
        }
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.stroke();
      };
      const px = st.linewidth * GG_PT;
      const dash = linkDash(st.linetype, px);
      for (const [color, idx] of colorGroups(ks, 0, hot, linkPaint(), st.color)) stroke(idx, color, st.alpha, px, dash);
      stroke(Array.from({ length: cubics.length - hot }, (_, i) => hot + i), LINK_HIGHLIGHT, 1, px * 1.5, dash);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    if (list?.length) drawLegends(ctx, dpr, list, legendOpts(), figSize().W, figSize().H);
    if (link && (before.count !== shown.count || before.limited !== shown.limited)) syncGroup();
  }

  function scheduleLinks() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      drawLinks();
    });
  }

  // ---- export ----
  // The figure as shown: every panel in its rectangle (clipped to it, with its own background and legends), then the
  // links as cubic curves. Selection highlights are not exported.

  // Colour of the cold links by link index range: Map colour -> indices into the collected cubics.
  function colorGroups(ks, from, to, colors, fixed) {
    const groups = new Map();
    for (let i = from; i < to; i++) {
      const c = colors?.[ks[i]] ?? fixed;
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(i);
    }
    return groups;
  }
  const linkDash = (type, px) => (LINETYPES[type] ?? []).map((d) => d * Math.max(px, 1));

  // Colours of the matched links when a column of the relation table is mapped; cached for the current match and mapping.
  function linkPaint() {
    if (!link?.match || !link.style.colorBy) return null;
    const sig = JSON.stringify([link.style.colorBy, link.style.palette, link.style.naColor]);
    if (link.paint?.match !== link.match || link.paint.sig !== sig) link.paint = { match: link.match, sig, colors: linkColors(link.table, link.match, link.rel.rows, link.style) };
    return link.paint.colors;
  }

  // The shown links as groups of one colour: { c (cubics), color, width, dash }. Export draws them in their own
  // colours: selection highlights are screen-only. `anchors` place the ends of links in exports of the whole tree.
  function exportLinks(anchors = null) {
    if (!link?.match || !link.style.show) return [];
    const { cubics, ks } = collectLinks(panels, rects, link, figure.arrange, false, anchors);
    const st = link.style;
    const width = st.linewidth * GG_PT;
    const dash = linkDash(st.linetype, width);
    return [...colorGroups(ks, 0, cubics.length, linkPaint(), st.color)].map(([color, idx]) => {
      const c = new Float64Array(idx.length * 8);
      idx.forEach((i, j) => c.set(cubics[i], j * 8));
      const [r, g, b] = parseColor(color);
      return { c, color: [r, g, b, st.alpha], width, dash, css: color };
    });
  }

  // The figure's size in CSS pixels: the page on the canvas, else the stage.
  const figSize = () => (cv.enabled ? pagePx() : { W: stage.clientWidth, H: stage.clientHeight });

  // On the canvas the export is the page: its physical size (SVG in millimetres, PDF in points), its background and
  // the panels in their boxes, cut at the page edge; nothing is scaled to fit.
  // With `full` ({ labels, shape }) each tree panel is its whole tree, scaled to fit its box; the links join the tips as
  // they stand in these trees.
  function vector(font, full = null) {
    const items = [];
    const anchors = panels.map((p) => (v) => anchorOf(p, v));
    const warnings = new Set();
    let background = null;
    const { W, H } = figSize();
    if (cv.enabled) items.push({ t: "fill", polys: [[0, 0, W, 0, W, H, 0, H]], color: parseColor(cv.background), rule: "nonzero" });
    panels.forEach((p, i) => {
      if (!hasData(p) && p.type !== "map") return;
      const r = rects[i];
      let ir;
      let f;
      if (full && p.type === "tree") {
        ir = collectFullTree(p.app, font, full.labels, full.shape, { legends: false });
        // The panel's legends keep their size beside the scaled tree, where the screen view puts them.
        const legends = p.app.legendsShown?.() ?? p.app.legends;
        const lopts = { ...p.app.legend, family: p.app.font.family, foreground: p.app.theme?.fgcolor, background: p.app.theme?.bgcolor };
        const probe = [];
        drawLegends(new Recorder(probe, new Set(), font), 1, legends, lopts, r.w, r.h);
        const [lx0, ly0, lx1, ly1] = probe.length ? itemBounds(probe, font) : [0, 0, 0, 0];
        const gap = probe.length ? 8 : 0;
        const side = { right: [0, 0, lx1 - lx0 + gap, 0], left: [lx1 - lx0 + gap, 0, lx1 - lx0 + gap, 0], bottom: [0, 0, 0, ly1 - ly0 + gap], top: [0, ly1 - ly0 + gap, 0, ly1 - ly0 + gap] }[lopts.position ?? "right"] ?? [0, 0, 0, 0];
        const box = { x: side[0], y: side[1], w: r.w - (lopts.position === "left" || lopts.position === "right" ? side[2] : 0), h: r.h - (lopts.position === "top" || lopts.position === "bottom" ? side[3] : 0) };
        const k = Math.min(box.w / ir.width, box.h / ir.height);
        scaleItems(ir.items, k);
        f = { x: box.x + (box.w - ir.width * k) / 2, y: box.y + (box.h - ir.height * k) / 2 };
        drawLegends(new Recorder(ir.items, new Set(), font), 1, legends, { ...lopts, translate: [-f.x, -f.y] }, r.w, r.h);
        anchors[i] = (v) => {
          const a = ir.anchor(v);
          return a && [a[0] * k + f.x, a[1] * k + f.y];
        };
      } else {
        ir = p.type === "map" ? p.app.vector(font) : collectVector(p.app, font);
        f = p.type === "map" ? { x: 0, y: 0 } : p.app.view.frame();
      }
      const [br, bg, bb, ba = 1] = ir.background;
      background ??= [br, bg, bb, ba];
      items.push({ t: "clip", x: r.x, y: r.y, w: r.w, h: r.h });
      if (ba !== 0) items.push({ t: "fill", polys: [[r.x, r.y, r.x + r.w, r.y, r.x + r.w, r.y + r.h, r.x, r.y + r.h]], color: [br, bg, bb, ba], rule: "nonzero" });
      shiftItems(ir.items, r.x + f.x, r.y + f.y);
      items.push(...ir.items, { t: "unclip" });
      ir.warnings.forEach((w) => warnings.add(w));
    });
    for (const l of exportLinks(full ? anchors : null)) items.push({ t: "curves", ...l });
    if (gathered()) drawLegends(new Recorder(items, warnings, font), 1, figureLegends(), legendOpts(), W, H);
    const physical = cv.enabled ? { w: W, h: H, mm: [cv.width, cv.height] } : null;
    return { width: W, height: H, physical, items, warnings: [...warnings], font, background: cv.enabled ? parseColor(cv.background) : background ?? [255, 255, 255, 1] };
  }

  // PNG of the figure at `scale` times the CSS size (on the canvas, scale = dpi / 96); each panel is rendered by its own
  // engine at that scale. A size beyond what the browser can draw is an error, never a lower resolution.
  function png(scale = 2) {
    const { W, H } = figSize();
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(W * scale));
    out.height = Math.max(1, Math.round(H * scale));
    if (out.width > MAX_PNG_SIDE || out.height > MAX_PNG_SIDE || out.width * out.height > MAX_PNG_AREA) throw Object.assign(new Error("tooLarge"), { code: "exportTooLarge", w: out.width, h: out.height });
    const g = out.getContext("2d");
    if (!g) throw Object.assign(new Error("tooLarge"), { code: "exportTooLarge", w: out.width, h: out.height });
    g.scale(scale, scale);
    if (cv.enabled) {
      g.fillStyle = cv.background;
      g.fillRect(0, 0, W, H);
    }
    let bg = null;
    panels.forEach((p, i) => {
      if (!hasData(p) && p.type !== "map") return;
      const r = rects[i];
      bg ??= p.app.theme.bgcolor;
      const f = p.type === "map" ? { x: 0, y: 0, w: r.w, h: r.h } : p.app.view.frame();
      const snap = p.type === "map" ? p.app.snapshot(scale) : p.app.snapshot(scale / (window.devicePixelRatio || 1), { ratio: cv.enabled ? scale : null });
      g.save();
      g.beginPath();
      g.rect(r.x, r.y, r.w, r.h);
      g.clip();
      if (p.app.theme.bgcolor !== "transparent") {
        g.fillStyle = p.app.theme.bgcolor;
        g.fillRect(r.x, r.y, r.w, r.h);
      }
      g.drawImage(snap, r.x + f.x, r.y + f.y, f.w, f.h);
      g.restore();
    });
    if (!cv.enabled && bg && bg !== "transparent") {
      g.save();
      g.globalCompositeOperation = "destination-over";
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
      g.restore();
    }
    for (const l of exportLinks()) {
      g.beginPath();
      for (let i = 0; i < l.c.length; i += 8) {
        g.moveTo(l.c[i], l.c[i + 1]);
        g.bezierCurveTo(l.c[i + 2], l.c[i + 3], l.c[i + 4], l.c[i + 5], l.c[i + 6], l.c[i + 7]);
      }
      g.lineCap = "round";
      g.globalAlpha = l.color[3];
      g.strokeStyle = l.css;
      g.lineWidth = l.width;
      g.setLineDash(l.dash);
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha = 1;
    }
    if (gathered()) drawLegends(g, scale, figureLegends(), legendOpts(), W, H);
    return out;
  }

  // ---- controls ----

  $("figActive").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (b) setActive(Number(b.dataset.value));
  });
  $("figArrange").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (b) setArrange(b.dataset.value);
  });
  $("figRemove").addEventListener("click", () => removePanel());
  // ---- canvas controls ----
  $("canvasToggle").addEventListener("click", () => setCanvas({ enabled: !cv.enabled }));
  // The canvas settings share the right-hand side with the data centre: opening one closes the other.
  function setCanvasPanel(open) {
    const panel = $("canvasPanel");
    if ((panel.dataset.open === "true") === open) return;
    panel.dataset.open = String(open);
    panel.inert = !open;
    if (open && $("dataViewer").dataset.open === "true") $("dvClose").click();
  }
  $("canvasSettings").addEventListener("click", () => {
    if (!cv.enabled) setCanvas({ enabled: true });
    setCanvasPanel($("canvasPanel").dataset.open !== "true");
  });
  $("canvasPanelClose").addEventListener("click", () => setCanvasPanel(false));
  new MutationObserver(() => $("dataViewer").dataset.open === "true" && setCanvasPanel(false)).observe($("dataViewer"), { attributes: true, attributeFilter: ["data-open"] });
  $("canvasZoomIn").addEventListener("click", () => setZoom(vp.zoom * 1.25));
  $("canvasZoomOut").addEventListener("click", () => setZoom(vp.zoom / 1.25));
  $("canvasFit").addEventListener("click", fitPage);
  $("canvasMode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    editMode = b.dataset.value;
    renderChrome();
    syncCanvasUi();
  });
  $("canvasPreset").addEventListener("change", (e) => setCanvas(e.target.value === "custom" ? { preset: "custom", width: cv.width, height: cv.height } : { preset: e.target.value }));
  $("canvasOrient").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (b && !b.disabled) setCanvas({ orientation: b.dataset.value });
  });
  const mmInput = (id, apply) =>
    $(id).addEventListener("change", (e) => {
      const v = Number(e.target.value);
      if (e.target.value.trim() !== "" && Number.isFinite(v)) apply(v);
      syncCanvasUi();
    });
  mmInput("canvasWidth", (v) => setCanvas({ preset: "custom", width: v, height: cv.height }));
  mmInput("canvasHeight", (v) => setCanvas({ preset: "custom", width: cv.width, height: v }));
  mmInput("canvasMargin", (v) => setCanvas({ margin: v }));
  syncCanvasUi();
  $("canvasBg").addEventListener("input", (e) => setCanvas({ background: colorValue(e.target) }));
  $("canvasSnap").addEventListener("change", (e) => setCanvas({ snap: e.target.checked }));
  $("canvasGuides").addEventListener("change", (e) => setCanvas({ guides: e.target.checked }));
  $("canvasTemplates").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-template]");
    if (b) applyTemplate(b.dataset.template);
  });
  for (const [id, key] of [["canvasX", "x"], ["canvasY", "y"], ["canvasW", "w"], ["canvasH", "h"]]) {
    mmInput(id, (v) => {
      const p = panels[active];
      const box = { ...boxOf(p), [key]: key === "w" || key === "h" ? Math.max(5, v) : v };
      setPanelBox(p.id, box, { fit: key === "w" || key === "h" });
    });
  }
  $("canvasFitPanels").addEventListener("click", fitPanelsToPage);
  const setLegendArea = (patch) => {
    Object.assign(figure, normalizeFigure({ ...figure, ...patch }));
    relayout();
    syncGroup();
    onChange();
  };
  $("figLegendArea").addEventListener("change", (e) => setLegendArea({ legend: e.target.value }));
  $("figLegendMerge").addEventListener("change", (e) => setLegendArea({ mergeLegends: e.target.checked }));
  for (const [id, key] of [["figLegendText", "textSize"], ["figLegendTitle", "titleSize"], ["figLegendSpacing", "spacing"]]) {
    $(id).addEventListener("change", (e) => setLegendArea({ legendStyle: { ...(figure.legendStyle ?? {}), [key]: e.target.value === "" ? null : Number(e.target.value) } }));
  }
  $("figLinkData").addEventListener("change", (e) => {
    const id = e.target.value;
    if (id === (link?.dataset ?? "")) return;
    setLink(id ? { dataset: id, style: link?.style ?? LINK_DEFAULT } : null);
    onChange();
  });
  $("figLinkOpenData").addEventListener("click", () => openData(link?.dataset ?? null));
  for (const [id, key] of [["figLinkFrom", "fromCol"], ["figLinkTo", "toCol"]]) {
    $(id).addEventListener("change", (e) => {
      if (!link) return;
      link[key] = e.target.value;
      matchNow();
      syncGroup();
      drawLinks();
      onChange();
    });
  }
  $("figLinkShow").addEventListener("change", (e) => setStyle({ show: e.target.checked }));
  $("figLinkAll").addEventListener("change", (e) => setStyle({ mode: e.target.checked ? "all" : "auto" }));
  $("figLinkFilter").addEventListener("change", (e) => {
    if (!link) return;
    link.style = normalizeLinkStyle({ ...link.style, filter: e.target.value });
    filterNow();
    syncGroup();
    drawLinks();
    onChange();
  });
  $("figLinkLinetype").addEventListener("change", (e) => setStyle({ linetype: e.target.value }));
  $("figLinkShape").addEventListener("change", (e) => setStyle({ shape: e.target.value }));
  $("figLinkColorBy").addEventListener("change", (e) => setStyle({ colorBy: e.target.value, palette: null }));
  $("figLinkPalette").addEventListener("change", (e) => {
    const v = e.target.value;
    if (v === "__custom") return;
    if (mapping.isPaletteAction(v)) {
      const st = link.style;
      return mapping.paletteAction(e.target, v, {
        kind: linkKind(),
        palette: st.palette,
        naColor: st.naColor,
        naDefault: LINK_DEFAULT.naColor,
        levels: linkLevels,
        apply: (patch) => setStyle({ ...(patch.palette !== undefined ? { palette: patch.palette } : {}), ...(patch.naColor !== undefined ? { naColor: patch.naColor } : {}) }),
      });
    }
    setStyle({ palette: v || null });
  });
  $("figLinkNa").addEventListener("change", (e) => setStyle({ naColor: colorValue(e.target) }));
  $("figLinkCurvature").addEventListener("input", (e) => setStyle({ curvature: Number(e.target.value) }));
  $("figLinkColor").addEventListener("change", (e) => setStyle({ color: colorValue(e.target) }));
  $("figLinkWidth").addEventListener("change", (e) => setStyle({ linewidth: Number(e.target.value) }));
  $("figLinkAlpha").addEventListener("change", (e) => setStyle({ alpha: Number(e.target.value) }));
  $("figLinkClear").addEventListener("click", () => {
    setLink(null);
    onChange();
  });
  // A press on a panel makes it the panel the settings edit.
  stage.addEventListener(
    "pointerdown",
    (e) => {
      const i = panels.findIndex((p) => p.canvas === e.target);
      if (i >= 0) setActive(i);
    },
    true
  );

  return {
    layout,
    vector,
    // Waits for online map tiles of the shown views and reads the raster layers at export resolution (`scale` pixels per
    // CSS pixel); throws when a layer's data is not available.
    ready: async (scale) => {
      const maps = panels.filter((p) => p.type === "map");
      await Promise.all(maps.map((p) => p.app.tilesReady()));
      for (const p of maps) await p.app.prepareExport(scale);
    },
    // What the last export did not draw at full fidelity: layers drawn from reduced copies or at reduced resolution.
    exportNotes: () => panels.filter((p) => p.type === "map").flatMap((p) => p.app.exportNotes),
    png,
    drawLinks: scheduleLinks,
    addPanel,
    removePanel,
    setActive,
    setArrange,
    setSplit,
    setLink,
    // Match summary of the link for the data centre: { lines, warn }.
    linkReport() {
      if (!link) return null;
      const lines = reportText();
      const r = link.rel;
      const warn = !!(r.error || !link.match || r.missing.length || r.repeated.length || link.match.unmatchedFrom.length || link.match.unmatchedTo.length || link.match.ambiguousFrom.length || link.match.ambiguousTo.length);
      return { lines, warn };
    },
    // The relation table changed (edited, replaced or removed from the figure's datasets).
    refreshLinks() {
      if (!link) return;
      matchNow();
      syncGroup();
      drawLinks();
    },
    rerender: () => {
      renderChrome();
      syncGroup();
      syncCanvasUi();
    },
    get count() {
      return panels.length;
    },
    get active() {
      return active;
    },
    get panels() {
      return panels;
    },
    get rects() {
      return rects;
    },
    get figure() {
      return { ...figure };
    },
    get link() {
      return link;
    },
    get shown() {
      return { ...shown };
    },
    // Links shown in the current views, in figure coordinates (also what the figure export draws).
    cubics: () => (link?.match && link.style.show ? collectLinks(panels, rects, link, figure.arrange) : { cubics: [], hot: 0, total: 0 }),
    // The figure without the panels' contents: arrangement, panel ids and types, and the links with their tables.
    spec() {
      return {
        figure: { ...figure, canvas: structuredClone(cv) },
        viewport: { ...vp },
        panels: panels.map((p) => ({ id: p.id, type: p.type })),
        links: link ? [{ from: panels[0].id, to: panels[1]?.id, dataset: link.dataset, fromCol: link.fromCol, toCol: link.toCol, style: { ...link.style } }] : [],
        active,
      };
    },
    setFigure(f = {}, viewport = null) {
      Object.assign(figure, normalizeFigure(f));
      setCanvas({ ...CANVAS_DEFAULT, ...(f.canvas ?? {}) }, false);
      relayout();
      if (cv.enabled && viewport?.zoom > 0) {
        Object.assign(vp, { zoom: clampZoom(viewport.zoom), x: viewport.x ?? 0, y: viewport.y ?? 0 });
        applyViewport();
      }
    },
    setCanvas,
    setPanelBox,
    applyTemplate,
    fitPanelsToPage,
    fitPage,
    setZoom,
    toStage,
    get canvas() {
      return structuredClone(cv);
    },
    get viewport() {
      return { ...vp };
    },
    get editMode() {
      return editMode;
    },
    setEditMode(m) {
      editMode = m === "content" ? "content" : "layout";
      renderChrome();
      syncCanvasUi();
    },
    setLegendArea,
    figureLegends,
  };
}
