import { EXTRA_GROUPS, PIE_GROUPS, extraFormat, formatPatch, sourcePatch, fieldGroup, pieFieldGroup, trackConflict } from "./extraform.js";
import { setPngDpi } from "./png.js";
import { toggleLegend } from "./legend.js";
import { createAppearance } from "./appearance.js";
import { installSelectMenus, swatchCss } from "./selectmenu.js";
import { createMultiSelect } from "./multiselect.js";
import { colorValue, installColorPicker, setColorValue } from "./colorpicker.js";
import { installColorEditor } from "./coloreditor.js";
import { createPaletteLibrary, samePalette } from "./palettelib.js";
import { App } from "./app.js";
import { getConfig } from "./config.js";
import { generateFigureR, generateR, generateScript, renderCode } from "./rcode.js";
import { applyI18n, getLang, onLang, setLang, t } from "./i18n.js";
import { UNROOTED } from "./annotations.js";
import { FULL_MAX_PX, collectFullTree, collectVector, svgBlob, toPDF, toSVG, writeSvgFile } from "./vector.js";
import { cladeTipLabels, idOf, labelOf } from "./model.js";
import { MAX_PAGES, WARN_BYTES, WARN_PAGES, estimateFullPdf, fullPdfBlob, planPdf, writeFullPdfFile } from "./fullpdf.js";
import { loadFont } from "./pdffont.js";
import { guessKey } from "./meta.js";
import { readTableFileAsync as readTableFile } from "./tableworker.js";
import { createDataViewer } from "./dataviewer.js";
import { loadScientificExample, exampleText, exampleTree } from "./demo.js";
import { EXAMPLE_FILES } from "./exampledata.js";
import { EXAMPLES, EXAMPLE_TREE_FILE } from "./examples.js";

export const NEW_PROJECT_KEY = "taijitree.newProject";
import { readScript, readFigureScript, applyScript } from "./rimport.js";
import { MAP_EXAMPLES, PHYLOGEO } from "./mapexamples.js";
import { RScriptError } from "./rscript.js";
import { portableFiles } from "./portable.js";
import { readDelimited } from "./table.js";
import { fieldKind, mapTargets, specOf as specOfTarget } from "./mapping.js";
import { LAYER_GROUPS, ADDABLE_TYPES, canMove, defaultParams, layerById } from "./layers.js";
import { LINETYPE_NAMES } from "./linetypes.js";
import { rangeUnavailable } from "./ranges.js";
import { resolveTimeAxis } from "./timeaxis.js";
import { isPolar } from "./links.js";
import { AXIS_LAYOUTS } from "./theme.js";
import { ARTIST_PALETTES, DEFAULT_CONTINUOUS, DEFAULT_DISCRETE, hexRgba, isLevelPalette, paletteColors, paletteNames, rgbaHex } from "./colormap.js";
import { BRANCH_LENGTH_LAYOUTS, ROOT_EDGE_LAYOUTS } from "./overlay.js";
import { EXTRA, extraLayoutOk, frameColumns } from "./extra.js";
import { guessPieKey, pieFormat } from "./pie.js";
import { SCALE_GRID_LAYOUTS, scaleGridSides, intervalTicks } from "./scalegrid.js";
import { SCALE_BAR_POSITIONS, scaleBarUnavailable } from "./scalebar.js";
import { SHAPES } from "./styles.js";
import { FONT_FAMILIES } from "./fonts.js";
import { LINEAR_LAYOUTS as LINEAR_ORIENT, orientIsDefault } from "./orient.js";
import { setupEditUi } from "./editui.js";
import { setupCladeUi } from "./cladeui.js";
import { annotationNames } from "./annotation.js";
import { guessRenameColumns, renameTips } from "./rename.js";
import { setupFigure } from "./figureui.js";
import { MapPanel } from "./mappanel.js";
import { GEO_TYPES } from "./map.js";
import { setupMapUi } from "./mapui.js";
import { LINK_DEFAULT, figureOf } from "./figure.js";
import { defaultLayers } from "./layers.js";
import { DataHub, localId, syncTables } from "./datahub.js";
import { GeoHub } from "./geosource.js";
import { createGeoRuntime } from "./georuntime.js";
import { mmToDots } from "./canvas.js";
import { PROJECT_EXTENSION, ProjectError, applyView, attachViews, captureFigure, captureProject, encodeJson, packProject, readProject, restoreProject, validateProject } from "./project.js";

// Above this many tip rows (or estimated bytes) a full tree export is streamed to a file chosen with the save dialog,
// when the browser allows it.
const STREAM_TIPS = 250000;
const STREAM_BYTES = 64 * 1048576;
const SEARCH_LIST_MAX = 100;
const SWATCH_COLORS = 24;
const PALETTE_ACTIONS = ["__new", "__edit", "__reset", "__library"];
// Select values that act instead of naming a palette: the editor actions and the palettes of the user's library.
const SAVED_PREFIX = "__saved:";
const isPaletteAction = (v) => PALETTE_ACTIONS.includes(v) || v.startsWith(SAVED_PREFIX);
const SEARCH_DEBOUNCE_MS = 120;

