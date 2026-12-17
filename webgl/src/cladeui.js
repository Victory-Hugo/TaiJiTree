import { TIP_COLUMNS, checkCladeId, cladeMapTable, delimitedRows, tipValueConflicts } from "./clades.js";
import { extensionOf, keyString, parseDelimited, readTableFile, repairNames } from "./table.js";
import { idOf } from "./model.js";
import { workbookBytes } from "./xlsxwrite.js";

const PREVIEW_ROWS = 6;

// Every cell of a clade table as the text it holds, so that 001 stays 001: { header, rows }. A .txt file is tab-separated
// unless its first line holds commas only.
export async function readCladeFile(file) {
  const ext = extensionOf(file.name);
  if (ext === "xlsx" || ext === "xls") {
    const table = await readTableFile(file);
    const cols = table.columns.map((c) => Array.from(c.values, (v) => keyString(c.type, v) ?? ""));
    return { header: table.columns.map((c) => c.name), rows: Array.from({ length: table.nrow }, (_, i) => cols.map((c) => c[i])) };
  }
  if (!["csv", "tsv", "txt"].includes(ext)) throw Object.assign(new Error("format"), { code: "format", ext });
  const text = await file.text();
  const first = text.slice(0, text.search(/\r?\n|$/));
  const delim = ext === "csv" || (ext === "txt" && !first.includes("\t") && first.includes(",")) ? "," : "\t";
  const { header, rows } = parseDelimited(text, delim);
  return { header: repairNames(header), rows: rows.map((r) => r.map((c) => c.trim())) };
}

export const cladeColumnGuess = (header) => {
  const at = (name, fallback) => {
    const i = header.indexOf(name);
    return i >= 0 ? i : fallback;
  };
  return { tip: at(TIP_COLUMNS.tip, 0), clade: at(TIP_COLUMNS.clade, 1), color: at(TIP_COLUMNS.color, -1), fill: at(TIP_COLUMNS.fill, -1) };
};

// The tip table of the clades, with the branch colour of every tip and the fixed fill of its clade.
export function cladeTipTable(app) {
  const entries = app.clades();
  return cladeMapTable(app.tree, entries, {
    hex: app.tipBranchHex(),
    fills: entries.map((e) => app.wedgeFixedFill(e.node)),
  });
}

export function cladeSheets(app, pivot) {
  const tree = app.tree;
  const entries = app.clades();
  const tips = cladeTipTable(app);
  return [
    { name: "Tip Mapping", columns: tips.columns, rows: tips.rows },
    { name: "Clade Summary", columns: ["clade_id", "node", "n_tips", "state", "parent_id", "depth", "fill_color"], rows: entries.map((e) => [e.id, idOf(tree, e.node), e.tips, e.state, e.parent, e.depth, app.wedgeFixedFill(e.node) ?? ""]) },
    { name: "Pivot Table", columns: pivot?.columns ?? [], rows: pivot?.rows ?? [], formats: pivot?.formats ?? [] },
  ];
}

