import { ALL_ROW, FILTER_OPS, PIVOT_FUNCTIONS, cladeNumberFormat, delimitedRows, pivotClades, summarizeClades } from "./clades.js";
import { fmtNum } from "./legend.js";
import { createMultiSelect } from "./multiselect.js";
import { workbookBytes } from "./xlsxwrite.js";

const ROW_LIMIT = 500;
const NEEDS_VALUES = PIVOT_FUNCTIONS.filter((f) => f !== "count" && f !== "prop");
const NO_VALUE_OPS = new Set(["missing", "present"]);

// The "collapsed clades" page of the data centre: the summary table and the pivot table. Tables are computed when shown and
// kept until the clades, the data or the settings change; the export reads the same table.
export function createCladePanel({ $, t, el, option, data, app: first, root, download, baseName }) {
  let app = first;
  const view = { source: undefined, mode: "summary", vars: null, rows: "clade_id", cols: "", group: "", values: "", fun: "count", filter: [], sortBy: "", desc: false, format: "auto", digits: 2 };
  let cache = null;
  const defaultVars = (fields) => fields.slice(0, 3).map((f) => f.name);
  const currentVars = () => view.vars ?? defaultVars(app.cladeFields(currentSource(sources())));
  const varPicker = createMultiSelect({
    id: "dvCladeVarPicker",
    root,
    body: root.body ?? document.body,
    current: currentVars,
    onChange(list) {
      view.vars = list;
      render();
    },
    text: {
      summary: (n, names) => (n ? t("ms.summary", { n, names: names.join(t("ui.listSep")) }) : t("ms.none")),
      search: () => t("extra.searchColumns"),
      selectAll: (n) => t("ms.selectAll", { n }),
      clear: () => t("ms.clear"),
      empty: () => t("ui.noMatch"),
    },
  });
  varPicker.el.dataset.i18nAria = "clade.vars";
  $("dvCladeVars").replaceChildren(varPicker.el);

  // Data tables of the figure, then the attributes of the tree when it has any.
  function sources() {
    const out = data.list().map((x) => ({ id: data.local(app, x.id), label: x.label })).filter((x) => x.id != null);
    if (app.meta) out.push({ id: null, label: t("clade.treeAttrs") });
    return out;
  }
  function currentSource(list) {
    if (!list.some((x) => x.id === view.source)) view.source = list[0]?.id ?? null;
    return view.source;
  }

  const config = () => ({
    rows: view.rows,
    cols: view.cols || null,
    group: view.group || null,
    values: view.values || null,
    fun: view.fun,
    filter: view.filter.filter((c) => c.field && (NO_VALUE_OPS.has(c.op) || (c.value ?? "") !== "")),
    sort: view.sortBy ? { by: view.sortBy, desc: view.desc } : null,
  });

  // The table of the current settings: { columns, rows }, or null with `problem` set.
  function table() {
    const tree = app.tree;
    if (!tree) return null;
    const source = currentSource(sources());
    const meta = app.metaOf(source);
    const fields = app.cladeFields(source);
    const names = new Set(fields.map((f) => f.name));
    if (view.vars) view.vars = view.vars.filter((v) => names.has(v));
    const vars = view.vars ?? defaultVars(fields);
    const key = JSON.stringify([app.cladeRev, view.mode, vars, config(), source]);
    if (cache?.key === key && cache.tree === tree && cache.meta === meta) return cache.result;
    const entries = app.clades();
    let result;
    try {
      if (view.mode === "summary") result = summarizeClades(tree, entries, fields.filter((f) => vars.includes(f.name)));
      else if (NEEDS_VALUES.includes(view.fun) && !view.values) result = { columns: [], rows: [], problem: t("clade.needValues") };
      else result = pivotClades(tree, entries, fields, config());
    } catch (e) {
      result = { columns: [], rows: [], problem: e.message };
    }
    cache = { key, tree, meta, result };
    return result;
  }

  const fillSelect = (sel, options, value) => {
    const sig = JSON.stringify(options);
    if (sel.dataset.sig !== sig) {
      sel.replaceChildren(...options.map(([v, text]) => option(v, text)));
      sel.dataset.sig = sig;
    }
    sel.value = value;
  };

  function renderFilters(fieldOptions) {
    const box = $("dvCladeFilters");
    box.replaceChildren(...view.filter.map((c, i) => {
      const row = el("div", "clade-filter");
      const field = document.createElement("select");
      field.setAttribute("aria-label", t("clade.filterField"));
      fillSelect(field, fieldOptions, c.field);
      field.addEventListener("change", () => ((c.field = field.value), render()));
      const op = document.createElement("select");
      op.setAttribute("aria-label", t("clade.filterOp"));
      fillSelect(op, FILTER_OPS.map((o) => [o, t(`clade.op.${o}`)]), c.op);
      op.addEventListener("change", () => ((c.op = op.value), render()));
      const value = document.createElement("input");
      value.type = "text";
      value.value = c.value ?? "";
      value.hidden = NO_VALUE_OPS.has(c.op);
      value.setAttribute("aria-label", t("clade.filterValue"));
      value.addEventListener("change", () => ((c.value = value.value), render()));
      const del = el("button", "icon-btn small");
      del.type = "button";
      del.title = t("clade.filterRemove");
      del.setAttribute("aria-label", t("clade.filterRemove"));
      del.innerHTML = '<svg class="ic"><use href="#i-close"/></svg>';
      del.addEventListener("click", () => (view.filter.splice(i, 1), render()));
      row.append(field, op, value, del);
      return row;
    }));
  }

  const numberFormat = (result) => cladeNumberFormat(result.columns, view.mode === "pivot" ? view.fun : null, { mode: view.format, digits: view.digits }, fmtNum);

  // The table as a file sheet: the values in full, with the chosen format for Excel to show them in.
  function sheet() {
    const result = table();
    if (!result || result.problem) return null;
    return { columns: result.columns, rows: result.rows, formats: numberFormat(result).excel };
  }

  // Text files hold what the table shows.
  function exportTable() {
    const s = sheet();
    if (!s) return;
    const kind = $("dvCladeExportFormat").value;
    const name = `${baseName()}.clade-${view.mode}.${kind}`;
    if (kind === "xlsx") return download(new Blob([workbookBytes([{ name: view.mode === "pivot" ? "Pivot Table" : "Clade Summary", ...s }])], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name);
    const f = numberFormat(s);
    const rows = s.rows.map((row) => row.map((x, j) => f.text(x, j)));
    download(new Blob([delimitedRows(s.columns, rows, kind === "csv" ? "," : "\t")], { type: `${kind === "csv" ? "text/csv" : "text/tab-separated-values"};charset=utf-8` }), name);
  }

  function renderTable(result) {
    const box = $("dvCladeTable");
    if (result.problem) return box.replaceChildren(el("p", "dv-hint warn", result.problem));
    const format = numberFormat(result);
    const cellText = (x, j) => (result.columns[j] === "state" && x ? t(`clade.state.${x}`) : format.text(x, j));
    const table = el("table", "dv-clade-table");
    const head = el("tr");
    head.append(...result.columns.map((c, j) => Object.assign(el("th", result.rows.some((r) => typeof r[j] === "number") ? "num" : null, c), { title: c })));
    const thead = el("thead");
    thead.append(head);
    const body = el("tbody");
    for (const row of result.rows.slice(0, ROW_LIMIT)) {
      const tr = el("tr", row[0] === ALL_ROW ? "total" : null);
      tr.append(...row.map((x, j) => el("td", typeof x === "number" ? "num" : null, cellText(x, j))));
      body.append(tr);
    }
    table.append(thead, body);
    box.replaceChildren(table);
    if (result.rows.length > ROW_LIMIT) box.append(el("p", "dv-hint", t("clade.limit", { shown: ROW_LIMIT, total: result.rows.length })));
  }

  function render() {
    if (!app.tree) return;
    const list = sources();
    const source = currentSource(list);
    fillSelect($("dvCladeData"), list.map((x, i) => [String(i), x.label]), String(Math.max(0, list.findIndex((x) => x.id === source))));
    $("dvCladeData").disabled = list.length < 2;
    for (const b of $("dvCladeMode").querySelectorAll("button")) {
      const pressed = b.dataset.mode === view.mode;
      b.setAttribute("aria-pressed", String(pressed));
      b.classList.toggle("on", pressed);
    }
    const fields = app.cladeFields(source);
    $("dvCladeNoData").hidden = fields.length > 0;
    const pivot = view.mode === "pivot";
    $("dvCladeVarsBox").hidden = pivot || !fields.length;
    $("dvCladePivot").hidden = !pivot;
    $("dvCladeAddFilter").hidden = !pivot;
    $("dvCladeFormat").value = view.format;
    $("dvCladeDigits").value = String(view.digits);
    $("dvCladeDigitsRow").hidden = view.format === "auto";
    if (!pivot) varPicker.sync(fields.map((f) => ({ value: f.name, label: f.name, detail: t(f.kind === "num" ? "map.num" : "map.cat") })), view.vars ?? defaultVars(fields));
    else {
      const named = fields.map((f) => [f.name, f.name]);
      const dims = [["clade_id", t("clade.field.clade")], ...named];
      const none = [["", t("clade.none")]];
      if (![...dims.map((d) => d[0])].includes(view.rows)) view.rows = "clade_id";
      for (const key of ["cols", "group"]) if (view[key] && !dims.some((d) => d[0] === view[key])) view[key] = "";
      if (view.values && !named.some((d) => d[0] === view.values)) view.values = "";
      view.filter = view.filter.filter((c) => dims.some((d) => d[0] === c.field));
      fillSelect($("dvCladeRows"), dims, view.rows);
      fillSelect($("dvCladeCols"), [...none, ...dims], view.cols);
      fillSelect($("dvCladeGroup"), [...none, ...dims], view.group);
      fillSelect($("dvCladeValues"), [...none, ...named], view.values);
      fillSelect($("dvCladeFun"), PIVOT_FUNCTIONS.map((f) => [f, t(`clade.fun.${f}`)]), view.fun);
      renderFilters(dims);
    }
    const result = table();
    if (pivot) {
      const known = result.columns.includes(view.sortBy);
      if (!known && !result.problem) view.sortBy = "";
      fillSelect($("dvCladeSort"), [...[["", t("clade.none")]], ...result.columns.map((c) => [c, c])], view.sortBy);
      $("dvCladeDesc").checked = view.desc;
    }
    renderTable(result);
  }

  const bindSelect = (id, key) => $(id).addEventListener("change", (e) => {
    view[key] = e.target.value;
    render();
  });
  bindSelect("dvCladeRows", "rows");
  bindSelect("dvCladeCols", "cols");
  bindSelect("dvCladeGroup", "group");
  bindSelect("dvCladeValues", "values");
  bindSelect("dvCladeFun", "fun");
  bindSelect("dvCladeSort", "sortBy");
  $("dvCladeDesc").addEventListener("change", (e) => {
    view.desc = e.target.checked;
    render();
  });
  $("dvCladeData").addEventListener("change", (e) => {
    view.source = sources()[Number(e.target.value)]?.id ?? null;
    view.vars = null;
    render();
  });
  $("dvCladeMode").addEventListener("click", (e) => {
    const mode = e.target.closest("button")?.dataset.mode;
    if (mode) {
      view.mode = mode;
      render();
    }
  });
  bindSelect("dvCladeFormat", "format");
  $("dvCladeDigits").addEventListener("change", (e) => {
    view.digits = Math.min(10, Math.max(0, Math.round(Number(e.target.value)) || 0));
    render();
  });
  $("dvCladeExportRun").addEventListener("click", exportTable);
  $("dvCladeAddFilter").addEventListener("click", () => {
    view.filter.push({ field: "clade_id", op: "eq", value: "" });
    render();
  });

  return {
    render,
    table,
    sheet,
    settings: () => ({ ...view, filter: view.filter.map((c) => ({ ...c })) }),
    configure: (patch) => {
      Object.assign(view, patch);
      render();
    },
    setApp(next) {
      app = next;
      cache = null;
    },
  };
}