export function startGui(root, { body, dropTarget = window, onChange, onSelect, mode = "web" } = {}) {
  const $ = (id) => root.getElementById(id);
  const fmt = new Intl.NumberFormat("en-US");
  const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });


  const disposeSelectMenus = installSelectMenus(root, body, { search: () => t("ui.search"), empty: () => t("ui.noMatch") });
  const disposeColorPicker = installColorPicker(root, body, { t });
  let paletteStore = null;
  try {
    paletteStore = window.localStorage;
  } catch {}
  const paletteLib = createPaletteLibrary(paletteStore);
  const colorEditor = installColorEditor(root, body, { t, library: paletteLib });
  let current = null;
  let placed = { v: -1, corner: 0, dragged: false };
  let timings = null;
  let lastError = null;
  // Imported data tables: file, typed table, join parameters and the last match report (meta is empty when keys are duplicated).
  let viewer = null;
  let viewerQueued = false;
  const hub = new DataHub();
  const geoHub = new GeoHub({ runtime: createGeoRuntime(), mode });
  // The sources a map layer refers to, as a project stores them.
  const geoState = () => {
    const used = new Set(figure?.panels.flatMap((p) => (p.type === "map" ? p.app.layers.map((l) => l.geo?.source) : [])));
    return geoHub.state().filter((s) => used.has(s.id));
  };

  function showError(key, params) {
    lastError = { key, params };
    $("errorText").textContent = t(key, params);
    $("error").hidden = false;
  }
  function clearError() {
    lastError = null;
    $("error").hidden = true;
  }
  // What an export did not draw at full fidelity (raster layers from reduced copies of the data or at a reduced
  // resolution).
  function showExportNotes() {
    const notes = figure?.exportNotes?.() ?? [];
    if (notes.length) showError("geo.warn.exportNote", { items: notes.map((n) => (n.code === "derived" ? `${n.layer} (${t("geo.derivedShort")})` : `${n.layer} (${t("geo.scaleShort", { scale: Number(n.scale.toFixed(2)) })})`)).join("; ") });
  }
  // An error of a geographic file or layer: its reason in the user's language.
  function showGeoError(e) {
    if (e?.code && typeof e.code === "string" && e.params) return showError(`geo.err.${e.code}`, { ...e.params, hint: t(`geo.hint.${geoHub.mode}`) });
    return showError("export.failed", { message: e?.message || String(e) });
  }

  function renderTimings() {
    const box = $("timing");
    box.replaceChildren();
    const entries = timings ? Object.entries(timings) : [];
    if (!entries.length) {
      const empty = document.createElement("dd");
      empty.className = "empty";
      empty.textContent = t("diag.empty");
      box.appendChild(empty);
      return;
    }
    for (const [k, v] of entries) {
      const dt = document.createElement("dt");
      dt.textContent = t(`timing.${k}`);
      const dd = document.createElement("dd");
      dd.textContent = `${v.toFixed(1)} ms`;
      box.append(dt, dd);
    }
  }

  function addRow(list, key, value) {
    const dt = document.createElement("dt");
    dt.textContent = t(key);
    const dd = document.createElement("dd");
    dd.textContent = value;
    list.append(dt, dd);
  }

  function renderProps() {
    const node = current?.node;
    $("props").hidden = !node;
    if (!node) {
      placed.v = -1;
      return;
    }
    const list = $("propsList");
    list.replaceChildren();
    addRow(list, "props.id", String(node.id));
    addRow(list, "props.type", t(node.isTip ? "props.tip" : "props.internal"));
    addRow(list, "props.label", node.label || t("props.none"));
    addRow(list, "props.subtree", fmt.format(node.tips));
    addRow(list, "props.branch", node.branch.toFixed(4));
    addRow(list, "props.rootDist", node.rootDist.toFixed(4));
    if (node.pie) addRow(list, "props.pie", `${node.pie.category} · ${(node.pie.fraction * 100).toFixed(1)}% · ${fmt.format(node.pie.value)}`);
    const key = copied?.v === node.v ? (copied.ok ? "props.copied" : "props.copyFailed") : node.isTip ? "props.copyTip" : "props.copyClade";
    $("propsCopyText").textContent = t(key, { n: fmt.format(node.tips) });
    $("propsCollapseText").dataset.i18n = node.collapsed ? "props.expandClade" : "props.collapseClade";
    $("propsCollapseText").textContent = t($("propsCollapseText").dataset.i18n);
    edits?.renderEditProps(node);
    if (node.collapsed && placed.v !== node.v && !propsTouched.has("colors")) propsOpen.colors = true;
    syncSections();
    $("propsBalanceRow").hidden = !app.isBinary(node.v);
    $("propsHlRemove").hidden = !app.layerAt(node.v, "highlight");
    $("propsLbRemove").hidden = !app.layerAt(node.v, "clade_label");
    const unrooted = UNROOTED.includes(app.layout);
    $("propsLabel").disabled = unrooted;
    $("propsLabelText").disabled = unrooted;
    placeProps(node.v);
  }

  // Groups of the node window; they fold so that the window stays small. A collapsed clade opens the colours once, where its fill is set.
  const propsOpen = { info: true, actions: false, colors: false, anno: false };
  const propsTouched = new Set();
  function syncSections() {
    for (const b of $("props").querySelectorAll(".sec-head")) {
      const open = propsOpen[b.dataset.sec];
      b.setAttribute("aria-expanded", String(open));
      b.closest(".props-sec").querySelector(".sec-body").hidden = !open;
    }
  }
  $("props").addEventListener("click", (e) => {
    const b = e.target.closest(".sec-head");
    if (!b) return;
    propsOpen[b.dataset.sec] = !propsOpen[b.dataset.sec];
    propsTouched.add(b.dataset.sec);
    syncSections();
    if (app?.selected >= 0) placeProps(app.selected);
  });
  syncSections();

  let copied = null;
  let copyTimer = 0;
  let codeCopyTimer = 0;
  const POP_GAP = 14;
  const POP_MARGIN = 8;
  const POP_MIN_H = 120;
  // Opens to the lower right of the node; when that side lacks room it opens to the left and/or above. If no corner holds the whole
  // window it takes the roomier vertical side and scrolls inside.
  function placeProps(v) {
    if (placed.v !== v) placed = { v, corner: 0, dragged: false };
    if (!app.scene) return;
    const props = $("props");
    const W = $("stage").clientWidth;
    const H = $("stage").clientHeight;
    if (!placed.dragged) props.style.maxHeight = "";
    const w = props.offsetWidth;
    const h = props.offsetHeight;
    const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    const put = (left, top) => {
      props.style.left = `${Math.round(clamp(left, POP_MARGIN, W - POP_MARGIN - w))}px`;
      props.style.top = `${Math.round(clamp(top, POP_MARGIN, H - POP_MARGIN - props.offsetHeight))}px`;
    };
    if (placed.dragged) return put(props.offsetLeft, props.offsetTop);
    const [x, y] = app.scene.point(v);
    const at = figure?.count > 1 || figure?.canvas.enabled ? figure.rects[figure.active] : { x: 0, y: 0 };
    const [px, py] = figure ? figure.toStage(app.view.screenX(x) + at.x, app.view.screenY(y) + at.y) : [app.view.screenX(x), app.view.screenY(y)];
    const sides = { right: px + POP_GAP, left: px - POP_GAP - w };
    const rows = { below: py + POP_GAP, above: py - POP_GAP - h };
    const fitsX = (L) => L >= POP_MARGIN && L + w <= W - POP_MARGIN;
    const fitsY = (T) => T >= POP_MARGIN && T + h <= H - POP_MARGIN;
    for (const row of ["below", "above"]) {
      for (const side of ["right", "left"]) {
        if (fitsX(sides[side]) && fitsY(rows[row])) return put(sides[side], rows[row]);
      }
    }
    const room = { below: H - POP_MARGIN - py - POP_GAP, above: py - POP_GAP - POP_MARGIN };
    const row = room.below >= room.above ? "below" : "above";
    const height = Math.max(Math.min(POP_MIN_H, H - 2 * POP_MARGIN), Math.min(h, room[row]));
    props.style.maxHeight = `${height}px`;
    const top = row === "below" ? py + POP_GAP : py - POP_GAP - height;
    const left = fitsX(sides.right) ? sides.right : fitsX(sides.left) ? sides.left : px - w / 2;
    put(left, top);
  }

  function setIdle(id, value) {
    if (root.activeElement !== $(id)) $(id).value = value;
  }

  const roundSig = (x) => Number(x.toPrecision(3));

  function renderStatus() {
    if (!current) return;
    $("sTips").textContent = fmt.format(current.tips);
    $("sNodes").textContent = fmt.format(current.nodes);
    $("sRows").textContent = fmt.format(current.rows);
    $("sRenderer").textContent = current.renderer;
  }

  function renderAll() {
    applyI18n(root);
    body.lang = getLang();
    renderStatus();
    renderProps();
    renderTimings();
    if (lastError) $("errorText").textContent = t(lastError.key, lastError.params);
    if (app) renderSearch();
    for (const b of $("lang").querySelectorAll("button")) {
      const on = b.dataset.lang === getLang();
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  let app;
  let edits = null;
  let panelQueued = false;
  let searchTimer = 0;
  let searchActive = -1;
  let shownTimer = 0;
  const searchInput = $("searchInput");
  // Every panel of the figure has its own engine; the settings, the node window and the status follow the active one
  // (`app`). Changes of any panel redraw the links and the code of the figure.
  function createApp(canvas, overlay, info = document.createElement("div")) {
    const own = new App({
      canvas,
      overlay,
      panel: info,
      onSelect: (node) => own === app && onSelect?.(node),
      onRender: () => {
        if (own === app && !$("props").hidden && app.selected >= 0) placeProps(app.selected);
        figure?.drawLinks();
      },
      onChange: (a, { ui = false } = {}) => {
        if (!ui && figure) {
          syncData();
          // Maps that share category colours with this panel follow its mapping.
          for (const p of mapPanels()) if (p.app.layers.some((l) => l.symbol?.share)) p.app.requestRender();
          if (mapUi?.map?.layers.some((l) => l.symbol?.share)) mapUi.sync();
        }
        if (own !== app) {
          if (!ui) scheduleCode();
          figure?.drawLinks();
          figure?.rerender();
          return;
        }
        if (!ui) scheduleCode();
        if (app) {
          syncStyles();
          if (!searchTimer && app.search.query !== searchInput.value) {
            searchInput.value = "";
            renderSearch();
          } else if (!ui && app.searchScope === "shown" && app.search.query) {
            clearTimeout(shownTimer);
            shownTimer = setTimeout(() => {
              app.refreshSearch();
              renderSearch();
            }, SEARCH_DEBOUNCE_MS);
          }
        }
        if (viewer?.isOpen && !viewerQueued) {
          viewerQueued = true;
          requestAnimationFrame(() => {
            viewerQueued = false;
            viewer?.refresh();
          });
        }
        figure?.drawLinks();
        if (figure?.count > 1) figure.rerender();
        if (!ui) onChange?.(a);
      },
      onPanel(info) {
        if (own !== app) return;
        current = info;
        if (panelQueued) return;
        panelQueued = true;
        requestAnimationFrame(() => {
          panelQueued = false;
          renderStatus();
          renderProps();
          if (viewer?.isOpen) viewer.refresh();
        });
      },
    });
    return own;
  }
  let figure = null;
  let mapUi = null;
  try {
    app = createApp($("gl"), $("labels"), $("info"));
  } catch (err) {
    renderAll();
    showError("error.webgl");
    if (mode === "web" && err?.code === "noWebGL2") return null;
    throw new Error(`WebGL2 unavailable: ${err?.message ?? err}`);
  }

  // A map panel's settings replace the tree settings in the side bar while it is active; `app` stays the last tree.
  function createMap(canvas, overlay) {
    overlay.hidden = true;
    return new MapPanel({
      canvas,
      overlay,
      resolve: (id) => hub.get(id),
      geo: geoHub,
      sharedPalette: (share) => sharedPalette(share),
      onChange: (m) => {
        if (mode === "web") onChange?.(m);
        scheduleCode();
        figure?.drawLinks();
        figure?.rerender();
        if (mapUi?.map === m) mapUi.sync();
        viewer?.refresh();
      },
      onRender: () => figure?.drawLinks(),
    });
  }

  // Makes another panel's engine the one the interface edits.
  function activate(next, type = "tree") {
    mapUi?.setMap(type === "map" ? next : null);
    if (type === "map") {
      $("props").hidden = true;
      return;
    }
    if (next === app) return;
    app = next;
    current = null;
    placed = { v: -1, corner: 0, dragged: false };
    $("props").hidden = true;
    clearTimeout(searchTimer);
    searchTimer = 0;
    searchInput.value = app.search.query;
    edits?.setApp(app);
    viewer?.setApp(app);
    app.updatePanel();
    syncStyles();
    scheduleCode();
    renderSearch();
    renderStatus();
    renderProps();
  }

  async function run(task) {
    clearError();
    $("sBusy").hidden = false;
    try {
      timings = await task();
      renderTimings();
    } catch (e) {
      showError("error.parse", { message: e?.message || String(e) });
    } finally {
      $("sBusy").hidden = true;
    }
  }

  async function openFile(file) {
    let text;
    try {
      text = await file.text();
    } catch (e) {
      showError("error.read", { message: e?.message || String(e) });
      return;
    }
    if (!text.trim()) {
      showError("error.empty");
      return;
    }
    if (app.tree) {
      const choice = await confirmReplace();
      if (choice === "cancel") return;
      if (choice === "save" && !(await exportProject())) return;
    }
    await run(() => app.load(text, { worker: $("worker").checked, name: file.name, format: $("treeFormat").value }));
    stashName = null;
  }

  $("importTree").addEventListener("click", () => $("file").click());
  $("importProject").addEventListener("click", () => $("projectFile").click());
  $("file").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) await openFile(f);
  });
  $("loadExample").addEventListener("click", () => run(() => ($("scientificExample").value === "phylogeo" ? loadPhylogeo() : loadScientificExample(app, $("scientificExample").value))));
  $("random").addEventListener("click", () => run(() => app.loadRandom(Math.max(2, Number($("ntips").value) || 10000), 1)));
  $("fit").addEventListener("click", () => (mapUi?.map ? mapUi.map.fit() : app.fit(true)));
  $("expand").addEventListener("click", () => app.expandAll());
  edits = setupEditUi({ $, app, t, captureUi, applyUi, root, mapping: { fillPalette, paintPalette, paletteAction, legendLevels, customSig, isPaletteAction }, refs: { fill: (el, data) => fillDataSelect(el, data), columns: (data) => refColumns(data), hint: (data, field, any) => refHint(data, field, any), defaultData: () => defaultData(), dataOf: (value) => dataOfValue(value) } });
  const cladeUi = setupCladeUi({
    $, t, option, onLang,
    el: (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {}),
    getApp: () => app,
    download: (blob, name) => download(blob, name),
    baseName: () => baseName(),
    showError,
    clearError,
    pivotTable: () => viewer?.cladeSheet(),
  });
  $("propsCollapse").addEventListener("click", () => app.toggleSelected());
  $("propsHighlight").addEventListener("click", () => app.addHighlight(app.selected));
  $("propsHlRemove").addEventListener("click", () => {
    const layer = app.layerAt(app.selected, "highlight");
    if (layer) app.removeLayer(layer.id);
  });
  $("propsBalance").addEventListener("click", () => app.addLayer("balance_highlight", { node: app.selected }));
  $("propsLink").addEventListener("click", () => {
    app.startLink(app.selected);
    app.select(-1);
  });
  const cancelLinkOnEscape = (e) => e.key === "Escape" && app.cancelLink();
  window.addEventListener("keydown", cancelLinkOnEscape);
  app.onLinkMode = (on) => ($("pickHint").hidden = !on);
  $("propsText").addEventListener("click", () => app.addLayer("annotation_text", { scope: "nodes", nodes: [app.selected], source: "text", text: current?.node?.label || String(current?.node?.id ?? "") }));
  $("propsLabel").addEventListener("click", () => {
    const v = app.selected;
    const text = $("propsLabelText").value.trim() || current.node.label || `Clade ${current.node.id}`;
    const gap = roundSig(app.tree.maxX[app.tree.root] * 0.02) || 0.1;
    const linear = app.layout === "rectangular" || app.layout === "slanted";
    const polar = !linear && app.layout !== "dendrogram";
    app.addCladeLabel(v, text, { barOffset: gap, labelOffset: polar ? gap * 3 : gap, hjust: linear ? 0 : 0.5, angle: polar ? "auto" : 0 });
  });
  $("propsLbRemove").addEventListener("click", () => {
    const layer = app.layerAt(app.selected, "clade_label");
    if (layer) app.removeLayer(layer.id);
  });
  $("propsLabelText").addEventListener("change", (e) => {
    const lb = app.layerAt(app.selected, "clade_label");
    if (lb && e.target.value.trim()) app.setLayerParams(lb.id, { label: e.target.value.trim() });
  });
  $("propsClose").addEventListener("click", () => {
    app.select(-1);
    app.renderNow(true);
  });
  $("collapseH").addEventListener("change", (e) => app.setCollapseHeight({ rel: Math.max(0, Number(e.target.value)) }));
  $("collapseSmall").addEventListener("click", () => app.collapseBySize(Math.max(2, Number($("smallN").value) || 10)));
  function segmented(id, onPick) {
    $(id).addEventListener("click", (e) => {
      const b = e.target.closest("button[data-value]");
      if (!b) return;
      markSegment(id, b.dataset.value);
      onPick(b.dataset.value);
    });
  }
  segmented("wedgeMode", (v) => app.setWedgeMode(v));
  $("wedgeCentered").addEventListener("change", (e) => app.setCollapseCentered(e.target.checked));
  segmented("layoutMode", (v) => app.setLayout(v));
  $("openAngle").addEventListener("change", (e) => app.setOpenAngle(Number(e.target.value)));
  const applyBranchMode = () => {
    const mode = $("branchLengthMode").value;
    const value = Number($("branchLengthValue").value);
    app.setBranchMode(mode, mode === "fixed" ? (Number.isFinite(value) && value >= 0 ? value : 1) : null);
  };
  $("rotateLeft").addEventListener("click", () => app.setOrientation({ angle: app.orient.angle - 90 }));
  $("rotateRight").addEventListener("click", () => app.setOrientation({ angle: app.orient.angle + 90 }));
  $("rotateAngle").addEventListener("change", (e) => app.setOrientation({ angle: Number(e.target.value) || 0 }));
  $("orientReset").addEventListener("click", () => app.setOrientation({ angle: 0, mirror: "none" }));
  $("mirrorMode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (b) app.setOrientation({ mirror: b.dataset.value });
  });
  $("ladderize").addEventListener("change", (e) => app.setLadderize(e.target.checked, app.source.right ?? false));
  $("autoCollapse").addEventListener("click", () => {
    const min = Math.max(1, Number($("autoMin").value) || 1);
    const max = Math.max(min, Number($("autoMax").value) || min);
    app.autoCollapse(min, max);
  });
  $("themePreset").addEventListener("change", (e) => app.setTheme({ preset: e.target.value }));
  $("themeBg").addEventListener("input", (e) => app.setTheme({ bgcolor: e.target.value.toUpperCase() }));
  $("themeTransparent").addEventListener("change", e => app.setTheme({ bgcolor: e.target.checked ? "transparent" : $("themeBg").value.toUpperCase() }));
  $("themeFg").addEventListener("input", (e) => app.setTheme({ fgcolor: colorValue(e.target) }));
  $("themeFontsize").addEventListener("change", (e) => Number(e.target.value) > 0 && app.setTheme({ fontsize: Number(e.target.value) }));
  $("fontFamily").addEventListener("change", (e) => app.setFont({ family: e.target.value }));
  $("fontSize").addEventListener("change", (e) => app.setFont({ size: Number(e.target.value) > 0 ? Number(e.target.value) : "auto" }));
  $("fontColor").addEventListener("input", (e) => app.setFont({ color: colorValue(e.target) }));
  $("fontColorClear").addEventListener("click", () => app.setFont({ color: null }));
  $("fontBold").addEventListener("change", (e) => app.setFont({ bold: e.target.checked }));
  $("fontItalic").addEventListener("change", (e) => app.setFont({ italic: e.target.checked }));
  // Tip label renaming: the table and its two columns are chosen here; a valid choice is applied at once (live
  // preview), an invalid one is only reported. `pending` is what the controls show, `applied` mirrors app.rename.
  let pending = null;
  let applied = null;
  const renameKey = (r) => (r ? `${r.table}\u0000${r.id}\u0000${r.name}` : "");
  function renameChoice() {
    const table = $("renameTable").value;
    return table ? { table, id: $("renameId").value, name: $("renameName").value } : null;
  }
  function renamePreview() {
    const box = $("renamePreview");
    const spec = pending;
    const ds = spec && app.extraData.get(spec.table);
    if (!ds || !app.tree) return box.replaceChildren();
    const live = renameKey(spec) === renameKey(app.rename) ? app.renaming() : renameTips(app.tree, ds.table, spec);
    const r = live.report;
    if (r.error) {
      const ids = (r.duplicates ?? []).join(", ") + (r.duplicateCount > (r.duplicates?.length ?? 0) ? ", …" : "");
      return box.replaceChildren(Object.assign(document.createElement("div"), { textContent: t(`rename.error.${r.error}`, { ids }) }));
    }
    const lines = [t("rename.summary", {
      renamed: r.renamed,
      unmatched: r.unmatchedTips,
      blank: r.blank ? t("rename.summaryBlank", { n: r.blank }) : "",
      rows: r.unmatchedRows ? t("rename.summaryRows", { n: r.unmatchedRows }) : "",
    }), ...r.examples.map(([from, to]) => t("rename.example", { from, to }))];
    box.replaceChildren(...lines.map((text) => Object.assign(document.createElement("div"), { textContent: text })));
  }
  function applyRenameChoice() {
    pending = renameChoice();
    if (!pending) {
      applied = null;
      app.setRename(null);
      return;
    }
    const ds = app.extraData.get(pending.table);
    const { report } = ds ? renameTips(app.tree, ds.table, pending) : { report: { error: "table" } };
    if (!report.error) {
      applied = pending;
      app.setRename(pending);
    }
    syncRename();
  }
  function fillRenameColumns(table, keep) {
    const names = table ? table.columns.map((c) => c.name) : [];
    for (const id of ["renameId", "renameName"]) {
      const el = $(id);
      el.replaceChildren(...names.map((n) => option(n, n)));
      el.disabled = !names.length;
    }
    if (keep) {
      $("renameId").value = keep.id;
      $("renameName").value = keep.name;
    }
  }
  function syncRename() {
    if (renameKey(app.rename) !== renameKey(applied)) {
      applied = app.rename ? { ...app.rename } : null;
      pending = applied;
    }
    const tables = app.dataTables();
    const sig = `${getLang()}|${tables.map((x) => `${x.id}:${x.label}`).join("|")}`;
    const select = $("renameTable");
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      select.replaceChildren(option("", t("rename.none")), ...tables.map((x) => option(x.id, x.label)));
    }
    $("renameEmpty").hidden = tables.length > 0;
    select.disabled = !tables.length;
    const ds = pending && tables.find((x) => x.id === pending.table);
    if (!ds) pending = null;
    if (root.activeElement !== select) select.value = pending?.table ?? "";
    const colSig = `${pending?.table ?? ""}|${ds ? ds.table.columns.map((c) => c.name).join("\u0000") : ""}`;
    if ($("renameId").dataset.sig !== colSig) {
      $("renameId").dataset.sig = colSig;
      fillRenameColumns(ds?.table, pending);
    } else if (pending) {
      $("renameId").value = pending.id;
      $("renameName").value = pending.name;
    }
    $("renameReset").disabled = !app.rename;
    renamePreview();
  }
  $("renameTable").addEventListener("change", () => {
    const ds = app.dataTables().find((x) => x.id === $("renameTable").value);
    if (!ds) return applyRenameChoice();
    const guess = app.tree ? guessRenameColumns(app.tree, ds.table) : null;
    const columns = ds.table.columns.map((c) => c.name);
    const choice = guess ?? { id: columns[0], name: columns[1] ?? columns[0] };
    $("renameId").dataset.sig = "";
    pending = { table: ds.id, ...choice };
    fillRenameColumns(ds.table, pending);
    applyRenameChoice();
  });
  for (const id of ["renameId", "renameName"]) $(id).addEventListener("change", applyRenameChoice);
  $("renameReset").addEventListener("click", () => {
    pending = null;
    applied = null;
    $("renameTable").value = "";
    fillRenameColumns(null, null);
    app.setRename(null);
    syncRename();
  });
  const applyPanel = () => {
    if (!$("panelOn").checked) return app.setPanel(null);
    const w = Number($("panelWidth").value);
    const h = Number($("panelHeight").value);
    app.setPanel({ width: w > 0 ? w : 50, height: h > 0 ? h : 50, unit: $("panelUnit").value });
  };
  for (const id of ["panelOn", "panelWidth", "panelHeight", "panelUnit"]) $(id).addEventListener("change", applyPanel);
  $("branchLengthMode").addEventListener("change", applyBranchMode);
  $("branchLengthValue").addEventListener("change", applyBranchMode);
  $("branchLinetype").addEventListener("change", (e) => app.setBranchLine({ linetype: e.target.value }));
  $("branchLineend").addEventListener("change", (e) => app.setBranchLine({ lineend: e.target.value }));
  $("lineWidth").addEventListener("change", (e) => app.setLineWidth(e.target.value === "" ? "auto" : Number(e.target.value)));
  function markSegment(id, value) {
    for (const o of $(id).querySelectorAll("button[data-value]")) {
      const on = o.dataset.value === value;
      o.classList.toggle("on", on);
      o.setAttribute("aria-pressed", String(on));
    }
  }
  function syncControls() {
    edits?.syncEdits();
    markSegment("layoutMode", app.layout);
    markSegment("wedgeMode", app.wedgeMode);
    $("wedgeCentered").checked = !!app.collapseCentered;
    $("wedgeCentered").disabled = app.layout === "ape";
    markSegment("mirrorMode", app.orient.mirror);
    $("rotateAngleRow").hidden = LINEAR_ORIENT.includes(app.layout);
    if (root.activeElement !== $("rotateAngle")) $("rotateAngle").value = app.orient.angle;
    $("orientReset").disabled = orientIsDefault(app.orient);
    $("openAngleField").hidden = app.layout !== "fan";
    if (root.activeElement !== $("openAngle")) $("openAngle").value = app.openAngle;
    setIdle("lineWidth", app.lineWidth === "auto" ? "" : app.lineWidth);
    $("ladderize").checked = !!app.source.ladderize;
    $("themePreset").value = app.theme.preset;
    $("themeHint").hidden = app.theme.preset === "void" || AXIS_LAYOUTS.includes(app.layout);
    $("themeTransparent").checked = app.theme.bgcolor === "transparent";
    $("themeBg").disabled = app.theme.bgcolor === "transparent";
    if (app.theme.bgcolor !== "transparent") $("themeBg").value = app.theme.bgcolor.toLowerCase();
    setColorValue($("themeFg"), app.theme.fgcolor);
    setIdle("themeFontsize", app.theme.fontsize);
    $("fontFamily").value = app.font.family;
    setIdle("fontSize", app.font.size === "auto" ? "" : app.font.size);
    setColorValue($("fontColor"), app.font.color ?? app.theme.fgcolor);
    $("fontColorClear").disabled = app.font.color == null;
    $("fontBold").checked = app.font.bold;
    $("fontItalic").checked = app.font.italic;
    syncRename();
    $("panelOn").checked = !!app.figure;
    for (const id of ["panelWidth", "panelHeight", "panelUnit"]) $(id).disabled = !app.figure;
    if (app.figure) {
      setIdle("panelWidth", app.figure.width ?? "");
      setIdle("panelHeight", app.figure.height ?? "");
      $("panelUnit").value = app.figure.unit;
    }
    $("branchLengthMode").value = app.branchMode.mode;
    $("branchLengthValueRow").hidden = app.branchMode.mode !== "fixed";
    if (app.branchMode.mode === "fixed") setIdle("branchLengthValue", app.branchMode.value);
    $("branchLinetype").value = app.branchLine.linetype;
    $("branchLineend").value = app.branchLine.lineend;
  }
  const nodeText = (v) => (v >= 0 && v < app.tree.N ? labelOf(app.tree, v) || String(idOf(app.tree, v)) : "");
  function layerName(l) {
    const base = t(`layer.type.${l.type}`);
    if (l.type === "highlight" || l.type === "balance_highlight") return `${base} · ${nodeText(l.params.node)}`;
    if (l.type === "link") return `${base} · ${l.params.pairs.map(([a, b]) => `${nodeText(a)} – ${nodeText(b)}`).join(", ")}`;
    if (l.type === "node_range") return l.params.range ? `${base} · ${l.params.range}` : base;
    if (l.type === "annotation_text") return l.params.source === "text" && l.params.text ? `${base} · ${l.params.text}` : base;
    if (l.type === "clade_label") return `${base} · ${l.params.label}`;
    if (l.type === "node_pie") {
      const p = l.params;
      const what = p.columns?.length ? p.columns.join(", ") : p.category ? `${p.category} / ${p.value}` : p.data != null ? tableLabel(p.data) : null;
      return what ? `${base} · ${what}` : base;
    }
    if (l.type.startsWith("extra_")) {
      const p = l.params;
      const what = p.columns?.length ? p.columns.join(", ") : p.variable ? `${p.variable} / ${p.value}` : p.value;
      return what ? `${base} · ${what}` : base;
    }
    return base;
  }
  const iconButton = (cls, icon, title, onClick, disabled = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `icon-btn small ${cls}`;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.disabled = disabled;
    b.innerHTML = `<svg class="ic"><use href="#${icon}"/></svg>`;
    b.addEventListener("click", onClick);
    return b;
  };
  // Collapsed clades have a group of their own: a tree can have thousands, so the rows are built only while the group is
  // open and in pages.
  const WEDGE_PAGE = 100;
  const wedgeOpen = new Set();
  const wedgeEditors = new Map();
  const pendingEditors = [];
  let wedgeShown = WEDGE_PAGE;
  const wedgeGroupOpen = () => $("gh-wedges").getAttribute("aria-expanded") === "true";
  function renderWedgeList() {
    const group = $("grp-wedges");
    const wedges = app.tree ? app.wedgeNodes ?? [] : [];
    group.hidden = !wedges.length;
    if (!wedges.length) {
      wedgeOpen.clear();
      wedgeEditors.clear();
      $("wedgeList").replaceChildren();
      $("wedgeList").dataset.sig = "";
      return;
    }
    $("wedgeTitle").textContent = t("wedges.title", { count: fmt.format(wedges.length) });
    if (!wedgeGroupOpen()) {
      $("wedgeList").replaceChildren();
      $("wedgeList").dataset.sig = "";
      wedgeEditors.clear();
      return;
    }
    const list = $("wedgeList");
    const shown = [...wedges].slice(0, wedgeShown);
    for (const v of [...wedgeOpen]) if (!shown.includes(v)) wedgeOpen.delete(v);
    const sig = JSON.stringify([getLang(), shown.map((v) => [v, nodeText(v), app.tree.tipCount[v], app.cladeIdOf(v)]), wedges.length, [...wedgeOpen]]);
    if (list.dataset.sig === sig) {
      for (const e of wedgeEditors.values()) e.render();
      return;
    }
    list.dataset.sig = sig;
    wedgeEditors.clear();
    pendingEditors.length = 0;
    const rows = shown.map(wedgeItem);
    if (wedges.length > shown.length) {
      const more = document.createElement("li");
      more.className = "wedge-more";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn wide";
      btn.textContent = t("wedges.more", { shown: fmt.format(shown.length), total: fmt.format(wedges.length) });
      btn.addEventListener("click", () => {
        wedgeShown += WEDGE_PAGE;
        renderWedgeList();
      });
      more.append(btn);
      rows.push(more);
    }
    list.replaceChildren(...rows);
    if (edits) for (const [body, v] of pendingEditors) wedgeEditors.set(v, edits.mountWedgeEditor(body, v));
    for (const e of wedgeEditors.values()) e.render();
  }
  $("gh-wedges").addEventListener("click", () => setTimeout(renderWedgeList));
  $("gh-nodeTexts").addEventListener("click", () => setTimeout(placeTextEditor));
  function wedgeItem(v) {
    const li = document.createElement("li");
    li.className = "wedge-item";
    const row = document.createElement("div");
    row.className = "layer-row wedge-row";
    const open = wedgeOpen.has(v);
    const name = document.createElement("button");
    name.type = "button";
    name.className = "layer-name";
    name.setAttribute("aria-expanded", String(open));
    name.textContent = `${app.cladeIdOf(v) ?? ""} · ${t("layers.wedge", { name: nodeText(v), count: app.tree.tipCount[v] })}`;
    name.title = t("layers.wedgeEdit");
    name.addEventListener("click", () => {
      if (!wedgeOpen.delete(v)) wedgeOpen.add(v);
      renderWedgeList();
    });
    row.append(
      name,
      iconButton("", "i-fit", t("layers.wedgeLocate"), () => app.select(v)),
      iconButton("", "i-expand", t("layers.wedgeUnfold"), () => app.toggleCollapse(v))
    );
    li.append(row);
    if (open) {
      const body = document.createElement("div");
      body.className = "wedge-edit";
      body.append(cladeUi.renameField(v));
      li.append(body);
      pendingEditors.push([body, v]);
    }
    return li;
  }
  // Node text layers are listed in a section of their own (they are often many); their order is still that of the layer stack.
  const isNodeText = (l) => l.type === "annotation_text";
  let shownActive = null;
  function fillLayerList(list, layers) {
    for (const li of list.children) {
      const current = String(li.dataset.id === app.activeLayer);
      li.setAttribute("aria-current", current);
      li.querySelector(".layer-row")?.setAttribute("aria-current", current);
    }
    const sig = JSON.stringify([getLang(), layers.map((l) => [l.id, layerName(l), l.visible, canMove(app.layers, l.id, 1), canMove(app.layers, l.id, -1)])]);
    // Rows are rebuilt only when something shown in them changed, so a click is not lost to a re-render between
    // mouse down and up (an input losing focus triggers a parameter update); selecting a layer only moves the marker.
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    // The form of node text layers may sit in a row about to be dropped: it goes back to its section first.
    const form = $("gb-annotationText");
    if (form && list.contains(form)) $("grp-annotationText").append(form);
    list.replaceChildren(...layers.map((l) => (isNodeText(l) ? nodeTextItem(l) : layerRow(l))));
  }
  // A node text row edits its layer in place, as a collapsed clade does: the form of the current node text layer is moved
  // under its row (`textEditorOpen`), and clicking the current row again folds it. The form's own section is never shown;
  // it only keeps the form while no row holds it.
  let textEditorOpen = true;
  function nodeTextItem(l) {
    const li = document.createElement("li");
    li.className = "wedge-item";
    li.dataset.id = l.id;
    const row = layerRow(l, "div");
    row.removeAttribute("data-id");
    const node = layerNode(l);
    if (node >= 0) {
      row.querySelector(".layer-name").after(iconButton("", "i-fit", t("layers.wedgeLocate"), () => {
        app.selectLayer(l.id);
        app.select(node);
      }));
    }
    const edit = document.createElement("div");
    edit.className = "wedge-edit";
    edit.hidden = true;
    li.append(row, edit);
    return li;
  }
  function placeTextEditor() {
    const body = $("gb-annotationText");
    const sec = $("grp-annotationText");
    if (!body || !sec) return;
    const layer = layerById(app.layers, app.activeLayer);
    const open = !!layer && isNodeText(layer) && textEditorOpen && $("gh-nodeTexts").getAttribute("aria-expanded") === "true";
    let host = null;
    for (const li of $("nodeTextList").children) {
      const edit = li.querySelector(":scope > .wedge-edit");
      const here = open && li.dataset.id === layer.id;
      if (edit) edit.hidden = !here;
      li.querySelector(".layer-name")?.setAttribute("aria-expanded", String(here));
      if (here) host = edit;
    }
    if (host && body.parentElement !== host) host.append(body);
    else if (!host && body.parentElement !== sec) sec.append(body);
    body.hidden = false;
    sec.hidden = true;
  }
  const layerNode = (l) => l.params.node ?? l.params.nodes?.[0] ?? l.params.pairs?.[0]?.[0] ?? -1;
  // In their own section node text layers are named by their text alone.
  const rowName = (l) => (isNodeText(l) && l.params.source === "text" && l.params.text ? l.params.text : layerName(l));
  function layerRow(l, tag = "li") {
    const fixed = l.type === "tree";
    const li = document.createElement(tag);
    li.className = `layer-row${l.visible ? "" : " off"}`;
    li.dataset.id = l.id;
    li.setAttribute("aria-current", String(l.id === app.activeLayer));
    const name = document.createElement("button");
    name.type = "button";
    name.className = "layer-name";
    name.textContent = rowName(l);
    name.title = `${layerName(l)} · ${t("layers.select")}`;
    name.addEventListener("click", () => {
      // A node text row only opens or folds its editor; its locate button selects the node.
      if (isNodeText(l)) {
        textEditorOpen = l.id !== app.activeLayer || !textEditorOpen;
        return l.id === app.activeLayer ? placeTextEditor() : app.selectLayer(l.id);
      }
      app.selectLayer(l.id);
      const node = layerNode(l);
      if (node >= 0) app.select(node);
    });
    const eye = fixed ? document.createElement("span") : iconButton("", l.visible ? "i-eye" : "i-eye-off", t("layers.show"), () => app.setLayerVisible(l.id, !l.visible));
    if (!fixed) eye.setAttribute("aria-pressed", String(l.visible));
    li.append(eye, name);
    if (!fixed) {
      li.append(
        iconButton("up", "i-chevron", t("layers.up"), () => app.moveLayer(l.id, 1), !canMove(app.layers, l.id, 1)),
        iconButton("", "i-chevron", t("layers.down"), () => app.moveLayer(l.id, -1), !canMove(app.layers, l.id, -1)),
        iconButton("", "i-close", t("layers.remove"), () => app.removeLayer(l.id))
      );
    }
    return li;
  }
  // Layers listed from the top of the stack down; the order here is the drawing order of every renderer and of the R code.
  function renderLayerList() {
    renderWedgeList();
    const list = $("layerList");
    if (!app.tree) {
      list.replaceChildren();
      $("nodeTextList").replaceChildren();
      list.dataset.sig = $("nodeTextList").dataset.sig = "";
      $("grp-nodeTexts").hidden = true;
      return;
    }
    const layers = [...app.layers].reverse();
    fillLayerList(list, layers.filter((l) => !isNodeText(l)));
    const texts = layers.filter(isNodeText);
    $("grp-nodeTexts").hidden = !texts.length;
    $("nodeTextTitle").textContent = t("nodeTexts.title", { count: fmt.format(texts.length) });
    fillLayerList($("nodeTextList"), texts);
    // A node text layer that has just become the current one (added, or picked on the tree) is shown in its section.
    if (app.activeLayer !== shownActive) {
      shownActive = app.activeLayer;
      if (texts.some((l) => l.id === shownActive)) {
        textEditorOpen = true;
        if ($("gh-nodeTexts").getAttribute("aria-expanded") !== "true") $("gh-nodeTexts").click();
      }
    }
    placeTextEditor();
    const add = $("layerAdd");
    const ranges = app.meta ? [...app.meta.columns.values()].some((c) => c.kind === "range") : false;
    const addSig = `${getLang()}|${ranges}`;
    if (add.dataset.sig !== addSig) {
      add.dataset.sig = addSig;
      const types = ADDABLE_TYPES.filter((type) => type !== "node_range" || ranges);
      add.replaceChildren(option("", t("layers.addPlaceholder")), ...LAYER_GROUPS.map(group => {
        const el = document.createElement("optgroup");
        el.label = t(`layers.category.${group.name}`);
        el.append(...group.types.filter(type => types.includes(type)).map(type => option(type, t(`layer.type.${type}`))));
        return el;
      }).filter(group => group.children.length));
    }
  }
  $("layerAdd").addEventListener("change", (e) => {
    const type = e.target.value;
    e.target.value = "";
    if (!type || !app.tree) return;
    const gap = roundSig(app.tree.maxX[app.tree.root] * 0.05) || 0.1;
    app.addLayer(type, type === "root_edge" ? { rootedge: app.tree.rootEdge ?? gap } : type === "annotation_text" ? { scope: "internal", source: "node" } : type.startsWith("extra_") ? extraStart(type) : {}, type === "scale_grid" ? { at: 0 } : {});
  });

  // A new outer layer starts on the joined tree data with its first suitable column.
  // A new outer layer reads the tree file's own data, or the first table (by its recommended key) when the tree has none.
  function extraStart(type) {
    const id = defaultData();
    let src = { data: null };
    if (id != null) {
      let keys = { treeBy: "label", dataBy: null };
      try {
        keys = guessKey(app.tree, app.extraData.get(id).table);
      } catch {}
      src = { data: id, ...keys };
    }
    const cols = frameColumns(app, src).filter((c) => c.name !== src.dataBy);
    const num = cols.find((c) => c.kind === "num")?.name ?? null;
    const cat = cols.find((c) => c.kind !== "num")?.name ?? null;
    if (type === "extra_heatmap") return { ...src, columns: num ? [num] : cat ? [cat] : [] };
    if (type === "extra_tile") return { ...src, value: cat ?? num };
    return { ...src, value: num };
  }

  // Each parameter section edits the selected layer when it is of the section's type.
  const SECTIONS = { tipLabels: "tip_labels", tipPoints: "tip_points", nodePoints: "node_points", tipPointLines: "tip_point_lines", nodeLabels: "node_labels", branchLengths: "branch_lengths", rootPoint: "root_point", rootEdge: "root_edge" };
  const TRI_OPTIONS = [["", "font.inherit"], ["true", "font.on"], ["false", "font.off"]];
  const STYLE_KEYS = { tipLabels: "fontsize", tipPoints: "size", nodePoints: "size", tipPointLines: "linewidth", nodeLabels: "fontsize", branchLengths: "fontsize", rootPoint: "size" };
  // Parameter sections of layer types without a static section are built from this schema. Field kinds: color (with
  // its rgba twin), opt-color (a switch plus a colour; null when off), num / opt-num (blank = null), select, check, text.
  // Typeface of a text layer; "follow global" leaves the setting to the global text style.
  const fontFields = (showIf) => [
    { kind: "select", prop: "family", label: "font.family", nullable: true, options: [["", "font.inherit"], ...FONT_FAMILIES.map((f) => [f, `font.${f}`])], showIf },
    { kind: "select", prop: "bold", label: "font.bold", tri: true, options: TRI_OPTIONS, showIf },
    { kind: "select", prop: "italic", label: "font.italic", tri: true, options: TRI_OPTIONS, showIf },
  ];
  const FORMS = {
    highlightMore: {
      type: "highlight",
      title: "group.highlightMore",
      fields: [
        { kind: "color", prop: "fill", rgba: "fillRgba", label: "props.fillColor" },
        { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
        { kind: "opt-color", prop: "border", rgba: "borderRgba", label: "props.showBorder" },
        { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 },
        { kind: "select", prop: "shape", label: "hl.shape", options: [["auto", "hl.shapeAuto"], ["rect", "hl.shapeRect"], ["roundrect", "hl.shapeRoundrect"], ["encircle", "hl.shapeEncircle"]] },
        { kind: "select", prop: "linetype", label: "marks.linetype", options: LINETYPE_NAMES.map((n) => [n, `lt.${n}`]) },
        { kind: "num", prop: "extend", label: "props.extend", step: 0.1 },
        { kind: "opt-num", prop: "extendto", label: "props.extendto", step: 0.1 },
        { kind: "num", prop: "expand", label: "props.expand", min: 0, step: 0.05 },
        { kind: "check", prop: "gradient", label: "hl.gradient" },
        { kind: "select", prop: "gradientDirection", label: "hl.gradientDirection", options: [["right", "hl.dirRight"], ["left", "hl.dirLeft"], ["top", "hl.dirTop"], ["bottom", "hl.dirBottom"]], showIf: (st) => st.gradient },
        { kind: "num", prop: "gradientLength", label: "hl.gradientLength", min: 2, step: 1, integer: true, showIf: (st) => st.gradient },
      ],
    },
    cladeLabelMore: {
      type: "clade_label",
      title: "group.cladeLabelMore",
      fields: [
        { kind: "text", prop: "label", label: "props.cladeLabel" },
        { kind: "color", prop: "color", rgba: "colorRgba", label: "props.labelColor" },
        { kind: "num", prop: "barOffset", label: "props.barOffset", step: 0.1 },
        { kind: "num", prop: "labelOffset", label: "props.labelOffset", step: 0.1 },
        { kind: "opt-num", prop: "angle", label: "props.angle", step: 15, blank: "auto" },
        { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1, positive: true },
        { kind: "opt-color", prop: "barColor", rgba: "barRgba", label: "lb.barColorOwn", fallback: "#000000" },
        { kind: "auto-num", prop: "fontsize", label: "marks.fontsize", min: 0, step: 0.5 },
        ...fontFields(),
        { kind: "num", prop: "hjust", label: "marks.hjust", step: 0.1 },
        { kind: "check", prop: "align", label: "lb.align" },
        { kind: "num", prop: "extend", label: "props.extend", step: 0.1 },
        { kind: "check", prop: "box", label: "text.box" },
        { kind: "color", prop: "boxFill", rgba: "boxRgba", label: "text.boxFill", showIf: (st) => st.box },
      ],
    },
    balanceHighlight: {
      type: "balance_highlight",
      title: "group.balanceHighlight",
      fields: [
        { kind: "color", prop: "fill", rgba: "fillRgba", label: "props.fillColor" },
        { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
        { kind: "opt-color", prop: "border", rgba: "borderRgba", label: "props.showBorder", fallback: "#ffffff" },
        { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1, positive: true },
        { kind: "select", prop: "linetype", label: "marks.linetype", options: LINETYPE_NAMES.map((n) => [n, `lt.${n}`]) },
        { kind: "num", prop: "extend", label: "props.extend", step: 0.1 },
        { kind: "opt-num", prop: "extendto", label: "props.extendto", step: 0.1 },
        { kind: "num", prop: "expand", label: "props.expand", min: 0, step: 0.05 },
      ],
    },
    nodeRange: {
      type: "node_range",
      title: "group.nodeRange",
      fields: [
        { kind: "field", prop: "range", label: "range.column", columns: (c) => c.kind === "range" },
        { kind: "field", prop: "center", label: "range.center", columns: (c) => c.kind === "num", blank: "auto", blankLabel: "range.centerAuto" },
        { kind: "hint", label: "range.layoutHint", showIf: () => rangeUnavailable(app.layout, null) === "range.layoutHint" },
        { kind: "hint", label: "range.branchHint", showIf: () => rangeUnavailable(app.layout, app.branchMode) === "range.branchHint" },
        { kind: "map-color" },
        { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1, positive: true },
        { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
      ],
    },
    link: {
      type: "link",
      title: "group.link",
      fields: [
        { kind: "num", prop: "curve", label: "link.curve", step: 0.1 },
        { kind: "num", prop: "smooth", label: "link.smooth", min: 1, step: 1, integer: true },
        { kind: "select", prop: "direction", label: "link.direction", options: [["auto", "link.dirAuto"], ["inward", "link.dirInward"], ["outward", "link.dirOutward"]], showIf: () => isPolar(app.layout) },
        { kind: "color", prop: "color", rgba: "colorRgba", label: "link.color" },
        { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1, positive: true },
        { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
        { kind: "select", prop: "linetype", label: "marks.linetype", options: LINETYPE_NAMES.map((n) => [n, `lt.${n}`]) },
      ],
    },
    annotationText: {
      type: "annotation_text",
      title: "group.annotationText",
      fields: [
        { kind: "select", prop: "scope", label: "text.scope", options: [["all", "text.scopeAll"], ["tips", "text.scopeTips"], ["internal", "text.scopeInternal"], ["nodes", "text.scopeNodes"]] },
        { kind: "hint", label: "text.scopeNodesHint", showIf: (st) => st.scope === "nodes" },
        { kind: "select", prop: "source", label: "text.source", options: [["text", "text.sourceText"], ["node", "text.sourceNode"], ["label", "text.sourceLabel"], ["field", "text.sourceField"], ["annotation", "text.sourceAnnotation"]], also: (v, st) => (v === "field" && st.data == null && !treeColumns().length && app.extraData.size ? { data: defaultData() } : v === "annotation" && !annotationNames(app.meta).includes(st.annotation) ? { annotation: annotationNames(app.meta)[0] ?? null } : {}) },
        { kind: "text", prop: "text", label: "text.text", showIf: (st) => st.source === "text" },
        { kind: "data", prop: "data", fieldProp: "field", label: "extra.data", showIf: (st) => st.source === "field" },
        { kind: "field", prop: "field", label: "text.field", data: "data", columns: (c) => c.kind !== "range", showIf: (st) => st.source === "field" },
        { kind: "hint", label: "text.noAnnotations", showIf: (st) => st.source === "annotation" && !annotationNames(app.meta).length },
        { kind: "field", prop: "annotation", label: "text.annotation", names: () => annotationNames(app.meta), showIf: (st) => st.source === "annotation" && annotationNames(app.meta).length > 0 },
        { kind: "num", prop: "digits", label: "text.digits", min: 0, max: 15, step: 1, integer: true, showIf: (st) => st.source === "annotation" },
        { kind: "text", prop: "left", label: "text.left", showIf: (st) => st.source === "annotation" },
        { kind: "text", prop: "right", label: "text.right", showIf: (st) => st.source === "annotation" },
        { kind: "text", prop: "sep", label: "text.sep", showIf: (st) => st.source === "annotation" },
        { kind: "auto-num", prop: "fontsize", label: "marks.fontsize", min: 0, step: 0.5 },
        ...fontFields(),
        { kind: "map-color" },
        { kind: "num", prop: "hjust", label: "marks.hjust", step: 0.1 },
        { kind: "num", prop: "vjust", label: "marks.vjust", step: 0.1 },
        { kind: "check", prop: "box", label: "text.box" },
        { kind: "color", prop: "boxFill", rgba: "boxRgba", label: "text.boxFill", showIf: (st) => st.box },
      ],
    },
  };
  const gridLabels = (st) => st.labels !== false;
  FORMS.scaleBar = { type: "scale_bar", title: "group.scaleBar", fields: [
    { kind: "hint", label: "bar.notNative", showIf: () => !!scaleBarUnavailable(app) },
    { kind: "opt-num", prop: "length", label: "bar.length", min: 0, step: 0.01, positive: true, blank: "auto", title: "bar.lengthHint" },
    { kind: "select", prop: "position", label: "bar.position", options: SCALE_BAR_POSITIONS.map((p) => [p, `bar.pos.${p}`]) },
    { kind: "text", prop: "unit", label: "bar.unit" },
    { kind: "color", prop: "color", rgba: "colorRgba", label: "marks.color" },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 },
    { kind: "auto-num", prop: "fontsize", label: "marks.fontsize", min: 0, step: 0.5 },
    ...fontFields(),
  ] };
  FORMS.scaleGrid = { type: "scale_grid", title: "group.scaleGrid", fields: [
    { kind: "hint", label: "grid.layoutHint", showIf: () => !SCALE_GRID_LAYOUTS.includes(app.layout) },
    { kind: "select", prop: "time", label: "grid.time", options: [["auto", "grid.timeAuto"], ["branch", "grid.timeBranch"], ["age", "grid.timeAge"], ["calendar", "grid.timeCalendar"]] },
    { kind: "opt-num", prop: "reference", label: "grid.reference", title: "grid.referenceHint", showIf: (st) => st.time !== "branch" },
    { kind: "check", prop: "reverse", label: "grid.reverse" },
    ...["errNoMetadata", "errNotNative", "errReference", "errBranchReference"].map((e) => ({ kind: "hint", label: `time.${e}`, showIf: (st) => resolveTimeAxis(app, st).error === `time.${e}` })),
    { kind: "numbers", prop: "position", label: "grid.position", placeholder: "props.auto", title: "grid.positionHint" },
    { kind: "opt-num", prop: "interval", label: "grid.interval", title: "grid.intervalHint", min: 0, positive: true, placeholder: "props.auto" },
    { kind: "hint", label: "grid.intervalDense", showIf: (st) => {
      const axis = resolveTimeAxis(app, st);
      if (!axis.ok || !(st.interval > 0)) return false;
      const [lo, hi] = [axis.toValue(0), axis.toValue(app.tree.maxX[app.tree.root])].sort((a, b) => a - b);
      return intervalTicks(lo, hi, st.interval) === null;
    } },
    { kind: "select", prop: "extent", label: "grid.extent", options: [["tree", "grid.extentTree"], ["panel", "grid.extentPanel"]] },
    { kind: "color", prop: "color", rgba: "colorRgba", label: "marks.color" },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 },
    { kind: "select", prop: "linetype", label: "marks.linetype", options: LINETYPE_NAMES.map((n) => [n, `lt.${n}`]) },
    { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
    { kind: "check", prop: "labels", label: "grid.labels" },
    { kind: "text", prop: "unit", label: "grid.unit", showIf: gridLabels },
    { kind: "select", prop: "labelPosition", label: "grid.labelPosition", nullable: true, options: [["", "grid.sideAuto"], ["bottom", "grid.side.bottom"], ["top", "grid.side.top"], ["left", "grid.side.left"], ["right", "grid.side.right"]], showIf: gridLabels },
    { kind: "num", prop: "fontsize", label: "marks.fontsize", min: 0, step: 0.5, showIf: gridLabels },
    ...fontFields(gridLabels),
    { kind: "color", prop: "labelColor", rgba: "labelRgba", label: "grid.labelColor", showIf: gridLabels },
    { kind: "num", prop: "labelOffsetX", label: "grid.labelOffsetX", step: 1, clamp: [-1000, 1000], title: "grid.labelOffsetHint", showIf: gridLabels },
    { kind: "num", prop: "labelOffsetY", label: "grid.labelOffsetY", step: 1, clamp: [-1000, 1000], title: "grid.labelOffsetHint", showIf: gridLabels },
  ] };
  const extraCommon = (cell) => [
    { kind: "extra-palette", prop: "palette", label: "map.palette", showIf: st => !("colorField" in st) || !!(st.colorField || st.fillField) },
    { kind: "color", prop: "naColor", label: "extra.na" },
    { kind: "opt-num", prop: "track", label: "extra.track", min: 1, step: 1, integer: true, blank: null, placeholder: "extra.auto" },
    { kind: "opt-num", prop: "width", label: "extra.width", min: 0, step: 0.05, positive: true, placeholder: "extra.auto" },
    { kind: "opt-num", prop: "gap", label: "extra.gap", min: 0, step: 0.01, placeholder: "extra.auto" },
    ...(cell ? [{ kind: "opt-color", prop: "borderColor", label: "extra.border", fallback: "#ffffff" }, { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 }] : []),
    { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
    { kind: "check", prop: "legend", label: "extra.legend" },
  ];
  const valueFields = () => [
    { kind: "range", prop: "limits", label: "extra.limits" },
    { kind: "check", prop: "axis", label: "extra.axis" },
    { kind: "check", prop: "grid", label: "extra.grid" },
  ];
  FORMS.extraHeatmap = { type: "extra_heatmap", title: "group.extraHeatmap", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "extra-format", id: "format", formats: ["wide", "long"] },
    { kind: "extra-cols", prop: "columns", label: "extra.columns", showIf: (st) => extraFormat("extra_heatmap", st) === "wide" },
    { kind: "extra-col", prop: "variable", label: "extra.variable", showIf: (st) => extraFormat("extra_heatmap", st) === "long" },
    { kind: "extra-col", prop: "value", numeric: true, label: "extra.value", showIf: (st) => extraFormat("extra_heatmap", st) === "long" },
    { kind: "range", prop: "limits", label: "extra.colorLimits" },
    { kind: "check", prop: "showColnames", label: "extra.showColnames" },
    ...extraCommon(true),
  ] };
  FORMS.extraTile = { type: "extra_tile", title: "group.extraTile", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "extra-format", id: "format", formats: ["value", "wide", "long"] },
    { kind: "extra-col", prop: "value", label: "extra.category", showIf: (st) => extraFormat("extra_tile", st) === "value" },
    { kind: "extra-cols", prop: "columns", label: "extra.columns", showIf: (st) => extraFormat("extra_tile", st) === "wide" },
    { kind: "extra-col", prop: "variable", label: "extra.variable", showIf: (st) => extraFormat("extra_tile", st) === "long" },
    { kind: "extra-col", prop: "value", label: "extra.tileValue", id: "longValue", showIf: (st) => extraFormat("extra_tile", st) === "long" },
    { kind: "check", prop: "showColnames", label: "extra.showColnames" },
    ...extraCommon(true),
  ] };
  const barFields = (absolute) => [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true },
    { kind: "extra-color", prop: "colorField", label: "extra.colorBy" },
    ...(absolute ? [{ kind: "select", prop: "position", label: "extra.position", options: [["stack", "extra.stack"], ["dodge", "extra.dodge"]] }] : []),
    ...valueFields().filter((f) => absolute || f.prop !== "limits"),
    ...extraCommon(true),
  ];
  FORMS.extraAbsoluteBar = { type: "extra_absolute_bar", title: "group.extraAbsoluteBar", fields: barFields(true) };
  FORMS.extraRelativeBar = { type: "extra_relative_bar", title: "group.extraRelativeBar", fields: barFields(false) };
  FORMS.extraPoint = { type: "extra_point", title: "group.extraPoint", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true },
    { kind: "extra-color", prop: "colorField", label: "extra.colorBy" },
    { kind: "extra-size", id: "sizeSpec", prop: "sizeField", fixedProp: "size", modeId: "sizeMode", label: "extra.sizeBy", fixedLabel: "extra.sizeFixed" },
    { kind: "pair", prop: "sizeRange", label: "extra.sizeRange", showIf: (st) => sizeMode(st, "sizeField") === "field" },
    { kind: "select", prop: "shape", label: "marks.shape", numeric: true, options: Object.entries(SHAPES).map(([code, name]) => [code, `pch.${name}`]) },
    ...valueFields(),
    ...extraCommon(false),
  ] };
  const sizeMode = (st, prop) => (st[prop] ? "field" : st[`gui_${prop}`] ?? "fixed");
  const pieLong = (st) => !st.columns?.length && (!!st.category || st.format === "long");
  FORMS.nodePie = { type: "node_pie", title: "group.nodePie", fields: [
    { kind: "pie-status", id: "status" },
    { kind: "pie-data", id: "source" },
    { kind: "pie-format", id: "format" },
    { kind: "extra-cols", prop: "columns", label: "pie.columns", numeric: true, showIf: (st) => !pieLong(st) },
    { kind: "extra-col", prop: "category", label: "pie.category", showIf: pieLong },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true, showIf: pieLong },
    { kind: "extra-size", id: "sizeSpec", prop: "sizeBy", fixedProp: "size", label: "pie.size", fixedLabel: "pie.sizeFixed", positive: true },
    { kind: "select", prop: "sizeUnit", label: "pie.sizeUnit", options: [["mm", "pie.unitMm"], ["data", "pie.unitData"]] },
    { kind: "pair", prop: "sizeRange", label: "pie.sizeRange", showIf: (st) => sizeMode(st, "sizeBy") === "field" },
    { kind: "num", prop: "startAngle", label: "pie.startAngle", step: 15 },
    { kind: "extra-palette", prop: "palette", label: "map.palette" },
    { kind: "pie-colors", id: "colors" },
    { kind: "opt-color", prop: "borderColor", label: "extra.border", fallback: "#ffffff" },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 },
    { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
    { kind: "check", prop: "legend", label: "extra.legend" },
  ] };
  const extraCore = () => extraCommon(false).filter(f => f.prop !== "naColor");
  FORMS.extraLine = { type: "extra_line", title: "group.extraLine", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true },
    { kind: "extra-col", prop: "group", label: "line.group" },
    { kind: "extra-color", prop: "colorField", label: "extra.colorBy" },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 },
    { kind: "select", prop: "linetype", label: "marks.linetype", options: LINETYPE_NAMES.filter((n) => n !== "blank").map((n) => [n, `lt.${n}`]) },
    { kind: "select", prop: "naAction", label: "line.naAction", options: [["break", "line.naBreak"], ["connect", "line.naConnect"]] },
    { kind: "check", prop: "closed", label: "line.closed" },
    ...valueFields(),
    ...extraCore(),
  ] };
  const boxRaw = (st) => !st.stats;
  FORMS.extraBoxplot = { type: "extra_boxplot", title: "group.extraBoxplot", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "box-mode", id: "mode" },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true, showIf: boxRaw },
    { kind: "box-stats", id: "stats", showIf: (st) => !boxRaw(st) },
    { kind: "num", prop: "coef", label: "box.coef", min: 0, step: 0.5, showIf: boxRaw },
    { kind: "check", prop: "outliers", label: "box.outliers" },
    { kind: "num", prop: "boxWidth", label: "box.width", min: 0.05, max: 1, step: 0.05, clamp: [0.05, 1] },
    { kind: "extra-color", prop: "fillField", label: "box.fillBy", fixedProp: "fill" },
    { kind: "color", prop: "color", label: "box.lineColor", showIf: (st) => !st.colorField },
    { kind: "box-linked", id: "linked", showIf: (st) => !!st.fillField },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.1 },
    ...valueFields(),
    ...extraCore(),
  ] };
  const violinRaw = (st) => !st.stats;
  FORMS.extraViolin = { type: "extra_violin", title: "group.extraViolin", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "box-mode", id: "mode", violin: true },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true, showIf: violinRaw },
    { kind: "box-stats", id: "stats", keys: ["y", "density", "n"], prefix: "violin.stat", showIf: (st) => !violinRaw(st) },
    { kind: "select", prop: "scale", label: "violin.scale", options: [["width", "violin.scaleWidth"], ["area", "violin.scaleArea"], ["count", "violin.scaleCount"]] },
    { kind: "check", prop: "trim", label: "violin.trim", showIf: violinRaw },
    { kind: "box-bw", id: "bw", prop: "bw", showIf: violinRaw },
    { kind: "num", prop: "adjust", label: "violin.adjust", min: 0.05, step: 0.1, showIf: violinRaw },
    { kind: "box-quantiles", id: "quantiles", prop: "drawQuantiles" },
    { kind: "num", prop: "boxWidth", label: "violin.width", min: 0.05, max: 1, step: 0.05, clamp: [0.05, 1] },
    { kind: "extra-color", prop: "fillField", label: "box.fillBy", fixedProp: "fill" },
    { kind: "color", prop: "color", label: "violin.lineColor", showIf: (st) => !st.colorField },
    { kind: "box-linked", id: "linked", showIf: (st) => !!st.fillField },
    { kind: "num", prop: "saturation", label: "violin.saturation", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.05 },
    ...valueFields(),
    ...extraCore(),
  ] };
  const ridgeRaw = (st) => !st.stats;
  FORMS.extraRidge = { type: "extra_ridge", title: "group.extraRidge", fields: [
    { kind: "extra-status", id: "status" },
    { kind: "extra-data", id: "source" },
    { kind: "box-mode", id: "mode", violin: true },
    { kind: "extra-col", prop: "value", label: "extra.value", numeric: true, showIf: ridgeRaw },
    { kind: "box-stats", id: "stats", keys: ["y", "density", "n"], prefix: "violin.stat", showIf: (st) => !ridgeRaw(st) },
    { kind: "select", prop: "scale", label: "ridge.scale", options: [["width", "violin.scaleWidth"], ["area", "violin.scaleArea"], ["count", "violin.scaleCount"]] },
    { kind: "box-bw", id: "bw", prop: "bw", showIf: ridgeRaw },
    { kind: "num", prop: "adjust", label: "violin.adjust", min: 0.05, step: 0.05, showIf: ridgeRaw },
    { kind: "check", prop: "trim", label: "violin.trim", showIf: ridgeRaw },
    { kind: "num", prop: "points", label: "ridge.points", min: 2, max: 4096, step: 1, clamp: [2, 4096], integer: true, showIf: ridgeRaw },
    { kind: "num", prop: "height", label: "ridge.height", min: 0.05, step: 0.1 },
    { kind: "select", prop: "side", label: "ridge.side", options: [["positive", "ridge.sidePositive"], ["negative", "ridge.sideNegative"], ["both", "ridge.sideBoth"]] },
    { kind: "check", prop: "baseline", label: "ridge.baseline" },
    { kind: "box-quantiles", id: "quantiles", prop: "drawQuantiles" },
    { kind: "extra-color", prop: "fillField", label: "box.fillBy", fixedProp: "fill" },
    { kind: "color", prop: "color", label: "violin.lineColor", showIf: (st) => !st.colorField },
    { kind: "box-linked", id: "linked", showIf: (st) => !!st.fillField },
    { kind: "num", prop: "saturation", label: "violin.saturation", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
    { kind: "select", prop: "gradient", label: "ridge.gradient", options: [["none", "ridge.gradientNone"], ["value", "ridge.gradientValue"], ["density", "ridge.gradientDensity"]] },
    { kind: "num", prop: "linewidth", label: "marks.linewidth", min: 0, step: 0.05 },
    { kind: "select", prop: "linetype", label: "marks.linetype", options: LINETYPE_NAMES.filter((n) => n !== "blank").map((n) => [n, `lt.${n}`]) },
    { kind: "select", prop: "placement", label: "ridge.placement", options: [["auto", "ridge.placementAuto"], ["track", "ridge.placementTrack"], ["panel", "ridge.placementPanel"]] },
    ...valueFields(),
    ...extraCore(),
  ] };
  const textBoxFields = () => [
    { kind: "check", prop: "box", label: "text.box" },
    { kind: "check", prop: "boxFillEnabled", label: "text.fillEnabled", showIf: st => st.box },
    { kind: "color", prop: "boxFill", rgba: "boxRgba", label: "text.boxFill", showIf: st => st.box && st.boxFillEnabled !== false },
    { kind: "check", prop: "boxBorder", label: "props.showBorder", showIf: st => st.box },
    { kind: "opt-color", prop: "boxBorderColor", rgba: "boxBorderRgba", label: "text.borderColor", showIf: st => st.box && st.boxBorder },
    { kind: "num", prop: "boxLinewidth", label: "marks.linewidth", min: 0, step: 0.05, showIf: st => st.box && st.boxBorder },
    { kind: "num", prop: "alpha", label: "props.alpha", min: 0, max: 1, step: 0.05, clamp: [0, 1] },
  ];
  FORMS.annotationText.fields = FORMS.annotationText.fields.filter(f => !["box", "boxFill"].includes(f.prop)).concat(textBoxFields());
  FORMS.nodeTextStyle = { type: "node_labels", title: "group.textStyle", fields: [
    { kind: "num", prop: "vjust", label: "marks.vjust", step: 0.1 }, ...textBoxFields(),
  ] };
  FORMS.tipTextStyle = { type: "tip_labels", title: "group.textStyle", fields: textBoxFields() };
  for (const [key, def] of Object.entries(FORMS)) SECTIONS[key] = def.type;
  const active = (key) => {
    const layer = layerById(app.layers, app.activeLayer);
    return layer?.type === SECTIONS[key] ? layer : null;
  };
  const extraValidation = new Map();
  const setStyle = (key, patch) => {
    const layer = active(key);
    if (layer) {
      if (layer.type.startsWith("extra_") && ["track", "width", "gap", "limits"].some(k => k in patch)) {
        const conflict = trackConflict(app.layers.map(l => l.id === layer.id ? { ...l, params: { ...l.params, ...patch } } : l), layer.id);
        if (conflict) {
          extraValidation.set(layer.id, { ...conflict, params: layer.params });
          syncForms();
          return;
        }
      }
      extraValidation.delete(layer.id);
      for (const field of ["colorField", "fillField", "sizeField", "sizeBy"]) {
        if (patch[field] && !(`gui_${field}` in patch)) patch[`gui_${field}`] = "field";
      }
      if (layer.type.startsWith("extra_") && "data" in patch) {
        const next = { ...layer.params, guiFormat: extraFormat(layer.type, layer.params), ...patch };
        patch.guiFormat = next.guiFormat;
        patch = { ...patch, ...sourcePatch(layer.type, next, frameColumns(app, next)) };
      }
      if (layer.type.startsWith("extra_") && ["colorField", "fillField", "data"].some(k => k in patch)) {
        const next = { ...layer.params, ...patch };
        const mapped = frameColumns(app, next).find(c => c.name === (next.fillField ?? next.colorField));
        if (typeof next.palette === "string" && mapped && (mapped.kind === "num" ? paletteNames("discrete").includes(next.palette) : !paletteNames("discrete").includes(next.palette))) patch.palette = null;
        // Colours fixed by level belong to the field they were set for.
        if (isLevelPalette(layer.params.palette) && ("colorField" in patch || "fillField" in patch) && (next.fillField ?? next.colorField) !== (layer.params.fillField ?? layer.params.colorField)) patch.palette = null;
      }
      app.setLayerParams(layer.id, patch);
    }
  };
  const fid = (key, prop) => `${key}-${prop}`;
  const row = (text, control, cls = "field-row") => {
    const label = document.createElement("label");
    label.className = cls;
    const span = document.createElement("span");
    span.dataset.i18n = text;
    label.append(span, control);
    return label;
  };
  const input = (id, type, attrs = {}) => Object.assign(document.createElement("input"), { id, type, ...attrs });
  const tableLabel = (id) => app.dataTables().find((x) => x.id === id)?.label ?? id;
  // A data-source option: the table's shown name, with its size and file as the second line of the open list.
  function sourceOption(value, text, tableId) {
    const o = option(value, text);
    const info = tableId != null && app.dataTables().find((x) => x.id === tableId);
    if (info) o.dataset.detail = [t("dv.size", { rows: fmt.format(info.table.nrow), cols: info.table.columns.length }), info.fileName !== info.label ? info.fileName : null].filter(Boolean).join(" · ");
    return o;
  }
  // ---- field references: a data source (the tree file's own data or an imported table) and one of its columns ----
  // Every setting that reads a column names its own source; the same select, options and hints serve them all.
  const TREE_DATA = "__tree";
  const treeColumns = () => [...(app.meta?.columns ?? [])].filter(([, c]) => c.kind !== "range");
  // The source a newly chosen mapping starts from (shown, and changeable, before a column is picked).
  const defaultData = () => (treeColumns().length ? null : (app.extraData.keys().next().value ?? undefined));
  const dataOfValue = (value) => (value === TREE_DATA ? null : value || undefined);
  // Columns of a source, for settings that accept the columns `accept` takes (all but intervals by default).
  function refColumns(data, accept = (c) => c.kind !== "range") {
    if (data === undefined) return [];
    return [...(app.metaOf(data)?.columns ?? [])].filter(([, c]) => accept(c));
  }
  // A removed table stays in the list as removed, so a broken reference is visible and no other table is put in its place.
  function fillDataSelect(el, current) {
    const ids = [...app.extraData.keys()];
    const tree = treeColumns().length > 0 || current === null;
    const gone = current != null && !app.extraData.has(current);
    const blank = current === undefined || (!tree && !ids.length);
    const sig = JSON.stringify([ids, ids.map(tableLabel), tree, gone ? current : null, blank, getLang()]);
    if (el.dataset.sig !== sig) {
      el.dataset.sig = sig;
      el.replaceChildren(
        ...(blank ? [option("", t(ids.length || tree ? "map.chooseTable" : "map.noTables"))] : []),
        ...(tree ? [option(TREE_DATA, t("extra.dataTree"))] : []),
        ...ids.map((d) => sourceOption(d, tableLabel(d), d)),
        ...(gone ? [option(current, t("map.tableGone"))] : [])
      );
    }
    el.value = current === undefined ? "" : current === null ? TREE_DATA : current;
  }
  // Why a reference draws nothing: no table, a removed table, a failed join, no matching node, no column or a missing column.
  function refHint(data, field, hasColumns) {
    if (data === undefined) return t(app.extraData.size ? "map.chooseTable" : "map.noTables");
    if (data != null) {
      if (!app.extraData.has(data)) return t("map.hintTableGone");
      const join = app.tableJoin(data);
      if (!join?.meta) return t("map.hintJoinFailed");
      if (!join.report.matchedNodes) return t("map.hintNoMatch");
    }
    if (!hasColumns) return t("map.hintNoFields");
    if (field && !app.columnOf({ data, field })) return t("map.hintFieldGone", { field });
    return field ? null : t("map.hintChooseField");
  }
  const columnOption = ([name, col]) => option(name, `${name} (${t(col.kind === "num" ? "map.num" : "map.cat")})`);

  // "View data" opens the data panel on the table the layer reads (the tree's node table for the tree file's own data).
  const viewTarget = (layer) => (layer?.params.data != null ? (app.extraData.has(layer.params.data) ? layer.params.data : null) : app.meta ? "tree:nodes" : null);
  function viewButton(key) {
    const b = document.createElement("button");
    b.type = "button";
    b.id = `${key}-view`;
    b.className = "btn wide";
    b.dataset.i18n = "dv.viewData";
    b.addEventListener("click", () => {
      const id = viewTarget(active(key));
      if (id) viewer.open(id);
    });
    return b;
  }
  const formMemory = new Map();
  // Data-source select with the data-preview button: the same pair for every layer that reads a table.
  function sourceControls(key, src) {
    const controls = document.createElement("span");
    controls.className = "source-controls";
    const preview = viewButton(key);
    preview.className = "icon-btn small";
    delete preview.dataset.i18n;
    preview.dataset.i18nTitle = "extra.preview";
    preview.dataset.i18nAria = "extra.preview";
    preview.innerHTML = '<svg class="ic"><use href="#i-table"/></svg>';
    controls.append(src, preview);
    return controls;
  }

  // Colour source of a mapped colour: a fixed colour, or a data source and one of its columns (`${key}By`).
  function mapControls(key, byRow) {
    const mode = select(`${key}Mode`);
    mode.setAttribute("data-i18n-aria", "map.by");
    for (const [v, label] of [["fixed", "map.fixed"], ["field", "map.byData"]]) {
      const o = option(v, "");
      o.dataset.i18n = label;
      mode.append(o);
    }
    const data = select(`${key}Data`);
    data.setAttribute("data-i18n-aria", "extra.data");
    const dataRow = row("extra.data", data);
    dataRow.id = `${key}DataRow`;
    byRow.id = `${key}ByRow`;
    byRow.querySelector("select").setAttribute("data-i18n-aria", "text.field");
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.id = `${key}MapHint`;
    hint.hidden = true;
    return { modeRow: row("map.by", mode), dataRow, hint };
  }
  // The sections written in index.html get the same controls around their colour and field rows.
  function installMapControls(key) {
    const byRow = $(`${key}By`).closest("label");
    byRow.querySelector("span").dataset.i18n = "text.field";
    const c = mapControls(key, byRow);
    $(`${key}ColorRow`).before(c.modeRow);
    byRow.before(c.dataRow);
    byRow.after(c.hint);
  }

  function buildField(key, f) {
    const id = fid(key, f.id ?? f.prop ?? f.label);
    const patch = (value, extra = {}) => setStyle(key, { [f.prop]: value, ...extra });
    if (f.kind === "color") {
      const el = input(id, "color", { value: "#000000" });
      el.addEventListener("input", () => {
        const hex = colorValue(el);
        patch(hex, f.rgba ? { [f.rgba]: hexRgba(hex) } : {});
      });
      return [row(f.label, el)];
    }
    if (f.kind === "opt-color") {
      const on = input(`${id}-on`, "checkbox", { className: "switch" });
      const el = input(id, "color", { value: f.fallback ?? "#000000" });
      const set = (hex) => patch(hex, f.rgba ? { [f.rgba]: hex == null ? null : hexRgba(hex) } : {});
      on.addEventListener("change", () => {
        if (on.checked) set(formMemory.get(id) ?? colorValue(el));
        else {
          formMemory.set(id, colorValue(el));
          set(null);
        }
      });
      el.addEventListener("input", () => on.checked && set(colorValue(el)));
      return [row(f.label, on, "switch-row"), row(f.colorLabel ?? "props.borderColor", el)];
    }
    if (f.kind === "num" || f.kind === "opt-num") {
      const el = input(id, "number", { step: f.step ?? "any" });
      if (f.placeholder) el.setAttribute("data-i18n-placeholder", f.placeholder);
      if (["extendto", "expand"].includes(f.prop)) el.setAttribute("data-i18n-title", "hl.geometryHint");
      if (f.title) el.setAttribute("data-i18n-title", f.title);
      if (f.min != null) el.min = f.min;
      if (f.max != null) el.max = f.max;
      el.addEventListener("change", () => {
        const x = el.value === "" ? NaN : Number(el.value);
        if (!Number.isFinite(x)) {
          if (f.kind === "opt-num") patch(f.blank ?? null);
          else syncForms();
          return;
        }
        if (f.positive && !(x > 0)) return syncForms();
        if (f.integer) return patch(Math.min(f.max ?? Infinity, Math.max(f.min ?? 1, Math.round(x))));
        patch(f.clamp ? Math.min(f.clamp[1], Math.max(f.clamp[0], x)) : x);
      });
      return [row(f.label, el)];
    }
    if (f.kind === "numbers") {
      const el = input(id, "text");
      if (f.placeholder) el.setAttribute("data-i18n-placeholder", f.placeholder);
      if (f.title) el.setAttribute("data-i18n-title", f.title);
      el.addEventListener("change", () => {
        const parts = el.value.split(/[\s,;，；]+/).filter(Boolean);
        const values = parts.map(Number);
        if (!parts.length) patch(null);
        else if (values.every(Number.isFinite)) patch([...new Set(values)].sort((a, b) => a - b));
        else {
          const kept = active(key)?.params[f.prop];
          el.value = Array.isArray(kept) ? kept.join(", ") : "";
        }
      });
      return [row(f.label, el)];
    }
    if (f.kind === "hint") {
      const p = document.createElement("p");
      p.className = "hint";
      p.dataset.i18n = f.label;
      return [Object.assign(p, { id })];
    }
    if (f.kind === "auto-num") {
      const el = input(id, "number", { step: f.step ?? "any", min: f.min ?? 0 });
      el.setAttribute("data-i18n-placeholder", "props.auto");
      el.addEventListener("change", () => {
        const x = Number(el.value);
        patch(el.value === "" || !(x > 0) ? "auto" : x);
      });
      return [row(f.label, el)];
    }
    if (f.kind === "field") {
      const el = document.createElement("select");
      el.id = id;
      el.addEventListener("change", () => patch(el.value || f.blank || null));
      return [row(f.label, el)];
    }
    if (f.kind === "map-color") {
      const color = input(`${key}Color`, "color", { value: "#000000" });
      color.addEventListener("input", () => {
        const hex = colorValue(color);
        setStyle(key, { color: hex, colorRgba: hexRgba(hex), mapped: false, rgba: null, colorBy: null });
      });
      const colorRow = row("marks.color", color);
      colorRow.id = `${key}ColorRow`;
      const by = document.createElement("select");
      by.id = `${key}By`;
      const byRow = row("text.field", by);
      const opts = document.createElement("div");
      opts.id = `${key}MapOpts`;
      opts.hidden = true;
      const pal = document.createElement("select");
      pal.id = `${key}Palette`;
      pal.setAttribute("data-i18n-aria", "map.palette");
      const na = input(`${key}Na`, "color", { value: "#7f7f7f" });
      opts.append(row("map.palette", pal), row("map.na", na));
      const c = mapControls(key, byRow);
      return [c.modeRow, colorRow, c.dataRow, byRow, c.hint, opts];
    }
    if (f.kind === "data") {
      const el = document.createElement("select");
      el.id = id;
      el.setAttribute("data-i18n-aria", f.label);
      // A column the new source does not have is cleared, never replaced by another one.
      el.addEventListener("change", () => {
        const data = dataOfValue(el.value) ?? null;
        const st = active(key)?.params;
        patch(data, st?.[f.fieldProp] && !app.columnOf({ data, field: st[f.fieldProp] }) ? { [f.fieldProp]: null } : {});
      });
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.id = `${id}-hint`;
      hint.hidden = true;
      return [row(f.label, el), hint];
    }
    if (f.kind === "select") {
      const el = document.createElement("select");
      el.id = id;
      for (const [value, text] of f.options) {
        const o = option(value, "");
        o.dataset.i18n = text;
        el.append(o);
      }
      el.addEventListener("change", () => {
        const value = f.numeric ? Number(el.value) : f.tri ? (el.value === "" ? null : el.value === "true") : f.nullable && el.value === "" ? null : el.value;
        patch(value, f.also?.(value, active(key)?.params ?? {}) ?? {});
      });
      return [row(f.label, el)];
    }
    if (f.kind.startsWith("pie-")) return buildPieField(key, f, id);
    if (f.kind.startsWith("box-")) return buildBoxField(key, f, id);
    if (f.kind.startsWith("extra-") || f.kind === "range" || f.kind === "pair") return buildExtraField(key, f, id, patch);
    if (f.kind === "check") {
      const el = input(id, "checkbox", { className: "switch" });
      el.addEventListener("change", () => patch(el.checked));
      return [row(f.label, el, "switch-row")];
    }
    const el = input(id, "text");
    el.addEventListener("change", () => patch(el.value));
    return [row(f.label, el)];
  }

  // ---- outer annotation layers ----
  const select = (id) => Object.assign(document.createElement("select"), { id });
  const extraLayer = (key) => active(key);
  const multis = new Map();
  function multiSelect(id, label, current, onChange) {
    const ms = createMultiSelect({
      id, root, body, onChange, current,
      text: {
        summary: (n, names) => (n ? t("ms.summary", { n, names: names.join(t("ui.listSep")) }) : t("ms.none")),
        search: () => t("extra.searchColumns"),
        selectAll: (n) => t("ms.selectAll", { n }),
        clear: () => t("ms.clear"),
        empty: () => t("ui.noMatch"),
      },
    });
    ms.el.dataset.i18nAria = label;
    multis.set(id, ms);
    return ms;
  }
  const kindText = (kind) => t(kind === "num" ? "map.num" : "map.cat");
  // Columns of a multi-column field: non-numeric columns cannot feed a numeric mapping and the key column is not data;
  // both stay listed (disabled) so the user sees why, and an already chosen one can still be removed.
  function syncColumns(id, cols, picked, { numeric = false, reserved = [] } = {}) {
    const chosen = new Set(picked);
    multis.get(id).sync(cols.map((c) => {
      const isKey = reserved.includes(c.name);
      const bad = (numeric && c.kind !== "num") || isKey;
      return { value: c.name, label: c.name, detail: isKey ? t("ms.keyColumn") : kindText(c.kind), disabled: bad && !chosen.has(c.name), title: bad ? t(isKey ? "ms.keyColumnTip" : "ms.needNumeric") : c.name };
    }), picked);
  }
  function buildExtraField(key, f, id, patch) {
    if (f.kind === "extra-status") {
      const p = document.createElement("p");
      p.className = "extra-status";
      p.id = id;
      return [p];
    }
    if (f.kind === "extra-data") {
      const src = select(`${key}-data`);
      src.addEventListener("change", () => {
        if (!src.value) return setStyle(key, { data: null, dataBy: null });
        const ds = app.extraData.get(src.value);
        let keys = { treeBy: "label", dataBy: null };
        try {
          keys = guessKey(app.tree, ds.table);
        } catch {}
        setStyle(key, { data: src.value, ...keys });
      });
      const treeBy = select(`${key}-treeBy`);
      for (const [value, key] of [["label", "data.treeLabel"], ["node", "data.treeNode"]]) {
        const o = option(value, "");
        o.dataset.i18n = key;
        treeBy.append(o);
      }
      treeBy.addEventListener("change", () => setStyle(key, { treeBy: treeBy.value }));
      const dataBy = select(`${key}-dataBy`);
      dataBy.addEventListener("change", () => setStyle(key, { dataBy: dataBy.value }));
      const keysBox = document.createElement("div");
      keysBox.id = `${key}-keys`;
      keysBox.append(row("extra.treeBy", treeBy), row("extra.dataBy", dataBy));
      const wrap = document.createElement("div");
      wrap.id = id;
      wrap.append(row("extra.data", sourceControls(key, src)), keysBox);
      return [wrap];
    }
    if (f.kind === "extra-format") {
      const el = select(id);
      const labels = { wide: "extra.formatWide", long: "extra.formatLong", value: "extra.formatValue" };
      for (const fm of f.formats) {
        const o = option(fm, "");
        o.dataset.i18n = labels[fm];
        el.append(o);
      }
      el.addEventListener("change", () => {
        const layer = extraLayer(key);
        if (!layer) return;
        const st = layer.params;
        setStyle(key, formatPatch(layer.type, st, el.value, frameColumns(app, st)));
      });
      return [row("extra.format", el)];
    }
    if (f.kind === "extra-col") {
      const el = select(id);
      el.addEventListener("change", () => patch(el.value || null));
      return [row(f.label, el)];
    }
    if (f.kind === "extra-cols") return [row(f.label, multiSelect(id, f.label, () => active(key)?.params[f.prop] ?? [], (list) => patch(list)).el)];
    if (f.kind === "extra-palette") {
      const el = select(id);
      el.addEventListener("change", () => {
        if (el.value === "__custom") return syncForms();
        if (!isPaletteAction(el.value)) return patch(el.value || null);
        const layer = active(key);
        const st = layer.params;
        const defaults = defaultParams(layer.type);
        paletteAction(el, el.value, {
          kind: el.dataset.kind,
          palette: st.palette,
          naColor: st.naColor,
          naDefault: defaults.naColor,
          levels: () => legendLevels(app.built.get(layer.id)?.legends ?? []),
          apply: (p) => setStyle(key, p),
        });
      });
      return [row(f.label, el)];
    }
    if (f.kind === "extra-color") {
      const fixed = f.fixedProp ?? "color";
      const color = input(`${id}-fixed`, "color", { value: "#000000" });
      color.addEventListener("input", () => setStyle(key, { [fixed]: colorValue(color), [f.prop]: null, ...(fixed === "fill" ? { colorField: null } : {}) }));
      const by = select(id);
      by.addEventListener("change", () => setStyle(key, { [f.prop]: by.value || null, ...(fixed === "fill" ? { colorField: null } : {}) }));
      const mode = select(`${id}-mode`);
      for (const [v, label] of [["fixed", "extra.fixed"], ["field", "extra.byField"]]) {
        const o = option(v, ""); o.dataset.i18n = label; mode.append(o);
      }
      mode.addEventListener("change", () => setStyle(key, { [`gui_${f.prop}`]: mode.value, ...(mode.value === "fixed" ? { [f.prop]: null, ...(fixed === "fill" ? { colorField: null } : {}) } : {}) }));
      const fieldRow = row("extra.mappingField", by);
      fieldRow.id = `${id}-fieldRow`;
      const fixedRow = row("extra.fixed", color);
      fixedRow.id = `${id}-fixedRow`;
      const wrap = document.createElement("div");
      wrap.id = `${id}-control`;
      wrap.append(row(f.label, mode), fieldRow, fixedRow);
      return [wrap];
    }
    // Fixed size or a numeric field: one mode select decides which of the two rows applies.
    if (f.kind === "extra-size") {
      const by = select(`${key}-${f.prop}`);
      by.addEventListener("change", () => setStyle(key, { [f.prop]: by.value || null }));
      const size = input(`${key}-${f.fixedProp}`, "number", { min: 0, step: 0.5 });
      size.addEventListener("change", () => {
        const x = Number(size.value);
        if (size.value !== "" && (f.positive ? x > 0 : x >= 0)) setStyle(key, { [f.fixedProp]: x });
        else syncForms();
      });
      const sizeRow = row(f.fixedLabel, size);
      sizeRow.id = `${key}-${f.fixedProp}Row`;
      const mode = select(`${key}-${f.modeId ?? `${f.prop}-mode`}`);
      for (const [v, label] of [["fixed", f.fixedLabel], ["field", "extra.byNumericField"]]) {
        const o = option(v, ""); o.dataset.i18n = label; mode.append(o);
      }
      mode.addEventListener("change", () => setStyle(key, { [`gui_${f.prop}`]: mode.value, ...(mode.value === "fixed" ? { [f.prop]: null } : {}) }));
      const fieldRow = row("extra.mappingField", by);
      fieldRow.id = `${key}-${f.prop}Row`;
      const wrap = document.createElement("div");
      wrap.id = id;
      wrap.append(row(f.label, mode), fieldRow, sizeRow);
      return [wrap];
    }
    // range: two numbers, both blank = automatic; pair: two required numbers.
    const lo = input(`${id}-lo`, "number", { step: "any" });
    const hi = input(`${id}-hi`, "number", { step: "any" });
    if (f.kind === "range") {
      lo.setAttribute("data-i18n-placeholder", "extra.auto");
      hi.setAttribute("data-i18n-placeholder", "extra.auto");
    }
    let mode = null;
    if (f.kind === "range") {
      mode = select(`${id}-mode`);
      for (const [v, label] of [["auto", "extra.auto"], ["manual", "extra.manual"]]) {
        const o = option(v, ""); o.dataset.i18n = label; mode.append(o);
      }
      mode.addEventListener("change", () => setStyle(key, { guiLimitsMode: mode.value, ...(mode.value === "auto" ? { limits: null } : {}) }));
    }
    const commit = () => {
      if (f.kind === "range" && lo.value === "" && hi.value === "") return setStyle(key, { limits: null, guiLimitsMode: "auto" });
      const a = Number(lo.value);
      const b = Number(hi.value);
      const valid = lo.value !== "" && hi.value !== "" && Number.isFinite(a) && Number.isFinite(b) && (f.kind === "range" ? a < b : a >= 0 && a <= b);
      lo.setCustomValidity(valid ? "" : t("extra.invalidRange"));
      hi.setCustomValidity(valid ? "" : t("extra.invalidRange"));
      if (valid) patch([a, b], f.kind === "range" ? { guiLimitsMode: "manual" } : {});
      else hi.reportValidity();
    };
    lo.addEventListener("change", commit);
    hi.addEventListener("change", commit);
    const pairBox = document.createElement("span");
    pairBox.className = "pair";
    pairBox.id = id;
    pairBox.append(lo, hi);
    if (mode) {
      const bounds = document.createElement("span");
      bounds.id = `${id}-bounds`;
      bounds.className = "pair";
      bounds.append(lo, hi);
      pairBox.className = "extra-range";
      pairBox.append(mode, bounds);
      pairBox.title = t("extra.rangeHint");
    }
    return [row(f.label, pairBox)];
  }

  function syncExtraField(key, f, st, id) {
    const layer = extraLayer(key);
    if (f.kind === "extra-status") {
      const b = app.built.get(layer.id);
      const lines = [];
      const savedValidation = extraValidation.get(layer.id);
      const validation = savedValidation?.params === layer.params ? savedValidation : null;
      if (savedValidation && !validation) extraValidation.delete(layer.id);
      if (validation) lines.push(t(`extra.err.${validation.code}`, validation));
      if (!extraLayoutOk(app.layout)) lines.push(t("extra.err.layout"));
      else if (b?.error) lines.push(t(`extra.err.${b.error.code}`, { ...b.error, examples: (b.error.examples ?? []).join(", "), arg: b.error.arg ?? "" }));
      else if (b) {
        lines.push(t("extra.trackInfo", { track: b.track }));
        if (b.match) lines.push(t("extra.matchInfo", { matched: fmt.format(b.match.tips), rows: fmt.format(b.match.totalTips), pct: pctText(b.match.tips / Math.max(1, b.match.totalTips)) }));
        for (const w of b.warnings ?? []) lines.push(t(`extra.warn.${w.code}`, { count: w.count, examples: (w.examples ?? []).join(", ") }));
      }
      const node = $(id);
      for (const field of ["colorField", "fillField", "sizeField"]) if (layer.params[`gui_${field}`] === "field" && !layer.params[field]) lines.push(t("extra.chooseMapping"));
      node.textContent = lines.join(" · ");
      node.classList.toggle("error", !!(validation || b?.error || !extraLayoutOk(app.layout)));
      const section = node.closest("section");
      const code = validation?.code ?? b?.error?.code;
      if (code) {
        node.closest("details").open = true;
        const name = code.startsWith("track") ? "track" : code.startsWith("limits") ? "scale" : "mapping";
        section.querySelector(`details[data-group="${name}"]`).open = true;
      }
      return;
    }
    const cols = frameColumns(app, st);
    const names = cols.map((c) => c.name);
    const kinds = new Map(cols.map((c) => [c.name, c.kind]));
    const fill = (el, list, blank) => {
      const sig = JSON.stringify([list, blank, getLang()]);
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.replaceChildren(...(blank ? [option("", t(blank))] : []), ...list.map((n) => {
          const o = option(n, n);
          if (kinds.has(n)) o.dataset.detail = kindText(kinds.get(n));
          return o;
        }));
      }
    };
    if (f.kind === "extra-data") {
      const src = $(`${key}-data`);
      const ids = [...app.extraData.keys()];
      const labels = ids.map((d) => tableLabel(d));
      // The tree file's own data is offered when there is some (or the layer reads it); a removed table stays shown as removed.
      const tree = treeColumns().length > 0 || st.data == null;
      const gone = st.data != null && !app.extraData.has(st.data);
      const sig = JSON.stringify([ids, labels, tree, gone ? st.data : null, getLang()]);
      if (src.dataset.sig !== sig) {
        src.dataset.sig = sig;
        // Table names are the user's, shown without the file extension; size and file name are the option's second line.
        src.replaceChildren(...(tree ? [option("", t("extra.dataTree"))] : []), ...ids.map((d) => sourceOption(d, tableLabel(d), d)), ...(gone ? [option(st.data, t("map.tableGone"))] : []));
      }
      src.value = st.data ?? "";
      $(`${key}-view`).hidden = !viewTarget(active(key));
      $(`${key}-keys`).hidden = st.data == null;
      if (st.data != null) {
        const ds = app.extraData.get(st.data);
        fill($(`${key}-dataBy`), ds ? ds.table.columns.map((c) => c.name) : [], "props.none");
        $(`${key}-dataBy`).value = st.dataBy ?? "";
        $(`${key}-treeBy`).value = st.treeBy ?? "label";
      }
      return;
    }
    if (f.kind === "extra-format") {
      $(id).value = extraFormat(layer.type, st);
      return;
    }
    if (f.kind === "extra-col") {
      const list = f.numeric ? cols.filter((c) => c.kind === "num").map((c) => c.name) : names;
      fill($(id), list, "props.none");
      $(id).value = st[f.prop] ?? "";
      return;
    }
    if (f.kind === "extra-cols") {
      syncColumns(id, cols, st[f.prop] ?? [], { numeric: f.numeric, reserved: [st.data == null ? null : st.dataBy] });
      return;
    }
    if (f.kind === "extra-palette") {
      const el = $(id);
      const custom = st.palette != null && typeof st.palette === "object";
      const mapped = cols.find(c => c.name === (st.fillField ?? st.colorField));
      const continuous = layer.type === "extra_heatmap" ? !app.built.get(layer.id)?.legends?.some(l => l.kind === "discrete") : layer.type !== "node_pie" && mapped?.kind === "num";
      const kind = continuous ? "continuous" : "discrete";
      // Palettes for the mapped data's kind come first; the others stay listed but disabled.
      const sig = JSON.stringify([getLang(), kind, customSig(st.palette)]);
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.replaceChildren(defaultPalette(kind), ...[...(continuous ? ["continuous", "diverging", "discrete"] : ["discrete", "continuous", "diverging"]), ...ARTIST_PALETTES].map((k) => paletteGroup(k, kind)), ...(layer.type === "node_pie" ? [] : savedGroup(kind)), ...(custom ? [customPalette(st.palette, kind)] : []), ...(layer.type === "node_pie" ? [] : [customizeGroup()]));
        for (const g of el.querySelectorAll("optgroup")) for (const o of g.children) o.disabled = SWATCH_FIXED.includes(g.dataset.kind) && (g.dataset.kind === "discrete") === continuous;
      }
      el.dataset.kind = kind;
      el.value = paletteValue(st.palette);
      paintPalette(el);
      return;
    }
    if (f.kind === "extra-color") {
      const fixed = st[f.fixedProp ?? "color"];
      fill($(id), names, "props.none");
      $(id).value = st[f.prop] ?? "";
      const mode = st[f.prop] ? "field" : st[`gui_${f.prop}`] ?? "fixed";
      $(`${id}-mode`).value = mode;
      $(`${id}-fieldRow`).hidden = mode !== "field";
      $(`${id}-fixedRow`).hidden = mode !== "fixed";
      setColorValue($(`${id}-fixed`), fixed);
      return;
    }
    if (f.kind === "extra-size") {
      fill($(`${key}-${f.prop}`), cols.filter((c) => c.kind === "num").map((c) => c.name), "props.none");
      $(`${key}-${f.prop}`).value = st[f.prop] ?? "";
      const mode = sizeMode(st, f.prop);
      $(`${key}-${f.modeId ?? `${f.prop}-mode`}`).value = mode;
      $(`${key}-${f.prop}Row`).hidden = mode !== "field";
      $(`${key}-${f.fixedProp}Row`).hidden = mode !== "fixed";
      setIdle(`${key}-${f.fixedProp}`, st[f.fixedProp]);
      return;
    }
    const v = st[f.prop];
    if (f.kind === "range") {
      const mode = v ? "manual" : st.guiLimitsMode ?? "auto";
      $(`${id}-mode`).value = mode;
      $(`${id}-bounds`).hidden = mode === "auto";
      $(id).title = t(layer.type === "extra_heatmap" ? "extra.colorRangeHint" : "extra.rangeHint");
    }
    setIdle(`${id}-lo`, v ? v[0] : "");
    setIdle(`${id}-hi`, v ? v[1] : "");
  }

  // ---- outer boxplots ----
  const STAT_KEYS = ["ymin", "lower", "middle", "upper", "ymax", "outliers"];
  function buildBoxField(key, f, id) {
    if (f.kind === "box-mode") {
      const el = select(id);
      for (const [m, label] of [["raw", "box.modeRaw"], ["stats", f.violin ? "violin.modeStats" : "box.modeStats"]]) {
        const o = option(m, "");
        o.dataset.i18n = label;
        el.append(o);
      }
      el.addEventListener("change", () => {
        const layer = active(key);
        if (!layer) return;
        if (el.value === "raw") return setStyle(key, { stats: null, value: layer.params.value ?? frameColumns(app, layer.params).find((c) => c.kind === "num")?.name ?? null });
        if (f.violin) {
          const names = frameColumns(app, layer.params).filter((c) => c.kind === "num").map((c) => c.name);
          const find = (re) => names.find((c) => re.test(c)) ?? null;
          return setStyle(key, { value: null, stats: { y: find(/^(y|x|value|grid|coord)/i), density: find(/^(density|dens|d$|height)/i), n: find(/^(n|count|size)$/i) } });
        }
        // Precomputed: guess columns by name; the user maps the rest explicitly.
        const cols = frameColumns(app, layer.params).filter((c) => c.kind === "num").map((c) => c.name);
        const guess = { ymin: /^(ymin|min|lo|low|whisker_?lo)/i, lower: /^(lower|q1|q25)/i, middle: /^(middle|median|med|q50)/i, upper: /^(upper|q3|q75)/i, ymax: /^(ymax|max|hi|high|whisker_?hi)/i };
        const stats = {};
        for (const k of STAT_KEYS.slice(0, 5)) stats[k] = cols.find((c) => guess[k].test(c)) ?? null;
        setStyle(key, { value: null, stats });
      });
      return [row("box.mode", el)];
    }
    if (f.kind === "box-linked") {
      const el = input(id, "checkbox", { className: "switch" });
      el.addEventListener("change", () => {
        const layer = active(key);
        if (layer) setStyle(key, { colorField: el.checked ? layer.params.fillField : null });
      });
      return [row("box.lineByFill", el, "switch-row")];
    }
    if (f.kind === "box-bw") {
      const wrap = document.createElement("div");
      wrap.id = id;
      const mode = select(`${id}-mode`);
      for (const [m, label] of [["nrd0", "violin.bwNrd0"], ["nrd", "violin.bwNrd"], ["value", "violin.bwValue"]]) {
        const o = option(m, "");
        o.dataset.i18n = label;
        mode.append(o);
      }
      const num = input(`${id}-value`, "number", { min: 0, step: 0.05 });
      const commit = () => {
        const v = Number(num.value);
        if (mode.value === "value") setStyle(key, { bw: Number.isFinite(v) && v > 0 ? v : active(key)?.params.bw });
        else setStyle(key, { bw: mode.value });
      };
      mode.addEventListener("change", () => {
        if (mode.value === "value" && !(Number(num.value) > 0)) num.value = "1";
        commit();
      });
      num.addEventListener("change", commit);
      wrap.append(row("violin.bw", mode), row("violin.bwValue", num));
      return [wrap];
    }
    if (f.kind === "box-quantiles") {
      const el = input(id, "text", { placeholder: "0.25, 0.5, 0.75" });
      el.addEventListener("change", () => {
        const parts = el.value.split(/[,;\s]+/).filter(Boolean).map(Number);
        const ok = parts.length > 0 && parts.every((x) => Number.isFinite(x) && x > 0 && x < 1);
        setStyle(key, { drawQuantiles: ok ? [...new Set(parts)].sort((a, b) => a - b) : null });
        if (!ok) el.value = "";
      });
      return [row("violin.quantiles", el)];
    }
    const keys = f.keys ?? STAT_KEYS;
    const wrap = document.createElement("div");
    wrap.id = id;
    for (const k of keys) {
      const el = select(`${id}-${k}`);
      el.addEventListener("change", () => {
        const layer = active(key);
        if (!layer) return;
        const stats = { ...(layer.params.stats ?? {}) };
        if (el.value) stats[k] = el.value;
        else delete stats[k];
        setStyle(key, { stats });
      });
      wrap.append(row(`${f.prefix ?? "box.stat"}.${k}`, el));
    }
    return [wrap];
  }
  function syncBoxField(key, f, st, id) {
    if (f.kind === "box-mode") {
      $(id).value = st.stats ? "stats" : "raw";
      return;
    }
    if (f.kind === "box-linked") {
      $(id).checked = !!st.colorField;
      return;
    }
    if (f.kind === "box-bw") {
      const custom = typeof st.bw === "number";
      $(`${id}-mode`).value = custom ? "value" : st.bw ?? "nrd0";
      setIdle(`${id}-value`, custom ? st.bw : "");
      $(`${id}-value`).closest(".field-row").hidden = !custom;
      return;
    }
    if (f.kind === "box-quantiles") {
      setIdle(id, st.drawQuantiles?.join(", ") ?? "");
      return;
    }
    const cols = frameColumns(app, st);
    const nums = cols.filter((c) => c.kind === "num").map((c) => c.name);
    for (const k of f.keys ?? STAT_KEYS) {
      const el = $(`${id}-${k}`);
      const list = k === "outliers" ? cols.map((c) => c.name) : nums;
      const sig = JSON.stringify([list, getLang()]);
      if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.replaceChildren(option("", t("props.none")), ...list.map((n) => option(n, n)));
      }
      el.value = st.stats?.[k] ?? "";
    }
  }

  // ---- node pies ----
  // Explicit columns for a pie layer's key and format: the detected wide columns or long category / value, or none
  // when the format is ambiguous (the status line then says why).
  function pieColumns(st) {
    const ds = app.extraData.get(st.data);
    if (!ds) return { columns: [], category: null, value: null };
    try {
      const f = pieFormat(ds.table, { ...st, columns: [], category: null, value: null });
      return f.format === "wide" ? { columns: f.columns, category: null, value: null } : { columns: [], category: f.category, value: f.value };
    } catch {
      return { columns: [], category: null, value: null };
    }
  }
  function setPieKeys(key, patch) {
    const layer = active(key);
    if (!layer) return;
    const st = { ...layer.params, ...patch };
    setStyle(key, { ...patch, ...pieColumns(st) });
  }
  function pieDataPatch(id) {
    const ds = app.extraData.get(id);
    return ds ? { data: id, ...guessPieKey(ds.table), tips: [], palette: null } : { data: null };
  }
  function buildPieField(key, f, id) {
    if (f.kind === "pie-status" || f.kind === "pie-colors") {
      const el = document.createElement(f.kind === "pie-status" ? "p" : "div");
      el.className = f.kind === "pie-status" ? "extra-status" : "pie-colors";
      el.id = id;
      if (f.kind === "pie-colors") {
        el.className = "color-chips";
        const block = document.createElement("div");
        block.className = "field-block";
        block.id = `${id}-block`;
        const caption = document.createElement("span");
        caption.dataset.i18n = "pie.categoryColors";
        block.append(caption, el);
        el.addEventListener("input", (e) => {
          const layer = active(key);
          const b = layer && app.built.get(layer.id);
          if (!b?.rec || e.target.dataset.cat == null) return;
          const colors = {};
          for (const c of el.querySelectorAll("input[data-cat]")) colors[c.dataset.cat] = colorValue(c);
          setStyle(key, { palette: colors });
        });
        return [block];
      }
      return [el];
    }
    if (f.kind === "pie-format") {
      const el = select(id);
      for (const [fm, label] of [["auto", "pie.formatAuto"], ["wide", "extra.formatWide"], ["long", "pie.formatLong"]]) {
        const o = option(fm, "");
        o.dataset.i18n = label;
        el.append(o);
      }
      el.addEventListener("change", () => setPieKeys(key, { format: el.value, columns: [], category: null, value: null }));
      return [row("extra.format", el)];
    }
    const src = select(`${key}-data`);
    src.addEventListener("change", () => setPieKeys(key, pieDataPatch(src.value || null)));
    const treeBy = select(`${key}-treeBy`);
    for (const [value, label] of [["node", "pie.byNode"], ["label", "pie.byLabel"], ["mrca", "pie.byMrca"]]) {
      const o = option(value, "");
      o.dataset.i18n = label;
      treeBy.append(o);
    }
    treeBy.addEventListener("change", () => {
      const layer = active(key);
      const ds = layer && app.extraData.get(layer.params.data);
      const cols = ds ? ds.table.columns.map((c) => c.name) : [];
      const patch = { treeBy: treeBy.value };
      if (treeBy.value === "mrca") patch.tips = cols.filter((c) => /tip/i.test(c)).slice(0, 1).length ? cols.filter((c) => /tip/i.test(c)) : cols.slice(0, 1);
      else if (!cols.includes(layer?.params.dataBy)) patch.dataBy = cols.includes(treeBy.value) ? treeBy.value : cols[0] ?? null;
      setPieKeys(key, patch);
    });
    const dataBy = select(`${key}-dataBy`);
    dataBy.addEventListener("change", () => setPieKeys(key, { dataBy: dataBy.value || null }));
    const tips = row("pie.tips", multiSelect(`${key}-tips`, "pie.tips", () => active(key)?.params.tips ?? [], (list) => setPieKeys(key, { tips: list })).el);
    tips.id = `${key}-tipsRow`;
    tips.dataset.i18nTitle = "pie.tipsHint";
    const keysBox = document.createElement("div");
    keysBox.id = `${key}-keys`;
    const byRow = row("pie.dataBy", dataBy);
    byRow.id = `${key}-byRow`;
    keysBox.append(row("pie.matchBy", treeBy), byRow, tips);
    const wrap = document.createElement("div");
    wrap.id = id;
    wrap.append(row("extra.data", sourceControls(key, src)), keysBox);
    return [wrap];
  }
  const pctText = (x) => `${(x * 100).toFixed(1).replace(/\.0$/, "")}%`;
  function syncPieField(key, f, st, id) {
    const layer = active(key);
    const b = app.built.get(layer.id);
    const ds = app.extraData.get(st.data);
    if (f.kind === "pie-status") {
      const lines = [];
      if (!ds) lines.push(t(st.data == null ? "pie.needData" : "pie.err.noData"));
      else if (b?.error) lines.push(t(`pie.err.${b.error.code}`, { ...b.error, examples: (b.error.examples ?? []).join(", "), arg: b.error.arg ?? "" }));
      else if (b?.stats) {
        const s = b.stats;
        lines.push(t("pie.matchInfo", { matched: fmt.format(s.matched), rows: fmt.format(s.rows), rate: pctText(s.matched / s.rows), nodes: fmt.format(s.nodes) }));
        if (b.rec) lines.push(t(b.rec.format.format === "wide" ? "pie.detectedWide" : "pie.detectedLong", { n: b.rec.categories.length }));
        if (s.hidden) lines.push(t("pie.hidden", { count: fmt.format(s.hidden) }));
        for (const w of b.warnings ?? []) lines.push(t(`pie.warn.${w.code}`, { count: w.count, examples: (w.examples ?? []).join(", ") }));
      }
      const node = $(id);
      node.textContent = lines.join(" · ");
      node.classList.toggle("error", !ds || !!b?.error);
      return;
    }
    if (f.kind === "pie-format") {
      $(id).value = st.format ?? "auto";
      return;
    }
    if (f.kind === "pie-colors") {
      const el = $(id);
      const cats = b?.rec?.categories ?? [];
      const colors = (b?.colors ?? []).map(rgbaHex);
      $(`${id}-block`).hidden = !cats.length;
      // The inputs are keyed by category only: a colour change must update them in place, never remount them
      // (a remounted colour input closes the open picker in the middle of a drag).
      const sig = JSON.stringify(cats);
      if (el.dataset.sig === sig) {
        for (const inp of el.querySelectorAll("input[data-cat]")) {
          const v = colors[cats.indexOf(inp.dataset.cat)];
          if (v && colorValue(inp) !== v && root.activeElement !== inp) setColorValue(inp, v);
        }
        return;
      }
      el.dataset.sig = sig;
      el.replaceChildren(...cats.map((c, j) => {
        const lb = document.createElement("label");
        lb.className = "color-chip";
        lb.title = c;
        const inp = input("", "color");
        setColorValue(inp, colors[j]);
        inp.dataset.cat = c;
        inp.setAttribute("aria-label", c);
        lb.append(inp, Object.assign(document.createElement("span"), { textContent: c }));
        return lb;
      }));
      return;
    }
    // pie-data
    const src = $(`${key}-data`);
    const ids = [...app.extraData.keys()];
    const labels = ids.map((d) => tableLabel(d));
    const sig = JSON.stringify([ids, labels, getLang()]);
    if (src.dataset.sig !== sig) {
      src.dataset.sig = sig;
      src.replaceChildren(option("", t("pie.dataNone")), ...ids.map((d) => sourceOption(d, tableLabel(d), d)));
    }
    src.value = st.data ?? "";
    $(`${key}-view`).hidden = !ds;
    $(`${key}-keys`).hidden = !ds;
    if (!ds) return;
    const names = ds.table.columns.map((c) => c.name);
    $(`${key}-treeBy`).value = st.treeBy ?? "node";
    const mrca = st.treeBy === "mrca";
    $(`${key}-byRow`).hidden = mrca;
    $(`${key}-tipsRow`).hidden = !mrca;
    const by = $(`${key}-dataBy`);
    const bySig = JSON.stringify(names);
    if (by.dataset.sig !== bySig) {
      by.dataset.sig = bySig;
      by.replaceChildren(...names.map((n) => option(n, n)));
    }
    by.value = st.dataBy ?? "";
    if (mrca) syncColumns(`${key}-tips`, ds.table.columns.map((c) => ({ name: c.name, kind: c.type === "num" ? "num" : "cat" })), st.tips ?? []);
  }

  function buildForms() {
    const host = $("layerSections");
    for (const [key, def] of Object.entries(FORMS)) {
      const sec = document.createElement("section");
      sec.id = `grp-${key}`;
      sec.className = "group layer-sec";
      sec.hidden = true;
      sec.innerHTML = `<h3><button id="gh-${key}" class="group-head" type="button" aria-expanded="true" aria-controls="gb-${key}"><span data-i18n="${def.title}"></span><svg class="ic chev"><use href="#i-chevron"/></svg></button></h3><div id="gb-${key}" class="group-body" role="region" aria-labelledby="gh-${key}"></div>`;
      const target = sec.querySelector(".group-body");
      const grouping = def.type.startsWith("extra_") ? [EXTRA_GROUPS, fieldGroup] : def.type === "node_pie" ? [PIE_GROUPS, pieFieldGroup] : null;
      if (grouping) {
        const [names, groupOf] = grouping;
        const fields = def.fields.flatMap(f => buildField(key, f).map(node => ({ node, group: groupOf(f) })));
        for (const name of names) target.append(paramGroup(name, fields.filter(f => f.group === name).map(f => f.node), name === "data" || name === "mapping"));
      } else target.append(...def.fields.flatMap((f) => buildField(key, f)));
      host.append(sec);
    }
    applyI18n(root);
  }

  // A collapsible parameter group of a layer form; the group is hidden whenever none of its rows applies.
  function paramGroup(name, nodes, open) {
    const group = document.createElement("details");
    group.className = "param-group";
    group.dataset.group = name;
    group.open = open;
    const summary = document.createElement("summary");
    summary.append(Object.assign(document.createElement("span"), { textContent: "" }), chevronIcon());
    summary.firstChild.dataset.i18n = `extra.group.${name}`;
    const inner = document.createElement("div");
    inner.className = "param-group-body";
    inner.append(...nodes);
    group.append(summary, inner);
    return group;
  }
  const chevronIcon = () => {
    const span = document.createElement("span");
    span.innerHTML = '<svg class="ic chev" aria-hidden="true"><use href="#i-chevron"/></svg>';
    return span.firstChild;
  };
  function syncGroups(sec) {
    for (const g of sec.querySelectorAll("details.param-group")) g.hidden = ![...g.lastElementChild.children].some((c) => !c.hidden);
  }

  function syncForms() {
    for (const [key, def] of Object.entries(FORMS)) {
      const layer = active(key);
      // Node text layers are edited under their row in the node text section only.
      $(`grp-${key}`).hidden = !layer || key === "annotationText";
      if (!layer) continue;
      const st = layer.params;
      for (const f of def.fields) {
        if (f.kind === "map-color") continue;
        const id = fid(key, f.id ?? f.prop ?? f.label);
        const node = $(id);
        const shown = !f.showIf || f.showIf(st);
        (node.closest("label") ?? node).hidden = !shown;
        const v = st[f.prop];
        if (f.kind === "hint") continue;
        if (f.kind.startsWith("pie-")) {
          syncPieField(key, f, st, id);
          continue;
        }
        if (f.kind.startsWith("box-")) {
          syncBoxField(key, f, st, id);
          continue;
        }
        if (f.kind.startsWith("extra-") || f.kind === "range" || f.kind === "pair") {
          syncExtraField(key, f, st, id);
          continue;
        }
        if (f.kind === "data") {
          fillDataSelect(node, v ?? null);
          const hint = $(`${id}-hint`);
          const text = shown ? refHint(v ?? null, st[f.fieldProp], refColumns(v ?? null).length > 0) : null;
          hint.hidden = !text || !shown;
          hint.textContent = text ?? "";
        } else if (f.kind === "field") {
          const names = (f.names ? f.names().map((n) => [n]) : f.data ? refColumns(st[f.data] ?? null, f.columns) : app.meta ? [...app.meta.columns].filter(([, c]) => !f.columns || f.columns(c)) : []).map(([n]) => n);
          const sig = [names.join("\u0001"), getLang()].join("|");
          if (node.dataset.sig !== sig) {
            node.dataset.sig = sig;
            node.replaceChildren(option(f.blank ?? "", f.blankLabel ? t(f.blankLabel) : "—"), ...names.map((n) => option(n, n)));
          }
          node.value = v != null && names.includes(v) ? v : (f.blank ?? "");
        } else if (f.kind === "numbers") {
          if (root.activeElement !== node) node.value = Array.isArray(v) ? v.join(", ") : "";
        } else if (f.kind === "auto-num") setIdle(id, v === "auto" ? "" : v);
        else if (f.kind === "color") setColorValue($(id), String(v).startsWith("#") ? v : rgbaHex(st[f.rgba] ?? [0, 0, 0, 255]));
        else if (f.kind === "opt-color") {
          $(`${id}-on`).checked = v != null;
          if (f.rgba && st[f.rgba]) setColorValue($(id), rgbaHex(st[f.rgba]));
          else if (!f.rgba) setColorValue($(id), v);
        } else if (f.kind === "num" || f.kind === "opt-num") {
          setIdle(id, v === "auto" ? "" : v ?? "");
          const effective = app.built.get(layer.id)?.effectiveTrack;
          if (effective && ["track", "width", "gap"].includes(f.prop)) {
            node.placeholder = `${t("extra.auto")} (${f.prop === "track" ? effective[f.prop] : Number(effective[f.prop]).toPrecision(4)})`;
            node.title = t("extra.trackHint");
          }
        }
        else if (f.kind === "check") $(id).checked = !!v;
        else {
          if (f.prop === "source") {
            node.querySelector('option[value="values"]')?.remove();
            if (v === "values") node.append(Object.assign(option("values", t("text.savedValues")), { disabled: true, hidden: true }));
          }
          $(id).value = v ?? "";
        }
      }
      if (key === "scaleGrid") for (const o of $(fid(key, "labelPosition")).options) o.disabled = o.value !== "" && !scaleGridSides(app.layout).includes(o.value);
      syncGroups($(`grp-${key}`));
    }
  }
  for (const key of ["branch", ...Object.keys(STYLE_KEYS)]) installMapControls(key);
  buildForms();

  // Typeface rows of the three fixed text sections, below their size row.
  const FONT_SECTIONS = ["tipLabels", "nodeLabels", "branchLengths"];
  for (const key of FONT_SECTIONS) {
    const family = document.createElement("select");
    family.id = `${key}Family`;
    for (const [value, text] of [["", "font.inherit"], ...FONT_FAMILIES.map((f) => [f, `font.${f}`])]) {
      const o = option(value, "");
      o.dataset.i18n = text;
      family.append(o);
    }
    family.addEventListener("change", () => setStyle(key, { family: family.value || null }));
    const flags = ["bold", "italic"].map((prop) => {
      const el = document.createElement("select");
      el.id = `${key}${prop === "bold" ? "Bold" : "Italic"}`;
      for (const [value, text] of TRI_OPTIONS) {
        const o = option(value, "");
        o.dataset.i18n = text;
        el.append(o);
      }
      el.addEventListener("change", () => setStyle(key, { [prop]: el.value === "" ? null : el.value === "true" }));
      return row(`font.${prop}`, el);
    });
    $(`${key}Size`).closest("label").after(row("font.family", family), ...flags);
  }
  applyI18n(root);

  const NUMERIC_FIELDS = [
    ["tipLabelsHjust", "tipLabels", "hjust", null],
    ["tipLabelsVjust", "tipLabels", "vjust", null],
    ["nodeLabelsHjust", "nodeLabels", "hjust", 1],
    ["branchLengthsDigits", "branchLengths", "digits", 3],
    ["branchLengthsVjust", "branchLengths", "vjust", -0.3],
    ["rootEdgeLen", "rootEdge", "rootedge", null],
    ["rootEdgeAlpha", "rootEdge", "alpha", 1],
  ];
  const SELECT_FIELDS = [
    ["tipPointLinesType", "tipPointLines", "linetype"],
    ["rootEdgeType", "rootEdge", "linetype"],
    ["rootEdgeEnd", "rootEdge", "lineend"],
  ];
  for (const [id, key, prop, fallback] of NUMERIC_FIELDS) {
    $(id).addEventListener("change", (e) => {
      const x = e.target.value === "" ? NaN : Number(e.target.value);
      const next = Number.isFinite(x) ? (prop === "digits" ? Math.min(10, Math.max(0, Math.round(x))) : x) : fallback;
      setStyle(key, { [prop]: prop === "alpha" ? Math.min(1, Math.max(0, next)) : next });
    });
  }
  for (const [id, key, prop] of SELECT_FIELDS) $(id).addEventListener("change", (e) => setStyle(key, { [prop]: e.target.value }));
  $("tipPointLinesInherit").addEventListener("change", (e) => setStyle("tipPointLines", { inherit: e.target.checked }));
  $("rootEdgeSize").addEventListener("change", (e) => {
    const x = Number(e.target.value);
    setStyle("rootEdge", { linewidth: e.target.value === "" || !(x > 0) ? "auto" : x });
  });
  $("rootEdgeColor").addEventListener("input", (e) => {
    const hex = colorValue(e.target);
    setStyle("rootEdge", { color: hex, colorRgba: hexRgba(hex) });
  });
  for (const [key, sizeKey] of Object.entries(STYLE_KEYS)) {
    $(`${key}Size`).addEventListener("change", (e) => {
      const value = Number(e.target.value);
      setStyle(key, { [sizeKey]: e.target.value === "" || !(value > 0) ? "auto" : value });
    });
    $(`${key}Color`).addEventListener("input", (e) => {
      const hex = colorValue(e.target);
      setStyle(key, { color: hex, colorRgba: hexRgba(hex), mapped: false, rgba: null, colorBy: null, ...(key === "tipPointLines" ? { inherit: false } : {}) });
    });
    $(`${key}Shape`)?.addEventListener("change", (e) => setStyle(key, { shape: Number(e.target.value) }));
  }
  $("tipLabelsAlign").addEventListener("change", (e) => setStyle("tipLabels", { align: e.target.checked }));

  function syncStyles() {
    renderLayerList();
    for (const key of Object.keys(SECTIONS)) $(`grp-${key}`).hidden = !active(key);
    for (const [key, sizeKey] of Object.entries(STYLE_KEYS)) {
      const st = active(key)?.params;
      if (!st) continue;
      const size = $(`${key}Size`);
      if (root.activeElement !== size) size.value = st[sizeKey] === "auto" ? "" : st[sizeKey];
      if (String(st.color).startsWith("#")) setColorValue($(`${key}Color`), st.color);
      else if (!st.mapped) setColorValue($(`${key}Color`), rgbaHex(st.colorRgba));
      if ($(`${key}Shape`)) $(`${key}Shape`).value = String(st.shape);
    }
    const labels = active("tipLabels")?.params;
    if (labels) $("tipLabelsAlign").checked = labels.align;
    for (const key of FONT_SECTIONS) {
      const st = active(key)?.params;
      if (!st) continue;
      $(`${key}Family`).value = st.family ?? "";
      $(`${key}Bold`).value = st.bold == null ? "" : String(st.bold);
      $(`${key}Italic`).value = st.italic == null ? "" : String(st.italic);
    }
    syncExtra();
    syncForms();
    syncMapping();
  }

  function syncExtra() {
    for (const [id, key, prop, fallback] of NUMERIC_FIELDS) {
      const st = active(key)?.params;
      if (!st) continue;
      const v = st[prop];
      setIdle(id, v == null || v === fallback ? (fallback == null ? "" : fallback) : v);
    }
    for (const [id, key, prop] of SELECT_FIELDS) {
      const st = active(key)?.params;
      if (st) $(id).value = st[prop];
    }
    const linear = !app.scene?.iso && !app.scene?.swap;
    $("tipLabelsHjust").disabled = !linear;
    const lines = active("tipPointLines")?.params;
    if (lines) {
      $("tipPointLinesInherit").checked = lines.inherit;
      $("tipPointLinesOwn").hidden = lines.inherit;
    }
    const lengthsOk = BRANCH_LENGTH_LAYOUTS.includes(app.layout);
    $("branchLengthsHint").hidden = lengthsOk;
    for (const id of ["branchLengthsSize", "branchLengthsDigits", "branchLengthsVjust"]) $(id).disabled = !lengthsOk;
    const edgeOk = ROOT_EDGE_LAYOUTS.includes(app.layout);
    const re = active("rootEdge")?.params;
    $("rootEdgeHint").hidden = edgeOk;
    if (re) {
      $("rootEdgeSize").value = re.linewidth === "auto" ? "" : re.linewidth;
      setColorValue($("rootEdgeColor"), rgbaHex(re.colorRgba));
    }
    for (const id of ["rootEdgeLen", "rootEdgeSize", "rootEdgeType", "rootEdgeAlpha", "rootEdgeEnd", "rootEdgeColor"]) $(id).disabled = !edgeOk;
  }

  const MAP_KEYS = ["branch", ...Object.keys(STYLE_KEYS), ...Object.keys(FORMS).filter((k) => FORMS[k].fields.some((f) => f.kind === "map-color"))];
  const targetOf = (key) => (key === "branch" ? "branch" : active(key)?.id);
  const mapSig = {};
  const specOf = (key) => (key === "branch" ? app.branchSpec : active(key)?.params.colorBy);
  const SWATCH_FIXED = ["discrete", "continuous", "diverging"];
  // Palette options carry the palette's own colours, so the open list and the closed control preview them.
  const swatchOf = (o, colors, kind) => {
    if (colors?.length) Object.assign(o.dataset, { colors: colors.join(","), swatch: kind === "discrete" ? "discrete" : "continuous" });
    return o;
  };
  const paletteGroup = (kind, mapKind) => {
    const g = document.createElement("optgroup");
    g.label = t(`pal.${kind}`);
    g.dataset.kind = kind;
    for (const n of paletteNames(kind)) g.append(swatchOf(option(n, n), paletteColors(n, []), SWATCH_FIXED.includes(kind) ? kind : mapKind));
    return g;
  };
  const defaultPalette = (kind) => swatchOf(option("", t("map.paletteDefault")), kind === "discrete" ? DEFAULT_DISCRETE : kind ? DEFAULT_CONTINUOUS : null, kind);
  // Custom palettes are colour arrays (gradient stops) or objects of colours by level; the swatch previews the first colours.
  function isCustomPalette(p) {
    return p != null && typeof p === "object";
  }
  function paletteValue(p) {
    return isCustomPalette(p) ? "__custom" : p ?? "";
  }
  // Selects are rebuilt when the custom palette in use or the palette library changes.
  function customSig(p) {
    return `${paletteLib.rev}:${isCustomPalette(p) ? (Array.isArray(p) ? p : Object.values(p)).slice(0, SWATCH_COLORS).join() : ""}`;
  }
  const libraryKind = (kind) => (kind === "discrete" ? "discrete" : "continuous");
  function customPalette(palette, kind) {
    const saved = paletteLib.list(libraryKind(kind)).find((e) => samePalette(e.palette, palette));
    const text = saved ? `${t("map.paletteCustom")} · ${saved.name}` : t("map.paletteCustom");
    return swatchOf(option("__custom", text), (Array.isArray(palette) ? palette : Object.values(palette ?? {})).slice(0, SWATCH_COLORS), kind);
  }
  // The user's own palettes of the kind the mapping takes, apart from the built-in ones.
  function savedGroup(kind) {
    const list = paletteLib.list(libraryKind(kind));
    if (!list.length) return [];
    const g = document.createElement("optgroup");
    g.label = t("pal.saved");
    g.dataset.kind = "saved";
    for (const e of list) g.append(swatchOf(option(SAVED_PREFIX + e.id, e.name), (Array.isArray(e.palette) ? e.palette : Object.values(e.palette)).slice(0, SWATCH_COLORS), libraryKind(kind)));
    return [g];
  }
  function customizeGroup() {
    const g = document.createElement("optgroup");
    g.label = t("pal.customize");
    g.dataset.kind = "customize";
    for (const [v, k] of [["__new", "pal.new"], ["__edit", "pal.edit"], ["__reset", "pal.reset"], ["__library", "pal.library"]]) g.append(option(v, t(k)));
    return g;
  }
  // site: { kind, palette, naColor, naDefault, levels(), apply(patch), onClose? } describes the mapping a palette select belongs to.
  function paletteAction(select, action, site) {
    select.value = paletteValue(site.palette);
    paintPalette(select);
    if (action === "__reset") return site.apply({ palette: null, naColor: site.naDefault });
    if (action.startsWith(SAVED_PREFIX)) {
      const patch = paletteLib.patchOf(action.slice(SAVED_PREFIX.length));
      if (patch) site.apply(patch);
      return site.onClose?.();
    }
    if (action === "__library") return colorEditor.openLibrary({ anchor: select, kind: libraryKind(site.kind), levels: site.levels() });
    colorEditor.open({ ...site, anchor: select, mode: action === "__new" ? "new" : "edit", levels: site.levels() });
  }
  function legendLevels(legends) {
    const seen = new Set();
    const out = [];
    for (const lg of legends) {
      if (lg.kind !== "discrete") continue;
      for (const i of lg.items) if (!i.na && !seen.has(i.label)) (seen.add(i.label), out.push({ label: i.label }));
    }
    return out;
  };
  function paintPalette(el) {
    const o = el.selectedOptions[0];
    el.classList.add("palette-select");
    el.style.setProperty("--swatch", o?.dataset.colors ? swatchCss(o.dataset.colors.split(","), o.dataset.swatch) : "transparent");
  }

  function rebuildMapping(key, spec, kind, cols) {
    $(`${key}By`).replaceChildren(option("", t("map.chooseField")), ...cols.map(columnOption));
    fillPalette($(`${key}Palette`), spec, kind);
  }

  function fillPalette(pal, spec, kind) {
    pal.replaceChildren(defaultPalette(kind));
    if (kind === "continuous") pal.append(paletteGroup("continuous", kind), paletteGroup("diverging", kind));
    else if (kind === "discrete") pal.append(paletteGroup("discrete", kind));
    if (kind) pal.append(...ARTIST_PALETTES.map((k) => paletteGroup(k, kind)));
    if (kind) pal.append(...savedGroup(kind));
    if (isCustomPalette(spec?.palette)) pal.append(customPalette(spec.palette, kind));
    if (kind) pal.append(customizeGroup());
  }

  // A colour source switched to data before a column is chosen: the source shown for each target (branch or layer id).
  const pendingData = new Map();
  // The source and column a target reads: its mapping, else the source chosen for it; `mode` is "fixed" without either.
  function mappingRef(key) {
    const target = targetOf(key);
    const spec = specOf(key);
    if (spec) return { target, spec, data: spec.data ?? null, field: spec.field, mode: "field" };
    if (pendingData.has(target)) return { target, spec: null, data: pendingData.get(target), field: null, mode: "field" };
    return { target, spec: null, data: undefined, field: null, mode: "fixed" };
  }

  function syncMapping() {
    for (const key of MAP_KEYS) {
      if (key !== "branch" && !active(key)) continue;
      const { spec, data, field, mode } = mappingRef(key);
      const valid = !!spec && !!app.columnOf(spec);
      const kind = valid ? fieldKind(app, spec) : null;
      const cols = mode === "field" ? refColumns(data) : [];
      const sig = [JSON.stringify(cols.map(([n, c]) => [n, c.kind])), kind, getLang(), customSig(spec?.palette)].join("|");
      if (mapSig[key] !== sig) {
        rebuildMapping(key, spec, kind, cols);
        mapSig[key] = sig;
      }
      $(`${key}Mode`).value = mode;
      fillDataSelect($(`${key}Data`), data);
      $(`${key}DataRow`).hidden = mode !== "field";
      $(`${key}ByRow`).hidden = mode !== "field";
      $(`${key}By`).value = valid ? field : "";
      $(`${key}By`).disabled = !cols.length;
      $(`${key}Palette`).value = paletteValue(spec?.palette);
      paintPalette($(`${key}Palette`));
      $(`${key}Na`).value = (spec?.naColor ?? "#7f7f7f").toLowerCase();
      $(`${key}MapOpts`).hidden = !valid;
      $(`${key}ColorRow`).hidden = mode === "field";
      const hint = mode === "field" ? refHint(data, field, cols.length > 0) : null;
      $(`${key}MapHint`).hidden = !hint;
      $(`${key}MapHint`).textContent = hint ?? "";
    }
    const numeric = !!app.branchSpec && fieldKind(app, app.branchSpec) === "continuous";
    $("branchGradientRow").hidden = !numeric;
    $("branchDominantRow").hidden = !app.branchSpec || numeric;
    $("branchDominant").checked = !!app.branchSpec?.dominant;
    $("branchGradient").checked = app.branchSpec?.continuous !== false;
    const st = app.branchColor?.static;
    setColorValue($("branchColor"), st ? rgbaHex([...st]) : app.theme.fgcolor);
    setColorValue($("wedgeFill"), app.wedgeStyle.fill);
    $("wedgeFillAuto").disabled = !app.wedgeExplicit.fill;
    $("wedgeFill").style.opacity = app.wedgeExplicit.fill ? "" : "0.45";
    setColorValue($("wedgeBorder"), app.wedgeStyle.border);
    if (root.activeElement !== $("wedgeAlpha")) $("wedgeAlpha").value = app.wedgeStyle.alpha;
    $("legendPos").value = app.legend.position;
    setIdle("legendHjust", app.legend.hjust ?? 0);
    setIdle("legendVjust", app.legend.vjust ?? 0);
    setIdle("legendTextSize", app.legend.textSize ?? "");
    setIdle("legendSpacing", app.legend.spacing ?? "");
    setIdle("legendTitleSize", app.legend.titleStyle?.fontsize ?? "");
    $("legendTitleFace").value = app.legend.titleStyle?.face ?? "bold";
    if (app.legend.titleStyle?.color) setColorValue($("legendTitleColor"), app.legend.titleStyle.color);
    renderLegends();
  }

  // A mapping of `field` from `data` for target; when another layer already maps the same column, its palette and missing
  // colour are reused, sharing scale and legend by default; they can be adjusted separately afterwards.
  function mapField(target, data, field) {
    const peer = mapTargets(app)
      .filter((id) => id !== target && (id === "branch" || layerById(app.layers, id).visible))
      .map((id) => specOfTarget(app, id))
      .find((sp) => sp?.field === field && (sp.data ?? null) === data);
    const keep = target === "branch" && app.branchSpec?.dominant && fieldKind(app, { data, field }) === "discrete" ? { dominant: true } : {};
    pendingData.delete(target);
    app.setColorBy(target, { data, field, palette: peer?.palette ?? null, naColor: peer?.naColor ?? null, ...keep });
  }
  for (const key of MAP_KEYS) {
    $(`${key}Mode`).addEventListener("change", (e) => {
      const target = targetOf(key);
      if (!target) return;
      if (e.target.value === "fixed") {
        pendingData.delete(target);
        if (specOf(key)) return app.setColorBy(target, null);
      } else pendingData.set(target, defaultData());
      syncMapping();
    });
    // Another source keeps the column when it has one of the same name; otherwise the column is cleared, not guessed.
    $(`${key}Data`).addEventListener("change", (e) => {
      const target = targetOf(key);
      if (!target) return;
      const data = dataOfValue(e.target.value);
      const spec = specOf(key);
      if (spec && data !== undefined && app.columnOf({ data, field: spec.field })) return app.setColorBy(target, { ...spec, data });
      pendingData.set(target, data);
      if (spec) return app.setColorBy(target, null);
      syncMapping();
    });
    $(`${key}By`).addEventListener("change", (e) => {
      const target = targetOf(key);
      if (!target) return;
      const { data } = mappingRef(key);
      if (e.target.value && data !== undefined) return mapField(target, data, e.target.value);
      pendingData.set(target, data);
      if (specOf(key)) app.setColorBy(target, null);
      else syncMapping();
    });
    $(`${key}Palette`).addEventListener("change", (e) => {
      if (e.target.value === "__custom") return;
      if (isPaletteAction(e.target.value)) {
        const spec = specOf(key);
        const target = targetOf(key);
        return paletteAction(e.target, e.target.value, {
          kind: fieldKind(app, spec),
          palette: spec.palette,
          naColor: spec.naColor,
          naDefault: "#7F7F7F",
          levels: () => legendLevels(app.legends.filter((l) => l.keys?.includes(target))),
          apply: (patch) => app.setColorBy(target, { ...specOfTarget(app, target), ...patch }),
        });
      }
      app.setColorBy(targetOf(key), { ...specOf(key), palette: e.target.value || null });
    });
    $(`${key}Na`).addEventListener("input", (e) => app.setColorBy(targetOf(key), { ...specOf(key), naColor: colorValue(e.target) }));
  }
  $("branchGradient").addEventListener("change", (e) => app.setColorBy("branch", { ...app.branchSpec, continuous: e.target.checked }));
  $("branchDominant").addEventListener("change", (e) => app.setColorBy("branch", { ...app.branchSpec, dominant: e.target.checked }));
  $("wedgeFill").addEventListener("input", (e) => app.setWedgeStyle({ fill: colorValue(e.target) }));
  $("wedgeFillAuto").addEventListener("click", () => app.clearWedgeFill());
  $("wedgeBorder").addEventListener("input", (e) => app.setWedgeStyle({ border: colorValue(e.target) }));
  $("wedgeAlpha").addEventListener("change", (e) => {
    const a = Number(e.target.value);
    if (e.target.value !== "" && a >= 0 && a <= 1) app.setWedgeStyle({ alpha: a });
  });
  $("branchColor").addEventListener("input", (e) => app.setBranchStatic(hexRgba(colorValue(e.target))));
  $("legendPos").addEventListener("change", (e) => app.setLegend({ position: e.target.value }));
  const shiftOf = (id) => (Number.isFinite(Number($(id).value)) ? Number($(id).value) : 0);
  $("legendHjust").addEventListener("change", () => app.setLegend({ hjust: shiftOf("legendHjust") }));
  $("legendVjust").addEventListener("change", () => app.setLegend({ vjust: shiftOf("legendVjust") }));
  const titleStyle = (patch) => {
    const next = { ...(app.legend.titleStyle ?? {}), ...patch };
    for (const k of Object.keys(next)) if (next[k] == null) delete next[k];
    app.setLegend({ titleStyle: Object.keys(next).length ? next : null });
  };
  $("legendTitleSize").addEventListener("change", (e) => titleStyle({ fontsize: e.target.value === "" || !(Number(e.target.value) > 0) ? null : Number(e.target.value) }));
  $("legendTitleFace").addEventListener("change", (e) => titleStyle({ face: e.target.value === "bold" ? null : e.target.value }));
  $("legendTitleColor").addEventListener("input", (e) => titleStyle({ color: colorValue(e.target) }));
  $("legendTitleColorClear").addEventListener("click", () => titleStyle({ color: null }));
  // ---- legends: every legend of the figure, shown / hidden, retitled and ordered one by one ----
  const legendSource = (lg) =>
    (lg.keys ?? [lg.layer])
      .map((k) => (k === "branch" ? t("legend.src.branch") : layerById(app.layers, k) ? t(`layer.type.${layerById(app.layers, k).type}`) : null))
      .filter((n, i, all) => n && all.indexOf(n) === i)
      .join(", ");
  const uniqueLegends = () => app.legends.filter((l, i, all) => all.findIndex((o) => o.field === l.field) === i);
  const legendOrderAfter = (field, dir) => {
    const fields = uniqueLegends().map((l) => l.field);
    const i = fields.indexOf(field);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= fields.length) return null;
    [fields[i], fields[j]] = [fields[j], fields[i]];
    return fields;
  };
  $("legendList").addEventListener("change", (e) => {
    const field = e.target.dataset.field;
    if (field === undefined) return;
    if (e.target.dataset.act === "show") {
      app.setLegend(toggleLegend(app.legend, field, e.target.checked));
      return;
    }
    const { [field]: _, ...rest } = app.legend.titles;
    const title = e.target.value.trim();
    app.setLegend({ titles: title && title !== field ? { ...rest, [field]: title } : rest });
  });
  $("legendList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const order = legendOrderAfter(b.dataset.field, b.dataset.act === "up" ? -1 : 1);
    if (!order) return;
    app.setLegend({ order });
    // Keep the focus on the moved row: on the same button, or on the other one when the row reached the end of the list.
    const btn = (act) => $("legendList").querySelector(`button[data-act="${act}"][data-field="${CSS.escape(b.dataset.field)}"]`);
    (btn(b.dataset.act).disabled ? btn(b.dataset.act === "up" ? "down" : "up") : btn(b.dataset.act))?.focus();
  });
  $("legendTextSize").addEventListener("change", (e) => app.setLegend({ textSize: Number(e.target.value) > 0 ? Number(e.target.value) : null }));
  $("legendSpacing").addEventListener("change", (e) => app.setLegend({ spacing: e.target.value !== "" && Number(e.target.value) >= 0 ? Number(e.target.value) : null }));
  function renderLegends() {
    const box = $("legendList");
    const list = uniqueLegends();
    box.hidden = !list.length;
    $("legendEmpty").hidden = !!list.length;
    const sig = JSON.stringify([getLang(), list.map((l) => [l.field, l.hidden, l.auto, l.kind, l.items?.length, legendSource(l)])]);
    if (box.dataset.sig !== sig) {
      box.dataset.sig = sig;
      box.replaceChildren(
        ...list.map((l, i) => {
          const row = document.createElement("div");
          row.className = "legend-row";
          row.classList.toggle("off", !!l.hidden);
          const top = document.createElement("div");
          top.className = "legend-row-top";
          const show = input("", "checkbox", { className: "switch", checked: !l.hidden });
          show.dataset.field = l.field;
          show.dataset.act = "show";
          show.setAttribute("aria-label", `${t("legend.show")}: ${l.field}`);
          const title = input("", "text");
          title.dataset.field = l.field;
          title.setAttribute("aria-label", `${t("legend.title")}: ${l.field}`);
          const mk = (act, label, disabled) => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = `icon-btn small ${act}`;
            b.dataset.act = act;
            b.dataset.field = l.field;
            b.disabled = disabled;
            b.title = t(label);
            b.setAttribute("aria-label", `${t(label)}: ${l.field}`);
            b.innerHTML = '<svg class="ic"><use href="#i-chevron"/></svg>';
            return b;
          };
          top.append(show, title, mk("up", "legend.moveUp", i === 0), mk("down", "legend.moveDown", i === list.length - 1));
          const sub = document.createElement("p");
          sub.className = "legend-sub";
          sub.textContent = [t(`legend.kind.${l.kind === "discrete" ? "discrete" : l.kind === "size" ? "size" : "continuous"}`), legendSource(l), l.auto ? t("legend.autoHidden", { n: l.items.length }) : null].filter(Boolean).join(" · ");
          row.append(top, sub);
          return row;
        })
      );
    }
    for (const inp of box.querySelectorAll('input[type="text"]')) {
      const lg = list.find((l) => l.field === inp.dataset.field);
      inp.placeholder = lg?.defaultTitle ?? inp.dataset.field;
      if (root.activeElement !== inp) inp.value = app.legend.titles[inp.dataset.field] ?? "";
    }
  }
  for (const key of ["cull", "lod"]) {
    $(key).addEventListener("change", (e) => {
      app.opts[key] = e.target.checked;
      app.requestRender();
    });
  }

  $("lang").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-lang]");
    if (b) setLang(b.dataset.lang);
  });
  const offLang = onLang(() => {
    renderAll();
    viewer?.rerender();
    renderPdfSummary();
    renderLayerList();
    syncForms();
    syncMapping();
    scheduleCode();
    app.updatePanel();
    figure?.rerender();
  });

  // Saving, renaming or removing a palette of the library changes the palette lists only; mappings keep their own copies.
  const offPalettes = paletteLib.onChange(() => {
    syncForms();
    syncMapping();
    app.updatePanel();
    mapUi?.sync();
    figure?.rerender();
  });

  for (const head of root.querySelectorAll(".group-head")) {
    head.addEventListener("click", () => {
      const open = head.getAttribute("aria-expanded") !== "true";
      head.setAttribute("aria-expanded", String(open));
      $(head.getAttribute("aria-controls")).hidden = !open;
    });
  }

  const narrow = window.matchMedia("(max-width: 960px)");
  function setPanel(open) {
    body.classList.toggle("panel-closed", !open);
    $("togglePanel").setAttribute("aria-expanded", String(open));
  }
  setPanel(!narrow.matches);
  $("togglePanel").addEventListener("click", () => setPanel(body.classList.contains("panel-closed")));

  function setDiag(open) {
    $("diag").hidden = !open;
    $("toggleDiag").setAttribute("aria-expanded", String(open));
  }
  $("toggleDiag").addEventListener("click", () => setDiag($("diag").hidden));
  $("diagClose").addEventListener("click", () => setDiag(false));
  $("errorClose").addEventListener("click", clearError);

  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  dropTarget.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    $("drop").hidden = false;
  });
  dropTarget.addEventListener("dragover", (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  dropTarget.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) $("drop").hidden = true;
  });
  dropTarget.addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $("drop").hidden = true;
    const f = e.dataTransfer.files[0];
    if (f) isProjectFile(f) ? openProject(f) : isScriptFile(f) ? openScript(f) : openFile(f);
  });

  // Floating panels share one drag behaviour: the title bar moves them within the stage and the visible window;
  // pointer capture keeps the drag away from the tree canvas underneath.
  function clampInto(el, left, top) {
    const host = el.offsetParent.getBoundingClientRect();
    const range = (lo, hi) => (hi < lo ? lo : hi);
    const minL = Math.max(0, -host.left);
    const minT = Math.max(0, -host.top);
    const maxL = range(minL, Math.min(host.width, window.innerWidth - host.left) - el.offsetWidth);
    const maxT = range(minT, Math.min(host.height, window.innerHeight - host.top) - el.offsetHeight);
    el.style.left = `${Math.round(Math.min(maxL, Math.max(minL, left)))}px`;
    el.style.top = `${Math.round(Math.min(maxT, Math.max(minT, top)))}px`;
  }
  function makeDraggable(el, onDrag) {
    const handle = el.querySelector(".panel-head");
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button, input, select, textarea, label, a")) return;
      const host = el.offsetParent.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      const dx = e.clientX - box.left;
      const dy = e.clientY - box.top;
      handle.setPointerCapture(e.pointerId);
      el.classList.add("dragging");
      const move = (ev) => {
        onDrag?.();
        clampInto(el, ev.clientX - dx - host.left, ev.clientY - dy - host.top);
      };
      const up = () => {
        el.classList.remove("dragging");
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
      e.preventDefault();
    });
  }
  makeDraggable($("props"), () => (placed.dragged = true));
  makeDraggable($("pdfDlg"));
  makeDraggable($("cladeDlg"));

  // Source file paths of the imported tables, set here because the browser cannot tell where a file is.
  function renderCodePaths() {
    const box = $("codePaths");
    if (box.contains(document.activeElement)) return;
    const tables = app.dataTables().filter((x) => !x.builtin);
    $("codeAdvanced").hidden = !tables.length;
    const sig = JSON.stringify(tables.map((x) => [x.id, x.fileName, x.path]));
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.replaceChildren(
      ...tables.map((x) => {
        const row = document.createElement("label");
        row.className = "field-row";
        const name = document.createElement("span");
        name.textContent = x.fileName;
        const input = document.createElement("input");
        input.type = "text";
        input.spellcheck = false;
        input.value = x.path ?? "";
        input.placeholder = t("dv.pathPlaceholder");
        input.setAttribute("aria-label", `${t("dv.path")}: ${x.fileName}`);
        input.addEventListener("change", () => {
          if (app.setDataPath(x.id, input.value)) return;
          input.value = x.path ?? "";
          input.title = t("dv.pathBad");
        });
        row.append(name, input);
        return row;
      })
    );
  }

  let codeQueued = false;
  // Edit mode: the code panel holds the user's code until it is applied or cancelled; the generated code is not refreshed.
  let codeEditing = false;
  function setCodeEditing(on, text = null) {
    codeEditing = on;
    const panel = $("codePanel");
    panel.dataset.editing = String(on);
    for (const id of ["codeEditor", "codeApply", "codeCancel", "codeEditState"]) $(id).hidden = !on;
    for (const id of ["codeBody", "codeEdit", "codeCopy", "codeDownload", "codeZip", "codeNotes"]) $(id).hidden = on;
    showCodeError(null);
    if (on) {
      // Hidden layers are not in the R code, so applying it removes them.
      $("codeEditState").dataset.i18n = app.layers.some((l) => !l.visible) ? "code.editingHidden" : "code.editing";
      $("codeEditState").textContent = t($("codeEditState").dataset.i18n);
      panel.dataset.open = "true";
      $("codeToggle").setAttribute("aria-expanded", "true");
      $("codeEditor").value = text ?? (app.tree ? generateR(getConfig(app)).code : "");
      $("codeEditor").focus();
    } else {
      $("codeEditor").value = "";
      scheduleCode();
    }
  }
  function showCodeError(e) {
    const box = $("codeError");
    if (!e) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    let message = e instanceof RScriptError ? t(`script.err.${e.code}`, e.detail) : e instanceof ProjectError ? projectErrorText(e) : e?.message || String(e);
    if (e instanceof RScriptError && e.pos) {
      message = t("script.at", { line: e.pos.line, col: e.pos.col, message });
      const ed = $("codeEditor");
      ed.focus();
      ed.setSelectionRange(e.pos.offset, Math.min(ed.value.length, e.pos.offset + 1));
    }
    box.textContent = message;
    box.hidden = false;
  }
  // The workspace a script is read against: a tree panel's engine (`a`, its tree and tables), or with `a` null the
  // figure's datasets only.
  function scriptContext(a = app) {
    const files = a?.editedFiles?.() ?? hub.editedFiles();
    const tables = a ? [...a.extraData.values()] : [...hub.datasets.values()];
    return {
      tree: a?.tree ?? null,
      source: a?.source ?? {},
      metaColumns: [...(a?.meta?.columns.keys() ?? [])],
      metaKind: (name) => a?.meta?.columns.get(name)?.kind ?? null,
      datasets: tables.map((ds) => ({ id: ds.id, name: ds.name, file: ds.file, path: ds.path, builtin: ds.builtin, expr: ds.expr, table: ds.table, editedFile: files.get(ds.id) ?? null })),
      exampleFiles: new Proxy(EXAMPLE_FILES, { get: (o, k) => (k === EXAMPLE_TREE_FILE ? exampleTree() : k === PHYLOGEO.tree.file ? PHYLOGEO.tree.text : o[k]) }),
      exampleTable: (file) => {
        const e = EXAMPLES.find((x) => x.file === file);
        return e ? exampleText(e.key) : ([...Object.values(MAP_EXAMPLES), PHYLOGEO.links].find((x) => x.file === file)?.text ?? null);
      },
    };
  }
  // A figure script replaces the figure: the new tables become datasets, then each panel is built from its code (a
  // tree panel as a single tree script), then the links. A failure puts the saved figure back.
  async function applyFigureCode(text) {
    let result;
    try {
      result = readFigureScript(text, scriptContext(null), (i) => scriptContext(figure.panels[i]?.type === "tree" ? figure.panels[i].app : null));
    } catch (e) {
      showCodeError(e);
      return { ok: false, error: e };
    }
    if (hasPlot()) {
      const choice = await confirmReplace();
      if (choice === "cancel") return { ok: false, cancelled: true };
      if (choice === "save" && !(await exportProject())) return { ok: false, cancelled: true };
    }
    const before = hasPlot() ? (isFigure() ? captureFigure(figure.panels, figure.spec(), captureUi(), hub.state(), geoState()) : captureProject(app, captureUi())) : null;
    $("sBusy").hidden = false;
    try {
      while (figure.count > 1) figure.removePanel();
      figure.setLink(null);
      const ids = new Map(result.tables.map((x) => [x.id, hub.add(x.fields)]));
      const idOf = (id) => ids.get(id) ?? id;
      const geoIds = new Map((result.geoSources ?? []).map((g) => [g.key, geoHub.adopt(g)]));
      syncData();
      const panel = async (a, r) => {
        await applyScript(a, r, { capture: () => captureProject(a, captureUi()), restore: (p) => restoreProject(a, p) });
        syncData();
      };
      await panel(app, result.panels[0].result);
      figure.setFigure(result.figure);
      for (const p of result.panels.slice(1)) {
        const next = figure.addPanel(p.type, { focus: false });
        if (p.type === "map") next.restore({ ...p.map, layers: p.map.layers.map((l) => (l.geo ? { ...l, geo: { source: geoIds.get(l.geo.source) } } : { ...l, source: { ...l.source, dataset: idOf(l.source.dataset) } })) });
        else await panel(next, p.result);
      }
      syncData();
      figure.setLink(result.links[0] ? { ...result.links[0], dataset: idOf(result.links[0].dataset) } : null);
      mapUi.sync();
      viewer?.refresh();
      setCodeEditing(false);
      return { ok: true };
    } catch (e) {
      if (before) await restoreDoc(validateProject(before)).catch(() => {});
      showCodeError(e);
      return { ok: false, error: e };
    } finally {
      $("sBusy").hidden = true;
    }
  }
  // Reads the code, then replaces the figure; a failure leaves the workspace as it was and keeps the code for editing.
  async function applyCode(text = $("codeEditor").value) {
    showCodeError(null);
    if (/\btaijifigure\s*\(/.test(text)) return applyFigureCode(text);
    let result;
    try {
      result = readScript(text, scriptContext());
    } catch (e) {
      showCodeError(e);
      return { ok: false, error: e };
    }
    if (app.tree && result.tree) {
      const choice = await confirmReplace();
      if (choice === "cancel") return { ok: false, cancelled: true };
      if (choice === "save" && !(await exportProject())) return { ok: false, cancelled: true };
    }
    $("sBusy").hidden = false;
    try {
      await applyScript(app, result, { capture: () => captureProject(app, captureUi()), restore: (p) => restoreProject(app, p) });
      setCodeEditing(false);
      return { ok: true };
    } catch (e) {
      showCodeError(e);
      return { ok: false, error: e };
    } finally {
      $("sBusy").hidden = true;
    }
  }
  async function openScript(file) {
    let text;
    try {
      text = await file.text();
    } catch (e) {
      showError("error.read", { message: e?.message || String(e) });
      return;
    }
    setCodeEditing(true, text);
  }
  $("codeEdit").addEventListener("click", () => setCodeEditing(true));
  $("codeCancel").addEventListener("click", () => setCodeEditing(false));
  $("codeApply").addEventListener("click", () => applyCode());
  $("codeEditor").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      applyCode();
    }
  });
  $("importScript").addEventListener("click", () => $("scriptFile").click());
  $("scriptFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) await openScript(f);
  });
  // The panels with a tree and the links between them, as generateFigureR() takes them.
  function figureConfig(portable = false) {
    const spec = figure.spec();
    const panels = figure.panels.filter((p) => (p.type === "map" ? p.app.layers.some((l) => l.source || GEO_TYPES.includes(l.type)) : p.app.tree));
    const ids = new Set(panels.map((p) => p.id));
    const dataset = (id) => {
      const d = hub.get(id);
      return d ? { id, name: d.name, file: d.file, example: d.example, format: d.format, builtin: d.builtin, path: d.path, expr: d.expr, sheet: d.sheet, edited: d.edited, editedFile: d.edited ? hub.editedFiles().get(id) : undefined, table: d.table } : null;
    };
    // Map layers with the dataset each reads and the symbol as drawn (a shared palette written out).
    const mapConfig = (m) => {
      const st = m.state();
      const geoInfo = (l) => {
        const g = geoHub.get(l.geo.source);
        return g ? { id: g.id, kind: g.kind, name: g.name, files: g.files, path: g.path, assumedCrs: g.assumedCrs, encoding: g.encoding, summary: g.summary ? { geometry: g.summary.geometry } : null } : { id: l.geo.source ?? l.id, kind: l.type, name: l.name ?? l.id, files: [], path: null };
      };
      // R draws every legend it is not told to hide: the ones hidden for their many categories are written out too.
      const legendOf = (l) => ({ ...l.legend, hidden: [...new Set([...l.legend.hidden, ...m.layerLegends(l.id).filter((lg) => lg.hidden).map((lg) => lg.field)])] });
      return { ...st, layers: st.layers.filter((l) => l.source || GEO_TYPES.includes(l.type)).map((l) => (GEO_TYPES.includes(l.type) ? { ...l, src: geoInfo(l), legend: legendOf(l) } : { ...l, symbol: m.effectiveSymbol(l.id), source: { ...l.source, data: dataset(l.source.dataset) }, legend: legendOf(l) })) };
    };
    const treeConfig = (a) => {
      const hubOf = Object.fromEntries([...a.extraData.values()].filter((ds) => ds.hub != null).map((ds) => [ds.id, ds.hub]));
      return { config: getConfig(a, { portable }), hubOf, datasets: [...new Set(Object.values(hubOf))].map(dataset).filter(Boolean) };
    };
    return { figure: spec.figure, panels: panels.map((p) => ({ id: p.id, type: p.type, ...(p.type === "map" ? { config: mapConfig(p.app) } : treeConfig(p.app)) })), links: spec.links.filter((l) => ids.has(l.from) && ids.has(l.to) && hub.has(l.dataset)).map((l) => ({ ...l, data: dataset(l.dataset) })) };
  }
  // A figure document (rather than a single tree) when there are two panels or the canvas is on.
  const isFigure = () => figure?.count > 1 || !!figure?.canvas.enabled;
  const codeOf = () => (isFigure() ? generateFigureR(figureConfig()) : generateR(getConfig(app)));
  const hasPlot = () => (isFigure() ? figure.panels.some((p) => (p.type === "map" ? p.app.layers.some((l) => l.source || GEO_TYPES.includes(l.type)) : p.app.tree)) : !!app.tree);
  function refreshCode() {
    codeQueued = false;
    if (codeEditing || $("codePanel").dataset.open !== "true" || !hasPlot()) return;
    const { code, notes } = codeOf();
    renderCode($("codeText"), code);
    renderCodePaths();
    $("codeNotes").textContent = notes.map((n) => t(`code.note.${n}`)).join(" · ");
  }
  function scheduleCode() {
    syncControls();
    if (codeQueued) return;
    codeQueued = true;
    requestAnimationFrame(refreshCode);
  }
  // Settings panel width: dragged at its right edge (or arrow keys), kept within limits and remembered.
  const PANEL_W_KEY = "taijitree.panelWidth";
  const PANEL_W = [220, 640];
  let panelW = null;
  const setPanelWidth = (w) => {
    const max = Math.min(PANEL_W[1], Math.max(PANEL_W[0], (body.clientWidth || window.innerWidth) - 320));
    panelW = Math.round(Math.min(max, Math.max(PANEL_W[0], w)));
    body.style.setProperty("--panel-w", `${panelW}px`);
  };
  try {
    const w = Number(localStorage.getItem(PANEL_W_KEY));
    if (w > 0) {
      // The remembered width applies at once, without the panel's width transition.
      body.classList.add("panel-resizing");
      setPanelWidth(w);
      requestAnimationFrame(() => requestAnimationFrame(() => body.classList.remove("panel-resizing")));
    }
  } catch {}
  const savePanelWidth = () => {
    try {
      if (panelW != null) localStorage.setItem(PANEL_W_KEY, String(panelW));
    } catch {}
  };
  $("panelResize").addEventListener("pointerdown", (e) => {
    const startX = e.clientX;
    const startW = $("settings").getBoundingClientRect().width;
    body.classList.add("panel-resizing");
    const move = (ev) => setPanelWidth(startW + ev.clientX - startX);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      body.classList.remove("panel-resizing");
      savePanelWidth();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  });
  $("panelResize").addEventListener("keydown", (e) => {
    const step = e.key === "ArrowLeft" ? -16 : e.key === "ArrowRight" ? 16 : 0;
    if (!step) return;
    setPanelWidth((panelW ?? $("settings").getBoundingClientRect().width) + step);
    savePanelWidth();
    e.preventDefault();
  });
  const CODE_H_KEY = "taijitree.codeHeight";
  try {
    const h = Number(localStorage.getItem(CODE_H_KEY));
    if (h >= 80) $("codePanel").style.setProperty("--code-h", `${h}px`);
  } catch {}
  $("codeToggle").addEventListener("click", () => {
    const panel = $("codePanel");
    const open = panel.dataset.open !== "true";
    panel.dataset.open = String(open);
    $("codeToggle").setAttribute("aria-expanded", String(open));
    scheduleCode();
  });
  $("codeResize").addEventListener("pointerdown", (e) => {
    const panel = $("codePanel");
    const startY = e.clientY;
    const startH = panel.getBoundingClientRect().height;
    const maxH = () => Math.max(120, (body.clientHeight || window.innerHeight) * 0.6);
    const move = (ev) => {
      const h = Math.min(maxH(), Math.max(80, startH + startY - ev.clientY));
      panel.style.setProperty("--code-h", `${Math.round(h)}px`);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      try {
        localStorage.setItem(CODE_H_KEY, String(Math.round(panel.getBoundingClientRect().height)));
      } catch {}
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  });
  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const baseName = () => (app.source.name || "taijitree").replace(/\.[^.]+$/, "") || "taijitree";

  const TREE_FILE_TYPE = { newick: "text/plain", nexus: "text/plain", phyloxml: "application/xml" };
  const TREE_FILE_EXT = { newick: "nwk", nexus: "nex", phyloxml: "xml" };
  function renderTreeFileNote() {
    const format = $("exportTreeFormat").value;
    const dropped = app.tree ? app.treeFileDropped(format, $("exportTreeScope").value) : [];
    $("exportTreeNote").textContent = dropped.length ? t("export.treeNoteDropped", { count: dropped.length }) : t(`export.treeNote.${format}`);
  }
  $("exportTreeFormat").addEventListener("change", renderTreeFileNote);
  $("exportTreeScope").addEventListener("change", renderTreeFileNote);
  $("exportTreeRun").addEventListener("click", () => {
    if (!app.tree) return;
    clearError();
    const format = $("exportTreeFormat").value;
    const scope = $("exportTreeScope").value;
    try {
      const dropped = app.treeFileDropped(format, scope);
      const suffix = scope === "original" ? "" : ".edited";
      download(new Blob([app.treeFileText(format, scope)], { type: `${TREE_FILE_TYPE[format]};charset=utf-8` }), `${baseName()}${suffix}.${TREE_FILE_EXT[format]}`);
      if (dropped.length) showError("export.treeDropped", { format: $("exportTreeFormat").selectedOptions[0].textContent, items: dropped.join(", ") });
    } catch (e) {
      showError("export.failed", { message: e?.message || String(e) });
    }
  });

  function downloadScript() {
    const output = `${baseName()}.pdf`;
    const { code, notes } = generateScript(isFigure() ? figureConfig() : getConfig(app), output);
    const differences = notes.filter(n => !["dataPath", "editedFiles"].includes(n));
    if (differences.length && !window.confirm(differences.map(n => t(`code.note.${n}`)).join("\n") + "\n" + t("dv.proceed"))) return;
    download(new Blob([code], { type: "text/plain" }), `${baseName()}.R`);
  }
  async function exportVector(kind, full = null) {
    if (!hasPlot()) return;
    clearError();
    $("sBusy").hidden = false;
    try {
      if (isFigure()) await figure.ready();
      const ir = isFigure() ? figure.vector(await loadFont(), full) : collectVector(app, await loadFont());
      let missing = [];
      if (kind === "svg") download(new Blob([toSVG(ir)], { type: "image/svg+xml" }), `${baseName()}${full ? "-full" : ""}.svg`);
      else {
        const pdf = await toPDF(ir, { title: baseName() });
        missing = pdf.missing;
        download(new Blob([pdf.bytes], { type: "application/pdf" }), `${baseName()}${full ? "-full" : ""}.pdf`);
      }
      if (ir.warnings.length) showError("export.unsupported", { items: ir.warnings.join(", ") });
      else if (missing.length) showError("export.pdfChars", { chars: missing.join(" ") });
      else showExportNotes();
    } catch (e) {
      showGeoError(e);
    } finally {
      $("sBusy").hidden = true;
    }
  }
  $("codeDownload").addEventListener("click", downloadScript);
  $("exportSvg").addEventListener("click", () => exportVector("svg"));
  $("exportPdf").addEventListener("click", () => exportVector("pdf"));
  async function pickFile(name, description, mime, ext) {
    if (typeof window.showSaveFilePicker !== "function") return null;
    try {
      return await window.showSaveFilePicker({ suggestedName: name, types: [{ description, accept: { [mime]: [ext] } }] });
    } catch (e) {
      if (e?.name === "AbortError") throw e;
      return null;
    }
  }
  const pickSvgFile = (name) => pickFile(name, "SVG", "image/svg+xml", ".svg");
  const figureFull = () => ({ labels: $("exportLabels").value, shape: $("exportShape").value });
  $("exportSvgFullRun").addEventListener("click", async () => {
    if (isFigure()) return exportVector("svg", figureFull());
    if (!app.tree) return;
    clearError();
    const name = `${baseName()}-full.svg`;
    let handle = null;
    try {
      if (app.lay.rows >= STREAM_TIPS) handle = await pickSvgFile(name);
    } catch {
      return;
    }
    $("sBusy").hidden = false;
    let writable = null;
    try {
      writable = handle ? await handle.createWritable() : null;
      const ir = collectFullTree(app, await loadFont(), $("exportLabels").value, $("exportShape").value);
      const { labels, warnings } = ir;
      const huge = $("exportLabels").value === "all" && Math.max(ir.width, ir.height) > FULL_MAX_PX ? { w: fmt.format(Math.round(ir.width)), h: fmt.format(Math.round(ir.height)) } : null;
      if (writable) await writeSvgFile(ir, writable, { consume: true });
      else download(svgBlob(ir, { consume: true }), name);
      const { shown, drawn, step } = labels;
      if (warnings.length) showError("export.unsupported", { items: warnings.join(", ") });
      else if (huge) showError("export.hugeCanvas", huge);
      else if (drawn < shown) showError(drawn ? "export.labelsThinned" : "export.labelsNone", { step, drawn: fmt.format(drawn), shown: fmt.format(shown) });
    } catch (e) {
      await writable?.abort().catch(() => {});
      showError("export.failed", { message: e?.message || String(e) });
    } finally {
      $("sBusy").hidden = true;
    }
  });
  const pdfOptions = { mode: "single", size: "A4", orientation: "auto" };
  const fmtSize = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(bytes >= 1e8 ? 0 : 1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
  const fmtPt = (pt) => (pt >= 10 ? pt.toFixed(0) : pt.toFixed(1));
  let pdfPlan = null;
  let pdfEstimate = null;
  function renderPdfSummary() {
    if ($("pdfDlg").hidden || !app.tree) return;
    const policy = $("exportLabels").value;
    const { plan, labels, bytes } = estimateFullPdf(app, policy, pdfOptions, $("exportShape").value);
    pdfPlan = plan;
    const list = $("pdfSummary");
    list.replaceChildren();
    const row = (key, text) => {
      const dt = document.createElement("dt");
      dt.textContent = t(key);
      const dd = document.createElement("dd");
      dd.textContent = text;
      list.append(dt, dd);
    };
    row("pdf.pages", plan.pages === 1 ? t("pdf.pagesOne") : t("pdf.pagesGrid", { pages: fmt.format(plan.pages), cols: plan.cols, rows: plan.rows }));
    row("pdf.estimate", `≈ ${fmtSize(bytes)}`);
    const { shown, drawn, step } = labels;
    const thinned = drawn < shown;
    row("pdf.labels", !shown ? t("pdf.labelsOff") : policy === "all" ? t("pdf.labelsAll", { shown: fmt.format(shown) }) : thinned ? t("pdf.labelsAuto", { step, drawn: fmt.format(drawn), shown: fmt.format(shown) }) : t("pdf.labelsAutoAll", { shown: fmt.format(shown) }));
    if (drawn) row("pdf.fontSize", t("pdf.fontPt", { pt: fmtPt(plan.fontPt) }));
    const note = $("pdfNote");
    const tooMany = plan.pages > MAX_PAGES;
    const msg = tooMany
      ? t("pdf.tooMany", { pages: fmt.format(plan.pages), max: fmt.format(MAX_PAGES) })
      : policy === "all" && Math.max(plan.width, plan.height) > FULL_MAX_PX
          ? t("pdf.huge", { w: fmt.format(Math.round(plan.width)), h: fmt.format(Math.round(plan.height)), pages: fmt.format(plan.pages), size: fmtSize(bytes) })
          : plan.pages > WARN_PAGES || bytes > WARN_BYTES
          ? t("pdf.large", { pages: fmt.format(plan.pages), size: fmtSize(bytes) })
          : "";
    note.hidden = !msg;
    note.textContent = msg;
    note.classList.toggle("warn", tooMany);
    $("pdfRun").disabled = tooMany;
    pdfEstimate = { bytes, rows: app.lay.rows };
  }
  function setPdfDialog(open) {
    const wasHidden = $("pdfDlg").hidden;
    $("pdfDlg").hidden = !open;
    if (open) {
      for (const b of $("pdfMode").querySelectorAll("button")) {
        const on = b.dataset.value === pdfOptions.mode;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      }
      $("pdfSize").value = pdfOptions.size;
      $("pdfOrient").value = pdfOptions.orientation;
      renderPdfSummary();
      if (wasHidden) {
        const dlg = $("pdfDlg");
        clampInto(dlg, (dlg.offsetParent.clientWidth - dlg.offsetWidth) / 2, (dlg.offsetParent.clientHeight - dlg.offsetHeight) / 2);
      }
      $("pdfRun").focus();
    }
  }
  $("exportPdfFullRun").addEventListener("click", () => (isFigure() ? exportVector("pdf", figureFull()) : app.tree && setPdfDialog(true)));
  $("pdfDlgClose").addEventListener("click", () => setPdfDialog(false));
  const closeDialogOnEscape = (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !$("pdfDlg").hidden) setPdfDialog(false);
  };
  window.addEventListener("keydown", closeDialogOnEscape);
  $("pdfMode").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    pdfOptions.mode = b.dataset.value;
    setPdfDialog(true);
  });
  $("pdfSize").addEventListener("change", () => ((pdfOptions.size = $("pdfSize").value), renderPdfSummary()));
  $("pdfOrient").addEventListener("change", () => ((pdfOptions.orientation = $("pdfOrient").value), renderPdfSummary()));
  $("exportLabels").addEventListener("change", renderPdfSummary);
  $("exportShape").addEventListener("change", renderPdfSummary);
  $("pdfRun").addEventListener("click", async () => {
    if (!app.tree || !pdfPlan) return;
    clearError();
    const options = { ...pdfOptions };
    const name = `${baseName()}-full.pdf`;
    let handle = null;
    try {
      if (pdfEstimate.rows >= STREAM_TIPS || pdfEstimate.bytes >= STREAM_BYTES) handle = await pickFile(name, "PDF", "application/pdf", ".pdf");
    } catch {
      return;
    }
    setPdfDialog(false);
    $("sBusy").hidden = false;
    await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
    let writable = null;
    try {
      writable = handle ? await handle.createWritable() : null;
      const ir = collectFullTree(app, await loadFont(), $("exportLabels").value, $("exportShape").value);
      const plan = planPdf(ir, options, ir.labelSize);
      if (plan.pages > MAX_PAGES) {
        await writable?.abort().catch(() => {});
        writable = null;
        showError("export.pdfTooMany", { pages: fmt.format(plan.pages), max: fmt.format(MAX_PAGES) });
        return;
      }
      const opts = { plan, title: baseName(), consume: plan.mode === "single" };
      let result;
      if (writable) result = await writeFullPdfFile(ir, writable, opts);
      else {
        const { blob, ...rest } = await fullPdfBlob(ir, opts);
        download(blob, name);
        result = rest;
      }
      const { shown, drawn, step } = ir.labels;
      if (ir.warnings.length) showError("export.unsupported", { items: ir.warnings.join(", ") });
      else if (result.missing.length) showError("export.pdfChars", { chars: result.missing.join(" ") });
      else if (drawn < shown) showError(drawn ? "export.labelsThinned" : "export.labelsNone", { step, drawn: fmt.format(drawn), shown: fmt.format(shown) });
    } catch (e) {
      await writable?.abort().catch(() => {});
      showError("export.failed", { message: e?.message || String(e) });
    } finally {
      $("sBusy").hidden = true;
    }
  });
  // On the canvas the PNG has the page's physical size at the chosen DPI; elsewhere twice the screen.
  const exportDpi = () => {
    const v = $("exportDpi").value === "custom" ? Number($("exportDpiCustom").value) : Number($("exportDpi").value);
    return Number.isFinite(v) && v >= 10 ? Math.min(2400, v) : 300;
  };
  function syncExportMenu() {
    const c = figure.canvas;
    $("exportCanvasNote").hidden = !c.enabled;
    $("exportDpiRow").hidden = !c.enabled;
    $("exportDpiCustom").hidden = $("exportDpi").value !== "custom";
    if (!c.enabled) return;
    const dpi = exportDpi();
    $("exportCanvasNote").textContent = t("export.canvasNote", { size: `${Math.round(c.width * 10) / 10} × ${Math.round(c.height * 10) / 10} mm`, px: `${mmToDots(c.width, dpi)} × ${mmToDots(c.height, dpi)}`, dpi });
  }
  $("exportMenu").addEventListener("click", syncExportMenu);
  $("exportDpi").addEventListener("change", syncExportMenu);
  $("exportDpiCustom").addEventListener("input", syncExportMenu);
  $("exportPng").addEventListener("click", async () => {
    if (!hasPlot()) return;
    clearError();
    const pngScale = figure.canvas.enabled ? exportDpi() / 96 : 2 * (window.devicePixelRatio || 1);
    if (isFigure()) {
      try {
        await figure.ready(pngScale);
      } catch (e) {
        return showGeoError(e);
      }
    }
    let canvas;
    try {
      if (figure.canvas.enabled) {
        const dpi = exportDpi();
        canvas = figure.png(dpi / 96);
        canvas.dpi = dpi;
      } else canvas = isFigure() ? figure.png(pngScale) : app.snapshot(2);
    } catch (e) {
      if (e?.code === "exportNotReady") return showGeoError(e);
      if (e?.code !== "exportTooLarge") throw e;
      return showError("export.tooLarge", { w: e.w, h: e.h });
    }
    canvas.toBlob(async (blob) => {
      const bytes = canvas.dpi ? setPngDpi(new Uint8Array(await blob.arrayBuffer()), canvas.dpi) : null;
      download(bytes ? new Blob([bytes], { type: "image/png" }) : blob, `${baseName()}.png`);
      if (isFigure()) showExportNotes();
    }, "image/png");
  });

  function bindMenu(buttonId, listId, wrapId, onClose) {
    const button = $(buttonId);
    const menu = $(listId);
    const menuItems = () => [...menu.querySelectorAll('[role="menuitem"]')];
    function setMenu(open, focusFirst = false) {
      menu.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
      if (!open) onClose?.();
      if (open && focusFirst) menuItems()[0].focus();
    }
    button.addEventListener("click", (e) => setMenu(menu.hidden, e.detail === 0));
    button.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMenu(true, true);
      }
    });
    menu.addEventListener("click", (e) => {
      const item = e.target.closest('[role="menuitem"]');
      if (item && !item.dataset.submenu) setMenu(false);
    });
    menu.addEventListener("keydown", (e) => {
      const items = menuItems();
      const i = items.indexOf(root.activeElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
      } else if (e.key === "Escape") {
        setMenu(false);
        button.focus();
      } else if (e.key === "Tab") setMenu(false);
    });
    window.addEventListener("pointerdown", (e) => {
      if (!menu.hidden && !e.composedPath().includes($(wrapId)) && !e.target.closest?.(".select-menu")) setMenu(false);
    });
    return setMenu;
  }

  // Export types with options open a flyout beside the list; the list stays for switching type.
  function bindExportSubmenus(closeMenu) {
    const wrap = $("exportWrap");
    const list = $("exportList");
    const entries = [...list.querySelectorAll("[data-submenu]")];
    let open = null;
    const sub = (entry) => $(entry.dataset.submenu);
    function place(entry) {
      const panel = sub(entry);
      const w = wrap.getBoundingClientRect();
      const l = list.getBoundingClientRect();
      const e = entry.getBoundingClientRect();
      const r = panel.getBoundingClientRect();
      const gap = 6, edge = 8;
      let left = l.right + gap;
      let top = e.top - 4;
      let side = "right";
      if (left + r.width > innerWidth - edge) {
        left = l.left - gap - r.width;
        side = "left";
      }
      if (left < edge) {
        side = "below";
        left = l.left;
        top = l.bottom + gap;
        if (top + r.height > innerHeight - edge && l.top - gap - r.height >= edge) {
          top = l.top - gap - r.height;
          side = "above";
        }
      }
      left = Math.max(edge, Math.min(left, innerWidth - edge - r.width));
      top = Math.max(edge, Math.min(top, innerHeight - edge - r.height));
      panel.dataset.side = side;
      panel.style.left = `${left - w.left}px`;
      panel.style.top = `${top - w.top}px`;
    }
    function close(focusEntry = false) {
      if (!open) return;
      const entry = open;
      open = null;
      for (const en of entries) {
        en.setAttribute("aria-expanded", "false");
        sub(en).hidden = true;
      }
      if (focusEntry) entry.focus();
    }
    function show(entry, focusFirst) {
      close();
      open = entry;
      const panel = sub(entry);
      if (entry.dataset.full) {
        for (const el of panel.querySelectorAll("[data-full]")) el.hidden = el.dataset.full !== entry.dataset.full;
        $("exportPdfFullRun").firstElementChild.dataset.i18n = isFigure() ? "export.run" : "export.next";
        applyI18n($("exportPdfFullRun"));
      }
      if (panel.id === "exportTreeSub") renderTreeFileNote();
      if (panel.id === "exportCladesSub") cladeUi.renderExportPanel();
      entry.setAttribute("aria-expanded", "true");
      panel.hidden = false;
      place(entry);
      if (focusFirst) panel.querySelector("select, button")?.focus();
    }
    list.addEventListener("click", (ev) => {
      const entry = ev.target.closest("[data-submenu]");
      if (!entry) return;
      if (open === entry) close();
      else show(entry, ev.detail === 0);
    });
    list.addEventListener("keydown", (ev) => {
      const entry = ev.target.closest?.("[data-submenu]");
      if (entry && ev.key === "ArrowRight") {
        ev.preventDefault();
        show(entry, true);
      }
    });
    list.addEventListener("pointerover", (ev) => {
      const plain = ev.target.closest('[role="menuitem"]:not([data-submenu])');
      if (plain && open && ev.pointerType === "mouse") close();
    });
    for (const entry of entries) {
      const panel = sub(entry);
      panel.addEventListener("keydown", (ev) => {
        if (ev.key === "ArrowLeft" && ev.target.tagName !== "SELECT") {
          close(true);
        }
      });
      panel.addEventListener("click", (ev) => {
        if (ev.target.closest(".submenu-run")) closeMenu(false);
      });
    }
    wrap.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape" || !open || ev.defaultPrevented || ev.target.closest?.(".select-menu")) return;
      ev.stopPropagation();
      close(true);
    }, true);
    wrap.addEventListener("focusout", (ev) => {
      const to = ev.relatedTarget;
      if (open && to && !wrap.contains(to) && !to.closest?.(".select-menu")) closeMenu(false);
    });
    window.addEventListener("resize", () => open && place(open));
    return close;
  }
  let closeExportSubmenus = () => {};
  const setExportMenu = bindMenu("exportMenu", "exportList", "exportWrap", () => closeExportSubmenus());
  closeExportSubmenus = bindExportSubmenus(setExportMenu);
  bindMenu("importMenu", "importList", "importWrap");

  const searchList = $("searchList");
  const searchHits = () => app.search.hits;

  function setSearchList(open) {
    searchList.hidden = !open;
    searchInput.setAttribute("aria-expanded", String(open));
    if (!open) {
      searchActive = -1;
      searchInput.removeAttribute("aria-activedescendant");
    }
  }

  function highlightedLabel(text, q) {
    const frag = document.createDocumentFragment();
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0 || text.toLowerCase().length !== text.length) {
      frag.append(text);
      return frag;
    }
    const mark = document.createElement("mark");
    mark.textContent = text.slice(i, i + q.length);
    frag.append(text.slice(0, i), mark, text.slice(i + q.length));
    return frag;
  }

  function renderSearch() {
    const { hits, cur, query } = app.search;
    const q = query.trim();
    const n = hits.length;
    $("searchClear").hidden = !searchInput.value;
    $("searchPrev").disabled = $("searchNext").disabled = n === 0;
    const none = t(app.searchScope === "shown" ? "search.noneShown" : "search.none");
    $("searchCount").textContent = $("searchCount").title = !q ? "" : !n ? none : cur >= 0 ? t("search.position", { i: fmt.format(cur + 1), n: fmt.format(n) }) : t("search.total", { n: fmt.format(n) });
    searchList.replaceChildren();
    if (!q || !app.tree) return;
    const shown = Math.min(n, SEARCH_LIST_MAX);
    for (let i = 0; i < shown; i++) {
      const item = document.createElement("button");
      item.type = "button";
      item.id = `searchOpt${i}`;
      item.setAttribute("role", "option");
      item.tabIndex = -1;
      item.dataset.index = String(i);
      item.classList.toggle("active", i === searchActive);
      const name = document.createElement("span");
      name.append(highlightedLabel(app.search.texts?.[i] ?? labelOf(app.tree, hits[i]), q));
      const id = document.createElement("span");
      id.className = "stat-k mono";
      id.textContent = `#${idOf(app.tree, hits[i])}`;
      // Shown text: which layer draws it.
      if (app.search.kinds) {
        const kind = document.createElement("span");
        kind.className = "search-kind";
        kind.textContent = t(`layer.type.${app.search.kinds[i]}`);
        item.append(name, kind, id);
      } else item.append(name, id);
      searchList.append(item);
    }
    const note = document.createElement("div");
    note.className = "search-note";
    note.textContent = !n ? none : n > shown ? t("search.truncated", { shown: fmt.format(shown), n: fmt.format(n) }) : "";
    if (note.textContent) searchList.append(note);
  }

  function markActive(i) {
    searchActive = i;
    for (const el of searchList.querySelectorAll('[role="option"]')) el.classList.toggle("active", Number(el.dataset.index) === i);
    const el = $(`searchOpt${i}`);
    if (el) {
      searchInput.setAttribute("aria-activedescendant", el.id);
      el.scrollIntoView({ block: "nearest" });
    }
  }

  function runSearch() {
    searchTimer = 0;
    searchActive = -1;
    if (!app.tree || !searchInput.value.trim()) app.clearSearch();
    else app.find(searchInput.value);
    renderSearch();
    setSearchList(!!searchInput.value.trim());
  }

  function flushSearch() {
    if (!searchTimer) return;
    clearTimeout(searchTimer);
    runSearch();
  }

  function goTo(i) {
    const n = searchHits().length;
    if (!n) return;
    app.locate(((i % n) + n) % n);
    setSearchList(false);
    renderSearch();
  }

  function clearSearch() {
    clearTimeout(searchTimer);
    searchTimer = 0;
    searchInput.value = "";
    app.clearSearch();
    searchActive = -1;
    setSearchList(false);
    renderSearch();
  }

  searchInput.addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    $("searchClear").hidden = !searchInput.value;
    if (e.isComposing) return;
    searchTimer = setTimeout(runSearch, SEARCH_DEBOUNCE_MS);
  });
  searchInput.addEventListener("compositionend", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, SEARCH_DEBOUNCE_MS);
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      flushSearch();
      const { hits, cur, query } = app.search;
      if (!hits.length) return;
      if (!searchList.hidden && searchActive >= 0) goTo(searchActive);
      else if (cur >= 0 && query === searchInput.value) goTo(cur + (e.shiftKey ? -1 : 1));
      else goTo(0);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      flushSearch();
      const shown = Math.min(searchHits().length, SEARCH_LIST_MAX);
      if (!shown) return;
      if (searchList.hidden) setSearchList(true);
      markActive(e.key === "ArrowDown" ? Math.min(shown - 1, searchActive + 1) : Math.max(0, searchActive - 1));
    } else if (e.key === "Escape") {
      e.preventDefault();
      clearSearch();
      searchInput.blur();
    }
  });
  // Another scope searches the same query again; the placeholder says what is searched.
  const syncScopePlaceholder = () => searchInput.setAttribute("data-i18n-placeholder", app.searchScope === "shown" ? "search.placeholderShown" : "search.placeholder");
  $("searchScope").addEventListener("change", (e) => {
    app.setSearchScope(e.target.value);
    syncScopePlaceholder();
    applyI18n(searchInput.parentElement);
    if (searchInput.value.trim()) runSearch();
    else renderSearch();
  });
  searchList.addEventListener("click", (e) => {
    const item = e.target.closest('[role="option"]');
    if (item) goTo(Number(item.dataset.index));
  });
  searchList.addEventListener("pointerdown", (e) => e.preventDefault());
  $("searchNext").addEventListener("click", () => goTo(app.search.cur + 1));
  $("searchPrev").addEventListener("click", () => goTo(app.search.cur < 0 ? 0 : app.search.cur - 1));
  $("searchClear").addEventListener("click", () => {
    clearSearch();
    searchInput.focus();
  });
  const closeSearchList = (e) => {
    if (!searchList.hidden && !e.composedPath().includes($("searchWrap"))) setSearchList(false);
  };
  window.addEventListener("pointerdown", closeSearchList);

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement("textarea");
      area.value = text;
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    }
  }
  $("codeCopy").addEventListener("click", async () => {
    await copyText($("codeText").textContent);
    $("codeCopyText").textContent = t("code.copied");
    clearTimeout(codeCopyTimer);
    codeCopyTimer = setTimeout(() => ($("codeCopyText").textContent = t("code.copy")), 1500);
  });
  $("propsDetails").addEventListener("click", () => viewer.open("tree:node"));
  $("propsCopy").addEventListener("click", async () => {
    const node = current?.node;
    if (!node) return;
    copied = { v: node.v, ok: await copyText(cladeTipLabels(app.tree, node.v).join("\n")) };
    renderProps();
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = null;
      renderProps();
    }, 1500);
  });

  mapUi = setupMapUi({ $, t, body, hub, geo: geoHub, openData: (id) => viewer.open(id), loadDataset: loadMapExample, showError, mapping: { fillPalette, paintPalette, paletteAction, isPaletteAction, paletteRev: () => paletteLib.rev, applyShared: (share, palette) => applyShared(share, palette) }, shareTargets: () => shareTargets(), panelName: (m) => panelLabel(figure.panels.find((p) => p.app === m)) });
  figure = setupFigure({
    $,
    t,
    stage: $("stage"),
    primary: app,
    createApp: (canvas, overlay) => createApp(canvas, overlay),
    createMap,
    activate,
    resolve: (id) => hub.get(id),
    datasets: () => hub.list(),
    openData: (id) => viewer.open(id ?? "links"),
    showError,
    onChange: () => {
      scheduleCode();
      if (mode === "web") onChange?.(app);
    },
    mapping: { fillPalette, paintPalette, paletteAction, isPaletteAction, paletteRev: () => paletteLib.rev },
  });
  bindMenu("figAddMenu", "figAddList", "figAddWrap");
  bindMenu("canvasMenu", "canvasList", "canvasWrap");
  $("figAddTree").addEventListener("click", () => figure.addPanel("tree"));
  $("figAddMap").addEventListener("click", () => {
    if (figure.addPanel("map")) mapUi.loadExample("points");
  });
  const observer = new ResizeObserver(() => {
    figure.layout();
    if (!$("props").hidden && app.selected >= 0) placeProps(app.selected);
    const dlg = $("pdfDlg");
    if (!dlg.hidden) clampInto(dlg, dlg.offsetLeft, dlg.offsetTop);
  });
  observer.observe($("stage"));
  observer.observe(body);

  let storage;
  try { storage = window.localStorage; } catch {}
  const appearanceButton = $("appearanceButton");
  const appearanceMenu = $("appearanceMenu");
  const appearanceItems = [...appearanceMenu.querySelectorAll("[data-appearance-mode]")];
  const closeAppearance = () => { appearanceMenu.hidden = true; appearanceButton.setAttribute("aria-expanded", "false"); };
  const appearance = createAppearance({ storage, media: window.matchMedia("(prefers-color-scheme: dark)"), target: body, onChange(actual, mode) {
    if (root === document) document.documentElement.setAttribute("data-appearance", actual);
    app.setAppearance(actual);
    appearanceButton.textContent = actual === "dark" ? "☾" : "☀";
    for (const item of appearanceItems) item.setAttribute("aria-checked", String(item.dataset.appearanceMode === mode));
    if (root === document) for (const name of ["--accent", "--accent-soft"]) document.documentElement.style.removeProperty(name);
  } });
  const accentSwatches = [...appearanceMenu.querySelectorAll("[data-accent]")];
  const accentCustom = $("accentCustom");
  const accentHex = $("accentHex");
  function syncAccent() {
    const current = appearance?.accent ?? "";
    for (const s of accentSwatches) s.setAttribute("aria-checked", String(s.dataset.accent === current));
    const custom = current && !accentSwatches.some(s => s.dataset.accent === current);
    accentCustom.setAttribute("aria-checked", String(!!custom));
    if (custom) accentCustom.value = current;
    if (root.activeElement !== accentHex) { accentHex.value = current.toUpperCase(); accentHex.removeAttribute("aria-invalid"); }
  }
  for (const s of accentSwatches) s.addEventListener("click", () => { appearance.setAccent(s.dataset.accent); syncAccent(); });
  accentCustom.addEventListener("input", () => { appearance.setAccent(accentCustom.value); syncAccent(); });
  const normalizeHex = text => {
    const t = text.trim().replace(/^#/, "");
    return /^[\da-f]{3}$/i.test(t) ? "#" + [...t].map(c => c + c).join("") : /^[\da-f]{6}$/i.test(t) ? "#" + t : null;
  };
  accentHex.addEventListener("input", () => {
    const hex = normalizeHex(accentHex.value);
    accentHex.toggleAttribute("aria-invalid", false);
    if (hex) { appearance.setAccent(hex); syncAccent(); }
    else if (accentHex.value.trim() && accentHex.value.trim().replace(/^#/, "").length >= 6) accentHex.setAttribute("aria-invalid", "true");
  });
  accentHex.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); accentHex.blur(); } });
  accentHex.addEventListener("blur", () => { const hex = normalizeHex(accentHex.value); if (hex) appearance.setAccent(hex); syncAccent(); });
  syncAccent();
  appearanceButton.addEventListener("click", () => {
    appearanceMenu.hidden = !appearanceMenu.hidden;
    appearanceButton.setAttribute("aria-expanded", String(!appearanceMenu.hidden));
    // The menu hangs from the right edge of its button; on a narrow window the button may sit near the left edge.
    appearanceMenu.style.left = appearanceMenu.style.right = "";
    if (!appearanceMenu.hidden && appearanceMenu.getBoundingClientRect().left < 0) Object.assign(appearanceMenu.style, { left: "0", right: "auto" });
    if (!appearanceMenu.hidden) appearanceItems.find(i => i.dataset.appearanceMode === appearance.mode)?.focus();
  });
  for (const item of appearanceItems) item.addEventListener("click", () => {
    appearance.setMode(item.dataset.appearanceMode);
    closeAppearance(); appearanceButton.focus();
  });
  const appearancePointer = e => { if (!e.composedPath().includes(appearanceButton.parentElement)) closeAppearance(); };
  const appearanceKeys = e => {
    if (appearanceMenu.hidden) return;
    if (e.key === "Escape") { closeAppearance(); appearanceButton.focus(); e.preventDefault(); }
    if (e.target?.id !== "accentHex" && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      const current = appearanceItems.indexOf(root.activeElement);
      const index = e.key === "Home" ? 0 : e.key === "End" ? 2 : (current + (e.key === "ArrowDown" ? 1 : 2)) % 3;
      appearanceItems[index].focus(); e.preventDefault();
    }
    if (e.key === "Tab") closeAppearance();
  };
  window.addEventListener("pointerdown", appearancePointer);
  window.addEventListener("keydown", appearanceKeys);
  // ---- Figure datasets ----
  // Every table is imported once into the figure's data hub (the data centre); tree panels get each dataset as a table
  // of their own engine (with their own join key), map panels and links refer to it by id.
  // Files behind imported tables, so another sheet of a workbook can be read later.
  const tableFiles = new Map();
  const treeApps = () => (figure ? figure.panels.filter((p) => p.type === "tree").map((p) => p.app) : [app]);
  const mapPanels = () => (figure ? figure.panels.filter((p) => p.type === "map") : []);
  const panelLabel = (p) => t("fig.panelName", { n: figure.panels.indexOf(p) + 1, type: t(`fig.type.${p.type}`) });
  let syncing = false;
  // Brings every tree panel's tables in step with the datasets; example tables dropped with their example tree leave
  // the figure unless another panel reads them.
  function syncData() {
    if (syncing) return;
    syncing = true;
    try {
      const dropped = new Set();
      const removed = new Set();
      for (const a of treeApps()) {
        const r = syncTables(hub, a);
        r.dropped.forEach((id) => dropped.add(id));
        r.removed.forEach((id) => removed.add(id));
      }
      for (const id of removed) dropDataset(id);
      for (const id of dropped) if (!removed.has(id) && !datasetUses(id).length) dropDataset(id);
    } finally {
      syncing = false;
    }
  }
  // What reads dataset `id`: [{ panel, what }] for the data centre and for the warning before a removal.
  function datasetUses(id) {
    const out = [];
    for (const p of figure.panels) {
      if (p.type === "map") {
        for (const l of p.app.layers) if (l.source?.dataset === id) out.push({ panel: panelLabel(p), what: t("dc.useLayer", { layer: mapUi.layerName(l) }) });
        continue;
      }
      const local = localId(p.app, id);
      if (local == null) continue;
      const u = p.app.dataUses(local);
      const names = [...(u.mappings.includes("branch") ? [t("legend.src.branch")] : []), ...p.app.layers.filter((l) => u.layers.includes(l.id)).map((l) => t(`layer.type.${l.type}`)), ...(u.wedges.length ? [t("wedge.mapped")] : []), ...(p.app.rename?.table === local ? [t("group.rename")] : [])];
      for (const what of new Set(names)) out.push({ panel: panelLabel(p), what });
    }
    const l = figure.link;
    if (l?.dataset === id) out.push({ panel: t("dc.figure"), what: t("dc.useLinks") });
    return out;
  }
  // Removes a dataset from the figure. Settings that read it keep their reference and report the table as removed.
  function dropDataset(id) {
    for (const a of treeApps()) {
      const local = localId(a, id);
      if (local != null) a.removeTable(local);
      a.hubHeld?.delete(id);
      a.hubSkip?.delete(id);
    }
    tableFiles.delete(id);
    hub.remove(id);
    for (const p of mapPanels()) if (p.app.datasets().includes(id)) (p.app.refreshData(), p.app.changed());
    figure.refreshLinks();
    mapUi.sync();
  }
  // After dataset `id` got a new table: maps rebuild their sites and links match again.
  function datasetChanged(id) {
    for (const p of mapPanels()) if (p.app.datasets().includes(id)) (p.app.refreshData(), p.app.changed());
    figure.refreshLinks();
    mapUi.sync();
    scheduleCode();
  }
  async function importDataset(file) {
    clearError();
    try {
      const table = await readTableFile(file);
      if (!table.nrow || !table.columns.length) throw Object.assign(new Error("empty"), { code: "empty" });
      const id = hub.add({ name: file.name, file: file.name, format: table.format, sheet: table.sheet ?? null, table });
      tableFiles.set(id, file);
      syncData();
      for (const a of treeApps()) a.updatePanel();
      app.emitChange();
      mapUi.sync();
      figure.rerender();
      return id;
    } catch (err) {
      showError(err.code ? `meta.err.${err.code}` : "error.read", { message: err?.message, ext: err.ext, sheet: err.sheet });
      return null;
    }
  }
  // Reads another sheet of an imported workbook; the dataset keeps its id, so every panel follows.
  async function readSheet(id, sheet) {
    const file = tableFiles.get(id);
    if (!file || !hub.has(id)) return;
    try {
      const table = await readTableFile(file, sheet);
      hub.setTable(id, table);
      for (const a of treeApps()) {
        const local = localId(a, id);
        if (local != null) a.replaceTable(local, table);
      }
      datasetChanged(id);
    } catch (err) {
      showError(err.code ? `meta.err.${err.code}` : "error.read", { message: err?.message, ext: err.ext, sheet: err.sheet });
    }
  }
  // An edited table goes to every panel that reads the dataset; when a tree panel refuses it (its join would break),
  // nothing changes anywhere. The result is the active tree panel's (layers rebuilt, their problems).
  function applyDatasetEdit(id, table, changed) {
    const before = hub.get(id)?.table;
    const done = [];
    let own = { ok: true, layers: [] };
    for (const a of treeApps()) {
      const local = localId(a, id);
      if (local == null) continue;
      const res = a.applyTableEdit(local, table, changed);
      if (!res.ok) {
        for (const [b, l] of done) b.applyTableEdit(l, before, changed);
        return res;
      }
      done.push([a, local]);
      if (a === app) own = res;
    }
    hub.setTable(id, table);
    datasetChanged(id);
    return own;
  }
  viewer = createDataViewer({
    root,
    app,
    download,
    baseName: () => baseName(),
    copyText,
    locateNode: (a, v) => a.locateNode(v),
    data: {
      list: () => (syncData(), hub.list()),
      local: (a, id) => localId(a, id),
      uses: (id) => datasetUses(id),
      importFile: importDataset,
      sheet: readSheet,
      applyEdit: applyDatasetEdit,
      editedFiles: () => hub.editedFiles(),
      rename(id, title) {
        hub.rename(id, title);
        syncData();
        for (const a of treeApps()) {
          const local = localId(a, id);
          const ds = local != null && a.extraData.get(local);
          if (ds) ds.title = hub.get(id).title;
          a.updatePanel();
        }
        figure.rerender();
        mapUi.sync();
      },
      remove: (id) => confirmDrop(id),
      trees: () => figure.panels.filter((p) => p.type === "tree" && p.app.tree).map((p) => ({ label: panelLabel(p), app: p.app })),
      links: () => (figure.link ? [{ ...figure.link, fromPanel: panelLabel(figure.panels[0]), toPanel: panelLabel(figure.panels[1]), report: figure.linkReport() }] : []),
      maps: () => mapPanels().flatMap((p) => p.app.layers.map((l) => ({ label: `${panelLabel(p)} · ${mapUi.layerName(l)}`, dataset: l.source?.dataset ?? null, report: mapUi.reportOf(p.app, l.id) }))),
    },
    scriptFiles() {
      if (!hasPlot()) throw new Error(t("dv.missingInput"));
      return portableFiles(figureConfig(true), isFigure(), new Map(figure.panels.map(p => [p.id, p.app])), geoHub, baseName());
    },
  });
  // A map example's table becomes a dataset once (an unedited copy already there is reused).
  function loadMapExample(ex) {
    const have = [...hub.datasets.values()].find((d) => d.builtin === ex.file && !d.edited);
    const id = have?.id ?? hub.add({ name: ex.file, file: ex.file, format: "csv", builtin: ex.file, table: readDelimited(ex.text, "csv") }, ex.file.replace(/\.csv$/, ""));
    syncData();
    for (const a of treeApps()) a.updatePanel();
    viewer?.refresh();
    return id;
  }
  // Phylogeography example: a rectangular tree on the left, the sampling sites as a scatter map on the right, and
  // blue links from each tip to its site.
  async function loadPhylogeo() {
    while (figure.count > 1) figure.removePanel();
    figure.setLink(null);
    app.demoState = null;
    app.layout = "rectangular";
    const { tree, links } = PHYLOGEO;
    const timings = await app.load(tree.text, { name: tree.file });
    app.layers = defaultLayers();
    app.activeLayer = null;
    app.refreshLayers();
    app.source = { ...app.source, example: tree.file };
    app.fit();
    if (!figure.addPanel("map")) return timings;
    mapUi.loadExample("points");
    figure.setActive(0);
    figure.setLink({ dataset: loadMapExample(links), fromCol: "sample_id", toCol: "site_id", style: { ...LINK_DEFAULT, color: "#1f78b4", linewidth: 0.5, alpha: 0.85 } });
    return timings;
  }
  // Categorical colour mappings of the tree panels a map can share its category colours with.
  function shareTargets() {
    const out = [];
    for (const p of figure.panels) {
      if (p.type !== "tree" || !p.app.tree) continue;
      for (const target of mapTargets(p.app)) {
        const spec = specOfTarget(p.app, target);
        if (!spec || fieldKind(p.app, spec) !== "discrete") continue;
        const what = target === "branch" ? t("legend.src.branch") : t(`layer.type.${layerById(p.app.layers, target)?.type}`);
        out.push({ panel: p.id, target, label: t("map2.shareTarget", { panel: panelLabel(p), what, field: spec.field }) });
      }
    }
    return out;
  }
  const sharedSource = (share) => {
    const p = figure.panels.find((x) => x.id === share.panel && x.type === "tree");
    const spec = p?.app.tree ? specOfTarget(p.app, share.target) : null;
    return spec && fieldKind(p.app, spec) === "discrete" ? { app: p.app, spec } : null;
  };
  // Colours of a shared tree mapping by category value (from its legend), undefined when the mapping is gone.
  function sharedPalette(share) {
    const src = sharedSource(share);
    if (!src) return undefined;
    const lg = src.app.legends.find((l) => l.kind === "discrete" && l.keys?.includes(share.target));
    if (!lg) return src.spec.palette ?? null;
    return Object.fromEntries(lg.items.filter((i) => !i.na).map((i) => [i.label, rgbaHex(i.rgba)]));
  }
  // A colour edit on a map that shares its colours changes the tree mapping; other categories of the tree keep theirs.
  function applyShared(share, palette) {
    const src = sharedSource(share);
    if (!src) return false;
    const merged = palette && typeof palette === "object" && !Array.isArray(palette) ? { ...(sharedPalette(share) ?? {}), ...palette } : palette;
    src.app.setColorBy(share.target, { ...src.spec, palette: merged });
    return true;
  }
  // Removing a dataset that panels read asks first and names what reads it.
  function confirmDrop(id) {
    const uses = datasetUses(id);
    if (!uses.length) {
      dropDataset(id);
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const dlg = $("dataDlg");
      const before = root.activeElement;
      $("dataDlgText").textContent = t("dc.removeText", { name: hub.label(id) });
      $("dataDlgList").replaceChildren(...uses.map((u) => Object.assign(document.createElement("li"), { textContent: t("dc.useLine", u) })));
      const finish = (ok) => {
        dlg.hidden = true;
        $("dataDlgRemove").removeEventListener("click", yes);
        $("dataDlgCancel").removeEventListener("click", no);
        dlg.removeEventListener("keydown", onKey);
        before?.focus?.();
        if (ok) dropDataset(id);
        resolve(ok);
      };
      const yes = () => finish(true);
      const no = () => finish(false);
      const onKey = (e) => e.key === "Escape" && finish(false);
      $("dataDlgRemove").addEventListener("click", yes);
      $("dataDlgCancel").addEventListener("click", no);
      dlg.addEventListener("keydown", onKey);
      dlg.hidden = false;
      $("dataDlgCancel").focus();
    });
  }
  // ---- TaiJiTree Studio projects ----
  const isProjectFile = (file) => /\.taijitree(\.gz)?$|\.gz$/i.test(file.name);
  const isScriptFile = (file) => /\.r$/i.test(file.name);

  function captureUi() {
    const codePanel = $("codePanel");
    const height = parseFloat(codePanel.style.getPropertyValue("--code-h"));
    return {
      lang: getLang(),
      appearance: appearance.mode,
      panel: { open: !body.classList.contains("panel-closed"), width: panelW },
      code: { open: codePanel.dataset.open === "true", height: Number.isFinite(height) ? height : null },
      groups: Object.fromEntries([...root.querySelectorAll(".group-head")].map((h) => [h.id, h.getAttribute("aria-expanded") === "true"])),
      treeFormat: $("treeFormat").value,
      export: { labels: $("exportLabels").value, shape: $("exportShape").value },
      diagnostics: !$("diag").hidden,
    };
  }

  function applyUi(ui = {}) {
    const has = (select, value) => [...select.options].some((o) => o.value === value);
    if (typeof ui.lang === "string") setLang(ui.lang);
    if (["light", "dark", "system"].includes(ui.appearance)) appearance.setMode(ui.appearance);
    if (ui.panel) {
      if (typeof ui.panel.open === "boolean") setPanel(ui.panel.open);
      if (Number.isFinite(ui.panel.width)) {
        setPanelWidth(ui.panel.width);
        savePanelWidth();
      }
    }
    if (ui.code) {
      if (Number.isFinite(ui.code.height) && ui.code.height >= 80) $("codePanel").style.setProperty("--code-h", `${ui.code.height}px`);
      if (typeof ui.code.open === "boolean") {
        $("codePanel").dataset.open = String(ui.code.open);
        $("codeToggle").setAttribute("aria-expanded", String(ui.code.open));
        scheduleCode();
      }
    }
    for (const head of root.querySelectorAll(".group-head")) {
      const open = ui.groups?.[head.id];
      if (typeof open !== "boolean") continue;
      head.setAttribute("aria-expanded", String(open));
      $(head.getAttribute("aria-controls")).hidden = !open;
    }
    if (typeof ui.treeFormat === "string" && has($("treeFormat"), ui.treeFormat)) $("treeFormat").value = ui.treeFormat;
    if (typeof ui.export?.labels === "string" && has($("exportLabels"), ui.export.labels)) $("exportLabels").value = ui.export.labels;
    if (typeof ui.export?.shape === "string" && has($("exportShape"), ui.export.shape)) $("exportShape").value = ui.export.shape;
    if (typeof ui.diagnostics === "boolean") setDiag(ui.diagnostics);
  }

  const projectDoc = () => (isFigure() ? captureFigure(figure.panels, figure.spec(), captureUi(), hub.state(), geoState(), (a) => edits.exportViews(a)) : attachViews(captureProject(app, captureUi()), edits.exportViews(app)));
  async function exportProject() {
    if (!hasPlot()) return false;
    clearError();
    $("sBusy").hidden = false;
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const bytes = await packProject(projectDoc());
      download(new Blob([bytes], { type: "application/gzip" }), `${baseName()}${PROJECT_EXTENSION}`);
      return true;
    } catch (e) {
      showError("project.exportFailed", { message: e instanceof ProjectError ? t(`project.err.${e.code}`, e.detail) : e?.message || String(e) });
      return false;
    } finally {
      $("sBusy").hidden = true;
    }
  }

  // Stash: the current work is written as a project file to a directory the user chose on the first use; without
  // directory access the file goes to the downloads. The file is named by the time of the first stash and overwritten
  // by the later ones; opening another tree or project starts a new file.
  let stashDir = null;
  let stashName = null;
  let stashReset = 0;
  const stamp = () => {
    const d = new Date();
    const p2 = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  };
  async function writeStash(name, bytes) {
    if (typeof window.showDirectoryPicker !== "function") return download(new Blob([bytes], { type: "application/gzip" }), name);
    for (let attempt = 0; attempt < 2; attempt++) {
      stashDir ??= await window.showDirectoryPicker({ id: "taijitree-stash", mode: "readwrite" });
      try {
        const handle = await stashDir.getFileHandle(name, { create: true });
        const out = await handle.createWritable();
        await out.write(bytes);
        await out.close();
        return;
      } catch (e) {
        if (attempt || e?.name !== "NotAllowedError") throw e;
        stashDir = null;
      }
    }
  }
  async function stashProject() {
    if (!hasPlot()) return;
    clearError();
    $("sBusy").hidden = false;
    try {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const name = (stashName ??= `${stamp()}${PROJECT_EXTENSION}`);
      await writeStash(name, await packProject(projectDoc()));
      $("stashBtn").title = t("stash.savedTo", { name });
      $("stashText").textContent = t("stash.saved");
      clearTimeout(stashReset);
      stashReset = setTimeout(() => ($("stashText").textContent = t("top.stash")), 2000);
    } catch (e) {
      if (e?.name === "AbortError") return;
      showError("stash.failed", { message: e instanceof ProjectError ? t(`project.err.${e.code}`, e.detail) : e?.message || String(e) });
    } finally {
      $("sBusy").hidden = true;
    }
  }
  $("stashBtn").addEventListener("click", stashProject);
  window.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault();
    stashProject();
  });

  // Asks whether the current workspace may be replaced: "save" (save it first), "discard" or "cancel".
  function confirmReplace() {
    return new Promise((resolve) => {
      const dlg = $("projectDlg");
      const before = root.activeElement;
      const buttons = { save: $("projectDlgSave"), discard: $("projectDlgDiscard"), cancel: $("projectDlgCancel") };
      const finish = (choice) => {
        dlg.hidden = true;
        for (const [name, b] of Object.entries(buttons)) b.removeEventListener("click", handlers[name]);
        dlg.removeEventListener("keydown", onKey);
        before?.focus?.();
        resolve(choice);
      };
      const handlers = { save: () => finish("save"), discard: () => finish("discard"), cancel: () => finish("cancel") };
      const onKey = (e) => {
        if (e.key === "Escape") finish("cancel");
        else if (e.key === "Tab") {
          const list = Object.values(buttons);
          const i = list.indexOf(root.activeElement);
          list[(i + (e.shiftKey ? list.length - 1 : 1)) % list.length].focus();
          e.preventDefault();
        }
      };
      for (const [name, b] of Object.entries(buttons)) b.addEventListener("click", handlers[name]);
      dlg.addEventListener("keydown", onKey);
      dlg.hidden = false;
      buttons.save.focus();
    });
  }

  function projectErrorText(e) {
    return e instanceof ProjectError ? t(`project.err.${e.code}`, e.detail) : e?.message || String(e);
  }

  // Replaces the workspace by a validated project: a figure of panels, or a single tree (one tree panel).
  async function restoreDoc(project) {
    const fig = figureOf(project);
    while (figure.count > 1) figure.removePanel();
    figure.setLink(null);
    // The figure's datasets first: tree tables that refer to them keep the reference, the rest become datasets.
    hub.clear();
    tableFiles.clear();
    for (const d of fig.datasets ?? []) hub.datasets.set(d.id, { ...d });
    geoHub.restore(fig.geoSources ?? []);
    // A newly created panel can temporarily inherit another panel's local table IDs.
    // Resolve the datasets only after all panels have their own tables.
    let ui;
    syncing = true;
    try {
      app.hubHeld = app.hubSkip = null;
      ui = restoreProject(app, fig.panels[0].project);
      if (fig.panels[0].project.views) edits.importViews(app, fig.panels[0].project.views);
      figure.setFigure(fig.figure, fig.viewport);
      for (const p of fig.panels.slice(1)) {
        const next = figure.addPanel(p.type, { focus: false });
        if (p.type === "map") next?.restore(p.project?.map ?? {});
        else if (p.project) {
          restoreProject(next, p.project);
          if (p.project.views) edits.importViews(next, p.project.views);
        }
      }
    } finally {
      syncing = false;
    }
    syncData();
    if (fig.panels.length > 1) syncData();
    figure.setLink(fig.links[0] ?? null);
    mapUi.sync();
    viewer?.refresh();
    // Panel changes resize the stage (without the width transition); the saved views are applied again once the
    // layout has settled.
    body.classList.add("panel-resizing");
    applyUi(fig === project ? fig.ui : ui);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    figure.panels.forEach((p, i) => (p.type === "map" ? p.app.applyView(fig.panels[i].project?.map?.view) : applyView(p.app, fig.panels[i].project?.state?.view)));
    figure.setActive(fig.active ?? 0);
    body.classList.remove("panel-resizing");
    const issues = fig.issues ?? project.issues;
    if (issues?.length) showError("project.rIssues", { list: issues.join("; ") });
  }

  // Reads and checks the file first; only a valid project, confirmed by the user, replaces the workspace.
  async function openProject(file) {
    clearError();
    $("sBusy").hidden = false;
    try {
      const project = await readProject(new Uint8Array(await file.arrayBuffer()));
      if (project.issues?.length && !window.confirm(t("project.omissions", { list: project.issues.join("; ") }))) return false;
      if (hasPlot()) {
        $("sBusy").hidden = true;
        const choice = await confirmReplace();
        if (choice === "cancel") return false;
        if (choice === "save" && !(await exportProject())) return false;
        $("sBusy").hidden = false;
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
      await restoreDoc(project);
      stashName = null;
      timings = app.timings ?? timings;
      renderTimings();
      return true;
    } catch (e) {
      showError("project.err.title", { message: projectErrorText(e) });
      return false;
    } finally {
      $("sBusy").hidden = true;
    }
  }
  $("exportProject").addEventListener("click", exportProject);
  $("newProject").addEventListener("click", async () => {
    if (hasPlot()) {
      const choice = await confirmReplace();
      if (choice === "cancel") return;
      if (choice === "save" && !(await exportProject())) return;
    }
    try {
      sessionStorage.setItem(NEW_PROJECT_KEY, "1");
    } catch {}
    if (location.search) location.replace(location.pathname);
    else location.reload();
  });
  $("projectFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) await openProject(f);
  });

  renderAll();
  return {
    app,
    viewer,
    loadPhylogeo,
    run,
    captureUi,
    applyUi,
    exportProject,
    openProject,
    // Opens a figure or project document sent by R (show_webgl() of a taijifigure).
    async openDoc(doc) {
      clearError();
      try {
        const fig = validateProject(doc);
        await restoreDoc(fig);
        for (const rec of fig.geoSources ?? []) {
          if (!rec.embedded) continue;
          try {
            await geoHub.importEmbedded(rec);
          } catch (e) {
            showGeoError(e);
          }
        }
      } catch (e) {
        showError("project.err.title", { message: projectErrorText(e) });
      }
    },
    editCode: (text) => setCodeEditing(true, text),
    cancelCode: () => setCodeEditing(false),
    applyCode,
    get codeEditing() {
      return codeEditing;
    },
    projectJson: () => encodeJson({ ...projectDoc(), created: null }),
    figure,
    hub,
    geo: geoHub,
    mode,
    destroy() {
      app.onRender = null;
      disposeSelectMenus();
      disposeColorPicker();
      colorEditor.dispose();
      appearance.destroy();
      window.removeEventListener("pointerdown", appearancePointer);
      window.removeEventListener("keydown", appearanceKeys);
      offLang();
      offPalettes();
      observer.disconnect();
      window.removeEventListener("pointerdown", closeMenu);
      window.removeEventListener("pointerdown", closeSearchList);
      clearTimeout(searchTimer);
      window.removeEventListener("keydown", closeDialogOnEscape);
      window.removeEventListener("keydown", cancelLinkOnEscape);
      edits?.destroy();
    },
  };
}
