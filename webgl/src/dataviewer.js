// Data centre: collapsible panel to the right of the plot with the figure's phylogenetic trees, its datasets and the
// relations between panels. It takes part in updates only while open. It takes part in updates only while open; tables are rendered virtually for visible rows and columns,
// cell edits go to a draft first, and "Apply" refreshes only the layers depending on those columns (no relayout).
import { t } from "./i18n.js";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, TableEditor, keyIssues, pageWindow, tableToCsv, zipStore } from "./datatable.js";
import { fmtNum } from "./legend.js";
import { idOf, labelOf } from "./model.js";
import { META_TYPES, nodeInfo, nodeInfoText } from "./nodeinfo.js";
import { placePopup } from "./selectmenu.js";
import { createCladePanel } from "./cladepanel.js";

const ROW_H = 28;
const HEAD_H = 58;
const NUM_W = 54;
const MIN_W = 56;
const MAX_W = 520;
const OVERSCAN = 4;
const KEY_CHECK_MS = 250;
const WIDTH_KEY = "taijitree.dataViewerWidth";
const HEIGHT_KEY = "taijitree.dataViewerHeight";
const MAX_KEY = "taijitree.dataViewerMax";
const MIN_PANEL = 280;
const MIN_PANEL_H = 320;

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const option = (value, text) => Object.assign(document.createElement("option"), { value, textContent: text });
const fmt = new Intl.NumberFormat("en-US");

// Tree keys a data key can match: tip labels, or node numbers (all nodes when `all`).
const keyCache = new WeakMap();
function treeKeySet(tree, treeBy, all) {
  let per = keyCache.get(tree);
  if (!per) keyCache.set(tree, (per = new Map()));
  const id = `${treeBy}:${all}`;
  if (!per.has(id)) {
    const set = new Set();
    const end = all ? tree.N : tree.n;
    for (let v = 0; v < end; v++) {
      const k = treeBy === "node" ? String(idOf(tree, v)) : labelOf(tree, v);
      if (k != null && k !== "") set.add(k);
    }
    per.set(id, set);
  }
  return per.get(id);
}