// The file of the clades in `format`: { bytes or text, type }.
export function cladeFile(app, format, pivot) {
  if (format === "xlsx") return { bytes: workbookBytes(cladeSheets(app, pivot)), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  const table = cladeTipTable(app);
  return { text: delimitedRows(table.columns, table.rows, format === "csv" ? "," : "\t"), type: format === "csv" ? "text/csv" : "text/tab-separated-values" };
}

const FORCEABLE = new Set(["sameMrca", "idInUse", "nodeHasOtherId"]);

// Importing a table of tips and Clade IDs (collapse group), the clade export (export menu) and renaming (clade list).
export function setupCladeUi({ $, t, el, option, getApp, download, baseName, showError, clearError, pivotTable, onLang }) {
  let file = null;
  let plan = null;

  const column = (j) => file.rows.map((r) => r[j] ?? "");
  const restoring = () => !$("cladeColorsRow").hidden && $("cladeColors").checked;
  const rowsOf = () => ({
    tips: column(Number($("cladeTipCol").value)),
    ids: column(Number($("cladeIdCol").value)),
    ...(restoring() && file.guess.color >= 0 ? { colors: column(file.guess.color) } : {}),
    ...(restoring() && file.guess.fill >= 0 ? { fills: column(file.guess.fill) } : {}),
  });

  // Columns of the file that share their name with a tip column of the figure, compared with it.
  function metaConflicts(tips) {
    const used = new Set([Number($("cladeTipCol").value), Number($("cladeIdCol").value), file.guess.color, file.guess.fill]);
    const known = new Map();
    for (const f of getApp().tipFields()) if (!known.has(f.field)) known.set(f.field, f);
    const out = [];
    file.header.forEach((name, j) => {
      const f = known.get(name);
      if (used.has(j) || !f) return;
      const c = tipValueConflicts(getApp().tree, tips, column(j), f.text);
      if (c.count) out.push({ field: name, ...c });
    });
    return out;
  }

  function line(list, text, cls) {
    list.append(el("li", cls, text));
  }

  function conflictText(c) {
    return t(`clade.conflict.${c.type}`, { id: c.id, tip: c.tip, ids: (c.ids ?? []).join(", "), existing: c.existing, tips: c.tips, first: c.first, last: c.last, color: c.color, colors: (c.colors ?? []).join(", ") });
  }

  function renderReport() {
    const box = $("cladeReport");
    box.replaceChildren();
    $("cladeConfirm").disabled = true;
    $("cladeUnmatched").hidden = true;
    plan = null;
    if (!file) return;
    if ($("cladeTipCol").value === $("cladeIdCol").value) return line(box, t("clade.sameColumn"), "warn");
    plan = getApp().previewCladeMap(rowsOf());
    const canForce = !plan.ok && plan.conflicts.every((c) => FORCEABLE.has(c.type));
    $("cladeForceRow").hidden = !canForce;
    if (!canForce) $("cladeForce").checked = false;
    else if ($("cladeForce").checked) plan = getApp().previewCladeMap(rowsOf(), { force: true });
    const s = plan.totals;
    line(box, t("clade.report.file", { total: s.fileTips, assigned: s.assignedTips, blank: s.unassignedTips }));
    line(box, t("clade.report.match", { matched: s.matchedTips, unmatched: s.unmatchedTips }));
    line(box, t("clade.report.cover", { clades: s.foldable, covered: s.coveredTips, extra: s.extraTips }));
    for (const m of plan.merges) line(box, t("clade.report.merged", { id: m.id, ids: m.from.join(", ") }), "warn");
    for (const r of plan.renames) line(box, t("clade.report.renamed", { from: r.from, to: r.to }), "warn");
    const tc = plan.tipColors;
    if (tc) line(box, t("clade.report.colors", { count: tc.nodes.length, blank: tc.blank, unmatched: tc.unmatched }));
    const fills = plan.clades.filter((c) => c.fill && !c.root).length;
    if (fills) line(box, t("clade.report.fills", { count: fills }));
    for (const m of metaConflicts(rowsOf().tips)) line(box, t("clade.report.metaConflict", { field: m.field, count: m.count, examples: m.examples.join("; ") }), "warn");
    if (s.duplicateRows) line(box, t("clade.report.duplicates", { count: s.duplicateRows }));
    if (s.emptyTipRows) line(box, t("clade.report.emptyTips", { count: s.emptyTipRows }));
    if (s.rootClades) line(box, t("clade.report.root", { ids: plan.clades.filter((c) => c.root).map((c) => c.id).join(", ") }));
    if (plan.unrooted) line(box, t("clade.report.unrooted"), "warn");
    for (const g of plan.skipped) line(box, t(`clade.skip.${g.reason}`, { id: g.id, tip: g.tip }), "warn");
    for (const c of plan.conflicts.slice(0, 20)) line(box, conflictText(c), "err");
    if (plan.conflicts.length > 20) line(box, t("clade.report.more", { count: plan.conflicts.length - 20 }), "err");
    const unmatched = plan.unmatched;
    if (unmatched.length) {
      $("cladeUnmatched").hidden = false;
      $("cladeUnmatchedTitle").textContent = t("clade.unmatched", { count: unmatched.length });
      $("cladeUnmatchedList").textContent = unmatched.slice(0, 2000).join("\n") + (unmatched.length > 2000 ? `\n… ${unmatched.length - 2000}` : "");
    }
    $("cladeConfirm").disabled = !plan.ok || !(plan.clades.length > 0);
  }

  function renderPreview() {
    const table = el("table", "dv-clade-table");
    const head = el("tr");
    head.append(...file.header.map((h) => el("th", null, h)));
    const thead = el("thead");
    thead.append(head);
    const body = el("tbody");
    for (const r of file.rows.slice(0, PREVIEW_ROWS)) {
      const tr = el("tr");
      tr.append(...file.header.map((_, j) => el("td", null, r[j] ?? "")));
      body.append(tr);
    }
    table.append(thead, body);
    $("cladePreview").replaceChildren(table);
  }

  function setDialog(open) {
    $("cladeDlg").hidden = !open;
    if (!open) {
      file = null;
      plan = null;
    }
    $("cladeForce").checked = false;
  }

  async function openFile(f) {
    clearError();
    let parsed;
    try {
      parsed = await readCladeFile(f);
    } catch (e) {
      return showError("clade.readFailed", { name: f.name, message: e?.code ? t(`clade.readError.${e.code}`, { ext: e.ext ?? "" }) : e?.message || String(e) });
    }
    if (parsed.header.length < 2 || !parsed.rows.length) return showError("clade.readFailed", { name: f.name, message: t("clade.readError.columns") });
    file = { ...parsed, name: f.name, guess: cladeColumnGuess(parsed.header) };
    $("cladeFileName").textContent = t("clade.fileLine", { name: f.name, rows: parsed.rows.length });
    const options = () => file.header.map((h, j) => option(String(j), h));
    const { guess } = file;
    $("cladeColorsRow").hidden = guess.color < 0 && guess.fill < 0;
    $("cladeColors").checked = true;
    $("cladeTipCol").replaceChildren(...options());
    $("cladeIdCol").replaceChildren(...options());
    $("cladeTipCol").value = String(guess.tip);
    $("cladeIdCol").value = String(guess.clade);
    renderPreview();
    setDialog(true);
    renderReport();
    const dlg = $("cladeDlg");
    const host = dlg.offsetParent?.getBoundingClientRect();
    if (host) {
      dlg.style.left = `${Math.max(8, (host.width - dlg.offsetWidth) / 2)}px`;
      dlg.style.top = `${Math.max(8, (host.height - dlg.offsetHeight) / 2)}px`;
    }
  }

  $("cladeImport").addEventListener("click", () => getApp().tree && $("cladeImportFile").click());
  $("cladeImportFile").addEventListener("change", (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (f) openFile(f);
  });
  $("cladeTipCol").addEventListener("change", renderReport);
  $("cladeIdCol").addEventListener("change", renderReport);
  $("cladeForce").addEventListener("change", renderReport);
  $("cladeColors").addEventListener("change", renderReport);
  $("cladeDlgClose").addEventListener("click", () => setDialog(false));
  $("cladeCancel").addEventListener("click", () => setDialog(false));
  $("cladeConfirm").addEventListener("click", () => {
    if (!file || !plan?.ok) return;
    const done = getApp().applyCladeMap(rowsOf(), { force: $("cladeForce").checked });
    if (done.ok) setDialog(false);
    else renderReport();
  });
  onLang(() => {
    if (file) renderReport();
  });

  // ---- export ----
  function renderExportPanel() {
    const app = getApp();
    $("exportCladesRun").disabled = !(app.tree && app.clades().length);
  }
  $("exportCladesRun").addEventListener("click", () => {
    const app = getApp();
    if (!app.tree || !app.clades().length) return;
    clearError();
    const format = $("exportCladesFormat").value;
    try {
      const out = cladeFile(app, format, pivotTable());
      download(new Blob([out.bytes ?? out.text], { type: `${out.type}${out.text ? ";charset=utf-8" : ""}` }), `${baseName()}.clades.${format}`);
    } catch (e) {
      showError("export.failed", { message: e?.message || String(e) });
    }
  });

  // A field of the clade list: the ID is checked when it is committed and stays as it was when it cannot be used.
  function renameField(v) {
    const row = el("label", "field-row");
    row.append(el("span", null, t("clade.id")));
    const input = Object.assign(document.createElement("input"), { type: "text", className: "clade-id", value: getApp().cladeIdOf(v) ?? "" });
    input.setAttribute("aria-label", t("clade.id"));
    const hint = el("p", "dv-hint warn");
    hint.hidden = true;
    input.addEventListener("change", () => {
      const problem = getApp().renameClade(v, input.value.trim());
      hint.hidden = !problem;
      if (problem) {
        hint.textContent = t(`clade.rename.${problem}`, { id: input.value.trim() });
        input.value = getApp().cladeIdOf(v) ?? "";
      }
    });
    const box = el("div", "clade-rename");
    row.append(input);
    box.append(row, hint);
    return box;
  }

  return { renderExportPanel, renameField, openFile, checkCladeId };
}
