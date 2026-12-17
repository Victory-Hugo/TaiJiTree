// Side bar of imported geographic layers (shapefiles, GeoTIFFs): the data source of the active layer (file, coordinate
// system, problems, choosing the file again) and the style of the layer. Files are read in this browser only.
import { NA_CATEGORY } from "./map.js";
import { categoriesOf } from "./geostyle.js";
import { colorValue } from "./colorpicker.js";

const MiB = 2 ** 20;
const fmtSize = (n) => (n >= MiB ? `${(n / MiB).toFixed(1)} MiB` : `${Math.max(1, Math.round(n / 1024))} KiB`);
const fmtNum = (x) => String(Number(Number(x).toPrecision(6)));
const isCustom = (p) => p != null && typeof p === "object";
const paletteValue = (p) => (isCustom(p) ? "__custom" : (p ?? ""));

export function setupGeoUi({ $, t, hub, geo, getMap, sync, idle, setColor, mapping, option, numberOr }) {
  const map = () => getMap();
  const layer = () => map()?.layer() ?? null;
  const source = () => (layer() ? geo.get(layer().geo?.source) : null);
  const setError = (e) => {
    const box = $("mapGeoError");
    box.hidden = !e;
    box.textContent = e ? message(e) : "";
  };
  const message = (e) => {
    if (e?.code && typeof e.code === "string" && e.params) return t(`geo.err.${e.code}`, { ...e.params, hint: t(`geo.hint.${geo.mode}`) });
    return t("geo.err.unknown", { message: e?.message || String(e) });
  };
  const style = (patch) => {
    const l = layer();
    if (l) map().updateLayer(l.id, { style: patch });
    sync();
  };

  // ---- adding and binding files ----
  let busy = false;
  async function addFrom(type, files) {
    if (!files.length || busy || !map()) return;
    busy = true;
    $("mapGeoBusy").hidden = false;
    setError(null);
    let id = null;
    try {
      id = await geo.importFiles(files);
      const src = geo.get(id);
      if (src.kind !== type) {
        geo.remove(id);
        id = null;
        throw Object.assign(new Error("kind"), { code: "wrongKindForLayer", params: { expected: t(`map2.glyph.${type}`) } });
      }
      map().addGeoLayer(type, id);
    } catch (e) {
      setError(e);
    } finally {
      busy = false;
      $("mapGeoBusy").hidden = true;
      sync();
    }
  }
  const pick = (inputId, type) => {
    const input = $(inputId);
    input.value = "";
    input.onchange = () => addFrom(type, [...input.files]);
    input.click();
  };
  $("mapGeoBind").addEventListener("click", () => {
    const s = source();
    if (!s) return;
    const input = $("mapGeoFileBind");
    input.accept = s.kind === "raster" ? ".tif,.tiff,image/tiff" : ".zip,.shp,.shx,.dbf,.prj,.cpg";
    input.multiple = s.kind === "vector";
    input.value = "";
    input.onchange = async () => {
      setError(null);
      try {
        await geo.bind(s.id, [...input.files]);
      } catch (e) {
        setError(e);
      }
      sync();
    };
    input.click();
  });
  // Chromium browsers can read a folder the user picks; the files that belong to the shapefile are taken from it by name.
  $("mapGeoSiblings").addEventListener("click", async () => {
    const s = source();
    if (!s || s.kind !== "vector") return;
    setError(null);
    try {
      const dir = await window.showDirectoryPicker({ id: "taijitree-geo" });
      const files = [];
      for await (const [name, h] of dir.entries()) {
        const m = /^(.*)\.(shp|shx|dbf|prj|cpg)$/i.exec(name);
        if (h.kind === "file" && m && m[1].toLowerCase() === s.name.toLowerCase()) files.push(await h.getFile());
      }
      if (!files.some((f) => /\.shp$/i.test(f.name))) throw Object.assign(new Error("shp"), { code: "shpMissing", params: {} });
      await geo.bind(s.id, files);
    } catch (e) {
      if (e?.name !== "AbortError") setError(e);
    }
    sync();
  });
  $("mapGeoCrs").addEventListener("change", async (e) => {
    const s = source();
    const crs = e.target.value;
    if (!s || !crs) return;
    setError(null);
    try {
      await geo.assumeCrs(s.id, crs);
    } catch (err) {
      setError(err);
    }
    sync();
  });
  $("mapGeoEncoding").addEventListener("change", async (e) => {
    const s = source();
    if (!s || s.kind !== "vector") return;
    setError(null);
    try {
      await geo.reread(s.id, { encoding: e.target.value || null });
    } catch (err) {
      setError(err);
    }
    sync();
  });
  $("mapGeoFit").addEventListener("click", () => layer() && map().fitLayer(layer().id));
  $("mapGeoName").addEventListener("change", (e) => {
    if (layer()) map().updateLayer(layer().id, { name: e.target.value });
    sync();
  });

  // ---- the data source group ----
  const kv = (rows) => {
    const dl = $("mapGeoInfo");
    dl.replaceChildren(...rows.flatMap(([k, v]) => [Object.assign(document.createElement("dt"), { textContent: k }), Object.assign(document.createElement("dd"), { textContent: v })]));
  };
  function noteLines(l, s) {
    const lines = [];
    if (!s) return [t("geo.sourceGone")];
    if (s.status === "missing") lines.push(t("geo.missing", { files: s.files.join(", ") || s.name, path: s.path ? ` (${s.path})` : "" }));
    if (s.status === "crs") lines.push(t("geo.crsNeeded"));
    for (const w of s.warnings ?? []) lines.push(t(`geo.warn.${w.code}`, w.code === "derived" ? { ...w, summary: t(`geo.derived.${w.kind}`, w) } : w));
    for (const i of map().geoMarksOf(l).issues ?? []) lines.push(t(`geo.issue.${i.code}`, i));
    const err = map().rasters.get(l.id)?.error;
    if (err) lines.push(message(err));
    return lines;
  }
  function syncData(l, s) {
    $("mapGeoTag").textContent = map().geoName(l);
    idle($("mapGeoName"), l.name ?? "");
    $("mapGeoName").placeholder = s?.name ?? "";
    const rows = [];
    if (s) {
      rows.push([t("geo.file"), s.files.join(", ")]);
      rows.push([t("geo.size"), fmtSize(s.size)]);
      rows.push([t("geo.fingerprint"), s.fingerprint ?? "—"]);
      rows.push([t("geo.crs"), s.crs.kind === "none" ? (s.assumedCrs ? `${s.assumedCrs} (${t("geo.assumed")})` : t("geo.crsNone")) : `${s.crs.name ?? s.crs.epsg ?? t(`geo.crs.${s.crs.kind}`)}${s.assumedCrs ? ` (${t("geo.assumed")})` : ""}`]);
      if (s.extent) rows.push([t("geo.extent"), s.extent.map((v) => fmtNum(v)).join(", ")]);
      if (s.kind === "vector") {
        const m = s.summary;
        rows.push([t("geo.geometry"), t(`geo.geometry.${m.geometry}`)], [t("geo.features"), String(m.n)], [t("geo.vertices"), String(m.vertices)], [t("geo.fields"), String(m.fields.length)]);
        if (m.encoding) rows.push([t("geo.encoding"), m.encoding]);
      } else {
        const m = s.summary;
        rows.push([t("geo.pixels"), `${m.width} × ${m.height}`], [t("geo.bands"), `${m.bands} (${m.dtype})`], [t("geo.nodata"), m.nodata == null ? "—" : fmtNum(m.nodata)], [t("geo.structure"), `${t(`geo.structure.${m.structure}`)}, ${m.compression}${m.overviews ? `, ${t("geo.overviews", { n: m.overviews })}` : ""}${m.bigtiff ? ", BigTIFF" : ""}`]);
      }
    }
    kv(rows);
    const lines = noteLines(l, s);
    $("mapGeoNote").hidden = !lines.length;
    $("mapGeoNote").textContent = lines.join("\n");
    $("mapGeoCrsRow").hidden = !(s?.status === "crs" || s?.assumedCrs);
    $("mapGeoCrs").value = s?.status === "crs" ? "" : s?.assumedCrs ?? "";
    $("mapGeoBind").hidden = !s || s.status !== "missing";
    $("mapGeoSiblings").hidden = !(typeof window.showDirectoryPicker === "function" && s?.kind === "vector" && s.status !== "missing" && s.warnings?.some((w) => w.code === "dbfMissing"));
    $("mapGeoFit").disabled = !s?.extent;
    $("mapGeoEncodingRow").hidden = !(s?.kind === "vector" && s.status === "ready" && s.summary.fields.length);
    $("mapGeoEncoding").value = s?.encoding ?? "";
  }

  // ---- style ----
  const columnOf = (s, name) => s?.data?.columns?.find((c) => c.name === name);
  function fillSelect(sel, values, current, blank) {
    const want = (blank ? [["", blank]] : []).concat(values.map((v) => (Array.isArray(v) ? v : [v, v])));
    if ([...sel.options].map((o) => `${o.value}\u0001${o.textContent}`).join("\u0000") !== want.map((x) => x.join("\u0001")).join("\u0000")) sel.replaceChildren(...want.map(([v, x]) => option(v, x)));
    sel.value = current ?? "";
  }
  function fillPalette(select, spec, kind) {
    const sig = [JSON.stringify(spec), t("map.paletteDefault"), mapping.paletteRev()].join("|");
    if (select.dataset.sig !== sig) {
      mapping.fillPalette(select, { palette: spec }, kind);
      select.dataset.sig = sig;
    }
    select.value = paletteValue(spec);
    mapping.paintPalette(select);
  }
  function syncVector(l, s) {
    const st = l.style;
    const geometry = s?.summary?.geometry;
    const cols = s?.data?.columns ?? [];
    const numeric = cols.filter((c) => c.type === "numeric");
    const colorBy = st.colorBy;
    $("mapGeoColorBy").value = colorBy;
    for (const o of $("mapGeoColorBy").options) o.disabled = (o.value === "category" && !cols.length) || (o.value === "value" && !numeric.length);
    $("mapGeoFieldRow").hidden = colorBy === "none";
    fillSelect($("mapGeoField"), (colorBy === "value" ? numeric : cols).map((c) => c.name), st.field, "");
    $("mapGeoColorRow").hidden = colorBy !== "none";
    setColor($("mapGeoColor"), st.color);
    $("mapGeoPaletteRow").hidden = colorBy !== "category";
    $("mapGeoValuePaletteRow").hidden = colorBy !== "value";
    $("mapGeoNaRow").hidden = colorBy === "none";
    setColor($("mapGeoNa"), st.naColor);
    fillPalette($("mapGeoPalette"), st.palette, "discrete");
    fillPalette($("mapGeoValuePalette"), st.valuePalette, "continuous");
    $("mapGeoShapeRow").hidden = geometry !== "point";
    $("mapGeoSizeRow").hidden = geometry !== "point";
    $("mapGeoShape").value = st.shape;
    $("mapGeoBorderRow").hidden = geometry === "line";
    setColor($("mapGeoBorder"), st.border);
    idle($("mapGeoSize"), st.size);
    idle($("mapGeoAlpha"), st.alpha);
    idle($("mapGeoLinewidth"), st.linewidth);
  }
  const bandNames = (s) => Array.from({ length: s?.summary?.bands ?? 1 }, (_, i) => [String(i + 1), t("geo.bandN", { n: i + 1 })]);
  function syncRaster(l, s) {
    const st = l.style;
    const marks = s?.status === "ready" ? map().geoMarksOf(l) : null;
    const mode = marks?.style?.mode ?? (st.mode === "auto" ? "continuous" : st.mode);
    $("mapGeoMode").value = st.mode;
    $("mapGeoModeNow").hidden = st.mode !== "auto";
    $("mapGeoModeNow").textContent = t("geo.modeNow", { mode: t(`geo.mode.${mode}`) });
    const nb = s?.summary?.bands ?? 1;
    for (const o of $("mapGeoMode").options) o.disabled = o.value === "rgb" && nb < 3;
    const used = marks?.style?.bands ?? [0];
    $("mapGeoBandRow").hidden = mode === "rgb";
    $("mapGeoRgbRow").hidden = mode !== "rgb";
    fillSelect($("mapGeoBand"), bandNames(s), String(used[0] + 1));
    ["R", "G", "B"].forEach((c, i) => fillSelect($(`mapGeoBand${c}`), bandNames(s), String((used[i] ?? i) + 1)));
    const cont = mode === "continuous";
    $("mapGeoRangeRow").hidden = mode === "categorical";
    const auto = s?.stats?.bands?.[used[0]];
    idle($("mapGeoMin"), st.range?.[0] ?? "");
    idle($("mapGeoMax"), st.range?.[1] ?? "");
    $("mapGeoMin").placeholder = auto?.min != null ? fmtNum(auto.min) : "";
    $("mapGeoMax").placeholder = auto?.max != null ? fmtNum(auto.max) : "";
    $("mapGeoRPaletteRow").hidden = !cont;
    $("mapGeoRCatPaletteRow").hidden = mode !== "categorical";
    fillPalette($("mapGeoRValuePalette"), st.valuePalette, "continuous");
    fillPalette($("mapGeoRPalette"), st.palette, "discrete");
    idle($("mapGeoRAlpha"), st.alpha);
    $("mapGeoResample").value = st.resample;
    idle($("mapGeoNodata"), st.nodata ?? "");
    $("mapGeoNodata").placeholder = s?.summary?.nodata == null ? "" : fmtNum(s.summary.nodata);
  }

  function syncLayer(l) {
    const s = geo.get(l.geo.source);
    syncData(l, s);
    $("mapGeoVector").hidden = l.type !== "vector";
    $("mapGeoRaster").hidden = l.type !== "raster";
    if (l.type === "vector") syncVector(l, s);
    else syncRaster(l, s);
  }

  // ---- style controls ----
  const num = (id, key, lo, hi) =>
    $(id).addEventListener("change", (e) => {
      const v = numberOr(e.target.value);
      if (v != null) style({ [key]: Math.min(hi, Math.max(lo, v)) });
      else sync();
    });
  $("mapGeoColorBy").addEventListener("change", (e) => {
    const s = source();
    const cols = s?.data?.columns ?? [];
    const by = e.target.value;
    // Categories by default from a text column, values from a numeric one.
    const pool = by === "value" ? cols.filter((c) => c.type === "numeric") : by === "category" ? [...cols.filter((c) => c.type !== "numeric"), ...cols.filter((c) => c.type === "numeric")] : cols;
    const keep = by !== "none" && pool.some((c) => c.name === layer().style.field) ? layer().style.field : (pool[0]?.name ?? null);
    style({ colorBy: by, field: by === "none" ? layer().style.field : keep });
  });
  $("mapGeoField").addEventListener("change", (e) => style({ field: e.target.value || null }));
  $("mapGeoColor").addEventListener("change", (e) => style({ color: colorValue(e.target) }));
  $("mapGeoBorder").addEventListener("change", (e) => style({ border: colorValue(e.target) }));
  $("mapGeoNa").addEventListener("input", (e) => style({ naColor: colorValue(e.target) }));
  $("mapGeoShape").addEventListener("change", (e) => style({ shape: e.target.value }));
  num("mapGeoSize", "size", 0.1, 50);
  num("mapGeoAlpha", "alpha", 0, 1);
  num("mapGeoLinewidth", "linewidth", 0, 5);
  num("mapGeoRAlpha", "alpha", 0, 1);
  $("mapGeoMode").addEventListener("change", (e) => style({ mode: e.target.value, bands: null, range: null }));
  $("mapGeoBand").addEventListener("change", (e) => style({ bands: [Number(e.target.value)] }));
  for (const c of ["R", "G", "B"]) $(`mapGeoBand${c}`).addEventListener("change", () => style({ bands: ["R", "G", "B"].map((x) => Number($(`mapGeoBand${x}`).value)) }));
  const range = () => {
    const lo = numberOr($("mapGeoMin").value);
    const hi = numberOr($("mapGeoMax").value);
    // The range applies once both ends are given; one end alone is kept as typed until the other comes.
    if (lo == null && hi == null) return style({ range: null });
    if (lo == null || hi == null) return;
    style({ range: lo < hi ? [lo, hi] : null });
  };
  $("mapGeoMin").addEventListener("change", range);
  $("mapGeoMax").addEventListener("change", range);
  $("mapGeoResample").addEventListener("change", (e) => style({ resample: e.target.value }));
  $("mapGeoNodata").addEventListener("change", (e) => style({ nodata: numberOr(e.target.value) }));

  const paletteChange = (id, key, kind, levels) =>
    $(id).addEventListener("change", (e) => {
      const v = e.target.value;
      if (v === "__custom") return;
      const st = layer().style;
      if (mapping.isPaletteAction(v)) {
        return mapping.paletteAction(e.target, v, {
          kind,
          palette: st[key],
          naColor: st.naColor ?? "#7F7F7F",
          naDefault: "#7F7F7F",
          levels,
          apply: (patch) => style({ ...(patch.palette !== undefined ? { [key]: patch.palette } : {}), ...(patch.naColor !== undefined && layer().type === "vector" ? { naColor: patch.naColor } : {}) }),
        });
      }
      style({ [key]: v || null });
    });
  const vectorLevels = () => {
    const col = columnOf(source(), layer()?.style.field);
    return col ? categoriesOf(col).levels.filter((c) => c !== NA_CATEGORY).map((label) => ({ label })) : [];
  };
  const rasterLevels = () => (source()?.stats?.bands?.[(map().geoMarksOf(layer()).style?.bands ?? [0])[0]]?.classes ?? []).map((v) => ({ label: String(v) }));
  paletteChange("mapGeoPalette", "palette", "discrete", vectorLevels);
  paletteChange("mapGeoValuePalette", "valuePalette", "continuous", () => []);
  paletteChange("mapGeoRValuePalette", "valuePalette", "continuous", () => []);
  paletteChange("mapGeoRPalette", "palette", "discrete", rasterLevels);

  return {
    sync: syncLayer,
    addVector: () => pick("mapGeoFileVector", "vector"),
    addRaster: () => pick("mapGeoFileRaster", "raster"),
    addFrom,
    setError,
  };
}
