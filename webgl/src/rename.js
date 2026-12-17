import { labelOf } from "./model.js";
import { keyString } from "./table.js";

const BLANK = /^[ \t\r\n]*$/;
const EXAMPLES = 5;

// adjust_rename_label(): the shown text of each tip from a table pairing original tip IDs (`spec.id`) with new names
// (`spec.name`). Returns { names, report }: names[t] is the new text of tip t, null where the original label stays
// (no row, or a missing / blank new name); names is null when the table cannot be used (report.error).
export function renameTips(tree, table, spec) {
  const idCol = table?.columns.find((c) => c.name === spec?.id);
  const nameCol = table?.columns.find((c) => c.name === spec?.name);
  if (!idCol || !nameCol) return { names: null, report: { error: "column" } };

  const rowOf = new Map();
  const duplicates = new Set();
  for (let i = 0; i < table.nrow; i++) {
    const k = keyString(idCol.type, idCol.values[i]);
    if (k == null || k === "") continue;
    if (rowOf.has(k)) duplicates.add(k);
    else rowOf.set(k, i);
  }
  if (duplicates.size) return { names: null, report: { error: "duplicate", duplicates: [...duplicates].slice(0, EXAMPLES), duplicateCount: duplicates.size } };

  const names = new Array(tree.n).fill(null);
  const seen = new Set();
  const examples = [];
  let renamed = 0;
  let blank = 0;
  let unmatched = 0;
  for (let t = 0; t < tree.n; t++) {
    const label = labelOf(tree, t);
    const row = rowOf.get(label);
    if (row === undefined) {
      unmatched++;
      continue;
    }
    seen.add(label);
    const text = keyString(nameCol.type, nameCol.values[row]);
    if (text == null || BLANK.test(text)) {
      blank++;
      continue;
    }
    names[t] = text;
    renamed++;
    if (examples.length < EXAMPLES) examples.push([label, text]);
  }
  return { names: renamed ? names : null, report: { rows: rowOf.size, renamed, blank, unmatchedTips: unmatched, unmatchedRows: rowOf.size - seen.size, examples } };
}

// Default columns for a table: the column whose values match the most tip labels as IDs, and the first other column.
export function guessRenameColumns(tree, table) {
  const tips = new Set();
  for (let t = 0; t < tree.n; t++) tips.add(labelOf(tree, t));
  let best = null;
  let bestScore = 0;
  for (const c of table.columns) {
    const hit = new Set();
    for (const v of c.values) {
      const k = keyString(c.type, v);
      if (k != null && tips.has(k)) hit.add(k);
    }
    if (hit.size > bestScore) {
      best = c;
      bestScore = hit.size;
    }
  }
  if (!best) return null;
  const other = table.columns.find((c) => c !== best);
  return other ? { id: best.name, name: other.name } : null;
}
