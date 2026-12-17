import { MAP_EXAMPLES } from "./mapexamples.js";
import { COLOR_BY, CONTINENTS, COUNTRIES, GEO_TYPES, NA_CATEGORY, SIZE_BY, checkBox, extentBox, guessMapColumns, issueCount } from "./map.js";
import { setupGeoUi } from "./geoui.js";
import { toggleLegend } from "./legend.js";
import { colorValue, normalizeHex, setColorValue } from "./colorpicker.js";

const ICON = (id) => `<svg class="ic"><use href="#${id}"/></svg>`;

const REPORT_ROWS = 5;

// Settings of the active map panel in the side bar. Panel settings: base map and projection, the layers, the legend
// layout (then the figure's links and the examples). Layer settings, for the layer chosen in the list: its data
// (dataset and columns), symbol and mapping, colours and style, and its legends. Only the settings of the layer's glyph
// and mappings are shown.
export function setupMapUi({ $, t, body, hub, geo, openData, loadDataset, showError, mapping, shareTargets, panelName }) {
  let map = null;
  const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
  $("mapContinent").replaceChildren(...Object.keys(CONTINENTS).map((c) => option(c, c)));
  $("mapCountry").replaceChildren(...[...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name)).map((c) => option(c.iso, c.name)));
  const sections = () => document.querySelectorAll(".map-sec");

  function setMap(m) {
    map = m;
    body.classList.toggle("map-active", !!m);
    for (const sec of sections()) sec.hidden = !m;
    if (m) m.onSelect = () => syncInfo();
    sync();
  }
  const layer = () => map?.layer() ?? null;
  const built = () => map.layerData();
  // Default name: the glyph and what it maps (the category or value column, else the dataset).
  function layerName(l) {
    if (l.name) return l.name;
    if (GEO_TYPES.includes(l.type)) return geo.get(l.geo.source)?.name ?? t(`map2.glyph.${l.type}`);
    const sp = l.source?.spec;
    const what = sp ? (l.type === "pie" || l.symbol.colorBy === "category" ? (sp.mode === "wide" ? null : sp.category) : null) ?? (l.symbol.sizeBy === "value" || l.symbol.colorBy === "value" ? sp.value : null) ?? (hub.has(l.source.dataset) ? hub.label(l.source.dataset) : null) : null;
    return what ? `${t(`map2.glyph.${l.type}`)} · ${what}` : t(`map2.glyph.${l.type}`);
  }
  // Layers listed from the top of the stack down, as the tree's layers: show, name (choose), up, down, remove.
  function renderLayerList() {
    const list = $("mapLayerList");
    // Rows are rebuilt only when what they show changed, so a click is not lost to a re-render between mouse down and
    // up; choosing a layer only moves the marker.
    for (const li of list.children) li.setAttribute("aria-current", String(li.dataset.id === map.activeLayer));
    const sig = JSON.stringify([t("layers.up"), map.layers.map((l) => [l.id, layerName(l), l.visible])]);
    $("mapNoLayers").hidden = map.layers.length > 0;
    if (list.dataset.sig === sig) return;
    list.dataset.sig = sig;
    const button = (cls, icon, title, onClick, disabled = false) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: `icon-btn small ${cls}`, title, disabled, innerHTML: ICON(icon) });
      b.setAttribute("aria-label", title);
      b.addEventListener("click", onClick);
      return b;
    };
    list.replaceChildren(
      ...map.layers.map((l, i) => {
        const li = document.createElement("li");
        li.className = `layer-row${l.visible ? "" : " off"}`;
        li.dataset.id = l.id;
        li.setAttribute("aria-current", String(l.id === map.activeLayer));
        const name = Object.assign(document.createElement("button"), { type: "button", className: "layer-name", textContent: layerName(l) });
        name.title = `${name.textContent} · ${t("layers.select")}`;
        name.addEventListener("click", () => (map.setActiveLayer(l.id), sync()));
        const eye = button("", l.visible ? "i-eye" : "i-eye-off", t("layers.show"), () => (map.updateLayer(l.id, { visible: !l.visible }), sync()));
        eye.setAttribute("aria-pressed", String(l.visible));
        li.append(
          eye,
          name,
          button("up", "i-chevron", t("layers.up"), () => (map.moveLayer(l.id, -1), sync()), i === 0),
          button("", "i-chevron", t("layers.down"), () => (map.moveLayer(l.id, 1), sync()), i === map.layers.length - 1),
          button("", "i-close", t("layers.remove"), () => (map.removeLayer(l.id), sync()))
        );
        return li;
      })
    );
  }

  const list = (rows) => rows.slice(0, REPORT_ROWS).join(", ") + (rows.length > REPORT_ROWS ? ` … (+${rows.length - REPORT_ROWS})` : "");
  const isCustom = (p) => p != null && typeof p === "object";
  const paletteValue = (p) => (isCustom(p) ? "__custom" : p ?? "");
  // A field being typed in keeps its text, unless the fields now show another layer (its text belongs to the last one).
  let shownLayer = null;
  let shownMap = null;
  let switched = false;
  const idle = (el, v) => {
    if (switched || document.activeElement !== el) el.value = v ?? "";
  };
  const setColor = (el, c) => setColorValue(el, normalizeHex(c ?? "") ? c : "#000000");

  function columnsOf(sel, names, value, optional) {
    const want = (optional ? [""] : []).concat(names);
    if ([...sel.options].map((o) => o.value).join("\u0000") !== want.join("\u0000")) sel.replaceChildren(...want.map((n) => option(n, n || t("map2.none"))));
    sel.value = value ?? "";
  }

  function syncDataset() {
    const sel = $("mapDataset");
    const all = hub.list();
    const cur = layer()?.source?.dataset ?? "";
    const gone = cur && !hub.has(cur);
    const want = [["", t(all.length ? "map2.chooseData" : "map2.noDatasets")], ...all.map((d) => [d.id, d.label]), ...(gone ? [[cur, t("map.tableGone")]] : [])];
    if ([...sel.options].map((o) => `${o.value}\u0001${o.textContent}`).join("\u0000") !== want.map((x) => x.join("\u0001")).join("\u0000")) sel.replaceChildren(...want.map(([v, l]) => option(v, l)));
    sel.value = cur;
    $("mapNoData").hidden = !!built().table;
    $("mapNoData").textContent = t(gone ? "map2.dataGone" : all.length ? "map2.noData" : "map2.noDatasetsHint");
  }

  function sync() {
    if (!map) return;
    renderLayerList();
    const l = layer();
    switched = (l?.id ?? null) !== shownLayer || map !== shownMap;
    shownLayer = l?.id ?? null;
    shownMap = map;
    for (const sec of document.querySelectorAll(".map-layer-sec")) sec.hidden = !l;
    const isGeo = !!l && GEO_TYPES.includes(l.type);
    for (const sec of document.querySelectorAll(".map-glyph-sec")) sec.hidden = !l || isGeo;
    for (const sec of document.querySelectorAll(".map-geo-sec")) sec.hidden = !isGeo;
    if (l) {
      $("mapLayerTag").textContent = layerName(l);
      idle($("mapLayerName"), l.name ?? "");
      $("mapLayerName").placeholder = layerName({ ...l, name: null });
      syncDataset();
    }
    const e = map.extent;
    $("mapExtent").value = e.kind;
    $("mapContinentRow").hidden = e.kind !== "continent";
    $("mapCountryRow").hidden = e.kind !== "country";
    $("mapCustomRow").hidden = e.kind !== "custom";
    if (e.kind === "continent") $("mapContinent").value = e.value;
    if (e.kind === "country") $("mapCountry").value = e.value;
    const box = extentBox(e, map.sites, map.projected?.lon0 ?? 0);
    ["mapLonMin", "mapLatMin", "mapLonMax", "mapLatMax"].forEach((id, i) => idle($(id), box[i]));
    $("mapProjection").value = map.projection;
    $("mapProjection").disabled = map.basemap === "osm";
    $("mapBasemap").value = map.basemap;
    $("mapBasemapNote").hidden = map.basemap !== "osm";
    $("mapBasemapNote").textContent = t("map2.osmNote");
    idle($("mapParallel"), map.centralParallel === "auto" ? "" : map.centralParallel);
    idle($("mapMeridian"), map.centralMeridian === "auto" ? "" : map.centralMeridian);
    $("mapMeridian").title = t("map2.meridianNow", { lon: map.projected?.lon0 ?? 0 });
    $("mapGraticule").checked = map.style.graticule;
    $("mapGraticuleLabels").checked = map.style.graticuleLabels;
    $("mapGraticuleLabelsRow").hidden = !map.style.graticule;
    setColor($("mapLand"), map.style.land);
    setColor($("mapLandBorder"), map.style.landBorder);
    setColor($("mapOcean"), map.style.ocean);
    syncPanelLegend();
    syncInfo();
    if (!l) return;
    if (isGeo) {
      geoUi.sync(l);
      syncLegend();
      return;
    }
    const table = built().table;
    $("mapDataOpts").hidden = !table;
    if (table) {
      const sp = l.source.spec;
      const names = table.columns.map((c) => c.name);
      const numeric = table.columns.filter((c) => c.type === "num").map((c) => c.name);
      $("mapMode").value = sp.mode;
      $("mapModeHint").textContent = t(`map2.modeHint.${sp.mode}`);
      columnsOf($("mapSite"), names, sp.site, false);
      columnsOf($("mapLon"), names, sp.lon, false);
      columnsOf($("mapLat"), names, sp.lat, false);
      columnsOf($("mapSample"), names, sp.sample, true);
      columnsOf($("mapCategory"), names, sp.category, sp.mode === "raw");
      columnsOf($("mapCount"), numeric, sp.count, false);
      columnsOf($("mapValue"), numeric, sp.value, true);
      $("mapValueStat").value = sp.valueStat ?? "mean";
      $("mapValueStatRow").hidden = !sp.value;
      $("mapSampleRow").hidden = sp.mode !== "raw";
      $("mapCategoryRow").hidden = sp.mode === "wide";
      $("mapCountRow").hidden = sp.mode !== "long";
      $("mapCategoriesRow").hidden = sp.mode !== "wide";
      const boxes = $("mapCategories");
      if (boxes.dataset.sig !== numeric.join("\u0000")) {
        boxes.dataset.sig = numeric.join("\u0000");
        boxes.replaceChildren(
          ...numeric.map((n) => {
            const l = document.createElement("label");
            const c = Object.assign(document.createElement("input"), { type: "checkbox", value: n });
            l.append(c, document.createTextNode(n));
            return l;
          })
        );
      }
      for (const c of boxes.querySelectorAll("input")) c.checked = (sp.categories ?? []).includes(c.value);
      renderReport();
    }
    syncSymbol();
    syncLegend();
  }

  // Mapping (symbol group) and its colours, sizes and outline (style group), for the current glyph only.
  function syncSymbol() {
    const l = layer();
    const glyph = l.type;
    const sym = l.symbol;
    const sp = l.source?.spec ?? {};
    const r = built().result;
    const categories = r?.categories ?? [];
    $("mapLayerType").textContent = t("map2.layerType", { type: t(`map2.glyph.${glyph}`) });
    const pie = glyph === "pie";
    const hasCats = categories.length > 0;
    $("mapColorByRow").hidden = pie;
    for (const o of $("mapColorBy").options) o.disabled = (o.value === "category" && !hasCats) || (o.value === "value" && !sp.value);
    $("mapColorBy").value = sym.colorBy;
    $("mapPieHint").hidden = !pie;
    $("mapPieHint").textContent = !built().table ? "" : hasCats ? t("map2.pieHint", { field: sp.mode === "wide" ? t("map2.categories") : sp.category, stat: t(`map2.mode.${sp.mode}`) }) : t("map2.pieNeedsCategory");
    $("mapPieHint").classList.toggle("warn", pie && !!built().table && !hasCats);
    const sizeBy = $("mapSizeBy");
    for (const o of sizeBy.options) {
      o.hidden = !SIZE_BY[glyph].includes(o.value);
      o.disabled = o.hidden || (o.value === "value" && !sp.value);
      if (o.value === "count") o.textContent = t(sp.mode === "raw" ? "map2.sizeBy.count" : "map2.sizeBy.total");
    }
    sizeBy.value = sym.sizeBy;
    $("mapSizeHint").hidden = sym.sizeBy === "none";
    $("mapSizeHint").textContent = t(glyph === "point" ? "map2.sizeLinear" : "map2.sizeArea");
    const marks = r ? map.layerMarks(l.id) : null;
    const sk = marks?.skipped ?? { zero: [], negative: [], missing: [] };
    const notes = [];
    if (sk.zero.length) notes.push(t("map2.skip.zero", { sites: list(sk.zero) }));
    if (sk.negative.length) notes.push(t("map2.skip.negative", { sites: list(sk.negative) }));
    if (sk.missing.length) notes.push(t("map2.skip.missing", { sites: list(sk.missing) }));
    if (sym.colorBy === "value" && !pie && (r?.sites ?? []).some((s) => !Number.isFinite(s.value))) notes.push(t("map2.naValue"));
    $("mapMappingNote").hidden = !notes.length;
    $("mapMappingNote").textContent = notes.join("\n");

    const colorBy = pie ? "category" : sym.colorBy;
    $("mapColorRow").hidden = colorBy !== "none";
    setColor($("mapColor"), sym.color);
    $("mapPaletteRow").hidden = colorBy !== "category";
    $("mapValuePaletteRow").hidden = colorBy !== "value";
    $("mapShareRow").hidden = colorBy !== "category";
    $("mapNaRow").hidden = colorBy === "none";
    setColor($("mapNa"), sym.naColor);
    const pal = $("mapPalette");
    const shared = map.effectiveSymbol(l.id).palette;
    const sig = [JSON.stringify(shared), t("map.paletteDefault"), mapping.paletteRev()].join("|");
    if (pal.dataset.sig !== sig) {
      mapping.fillPalette(pal, { palette: shared }, "discrete");
      pal.dataset.sig = sig;
    }
    pal.value = paletteValue(shared);
    mapping.paintPalette(pal);
    const vpal = $("mapValuePalette");
    const vsig = [JSON.stringify(sym.valuePalette), t("map.paletteDefault"), mapping.paletteRev()].join("|");
    if (vpal.dataset.sig !== vsig) {
      mapping.fillPalette(vpal, { palette: sym.valuePalette }, "continuous");
      vpal.dataset.sig = vsig;
    }
    vpal.value = paletteValue(sym.valuePalette);
    mapping.paintPalette(vpal);
    const targets = shareTargets();
    const share = $("mapShare");
    const want = [["", t("map2.shareNone")], ...targets.map((x) => [`${x.panel}\u0001${x.target}`, x.label])];
    if (sym.share && !targets.some((x) => x.panel === sym.share.panel && x.target === sym.share.target)) want.push([`${sym.share.panel}\u0001${sym.share.target}`, t("map2.shareGone")]);
    if ([...share.options].map((o) => `${o.value}\u0002${o.textContent}`).join("\u0000") !== want.map((x) => x.join("\u0002")).join("\u0000")) share.replaceChildren(...want.map(([v, l]) => option(v, l)));
    share.value = sym.share ? `${sym.share.panel}\u0001${sym.share.target}` : "";
    $("mapShapeByRow").hidden = glyph !== "point";
    $("mapShapeBy").value = sym.shapeBy;
    for (const o of $("mapShapeBy").options) o.disabled = o.value === "category" && !hasCats;
    $("mapShapeRow").hidden = glyph !== "point" || sym.shapeBy !== "none";
    $("mapShape").value = sym.shape;
    $("mapSizeRow").hidden = sym.sizeBy !== "none";
    $("mapMinSizeRow").hidden = sym.sizeBy === "none";
    $("mapMaxSizeRow").hidden = sym.sizeBy === "none";
    setColor($("mapBorder"), sym.border);
    for (const [id, key] of [["mapAlpha", "alpha"], ["mapSize", "size"], ["mapMinSize", "minSize"], ["mapMaxSize", "maxSize"], ["mapBorderWidth", "linewidth"]]) idle($(id), sym[key]);
  }

  // One row per legend of the layer (show, title).
  function syncLegend() {
    const l = layer();
    const legends = map.layerLegends(l.id);
    const box = $("mapLegendList");
    const sig = legends.map((lg) => `${lg.field}\u0001${lg.kind}\u0001${lg.auto ? lg.items.length : ""}`).join("\u0000") + getSig() + l.id;
    if (box.dataset.sig !== sig) {
      box.dataset.sig = sig;
      box.replaceChildren(
        ...legends.map((lg) => {
          const row = document.createElement("div");
          row.className = "legend-row";
          const top = document.createElement("div");
          top.className = "legend-row-top";
          const show = Object.assign(document.createElement("input"), { type: "checkbox", className: "switch" });
          show.dataset.field = lg.field;
          show.setAttribute("aria-label", `${t("legend.show")}: ${t(`map2.legend.${lg.field}`)}`);
          const title = Object.assign(document.createElement("input"), { type: "text", spellcheck: false });
          title.dataset.field = lg.field;
          title.setAttribute("aria-label", t("legend.titleOf", { field: t(`map2.legend.${lg.field}`) }));
          top.append(show, title);
          const sub = Object.assign(document.createElement("p"), { className: "legend-sub", textContent: [t(`map2.legend.${lg.field}`), t(`legend.kind.${lg.kind === "discrete" ? "discrete" : lg.kind === "size" ? "size" : "continuous"}`), ...(lg.auto ? [t("legend.autoHidden", { n: lg.items.length })] : [])].join(" · ") });
          row.append(top, sub);
          return row;
        })
      );
      if (!legends.length) box.append(Object.assign(document.createElement("p"), { className: "dv-hint", textContent: t("legend.empty") }));
    }
    for (const c of box.querySelectorAll("input[type=checkbox]")) {
      c.checked = !legends.find((lg) => lg.field === c.dataset.field)?.hidden;
      c.closest(".legend-row").classList.toggle("off", !c.checked);
    }
    for (const i of box.querySelectorAll("input[type=text]")) {
      i.placeholder = legends.find((lg) => lg.field === i.dataset.field)?.title ?? "";
      idle(i, l.legend.titles[i.dataset.field] ?? "");
    }
  }
  // Placement and sizes shared by the legends of all layers.
  function syncPanelLegend() {
    const lg = map.legend;
    $("mapLegendPos").value = lg.position;
    $("mapLegendDir").value = lg.direction ?? "";
    for (const [id, key] of [["mapLegendNcol", "ncol"], ["mapLegendText", "textSize"], ["mapLegendTitle", "titleSize"], ["mapLegendKey", "keySize"], ["mapLegendSpacing", "spacing"]]) idle($(id), lg[key] ?? "");
    $("mapLegendReset").disabled = !lg.relative;
  }
  const getSig = () => t("legend.show");

  // Summary of the sites and the rows that were not used, for the data group and the data centre.
  function reportOf(m, id = m.activeLayer) {
    const l = m.layer(id);
    const r = m.layerData(id).result;
    if (!r) return l?.source ? { text: t(hub.has(l.source.dataset) ? "map2.noData" : "map2.dataGone"), warn: true, lines: [] } : null;
    const is = r.issues;
    const lines = [];
    if (is.missingColumns.length) lines.push(t("fig.err.missingColumns", { columns: is.missingColumns.join(", ") || "—" }));
    else lines.push(t("map2.summary", { sites: r.sites.length, rows: r.used, nrow: r.nrow, n: fmtN(r.sites.reduce((a, s) => a + s.n, 0)), cats: r.categories.length }));
    for (const key of ["missingSite", "badCoord", "outOfRange", "duplicateSample", "missingCategory", "badCount", "summed"]) if (is[key].length) lines.push(t(`map2.issue.${key}`, { rows: list(is[key]) }));
    if (is.coordConflict.length) lines.push(t("map2.issue.coordConflict", { rows: list(is.coordConflict) }));
    return { text: lines[0], lines, warn: issueCount(is) > 0 };
  }
  const fmtN = (x) => String(Number(x.toPrecision(6)));

  function renderReport() {
    const rep = $("mapReport");
    const r = reportOf(map);
    if (r) {
      // Site ids that layers place at different positions cannot be linked; they are named here.
      const conflicts = [...new Set(map.sites.filter((s, i) => map.sites.findIndex((x) => x.id === s.id) !== i).map((s) => s.id))];
      if (conflicts.length) r.lines.push(t("map2.issue.layerConflict", { sites: list(conflicts) }));
      r.warn ||= conflicts.length > 0;
    }
    rep.textContent = r ? r.lines.join("\n") : "";
    rep.classList.toggle("warn", !!r?.warn);
  }

  function syncInfo() {
    const box = $("mapInfo");
    const s = map?.sites[map.selected];
    box.hidden = !s;
    if (!s) return;
    const row = (k, v) => {
      const dt = document.createElement("dt");
      dt.textContent = k;
      const dd = document.createElement("dd");
      dd.textContent = v;
      return [dt, dd];
    };
    // The site as the picked layer (else the current layer) counts it.
    const lid = map.pickedLayer && s.layers.includes(map.pickedLayer) ? map.pickedLayer : s.layers.includes(map.activeLayer) ? map.activeLayer : s.layers[0];
    const l = map.layer(lid);
    const r = map.layerData(lid).result;
    const own = r?.sites.find((x) => x.id === s.id && x.lon === s.lon && x.lat === s.lat);
    const parts = [...row(t("map2.site"), s.id), ...row(t("map2.lonlat"), `${s.lon}, ${s.lat}`), ...row(t("map2.layer"), layerName(l))];
    if (own) {
      parts.push(...row("n", fmtN(own.n)));
      for (const c of r.categories) {
        const k = own.counts.get(c) ?? 0;
        if (k > 0) parts.push(...row(c, `${fmtN(k)} (${((100 * k) / own.n).toFixed(1)}%)`));
      }
      if (Number.isFinite(own.value)) parts.push(...row(`${l.source.spec.value} (${t(`map2.stat.${l.source.spec.valueStat ?? "mean"}`)})`, fmtN(own.value)));
      parts.push(...row(t("map2.rows"), list(own.rows)));
    }
    box.replaceChildren(...parts);
  }

  // Column choices for a dataset the map starts reading: guessed from the column names.
  function specFor(table) {
    const g = guessMapColumns(table);
    const mode = g.sample || (g.category && !g.count) ? "raw" : g.category && g.count ? "long" : g.categories.length ? "wide" : "raw";
    return { mode, site: g.site, lon: g.lon, lat: g.lat, sample: mode === "raw" ? g.sample : null, category: mode === "wide" ? null : g.category, count: mode === "long" ? g.count : null, categories: mode === "wide" ? g.categories : [], value: null, valueStat: "mean" };
  }

  function useDataset(id) {
    const l = layer();
    if (!l) return;
    const d = id ? hub.get(id) : null;
    map.setLayerSource(l.id, d ? { dataset: id, spec: specFor(d.table) } : null);
    if (d) map.fit();
    sync();
  }

  // Simulated example tables (also in the package's extdata), one per glyph: each loads as a new layer of its glyph
  // over the layers there are; the table becomes a dataset of the figure.
  function loadExample(key) {
    const ex = MAP_EXAMPLES[key];
    if (!map || !ex) return;
    const id = loadDataset(ex);
    map.addLayer(ex.glyph, { source: { dataset: id, spec: { valueStat: "mean", ...ex.spec } } });
    map.fit();
    $("mapExample").value = key;
    sync();
  }

  const spec = (patch) => {
    if (layer()) map.setLayerSpec(layer().id, patch);
    sync();
  };
  const symbol = (patch) => {
    if (layer()) map.setLayerSymbol(layer().id, patch);
    sync();
  };
  const style = (patch) => {
    map?.setStyle(patch);
    sync();
  };
  const legend = (patch) => {
    map?.setLegend(patch);
    sync();
  };
  const numberOr = (v) => (v.trim() === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const geoUi = setupGeoUi({ $, t, hub, geo, getMap: () => map, sync, idle, setColor, mapping, option, numberOr });

  $("mapDataset").addEventListener("change", (e) => useDataset(e.target.value));
  $("mapOpenData").addEventListener("click", () => openData(layer()?.source?.dataset && hub.has(layer().source.dataset) ? layer().source.dataset : null));
  $("mapLayerAdd").addEventListener("change", (e) => {
    const type = e.target.value;
    e.target.value = "";
    if (!map || !type) return;
    if (type === "vector") return geoUi.addVector();
    if (type === "raster") return geoUi.addRaster();
    map.addLayer(type);
    sync();
  });
  $("mapLayerName").addEventListener("change", (e) => {
    if (layer()) map.updateLayer(layer().id, { name: e.target.value });
    sync();
  });
  $("mapExtent").addEventListener("change", (e) => {
    const kind = e.target.value;
    const value = kind === "continent" ? $("mapContinent").value : kind === "country" ? $("mapCountry").value : kind === "custom" ? extentBox(map.extent, map.sites).map((v) => Math.round(v * 100) / 100) : null;
    map.setExtent({ kind, value });
    sync();
  });
  $("mapContinent").addEventListener("change", (e) => (map.setExtent({ kind: "continent", value: e.target.value }), sync()));
  $("mapCountry").addEventListener("change", (e) => (map.setExtent({ kind: "country", value: e.target.value }), sync()));
  $("mapCustomApply").addEventListener("click", () => {
    const b = ["mapLonMin", "mapLatMin", "mapLonMax", "mapLatMax"].map((id) => Number($(id).value));
    if (!checkBox(b)) return showError("map2.err.box");
    map.setExtent({ kind: "custom", value: b });
    sync();
  });
  $("mapProjection").addEventListener("change", (e) => (map.setProjection(e.target.value), sync()));
  $("mapMeridian").addEventListener("change", (e) => {
    const v = e.target.value.trim();
    map.setCentralMeridian(v === "" || !Number.isFinite(Number(v)) ? "auto" : Number(v));
    sync();
  });
  $("mapBasemap").addEventListener("change", (e) => (map.setBasemap(e.target.value), sync()));
  $("mapParallel").addEventListener("change", (e) => {
    const v = e.target.value.trim();
    map.setCentralParallel(v === "" || !Number.isFinite(Number(v)) ? "auto" : Number(v));
    sync();
  });
  $("mapFit").addEventListener("click", () => map?.fit());
  $("mapExampleLoad").addEventListener("click", () => loadExample($("mapExample").value));
  $("mapGraticule").addEventListener("change", (e) => style({ graticule: e.target.checked }));
  $("mapGraticuleLabels").addEventListener("change", (e) => style({ graticuleLabels: e.target.checked }));
  for (const [id, key] of [["mapLand", "land"], ["mapLandBorder", "landBorder"], ["mapOcean", "ocean"]]) $(id).addEventListener("change", (e) => style({ [key]: colorValue(e.target).toLowerCase() }));
  $("mapMode").addEventListener("change", (e) => {
    const g = guessMapColumns(built().table);
    const mode = e.target.value;
    const sp = layer().source.spec;
    spec({ mode, count: mode === "long" ? sp.count ?? g.count : sp.count, categories: mode === "wide" && !sp.categories?.length ? g.categories : sp.categories, category: mode === "long" && !sp.category ? g.category : sp.category });
  });
  for (const [id, key] of [["mapSite", "site"], ["mapLon", "lon"], ["mapLat", "lat"], ["mapSample", "sample"], ["mapCategory", "category"], ["mapCount", "count"], ["mapValue", "value"], ["mapValueStat", "valueStat"]]) {
    $(id).addEventListener("change", (e) => spec({ [key]: e.target.value || null }));
  }
  $("mapCategories").addEventListener("change", () => spec({ categories: [...$("mapCategories").querySelectorAll("input:checked")].map((c) => c.value) }));
  $("mapColorBy").addEventListener("change", (e) => COLOR_BY[layer().type].includes(e.target.value) && symbol({ colorBy: e.target.value }));
  $("mapShapeBy").addEventListener("change", (e) => symbol({ shapeBy: e.target.value }));
  $("mapShape").addEventListener("change", (e) => symbol({ shape: e.target.value }));
  $("mapSizeBy").addEventListener("change", (e) => symbol({ sizeBy: e.target.value }));
  for (const [id, key] of [["mapColor", "color"], ["mapBorder", "border"]]) $(id).addEventListener("change", (e) => symbol({ [key]: colorValue(e.target) }));
  $("mapNa").addEventListener("input", (e) => symbol({ naColor: colorValue(e.target) }));
  for (const id of ["mapAlpha", "mapSize", "mapMinSize", "mapMaxSize", "mapBorderWidth"]) {
    const key = { mapAlpha: "alpha", mapSize: "size", mapMinSize: "minSize", mapMaxSize: "maxSize", mapBorderWidth: "linewidth" }[id];
    $(id).addEventListener("change", (e) => {
      const v = numberOr(e.target.value);
      if (v != null) symbol({ [key]: v });
      else sync();
    });
  }
  // A palette edit goes to the shared tree mapping when the colours are shared, else to this glyph only.
  function applyPalette(patch) {
    const sym = layer().symbol;
    if (sym.share && patch.palette !== undefined && mapping.applyShared?.(sym.share, patch.palette)) return sync();
    symbol(patch);
  }
  const levels = () => (built().result?.categories ?? []).filter((c) => c !== NA_CATEGORY).map((label) => ({ label }));
  $("mapPalette").addEventListener("change", (e) => {
    const v = e.target.value;
    if (v === "__custom") return;
    if (mapping.isPaletteAction(v)) {
      const sym = map.effectiveSymbol(layer().id);
      return mapping.paletteAction(e.target, v, { kind: "discrete", palette: sym.palette, naColor: sym.naColor, naDefault: "#7F7F7F", levels, apply: (patch) => (patch.naColor !== undefined ? symbol({ naColor: patch.naColor, ...(patch.palette !== undefined ? { palette: patch.palette } : {}) }) : applyPalette(patch)) });
    }
    applyPalette({ palette: v || null });
  });
  $("mapValuePalette").addEventListener("change", (e) => {
    const v = e.target.value;
    if (v === "__custom") return;
    if (mapping.isPaletteAction(v)) {
      const sym = layer().symbol;
      return mapping.paletteAction(e.target, v, { kind: "continuous", palette: sym.valuePalette, naColor: sym.naColor, naDefault: "#7F7F7F", levels: () => [], apply: (patch) => symbol({ ...(patch.palette !== undefined ? { valuePalette: patch.palette } : {}), ...(patch.naColor !== undefined ? { naColor: patch.naColor } : {}) }) });
    }
    symbol({ valuePalette: v || null });
  });
  $("mapShare").addEventListener("change", (e) => {
    const [panel, target] = e.target.value ? e.target.value.split("\u0001") : [];
    symbol({ share: panel ? { panel, target } : null });
  });
  $("mapLegendList").addEventListener("change", (e) => {
    const f = e.target.dataset.field;
    const l = layer();
    if (!f || !l) return;
    if (e.target.type === "checkbox") map.updateLayer(l.id, { legend: toggleLegend(l.legend, f, e.target.checked) });
    else {
      const { [f]: _, ...rest } = l.legend.titles;
      map.updateLayer(l.id, { legend: { titles: e.target.value.trim() ? { ...rest, [f]: e.target.value } : rest } });
    }
    sync();
  });
  $("mapLegendPos").addEventListener("change", (e) => legend({ position: e.target.value, relative: null }));
  $("mapLegendDir").addEventListener("change", (e) => legend({ direction: e.target.value || null }));
  for (const [id, key] of [["mapLegendNcol", "ncol"], ["mapLegendText", "textSize"], ["mapLegendTitle", "titleSize"], ["mapLegendKey", "keySize"], ["mapLegendSpacing", "spacing"]]) {
    $(id).addEventListener("change", (e) => legend({ [key]: numberOr(e.target.value) }));
  }
  $("mapLegendReset").addEventListener("click", () => legend({ relative: null }));

  return { setMap, sync, loadExample, useDataset, reportOf, layerName, panelName, get map() { return map; } };
}