// `data` is the figure's data hub as the panel uses it: the datasets, what reads them, import, edit and removal; `app` is
// the tree panel the joins and key checks refer to.
export function createDataViewer({ root, app: first, download, baseName, scriptFiles, data, copyText, locateNode }) {
  let app = first;
  let treeApp = first;
  const $ = (id) => root.getElementById(id);
  const panel = $("dataViewer");
  const scroll = $("dvScroll");
  const head = $("dvHead");
  const body = $("dvBody");
  const rowsBox = $("dvRows");
  const editorBox = $("dvEditor");
  const states = new Map();
  let active = null;
  let opened = false;
  let sel = null;
  let editing = null;
  let frame = 0;
  let keyTimer = 0;
  let searchTimer = 0;
  let report = [];

  let pageSize = DEFAULT_PAGE_SIZE;
  const TABS = [["dvTabTree", "tree"], ["dvTabExtra", "extra"], ["dvTabLinks", "links"]];
  let tab = "tree";
  let treeKey = "info";
  const clades = createCladePanel({ $, t, el, option, data, app: first, root, download, baseName });

  // A table of the tree file (read-only) or a dataset of the figure (editable), by id.
  const infoOf = (id) => {
    if (id?.startsWith("tree:")) {
      const x = treeApp.treeTables().find((y) => y.id === id);
      return x ? { id: x.id, label: t(`dv.tree.${x.key}`), name: x.key, fileName: x.key, readonly: true, table: x.table } : null;
    }
    return data.list().find((x) => x.id === id) ?? null;
  };
  const activeId = () => (tab === "tree" ? `tree:${treeKey}` : tab === "extra" ? active : null);
  // Id of the dataset's table in the tree panel the joins refer to.
  const lid = (id) => data.local(app, id);

  function stateOf(info) {
    let s = states.get(info.id);
    if (s && s.base !== info.table) s = null;
    if (!s) {
      s = { id: info.id, base: info.table, original: info.table, editor: new TableEditor(info.table), widths: null, offsets: null, top: 0, left: 0, page: 0, readonly: !!info.readonly };
      states.set(info.id, s);
    }
    return s;
  }
  const current = () => {
    const info = activeId() && infoOf(activeId());
    return info ? { info, s: stateOf(info) } : null;
  };

  function layoutColumns(s) {
    const cols = s.editor.table.columns;
    if (!s.widths) s.widths = cols.map((c) => Math.min(220, Math.max(88, c.name.length * 9 + 54)));
    s.offsets = new Float64Array(cols.length + 1);
    for (let j = 0; j < cols.length; j++) s.offsets[j + 1] = s.offsets[j] + s.widths[j];
  }
  const totalWidth = (s) => NUM_W + s.offsets[s.offsets.length - 1];

  // ---- Table list and info ----

  const dim = (info) => t("dv.size", { rows: fmt.format(info.table.nrow), cols: info.table.columns.length });
  // What reads a dataset, panel by panel: mappings, layers, map sites and links.
  const layersUsing = (info) => data.uses(info.id).map((u) => t("dc.useLine", u));

  // ---- Tabs and table list ----

  function renderTabs() {
    for (const [id, key] of TABS) $(id).setAttribute("aria-selected", String(tab === key));
    $("dvPaneTree").hidden = tab !== "tree";
    $("dvPaneExtra").hidden = tab !== "extra";
    $("dvPaneLinks").hidden = tab !== "links";
    const n = data.list().length;
    $("dvExtraCount").textContent = n ? String(n) : "";
    const links = data.links().length;
    $("dvLinksCount").textContent = links ? String(links) : "";
    const hasClades = !!treeApp.tree && treeApp.clades().length > 0;
    if (treeKey === "clades" && !hasClades) treeKey = "info";
    for (const b of $("dvTreeSeg").querySelectorAll("button")) {
      b.setAttribute("aria-pressed", String(b.dataset.tree === treeKey));
      if (b.dataset.tree === "clades") b.hidden = !hasClades;
    }
    const trees = data.trees();
    $("dvTreePanelRow").hidden = trees.length < 2;
    if (trees.length > 1) {
      const sel = $("dvTreePanel");
      if (sel.childElementCount !== trees.length || [...sel.options].some((o, i) => o.textContent !== trees[i].label)) sel.replaceChildren(...trees.map((x, i) => option(String(i), x.label)));
      sel.value = String(Math.max(0, trees.findIndex((x) => x.app === treeApp)));
    }
  }

  // ---- Dataset dropdown: current name on one line, list popped up at document level (not clipped by dialogs), switch and delete ----

  const picker = $("dvPicker");
  let menu = null;

  const marks = (info) => {
    const st = states.get(info.id);
    return info.table.edited || st?.editor.dirty ? "●" : "";
  };

  function renderPicker() {
    const infos = data.list();
    const cur = infos.find((x) => x.id === active);
    $("dvPickerName").textContent = cur ? cur.label : t("dv.noTable");
    $("dvPickerMark").textContent = cur ? marks(cur) : "";
    picker.disabled = !infos.length;
    picker.title = cur ? `${cur.fileName} · ${dim(cur)}` : "";
    if (!infos.length) closePicker();
    else if (menu) buildMenu();
  }

  function buildMenu() {
    const infos = data.list();
    menu.replaceChildren(
      ...infos.map((info) => {
        const chip = el("div", "dv-chip");
        chip.setAttribute("role", "presentation");
        chip.dataset.id = info.id;
        const pick = el("button", "dv-pick");
        pick.type = "button";
        pick.setAttribute("role", "option");
        pick.dataset.pick = info.id;
        pick.setAttribute("aria-pressed", String(info.id === active));
        pick.setAttribute("aria-selected", String(info.id === active));
        pick.title = `${info.fileName} · ${dim(info)}`;
        pick.append(el("span", "dv-name", info.label), el("span", "dv-join-mark", marks(info)));
        const del = el("button", "icon-btn small dv-del");
        del.type = "button";
        del.dataset.remove = info.id;
        del.title = t("dv.remove");
        del.setAttribute("aria-label", `${t("dv.remove")}: ${info.label}`);
        del.innerHTML = '<svg class="ic"><use href="#i-close"/></svg>';
        chip.append(pick, del);
        return chip;
      })
    );
    placePopup(menu, picker, document.body, { minWidth: picker.getBoundingClientRect().width });
  }

  function closePicker() {
    if (!menu) return;
    menu.remove();
    menu = null;
    picker.setAttribute("aria-expanded", "false");
    window.removeEventListener("pointerdown", outsidePicker, true);
  }
  function outsidePicker(e) {
    const path = e.composedPath();
    if (!path.includes(menu) && !path.includes(picker)) closePicker();
  }
  function openPicker() {
    if (menu || picker.disabled) return;
    menu = el("div", "select-menu glass dv-menu");
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-label", t("dv.pick"));
    document.body.append(menu);
    picker.setAttribute("aria-expanded", "true");
    buildMenu();
    window.addEventListener("pointerdown", outsidePicker, true);
    (menu.querySelector('[aria-selected="true"]') ?? menu.querySelector(".dv-pick"))?.focus();
  }
  picker.addEventListener("click", () => (menu ? closePicker() : openPicker()));
  picker.addEventListener("keydown", (e) => {
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      openPicker();
    }
  });

  // Diagnostics of a join: match rate and duplicate, missing and unmatched keys.
  const pct = (a, b) => (b ? ((a / b) * 100).toFixed(1) : "0.0");
  const examples = (list) => list.map((k) => JSON.stringify(k)).join(", ");
  function joinLines(r, guess) {
    const out = [];
    const line = (level, key, params) => out.push({ level, text: t(key, params) });
    if (guess) line("warn", guess.code === "ambiguousKey" ? "data.guessAmbiguous" : "data.guessFailed", { columns: guess.columns?.join(", ") });
    if (!r) return out;
    const low = r.rate.total > 0 && r.rate.matched / r.rate.total < 0.6;
    line(low ? "warn" : "ok", r.rate.unit === "tips" ? "data.rateTips" : "data.rateNodes", { matched: fmt.format(r.rate.matched), total: fmt.format(r.rate.total), pct: pct(r.rate.matched, r.rate.total) });
    if (low) line("warn", "data.lowMatch");
    if (r.matchedInternal && r.treeBy === "label") line("ok", "data.internal", { n: fmt.format(r.matchedInternal) });
    if (r.duplicates.count) line("err", "data.duplicates", { n: fmt.format(r.duplicates.count), examples: examples(r.duplicates.examples) });
    if (r.error === "nameClash") line("err", "data.nameClash", { col: r.clash });
    if (r.unmatched.count) line("warn", "data.unmatched", { n: fmt.format(r.unmatched.count), examples: examples(r.unmatched.examples) });
    if (r.missingKeys) line("warn", "data.missingKeys", { n: fmt.format(r.missingKeys) });
    if (r.treeDuplicates) line("warn", "data.treeDuplicates", { n: fmt.format(r.treeDuplicates) });
    if (r.renamed?.length) line("ok", "data.renamed", { cols: r.renamed.join(", ") });
    if (r.dates?.length) line("ok", "data.dates", { cols: r.dates.join(", ") });
    return out;
  }

  // Join settings of the selected table: the diagnostics and the advanced key / join options.
  let joinNote = [];
  function renderDetail() {
    const c = tab === "extra" ? current() : null;
    $("dvDetail").hidden = !c;
    $("dvEmpty").hidden = data.list().length > 0;
    if (!c) return;
    const { info } = c;
    const table = info.table;
    if (root.activeElement !== $("dvName")) $("dvName").value = info.label;
    $("dvKind").title = $("dvKind").textContent = t("dc.kind", { format: (info.format ?? "").toUpperCase() || "—", rows: fmt.format(table.nrow), cols: table.columns.length, num: table.columns.filter((x) => x.type === "num").length });
    const uses = layersUsing(info);
    $("dvUses").replaceChildren(...(uses.length ? uses.map((u) => el("li", null, u)) : [el("li", "muted", t("dc.unused"))]));
    for (const m of data.maps()) if (m.dataset === info.id && m.report) $("dvUses").append(Object.assign(el("li", m.report.warn ? "warn" : "ok", t("dc.useLine", { panel: m.label, what: m.report.text })), { title: m.report.lines.join("\n") }));
    queueMicrotask(() => ($("dvKind").parentElement.title = [$("dvKind").textContent, ...[...$("dvUses").children].map((x) => x.textContent)].join("\n")));
    for (const l of data.links()) if (l.dataset === info.id) $("dvUses").append(el("li", l.report.warn ? "warn" : "ok", t("dc.useLine", { panel: t("dc.figure"), what: l.report.lines[0] ?? "" })));
    const local = lid(info.id);
    const trees = data.trees();
    $("dvJoinHint").textContent = trees.length > 1 ? t("dc.joinFor", { panel: trees.find((x) => x.app === app)?.label ?? "" }) : t("dv.join.hint");
    // Every table is joined by its own key (the recommended one until another is chosen); mappings name the table they read.
    const src = local != null ? app.tableJoin(local) : null;
    const opts = src?.opts ?? { treeBy: "label", dataBy: table.columns[0]?.name, join: "left" };
    $("metaSheetRow").hidden = !(table.sheets?.length > 1);
    if (table.sheets) $("metaSheet").replaceChildren(...table.sheets.map((n) => option(n, n)));
    if (table.sheet) $("metaSheet").value = table.sheet;
    $("metaDataBy").replaceChildren(...table.columns.map((x) => option(x.name, `${x.name} (${t(`dv.type.${x.type}`)})`)));
    $("metaDataBy").value = opts.dataBy ?? "";
    $("metaTreeBy").value = opts.treeBy;
    $("metaJoin").value = opts.join;
    $("metaJoinHelp").textContent = t(`data.join.${opts.join}`);
    const lines = joinNote.length ? joinNote : src ? (src.error ? [{ level: "err", text: t(`meta.err.${src.error}`) }] : joinLines(src.report, src.guess)) : [];
    $("metaReport").replaceChildren(...lines.map((r) => el("li", r.level, r.text)));
  }

  function renderInfo() {
    const c = current();
    if (!c) return;
    const { info, s } = c;
    const ed = s.editor;
    const shown = ed.viewCount === ed.nrow ? fmt.format(ed.nrow) : `${fmt.format(ed.viewCount)} / ${fmt.format(ed.nrow)}`;
    $("dvInfo").textContent = t("dv.info", { name: info.label, rows: shown, cols: ed.ncol });
    const n = ed.edits.size;
    $("dvDirty").textContent = info.readonly ? t("dv.readonly") : n ? t("dv.dirty", { n: fmt.format(n) }) : info.table.edited ? t("dv.applied") : t("dv.clean");
    $("dvDirty").classList.toggle("dirty", n > 0);
    $("dvDirty").title = info.readonly ? t("dv.tree.note") : "";
    $("dvCsv").title = t("dv.csvTip", { n: fmt.format(ed.nrow) });
    for (const b of $("dvViewer").querySelectorAll(".dv-edit-only")) b.hidden = !!info.readonly;
    $("dvUndo").disabled = !ed.undoStack.length;
    $("dvRedo").disabled = !ed.redoStack.length;
    $("dvApply").disabled = !n;
    $("dvRestore").disabled = !n && !info.table.edited;
  }

  function renderReport() {
    $("dvReport").replaceChildren(
      ...report.map((r) => {
        const li = el("li", r.level, r.text);
        return li;
      })
    );
    $("dvReport").hidden = !report.length;
  }

  // ---- Header ----

  function renderHead() {
    const c = current();
    if (!c) return;
    const { s } = c;
    const ed = s.editor;
    layoutColumns(s);
    const w = totalWidth(s);
    head.style.width = `${w}px`;
    body.style.width = `${w}px`;
    const cells = [el("div", "dv-hcell dv-num", "#")];
    cells[0].style.width = `${NUM_W}px`;
    ed.table.columns.forEach((col, j) => {
      const cell = el("div", "dv-hcell");
      cell.style.width = `${s.widths[j]}px`;
      cell.dataset.c = String(j);
      const top = el("button", "dv-hname");
      top.type = "button";
      top.title = t("dv.sortTip");
      const arrow = ed.sort?.c === j ? (ed.sort.dir === "asc" ? " ▲" : " ▼") : "";
      top.append(el("span", "dv-hlabel", col.name), el("span", `dv-type dv-type-${col.type}`, t(`dv.type.${col.type}`)), el("span", "dv-arrow", arrow));
      const filter = el("input", "dv-filter");
      filter.type = "text";
      filter.dataset.c = String(j);
      filter.placeholder = t("dv.filter");
      filter.setAttribute("aria-label", `${t("dv.filter")}: ${col.name}`);
      filter.value = ed.filters.get(j) ?? "";
      const grip = el("div", "dv-grip");
      grip.dataset.c = String(j);
      cell.append(top, filter, grip);
      cells.push(cell);
    });
    head.replaceChildren(...cells);
  }

  // ---- Virtual rendering ----

  function visibleColumns(s) {
    const x0 = scroll.scrollLeft - NUM_W;
    const x1 = x0 + scroll.clientWidth;
    const off = s.offsets;
    let lo = 0;
    let hi = off.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (off[mid + 1] <= x0) lo = mid + 1;
      else hi = mid;
    }
    const first = Math.min(lo, off.length - 2);
    let last = first;
    while (last + 1 < off.length - 1 && off[last + 1] < x1) last++;
    return [Math.max(0, first - 1), Math.min(off.length - 2, last + 1)];
  }

  function renderBody() {
    frame = 0;
    const c = current();
    if (!c) return;
    const { s } = c;
    const ed = s.editor;
    if (!s.offsets) layoutColumns(s);
    // Only the current page is laid out, and of it only the rows in view: `i` stays the row's index in the whole view.
    const { start, end } = pageOf(s);
    body.style.height = `${(end - start) * ROW_H}px`;
    $("dvNoRows").hidden = end > start;
    $("dvNoRows").textContent = ed.nrow ? t("dv.noResults") : t("dv.noRows");
    const first = Math.max(start, start + Math.floor(scroll.scrollTop / ROW_H) - OVERSCAN);
    const last = Math.min(end, start + Math.ceil((scroll.scrollTop + scroll.clientHeight - HEAD_H) / ROW_H) + OVERSCAN);
    const [c0, c1] = ed.table.columns.length ? visibleColumns(s) : [0, -1];
    const cols = ed.table.columns;
    const frag = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      const r = ed.rowAt(i);
      const row = el("div", "dv-row");
      row.style.top = `${(i - start) * ROW_H}px`;
      row.dataset.i = String(i);
      const num = el("div", "dv-cell dv-num", String(r + 1));
      num.style.width = `${NUM_W}px`;
      row.append(num);
      for (let j = c0; j <= c1; j++) {
        const v = ed.get(r, j);
        const cell = el("div", "dv-cell");
        cell.style.left = `${NUM_W + s.offsets[j]}px`;
        cell.style.width = `${s.widths[j]}px`;
        cell.dataset.j = String(j);
        if (cols[j].type === "num") cell.classList.add("num");
        if (v == null) cell.classList.add("na");
        if (ed.isEdited(r, j)) cell.classList.add("edited");
        if (sel && sel.i === i && sel.j === j) cell.classList.add("sel");
        cell.textContent = ed.text(r, j);
        cell.title = cell.textContent;
        row.append(cell);
      }
      frag.append(row);
    }
    rowsBox.replaceChildren(frag);
  }

  const pageOf = (s) => {
    const w = pageWindow(s.editor.viewCount, s.page, pageSize);
    s.page = w.page;
    return w;
  };
  function renderPager() {
    const c = current();
    if (!c) return;
    const ed = c.s.editor;
    const { page, pages, start, end } = pageOf(c.s);
    const total = ed.viewCount;
    $("dvRange").textContent = total ? t("dv.pageRange", { from: fmt.format(start + 1), to: fmt.format(end), total: fmt.format(total) }) + (total < ed.nrow ? t("dv.pageFiltered", { n: fmt.format(ed.nrow) }) : "") : t("dv.pageEmpty");
    $("dvPageSize").value = String(pageSize);
    if (root.activeElement !== $("dvPage")) $("dvPage").value = String(page + 1);
    $("dvPage").max = String(pages);
    $("dvPages").textContent = t("dv.pageOf", { n: fmt.format(pages) });
    $("dvPrev").disabled = page === 0;
    $("dvNext").disabled = page >= pages - 1;
  }
  function goPage(p) {
    const c = current();
    if (!c) return;
    if (editing) cancelEdit();
    c.s.page = p;
    pageOf(c.s);
    sel = null;
    scroll.scrollTop = c.s.top = 0;
    renderPager();
    renderBody();
  }
  $("dvPrev").addEventListener("click", () => goPage((current()?.s.page ?? 0) - 1));
  $("dvNext").addEventListener("click", () => goPage((current()?.s.page ?? 0) + 1));
  $("dvPage").addEventListener("change", (e) => goPage(Number(e.target.value) - 1));
  $("dvPage").addEventListener("keydown", (e) => e.key === "Enter" && goPage(Number(e.target.value) - 1));
  $("dvPageSize").addEventListener("change", (e) => {
    const c = current();
    const size = Number(e.target.value);
    if (!PAGE_SIZES.includes(size)) return;
    // Keep the first row of the current page in view at the new size.
    const first = c ? pageOf(c.s).start : 0;
    pageSize = size;
    if (c) goPage(Math.floor(first / size));
  });

  // ---- Node properties: every property of the selected node, read on demand ----

  let nodeSig = "";
  let nodeShown = null;
  // Free-text and set annotations (provenance notes, raw comments) are not listed; "Copy all" still carries them.
  const SHOWN_TYPES = ["numeric", "range", "boolean"];
  const nameOf = (r) => r.name ?? t(r.nameKey);
  const valueOf = (r) => (r.valueKey ? t(r.valueKey) : r.copy);

  function knownHint(r) {
    const k = r.known;
    return k ? [t(`node.param.${k.base}`), k.suffix && t(`node.suffix.${k.suffix}`)].filter(Boolean).join(" · ") : "";
  }

  function nodeRow(r, index) {
    const row = el("div", "dv-nrow");
    row.dataset.type = r.type;
    const name = el("div", "dv-nname");
    name.append(el("span", "dv-nkey", nameOf(r)));
    const hint = r.nameKey ? "" : knownHint(r);
    if (hint) name.append(el("small", null, hint));
    const val = el("div", "dv-nval");
    if (r.type === "missing") {
      val.append(el("span", "dv-nmuted", t(r.note ?? "node.noLength")));
    } else {
      const text = r.valueKey ? t(r.valueKey) : r.text;
      const span = el("span", "dv-ntext", text);
      span.title = r.type === "range" ? t("node.range", { lo: r.lo, hi: r.hi }) : r.type === "numeric" ? r.copy : "";
      val.append(span);
      if (r.note) val.append(el("small", "dv-nmuted", t(r.note, { n: r.noteParams?.n })));
    }
    const side = el("div", "dv-nside");
    if (r.origin === "derived") {
      const o = el("span", "dv-origin", t(`node.origin.${r.origin}`));
      o.dataset.origin = r.origin;
      o.title = t(r.origin === "file" ? "node.originFile" : "node.originDerived");
      side.append(o);
    }
    if (r.type !== "missing") {
      const copy = el("button", "icon-btn small dv-ncopy");
      copy.type = "button";
      copy.dataset.copy = String(index);
      copy.title = t("node.copy");
      copy.setAttribute("aria-label", `${t("node.copy")} ${nameOf(r)}`);
      copy.innerHTML = '<svg class="ic"><use href="#i-copy"/></svg>';
      side.append(copy);
    }
    row.append(name, val, side);
    return row;
  }

  // Rebuilds the list only when what it shows changed, so clicks are never lost to a rebuild under the pointer.
  function renderNode(force = false) {
    const tree = treeApp.tree;
    const v = treeApp.selected;
    const query = $("dvNodeSearch").value.trim().toLowerCase();
    const sig = `${v}|${query}|${treeApp.meta ? [...treeApp.meta.columns.keys()].join(",") : ""}|${t("node.id")}`;
    if (!force && sig === nodeSig && nodeShown?.tree === tree && nodeShown?.meta === treeApp.meta && nodeShown?.loaded === treeApp.branchLoaded) return;
    nodeSig = sig;
    const box = $("dvNodeBody");
    $("dvNodeLocate").disabled = $("dvNodeCopy").disabled = !(v >= 0);
    if (!(v >= 0) || v >= tree.N) {
      nodeShown = null;
      box.replaceChildren(el("p", "dv-empty", t("node.empty")));
      return;
    }
    const info = nodeInfo(tree, treeApp.meta, v, treeApp.branchLoaded);
    nodeShown = { tree, meta: treeApp.meta, loaded: treeApp.branchLoaded, v, info, rows: [] };
    const match = (r) => !query || nameOf(r).toLowerCase().includes(query) || (r.nameKey && r.name == null && t(r.nameKey).toLowerCase().includes(query));
    const add = (r) => (nodeShown.rows.push(r), nodeShown.rows.length - 1);
    const section = (title, rows, sub = false) => {
      const kept = rows.filter(match);
      if (!kept.length) return null;
      const sec = el("section", sub ? "dv-nsub" : "dv-panel");
      sec.append(el(sub ? "h5" : "h4", null, sub ? `${title} · ${kept.length}` : title));
      for (const r of kept) sec.append(nodeRow(r, add(r)));
      return sec;
    };
    const label = labelOf(tree, v);
    const head = el("div", "dv-nhead");
    head.append(el("strong", null, t("node.title", { kind: t(info.isTip ? "props.tip" : "props.internal"), id: info.id })));
    if (label) head.append(el("span", "dv-nmuted", label));
    const parts = [head];
    for (const k of ["basic", "topology", "branch"]) parts.push(section(t(`node.sec.${k}`), info[k]));
    const metaCount = SHOWN_TYPES.reduce((n, k) => n + info.meta[k].length, 0);
    if (metaCount || info.missing.length) {
      const meta = el("section", "dv-panel");
      meta.append(el("h4", null, t("node.sec.meta")));
      let any = false;
      for (const type of SHOWN_TYPES) {
        const sub = section(t(`node.type.${type}`), info.meta[type], true);
        if (sub) (meta.append(sub), (any = true));
      }
      const absent = info.missing.filter(match);
      if (absent.length) {
        const sub = el("div", "dv-nsub");
        sub.append(el("h5", null, `${t("node.sec.missing")} · ${absent.length}`), el("p", "dv-nmuted dv-nabsent", absent.map((r) => r.name).join(", ")));
        meta.append(sub);
        any = true;
      }
      if (any) parts.push(meta);
    } else if (!query) parts.push(el("p", "dv-note", t("node.noMeta")));
    const shown = parts.filter(Boolean);
    if (shown.length === 1) shown.push(el("p", "dv-empty", t("node.noMatch")));
    box.replaceChildren(...shown);
  }

  const flash = (button, done) => {
    button.classList.add("done");
    setTimeout(() => button.classList.remove("done"), 1200);
    if (done) done();
  };
  $("dvNodeSearch").addEventListener("input", () => renderNode());
  $("dvNodeBody").addEventListener("click", async (e) => {
    const copy = e.target.closest("[data-copy]");
    if (copy && nodeShown) {
      const ok = await copyText(valueOf(nodeShown.rows[Number(copy.dataset.copy)]));
      copy.title = t(ok ? "node.copied" : "node.copyFailed");
      flash(copy, () => setTimeout(() => (copy.title = t("node.copy")), 1200));
    }
  });
  $("dvNodeCopy").addEventListener("click", async () => {
    if (!nodeShown) return;
    const ok = await copyText(nodeInfoText(nodeShown.info, nameOf, valueOf));
    const text = $("dvNodeCopyText");
    text.textContent = t(ok ? "node.copied" : "node.copyFailed");
    setTimeout(() => (text.textContent = t("node.copyAll")), 1500);
  });
  $("dvNodeLocate").addEventListener("click", () => {
    if (nodeShown) locateNode(treeApp, nodeShown.v);
  });

  // ---- Basic info: statistic cards, branch length distribution and summary ----

  const nf = (x) => fmt.format(x);
  function card(label, value, sub) {
    const d = el("div", "dv-stat");
    d.append(el("span", "dv-stat-k", label), el("strong", "dv-stat-v", value));
    if (sub) d.append(el("span", "dv-stat-sub", sub));
    return d;
  }
  function histogram(L) {
    const { counts, lo, hi } = L.hist;
    const W = 480, H = 96, gap = 2;
    const max = Math.max(...counts);
    const bw = W / counts.length;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "dv-hist");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", t("dash.hist"));
    const base = document.createElementNS(ns, "line");
    Object.entries({ x1: 0, x2: W, y1: H - 0.5, y2: H - 0.5, class: "dv-hist-base" }).forEach(([k, v]) => base.setAttribute(k, v));
    svg.append(base);
    const step = (hi - lo) / counts.length;
    counts.forEach((n, i) => {
      // Every bin has a full-height hit target; the visible bar is drawn from the baseline.
      const g = document.createElementNS(ns, "g");
      const tip = document.createElementNS(ns, "title");
      tip.textContent = t("dash.binTip", { lo: fmtNum(lo + i * step), hi: fmtNum(counts.length === 1 ? hi : lo + (i + 1) * step), n: nf(n) });
      const hit = document.createElementNS(ns, "rect");
      Object.entries({ x: i * bw, y: 0, width: bw, height: H, class: "dv-hist-hit" }).forEach(([k, v]) => hit.setAttribute(k, v));
      g.append(tip, hit);
      if (n) {
        const h = Math.max(1.5, (n / max) * (H - 4));
        const bar = document.createElementNS(ns, "rect");
        Object.entries({ x: i * bw + gap / 2, y: H - h, width: Math.max(1, bw - gap), height: h, rx: Math.min(2, bw / 4), class: "dv-hist-bar" }).forEach(([k, v]) => bar.setAttribute(k, v));
        g.append(bar);
      }
      svg.append(g);
    });
    const fig = el("figure", "dv-hist-fig");
    const axis = el("div", "dv-hist-axis");
    axis.append(el("span", null, fmtNum(lo)), el("span", null, t("dash.histMax", { n: nf(max) })), el("span", null, fmtNum(hi)));
    fig.append(svg, axis);
    return fig;
  }
  function renderDash() {
    const box = $("dvDash");
    const s = treeApp.treeStats();
    if (!s) return box.replaceChildren();
    const lengthsAll = s.present === s.branches;
    const cards = el("div", "dv-cards");
    cards.append(
      card(t("dash.tips"), nf(s.tips), t("dash.tipsSub", { n: nf(s.tips + s.internal) })),
      card(t("dash.internal"), nf(s.internal), s.labelled ? t("dash.labelled", { n: nf(s.labelled) }) : t("dash.unlabelled")),
      card(t("dash.poly"), nf(s.poly), s.poly ? t("dash.maxKids", { n: nf(s.maxKids) }) : t("dash.binary")),
      card(t("dash.lengths"), s.branches ? `${((s.present / s.branches) * 100).toFixed(s.present === s.branches || !s.present ? 0 : 1)}%` : "–", t("dash.lengthsSub", { n: nf(s.present), total: nf(s.branches) })),
    );
    const summary = el("p", "dv-summary", [t("dash.sumBase", { tips: nf(s.tips), internal: nf(s.internal) }) + t(lengthsAll ? "dash.sumAll" : s.present ? "dash.sumPartial" : "dash.sumNone", { n: nf(s.present), total: nf(s.branches) }), t(s.poly ? "dash.sumPoly" : "dash.sumBinary", { poly: nf(s.poly), max: nf(s.maxKids) })].join(" "));
    const src = el("section", "dv-panel");
    src.append(el("h4", null, t("dash.source")));
    const kv = el("dl", "dv-kv");
    const kvRow = (k, v) => v != null && v !== "" && kv.append(el("dt", null, k), Object.assign(el("dd", null, String(v)), { title: String(v) }));
    kvRow(t("dash.file"), treeApp.source?.name);
    kvRow(t("dash.format"), treeApp.source?.kind === "newick" ? "Newick" : treeApp.source?.kind === "widget" ? t("dash.formatWidget") : null);
    kvRow(t("dash.labels"), s.labelled ? (s.numeric ? t("tree.info.labelsNumeric", { n: nf(s.labelled), k: nf(s.numeric) }) : nf(s.labelled)) : null);
    const attrs = treeApp.meta ? [...treeApp.meta.columns.keys()].join(", ") : null;
    kvRow(t("dash.attrs"), attrs);
    kvRow(t("dash.ladderize"), treeApp.source?.ladderize ? t("dash.yes") : null);
    src.append(kv);
    const len = el("section", "dv-panel");
    len.append(el("h4", null, t("dash.lengthTitle")));
    if (s.lengths) {
      const L = s.lengths;
      const grid = el("div", "dv-minis");
      for (const [k, v] of [["dash.min", L.min], ["dash.median", L.median], ["dash.max", L.max], ["dash.mean", L.mean], ["dash.sum", L.sum]]) {
        const m = el("div", "dv-mini");
        m.title = String(v);
        m.append(el("span", null, t(k)), el("strong", null, fmtNum(v)));
        grid.append(m);
      }
      len.append(grid, el("h5", null, t("dash.hist")), histogram(L));
      if (!lengthsAll) len.append(el("p", "dv-note warn", t("dash.partial", { missing: nf(s.branches - s.present), n: nf(s.present) })));
      if (L.zero) len.append(el("p", "dv-note", t("dash.zero", { n: nf(L.zero) })));
    } else len.append(el("p", "dv-note dv-emptystate", t("dash.noLengths")));
    box.replaceChildren(summary, cards, src, len, el("p", "dv-note", t("dv.tree.note")));
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(renderBody);
  };
  scroll.addEventListener("scroll", () => {
    const c = current();
    if (c) {
      c.s.top = scroll.scrollTop;
      c.s.left = scroll.scrollLeft;
    }
    schedule();
  });

  function renderAll() {
    renderMax();
    renderTabs();
    renderPicker();
    renderDetail();
    const dash = tab === "tree" && treeKey === "info" && !!treeApp.tree;
    if (tab === "links") renderLinks();
    $("dvDash").hidden = !dash;
    if (dash) renderDash();
    const nodePane = tab === "tree" && treeKey === "node" && !!treeApp.tree;
    $("dvNode").hidden = !nodePane;
    if (nodePane) renderNode(true);
    const cladePane = tab === "tree" && treeKey === "clades" && !!treeApp.tree;
    $("dvClades").hidden = !cladePane;
    if (cladePane) clades.render();
    const c = dash || nodePane || cladePane ? null : current();
    $("dvViewer").hidden = !c;
    if (!c) return;
    renderHead();
    renderInfo();
    renderReport();
    renderPager();
    renderBody();
  }

  function select(info) {
    if (editing) cancelEdit();
    if (info.readonly) {
      tab = "tree";
      treeKey = info.name;
    } else {
      tab = "extra";
      active = info.id;
    }
    sel = null;
    report = [];
    joinNote = [];
    const s = stateOf(info);
    renderAll();
    scroll.scrollTop = s.top;
    scroll.scrollLeft = s.left;
    renderBody();
  }

  function setTab(next) {
    if (tab === next) return;
    if (editing) cancelEdit();
    tab = next;
    report = [];
    joinNote = [];
    if (tab === "extra") {
      const infos = data.list();
      if (!infos.some((x) => x.id === active)) active = infos[0]?.id ?? null;
    }
    renderAll();
    scheduleBody();
  }
  const scheduleBody = () => schedule();
  for (const [id, key] of TABS) $(id).addEventListener("click", () => setTab(key));
  $("dvTreePanel").addEventListener("change", (e) => {
    const next = data.trees()[Number(e.target.value)]?.app;
    if (!next || next === treeApp) return;
    if (editing) cancelEdit();
    treeApp = next;
    for (const id of [...states.keys()]) if (id.startsWith("tree:")) states.delete(id);
    renderAll();
  });
  $("dvTreeSeg").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tree]");
    if (!b) return;
    treeKey = b.dataset.tree;
    if (editing) cancelEdit();
    sel = null;
    report = [];
    renderAll();
  });
  // Tab keys: arrows move between the tabs.
  $("dvTabTree").parentElement.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const i = TABS.findIndex(([, k]) => k === tab);
    const [id, next] = TABS[(i + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length];
    setTab(next);
    $(id).focus();
    e.preventDefault();
  });

  // ---- Relations: links between panels, with their relation dataset and how they matched ----
  function renderLinks() {
    const links = data.links();
    const box = $("dvLinks");
    if (!links.length) return box.replaceChildren(el("p", "dv-empty", t(data.trees().length + data.maps().length > 1 ? "dc.noLinks" : "dc.onePanel")));
    box.replaceChildren(
      ...links.map((l) => {
        const card = el("section", "dv-panel dc-link");
        const name = data.list().find((d) => d.id === l.dataset)?.label ?? t("fig.linkGone");
        card.append(el("h4", null, t("dc.linkTitle", { from: l.fromPanel, to: l.toPanel })));
        const kv = el("dl", "dv-kv");
        for (const [k, v] of [[t("dc.linkData"), name], [t("dc.linkFromCol"), l.fromCol ?? "—"], [t("dc.linkToCol"), l.toCol ?? "—"]]) kv.append(el("dt", null, k), el("dd", null, v));
        card.append(kv, el("ul", "meta-report", null));
        card.lastChild.replaceChildren(...l.report.lines.map((x) => el("li", l.report.warn ? "warn" : "ok", x)));
        const view = el("button", "btn small", t("dc.viewTable"));
        view.type = "button";
        view.disabled = !data.list().some((d) => d.id === l.dataset);
        view.addEventListener("click", () => {
          const info = infoOf(l.dataset);
          if (info) select(info);
        });
        card.append(view);
        return card;
      })
    );
  }

  // ---- Extra data: select, delete, import, path and join settings ----

  const menuClick = (e) => {
    const del = e.target.closest("[data-remove]");
    const pick = e.target.closest("[data-pick]");
    if (del) return void removeTable(del.dataset.remove);
    const info = pick && infoOf(pick.dataset.pick);
    if (!info) return;
    closePicker();
    select(info);
    picker.focus();
  };
  const menuKey = (e) => {
    if (!menu) return;
    if (e.key === "Escape") {
      closePicker();
      picker.focus();
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key) || !menu.contains(e.target)) return;
    const items = [...menu.querySelectorAll(".dv-pick, .dv-del")].filter((x) => x.classList.contains("dv-pick"));
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    e.preventDefault();
  };
  document.addEventListener("click", (e) => menu?.contains(e.target) && menuClick(e));
  document.addEventListener("keydown", menuKey, true);
  async function removeTable(id) {
    const info = infoOf(id);
    if (!info) return;
    const used = layersUsing(info);
    if (editing) cancelEdit();
    if (!(await data.remove(id))) return;
    states.delete(id);
    if (active === id) active = null;
    const infos = data.list();
    if (!active && infos[0]) select(infos[0]);
    else renderAll();
    report = [{ level: "ok", text: t("dv.removed", { name: info.label }) }, ...(used.length ? [{ level: "warn", text: t("dv.removedUsed", { layers: used.join(", ") }) }] : [])];
    renderReport();
  }
  $("dvImportFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    const id = await data.importFile(f);
    const info = id && infoOf(id);
    if (!info) return;
    select(info);
    report = lid(id) != null && app.tableJoin(lid(id))?.meta ? [{ level: "ok", text: t("dv.joinedAuto") }] : [];
    renderReport();
  });
  // Joining to the tree: the recommended key applies until the advanced options pick key and join explicitly.
  function tryJoin(id, opts) {
    const res = lid(id) != null ? app.joinTable(lid(id), opts) : { ok: false };
    joinNote = [];
    if (!res.ok) {
      joinNote = res.report ? joinLines(res.report) : joinLines(null, res.guess);
      if (res.guess) $("dvAdvanced").open = true;
      if (res.report?.error === "duplicateKey") $("dvAdvanced").open = true;
    }
    return res;
  }
  const joinOpts = () => ({ treeBy: $("metaTreeBy").value, dataBy: $("metaDataBy").value, join: $("metaJoin").value });
  for (const id of ["metaTreeBy", "metaDataBy", "metaJoin"]) {
    $(id).addEventListener("change", () => {
      const c = current();
      if (!c) return;
      tryJoin(c.info.id, joinOpts());
      renderAll();
    });
  }
  $("metaSheet").addEventListener("change", async (e) => {
    const c = current();
    if (c) await data.sheet(c.info.id, e.target.value);
    renderAll();
  });
  $("dvName").addEventListener("change", (e) => {
    const c = current();
    if (!c || c.info.readonly) return;
    data.rename(c.info.id, e.target.value);
    renderAll();
  });

  // ---- Sorting, filtering, search, column width ----

  head.addEventListener("click", (e) => {
    const name = e.target.closest(".dv-hname");
    const c = current();
    if (!name || !c) return;
    const j = Number(name.parentElement.dataset.c);
    const ed = c.s.editor;
    const dir = ed.sort?.c === j ? (ed.sort.dir === "asc" ? "desc" : null) : "asc";
    ed.setSort(j, dir);
    afterView(c.s);
    renderHead();
  });
  const filterTimers = new Map();
  head.addEventListener("input", (e) => {
    const input = e.target.closest(".dv-filter");
    const c = current();
    if (!input || !c) return;
    const j = Number(input.dataset.c);
    clearTimeout(filterTimers.get(j));
    filterTimers.set(
      j,
      setTimeout(() => {
        c.s.editor.setFilter(j, input.value);
        afterView(c.s);
      }, 180)
    );
  });
  head.addEventListener("pointerdown", (e) => {
    const grip = e.target.closest(".dv-grip");
    const c = current();
    if (!grip || !c) return;
    const j = Number(grip.dataset.c);
    const startX = e.clientX;
    const start = c.s.widths[j];
    const move = (ev) => {
      c.s.widths[j] = Math.min(MAX_W, Math.max(MIN_W, start + ev.clientX - startX));
      layoutColumns(c.s);
      head.style.width = body.style.width = `${totalWidth(c.s)}px`;
      const hc = head.children[j + 1];
      if (hc) hc.style.width = `${c.s.widths[j]}px`;
      schedule();
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    e.preventDefault();
  });
  $("dvSearch").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      const c = current();
      // An unchanged query keeps the view (and a cell being edited).
      if (!c || (c.s.editor.search ?? "") === e.target.value) return;
      c.s.editor.setSearch(e.target.value);
      afterView(c.s);
    }, 180);
  });
  function afterView(s) {
    if (editing) cancelEdit();
    sel = null;
    scroll.scrollTop = 0;
    s.top = 0;
    s.page = 0;
    renderInfo();
    renderPager();
    renderBody();
  }

  // ---- Editing ----

  function cellRect(i, j, s) {
    return { top: (i - pageOf(s).start) * ROW_H, left: NUM_W + s.offsets[j], width: s.widths[j] };
  }

  function startEdit(i, j, initial = null) {
    const c = current();
    if (!c || c.s.readonly) return;
    const { s } = c;
    const ed = s.editor;
    if (editing) cancelEdit();
    sel = { i, j };
    const r = ed.rowAt(i);
    const col = ed.table.columns[j];
    const input = el("input", "dv-edit");
    input.type = "text";
    input.value = initial ?? (ed.get(r, j) == null ? "" : ed.text(r, j));
    input.setAttribute("aria-label", `${col.name} (${t(`dv.type.${col.type}`)})`);
    const rect = cellRect(i, j, s);
    Object.assign(input.style, { top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${ROW_H}px` });
    editorBox.replaceChildren(input);
    editing = { i, j, input };
    input.focus();
    if (initial == null) input.select();
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (commitEdit()) moveSel(e.shiftKey ? -1 : 1, 0);
      } else if (e.key === "Tab") {
        e.preventDefault();
        if (commitEdit()) moveSel(0, e.shiftKey ? -1 : 1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelEdit();
        scroll.focus();
      }
      e.stopPropagation();
    });
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    input.addEventListener("blur", () => {
      if (editing?.input === input && !input.hasAttribute("aria-invalid")) commitEdit();
    });
  }

  function cancelEdit() {
    editing = null;
    editorBox.replaceChildren();
  }

  function commitEdit() {
    const c = current();
    if (!editing || !c) return true;
    const { i, j, input } = editing;
    const ed = c.s.editor;
    const col = ed.table.columns[j];
    try {
      const changed = ed.set(ed.rowAt(i), j, input.value);
      cancelEdit();
      report = [];
      if (changed) afterEdit(c, [col.name]);
      else renderBody();
      return true;
    } catch (err) {
      input.setAttribute("aria-invalid", "true");
      report = [{ level: "err", text: t(`dv.err.${err.code}`, { col: col.name, type: t(`dv.type.${col.type}`), levels: (err.levels ?? []).join(", "), value: input.value }) }];
      renderReport();
      input.focus();
      return false;
    }
  }

  function afterEdit({ info, s }, cols) {
    renderInfo();
    renderBody();
    renderPicker();
    scheduleKeyCheck(info, s, cols);
  }

  function setCell(text) {
    const c = current();
    if (!c || !sel || c.s.readonly) return;
    const ed = c.s.editor;
    try {
      if (ed.set(ed.rowAt(sel.i), sel.j, text)) afterEdit(c, [ed.table.columns[sel.j].name]);
    } catch (err) {
      const col = ed.table.columns[sel.j];
      report = [{ level: "err", text: t(`dv.err.${err.code}`, { col: col.name, type: t(`dv.type.${col.type}`), levels: (err.levels ?? []).join(", "), value: text }) }];
      renderReport();
    }
  }

  function moveSel(di, dj) {
    const c = current();
    if (!c) return;
    const ed = c.s.editor;
    if (!ed.viewCount || !ed.ncol) return;
    const from = sel ?? { i: 0, j: 0 };
    sel = { i: Math.min(ed.viewCount - 1, Math.max(0, from.i + di)), j: Math.min(ed.ncol - 1, Math.max(0, from.j + dj)) };
    // Moving past the page edge turns the page.
    if (Math.floor(sel.i / pageSize) !== c.s.page) {
      c.s.page = Math.floor(sel.i / pageSize);
      renderPager();
    }
    const local = sel.i - pageOf(c.s).start;
    const top = local * ROW_H + HEAD_H;
    if (top < scroll.scrollTop + HEAD_H) scroll.scrollTop = local * ROW_H;
    else if (top + ROW_H > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = top + ROW_H - scroll.clientHeight;
    const left = NUM_W + c.s.offsets[sel.j];
    if (left < scroll.scrollLeft + NUM_W) scroll.scrollLeft = left - NUM_W;
    else if (left + c.s.widths[sel.j] > scroll.scrollLeft + scroll.clientWidth) scroll.scrollLeft = left + c.s.widths[sel.j] - scroll.clientWidth;
    renderBody();
  }

  body.addEventListener("pointerdown", (e) => {
    const cell = e.target.closest(".dv-cell:not(.dv-num)");
    if (!cell) return;
    if (editing) {
      if (!commitEdit()) return e.preventDefault();
    }
    sel = { i: Number(cell.parentElement.dataset.i), j: Number(cell.dataset.j) };
    rowsBox.querySelector(".dv-cell.sel")?.classList.remove("sel");
    cell.classList.add("sel");
    scroll.focus();
    e.preventDefault();
  });
  body.addEventListener("dblclick", (e) => {
    const cell = e.target.closest(".dv-cell:not(.dv-num)");
    if (cell) startEdit(Number(cell.parentElement.dataset.i), Number(cell.dataset.j));
  });
  scroll.addEventListener("keydown", (e) => {
    if (editing || e.target !== scroll) return;
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "y" || k === "Z")) {
      e.preventDefault();
      if (k === "y" || e.shiftKey) redo();
      else undo();
    } else if (k === "ArrowDown") moveSel(1, 0);
    else if (k === "ArrowUp") moveSel(-1, 0);
    else if (k === "ArrowLeft") moveSel(0, -1);
    else if (k === "ArrowRight" || k === "Tab") moveSel(0, e.shiftKey ? -1 : 1);
    else if (k === "PageDown") moveSel(Math.floor(scroll.clientHeight / ROW_H), 0);
    else if (k === "PageUp") moveSel(-Math.floor(scroll.clientHeight / ROW_H), 0);
    else if (k === "Enter" || k === "F2") sel && startEdit(sel.i, sel.j);
    else if (k === "Delete" || k === "Backspace") setCell("");
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && sel) startEdit(sel.i, sel.j, k);
    else return;
    e.preventDefault();
  });

  // ---- Undo, redo, restore ----

  function undo() {
    const c = current();
    if (!c || c.s.readonly) return;
    const e = c.s.editor.undo();
    if (e) {
      report = [];
      afterEdit(c, [c.s.editor.table.columns[e.c].name]);
    }
  }
  function redo() {
    const c = current();
    if (!c || c.s.readonly) return;
    const e = c.s.editor.redo();
    if (e) {
      report = [];
      afterEdit(c, [c.s.editor.table.columns[e.c].name]);
    }
  }
  $("dvUndo").addEventListener("click", undo);
  $("dvRedo").addEventListener("click", redo);

  // Restore the imported version: drop drafts; if changes were already applied, the original table is reapplied to the layers.
  function restore() {
    const c = current();
    if (!c || c.s.readonly) return;
    const { info, s } = c;
    if (editing) cancelEdit();
    s.editor.reset();
    if (info.table.edited) {
      const res = data.applyEdit(info.id, s.original, s.original.columns.map((x) => x.name));
      if (!res.ok) {
        report = formatFailure(info, res);
        renderReport();
        return;
      }
      s.base = s.original;
      s.editor.rebase(s.original);
      afterApplied(info, s.original);
      report = [{ level: "ok", text: t("dv.restored") }, ...layerLines(res)];
    } else report = [];
    renderAll();
  }
  $("dvRestore").addEventListener("click", restore);

  // ---- Apply and validation ----

  function keyColumns(info) {
    const seen = new Map();
    const id = lid(info.id);
    if (id == null) return [];
    const o = app.mapsFrom(id) ? app.tableJoin(id)?.opts : null;
    if (o) seen.set(`${o.treeBy}\0${o.dataBy}`, { dataBy: o.dataBy, treeBy: o.treeBy, all: true });
    for (const l of app.layers) {
      const p = l.params;
      if (p.data !== id || !p.dataBy || p.treeBy === "mrca") continue;
      const key = `${p.treeBy ?? "label"}\0${p.dataBy}`;
      // A layer reading the table by the key of its join adds nothing: the join checks every node and duplicates.
      if (!seen.has(key)) seen.set(key, { dataBy: p.dataBy, treeBy: p.treeBy ?? "label", all: false });
    }
    return [...seen.values()];
  }

  function keyLines(info, table, only = null) {
    const lines = [];
    for (const k of keyColumns(info)) {
      if (only && !only.includes(k.dataBy)) continue;
      const iss = keyIssues(table, k.dataBy, app.tree ? treeKeySet(app.tree, k.treeBy, k.all) : null);
      if (iss.missingColumn) continue;
      if (iss.duplicates.count && k.all) lines.push({ level: "err", text: t("dv.key.duplicates", { col: k.dataBy, n: fmt.format(iss.duplicates.count), examples: iss.duplicates.examples.join(", ") }) });
      if (iss.missing) lines.push({ level: "warn", text: t("dv.key.missing", { col: k.dataBy, n: fmt.format(iss.missing) }) });
      if (iss.unmatched.count) lines.push({ level: "warn", text: t("dv.key.unmatched", { col: k.dataBy, n: fmt.format(iss.unmatched.count), examples: iss.unmatched.examples.join(", ") }) });
    }
    return lines;
  }

  function scheduleKeyCheck(info, s, cols) {
    const keys = keyColumns(info).map((k) => k.dataBy);
    if (!cols.some((n) => keys.includes(n))) return;
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => {
      if (active !== info.id || !opened) return;
      const lines = keyLines(info, s.editor.materialize(), cols);
      report = lines.length ? [{ level: "warn", text: t("dv.key.draft") }, ...lines] : [];
      renderReport();
    }, KEY_CHECK_MS);
  }

  function layerLines(res) {
    const out = [];
    for (const l of res.layers ?? []) {
      const name = t(`layer.type.${l.type}`);
      const pre = l.type === "node_pie" ? "pie" : "extra";
      if (l.error) out.push({ level: "err", text: `${name}: ${t(`${pre}.err.${l.error.code}`, { ...l.error, examples: (l.error.examples ?? []).join(", "), arg: l.error.arg ?? "" })}` });
      for (const w of l.warnings) out.push({ level: "warn", text: `${name}: ${t(`${pre}.warn.${w.code}`, { count: w.count, examples: (w.examples ?? []).join(", ") })}` });
    }
    return out;
  }

  function formatFailure(info, res) {
    const r = res.report;
    const out = [{ level: "err", text: t("dv.applyFailed") }];
    if (r?.error === "duplicateKey") out.push({ level: "err", text: t("data.duplicates", { n: fmt.format(r.duplicates.count), examples: r.duplicates.examples.map((k) => JSON.stringify(k)).join(", ") }) });
    else if (r?.error === "nameClash") out.push({ level: "err", text: t("data.nameClash", { col: r.clash }) });
    return out;
  }

  function afterApplied() {}

  function apply() {
    const c = current();
    if (!c || c.s.readonly || !c.s.editor.dirty) return;
    if (editing && !commitEdit()) return;
    const { info, s } = c;
    const ed = s.editor;
    const changed = ed.changedColumns();
    const table = ed.materialize();
    let res;
    try {
      res = data.applyEdit(info.id, table, changed);
    } catch (err) {
      report = [{ level: "err", text: `${t("dv.applyFailed")} ${err?.message ?? ""}` }];
      renderReport();
      return;
    }
    if (!res.ok) {
      report = formatFailure(info, res);
      renderReport();
      return;
    }
    s.base = table;
    ed.rebase(table);
    afterApplied(info, table);
    const lines = layerLines(res);
    report = [{ level: "ok", text: t("dv.appliedMsg", { n: fmt.format(changed.length), cols: changed.join(", ") }) }, ...keyLines(info, table, changed), ...lines];
    renderAll();
  }
  $("dvApply").addEventListener("click", apply);

  // ---- Export ----

  function exportCsv() {
    const c = current();
    if (!c) return;
    const table = c.s.editor.dirty ? c.s.editor.materialize() : c.s.base;
    download(new Blob([tableToCsv(table)], { type: "text/csv;charset=utf-8" }), c.info.readonly ? `tree_${c.info.name}.csv` : data.editedFiles().get(c.info.id));
  }
  $("dvCsv").addEventListener("click", exportCsv);

  async function exportZip() {
    const dirty = [...states.values()].some((s) => s.editor.dirty);
    if (dirty && !window.confirm(t("dv.pending"))) return;
    try {
      const files = await scriptFiles();
      if (!files) return;
      download(new Blob([zipStore(files)], { type: "application/zip" }), files[0].name.replace(/\.R$/, "") + "_data.zip");
      report = [{ level: dirty ? "warn" : "ok", text: t(dirty ? "dv.zipDirty" : "dv.zipDone", { n: files.length }) }];
      renderReport();
    } catch (e) {
      window.alert(t("export.failed", { message: e.message }));
    }
  }
  $("codeZip").addEventListener("click", exportZip);
  $("dvZip").addEventListener("click", exportZip);

  // ---- Open, close, width ----

  // The panel slides in and out like the settings panel (width, margin and opacity transition in CSS); while closed it
  // is inert, so it takes no focus and no part in updates.
  function setOpen(on) {
    if (opened === on) return;
    opened = on;
    panel.dataset.open = String(on);
    panel.inert = !on;
    $("toggleData").setAttribute("aria-expanded", String(on));
    if (on) renderAll();
    else {
      closePicker();
      if (editing) cancelEdit();
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }
  $("toggleData").addEventListener("click", () => setOpen(!opened));
  $("dvClose").addEventListener("click", () => setOpen(false));

  const store = (key, v) => {
    try {
      if (v == null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(v));
    } catch {}
  };
  const stored = (key) => {
    try {
      return Number(localStorage.getItem(key)) || null;
    } catch {
      return null;
    }
  };
  const workspace = root.getElementById("workspace");
  let panelW = Math.max(MIN_PANEL, stored(WIDTH_KEY) ?? 520);
  let panelH = stored(HEIGHT_KEY);
  let maximized = false;
  const maxWidth = () => Math.max(MIN_PANEL, workspace.clientWidth - 360);
  const maxHeight = () => Math.max(MIN_PANEL_H, workspace.clientHeight - 24);
  const clamp = (v, lo, hi) => Math.round(Math.min(hi, Math.max(lo, v)));
  const applySize = () => {
    panelW = clamp(panelW, MIN_PANEL, maxWidth());
    panel.style.setProperty("--dv-w", `${panelW}px`);
    if (panelH == null) panel.style.removeProperty("--dv-h");
    else {
      panelH = clamp(panelH, MIN_PANEL_H, maxHeight());
      panel.style.setProperty("--dv-h", `${panelH}px`);
    }
  };
  applySize();

  // Drags with the pointer captured; `move` gets the offset from the start, `done` runs once afterwards.
  function drag(handle, e, move, done) {
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("dv-resizing");
    const x0 = e.clientX;
    const y0 = e.clientY;
    const onMove = (ev) => move(ev.clientX - x0, ev.clientY - y0);
    const up = () => {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      document.body.classList.remove("dv-resizing");
      done();
      schedule();
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
    e.preventDefault();
  }
  const saveSize = () => {
    store(WIDTH_KEY, panelW);
    store(HEIGHT_KEY, panelH);
  };
  const resizeBy = (handle, e, horizontal, vertical) => {
    if (maximized) return;
    const box = panel.getBoundingClientRect();
    drag(handle, e, (dx, dy) => {
      if (horizontal) panelW = box.width - dx;
      if (vertical) panelH = box.height + dy;
      applySize();
    }, saveSize);
  };
  $("dvResize").addEventListener("pointerdown", (e) => resizeBy($("dvResize"), e, true, false));
  $("dvResizeBottom").addEventListener("pointerdown", (e) => resizeBy($("dvResizeBottom"), e, false, true));
  $("dvResizeCorner").addEventListener("pointerdown", (e) => resizeBy($("dvResizeCorner"), e, true, true));
  const keyStep = (e, neg, pos) => (e.key === neg ? -24 : e.key === pos ? 24 : 0);
  $("dvResize").addEventListener("keydown", (e) => {
    const step = keyStep(e, "ArrowRight", "ArrowLeft");
    if (!step || maximized) return;
    panelW += step;
    applySize();
    store(WIDTH_KEY, panelW);
    schedule();
    e.preventDefault();
  });
  $("dvResizeBottom").addEventListener("keydown", (e) => {
    const step = keyStep(e, "ArrowUp", "ArrowDown");
    if (!step || maximized) return;
    panelH = (panelH ?? panel.getBoundingClientRect().height) + step;
    applySize();
    store(HEIGHT_KEY, panelH);
    schedule();
    e.preventDefault();
  });

  function renderMax() {
    const btn = $("dvMax");
    btn.setAttribute("aria-pressed", String(maximized));
    btn.title = t(maximized ? "dv.restoreSize" : "dv.maximize");
    btn.setAttribute("aria-label", btn.title);
    btn.querySelector("use").setAttribute("href", maximized ? "#i-restore" : "#i-maximize");
  }
  function setMaximized(on) {
    maximized = on;
    panel.dataset.max = String(on);
    renderMax();
    store(MAX_KEY, on ? 1 : null);
    closePicker();
    schedule();
  }
  $("dvMax").addEventListener("click", () => setMaximized(!maximized));
  if (stored(MAX_KEY)) setMaximized(true);
  else renderMax();
  window.addEventListener("resize", () => {
    applySize();
    closePicker();
  });
  new ResizeObserver(() => opened && schedule()).observe(scroll);

  return {
    get isOpen() {
      return opened;
    },
    // Opens the panel, on table `id` when given (a tree table "tree:nodes" or a dataset), or on the relations ("links").
    open(id) {
      const info = id && id !== "links" && id !== "tree:node" && id !== "tree:clades" && infoOf(id);
      if (!opened) setOpen(true);
      if (id === "tree:node" || id === "tree:clades") {
        if (editing) cancelEdit();
        tab = "tree";
        treeKey = id.slice(5);
        sel = null;
        report = [];
        renderAll();
      } else if (info) select(info);
      else if (id === "links") setTab("links");
    },
    close: () => setOpen(false),
    // Applies external changes (imports, a new tree, joins) to the open panel; does nothing while closed.
    refresh() {
      if (!opened) return;
      const infos = data.list();
      for (const id of [...states.keys()]) if (!id.startsWith("tree:") && !infos.some((x) => x.id === id)) states.delete(id);
      if (!infos.some((x) => x.id === active)) active = infos[0]?.id ?? null;
      if (tab === "tree" && treeKey === "node") {
        renderTabs();
        renderNode();
        return;
      }
      if (tab === "tree" && treeKey === "clades") {
        renderTabs();
        if (treeKey === "clades") clades.render();
        else renderAll();
        return;
      }
      const before = states.get(activeId());
      const c = current();
      if (!c || before !== c.s) renderAll();
      else {
        renderTabs();
        renderPicker();
        renderDetail();
        renderInfo();
        renderPager();
      }
    },
    rerender: () => opened && renderAll(),
    // Joins and key checks refer to another tree panel; the tree tab shows it.
    setApp(next) {
      if (next === app) return;
      app = treeApp = next;
      clades.setApp(next);
      for (const id of [...states.keys()]) if (id.startsWith("tree:")) states.delete(id);
      if (opened) renderAll();
    },
    cladeTable: () => clades.table(),
    cladeSheet: () => clades.sheet(),
    cladeSettings: () => clades.settings(),
    configureClades: (patch) => clades.configure(patch),
    // For tests.
    state: () => {
      if (tab === "tree" && treeKey === "clades") return { id: "tree:clades", tab, table: clades.table() };
      const c = current();
      if (tab === "tree" && treeKey === "info") return { id: "tree:info", tab, dashboard: true };
      if (tab === "tree" && treeKey === "node") return { id: "tree:node", tab, node: nodeShown?.v ?? -1 };
      return c && { id: c.info.id, tab, dirty: c.s.editor.dirty, edits: c.s.editor.edits.size, view: c.s.editor.viewCount, rendered: rowsBox.childElementCount, cells: rowsBox.querySelectorAll(".dv-cell").length, readonly: c.s.readonly, page: c.s.page, pageSize, ...pageWindow(c.s.editor.viewCount, c.s.page, pageSize) };
    },
    editor: () => current()?.s.editor ?? null,
    select: (id) => {
      const info = infoOf(id);
      if (info) select(info);
    },
  };
}
