import { idOf, labelOf } from "./model.js";
import { extensionOf, keyString, readDelimited } from "./table.js";

export const MIN_MATCH_RATE = 0.6;
export const JOINS = ["left", "inner", "right", "full"];
export const TREE_KEYS = ["label", "node"];
const NAME_KEYS = ["label", "tip", "taxa", "taxon", "name", "sample", "sample_id", "id"];
// Columns already in the taijitree() layout table; data columns of the same name are renamed with the default suffix of add_extra_data().
export const TREE_COLUMNS = ["node", "parent", "x", "y", "r", "theta", "isTip", "label", "branch.length",
  ".original_isTip", ".is_collapsed", ".collapsed_n_tips"];

// One suffix per join, including when the input already has a suffixed field.
export function joinNames(columns, key, existing = new Set(TREE_COLUMNS), base = ".extra") {
  const used = new Set(columns);
  const clash = columns.filter((n) => n !== key && existing.has(n));
  let suffix = base;
  for (let k = 2; clash.some((n) => existing.has(n + suffix) || used.has(n + suffix)); k++) suffix = base + k;
  const name = (n) => n !== key && existing.has(n) ? n + suffix : n;
  return { suffix, name };
}

const EXAMPLES = 5;

const fail = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

export function tableFromText(text, name = "data.csv") {
  const ext = extensionOf(name);
  return { name, format: ext === "csv" ? "csv" : "tsv", sheet: null, sheets: null, ...readDelimited(text, ext === "csv" ? "csv" : "tsv") };
}

// Tree-side join key: label is the label of each node (empty labels count as missing), node is the R node number.
const LABELS = Symbol("labels");

function labelKeys(tree, memo) {
  let keys = memo.get(LABELS);
  if (!keys) {
    keys = new Array(tree.N);
    const { labelOff } = tree;
    for (let v = 0; v < tree.N; v++) keys[v] = labelOff[v + 1] === labelOff[v] ? null : labelOf(tree, v);
    memo.set(LABELS, keys);
  }
  return keys;
}

const cellKey = (col, x) => (col.type === "chr" ? (x == null ? null : String(x)) : keyString(col.type, x));

// Index of the join key column: key -> first row, plus missing count and duplicate keys. Shared by guessKey() and buildMeta() within one join.
function indexColumn(col) {
  const rowOf = new Map();
  const dup = new Set();
  let missing = 0;
  const values = col.values;
  for (let i = 0; i < values.length; i++) {
    const k = cellKey(col, values[i]);
    if (k == null) missing++;
    else if (rowOf.has(k)) dup.add(k);
    else rowOf.set(k, i);
  }
  return { rowOf, dup, missing };
}

export const createJoinMemo = () => new Map();

function columnIndex(memo, col) {
  let index = memo.get(col);
  if (!index) memo.set(col, (index = indexColumn(col)));
  return index;
}

// R's match_count(): number of de-duplicated non-missing data keys that hit a tip label (looked up per tip, no tip set built).
function matchTips(tree, rowOf, rows, memo, anyOnly = false) {
  const keys = labelKeys(tree, memo);
  const seen = new Uint8Array(rows);
  let score = 0;
  for (let v = 0; v < tree.n; v++) {
    const k = keys[v];
    const i = k == null ? undefined : rowOf.get(k);
    if (i !== undefined && !seen[i]) {
      seen[i] = 1;
      score++;
      if (anyOnly) return score;
    }
  }
  return score;
}

// Number of data keys hitting a node number: a key must be a canonical decimal integer and a node number of the tree.
function matchNodeIds(tree, rowOf) {
  let top = 0;
  for (let v = 0; v < tree.N; v++) top = Math.max(top, idOf(tree, v));
  const present = new Uint8Array(top + 1);
  for (let v = 0; v < tree.N; v++) present[idOf(tree, v)] = 1;
  let score = 0;
  for (const k of rowOf.keys()) if (/^(?:0|[1-9]\d*)$/.test(k) && Number(k) <= top && present[Number(k)]) score++;
  return score;
}

// As R's guess_extra_data_by(): known column names first, then the number of content hits as fallback; only a UI default.
export function guessKey(tree, table, memo = createJoinMemo()) {
  const byName = new Map(table.columns.map((c) => [c.name, c]));
  // With a single candidate key column there can be no tie, so one hit suffices and the remaining hits need not be counted.
  const single = NAME_KEYS.filter((n) => byName.has(n)).length + (byName.has("node") ? 1 : 0) === 1;
  const tipScore = (col, anyOnly = false) => matchTips(tree, columnIndex(memo, col).rowOf, col.values.length, memo, anyOnly);
  const named = [];
  for (const name of NAME_KEYS) {
    if (!byName.has(name)) continue;
    const score = tipScore(byName.get(name), single);
    if (score > 0) named.push({ dataBy: name, treeBy: "label", score });
  }
  if (byName.has("node")) {
    const score = matchNodeIds(tree, columnIndex(memo, byName.get("node")).rowOf);
    if (score > 0) named.push({ dataBy: "node", treeBy: "node", score });
  }
  const pool = named.length
    ? named
    : table.columns.map((c) => ({ dataBy: c.name, treeBy: "label", score: tipScore(c) })).filter((c) => c.score > 0);
  if (!pool.length) throw fail("noKey");
  const best = Math.max(...pool.map((c) => c.score));
  const top = pool.filter((c) => c.score === best);
  if (top.length > 1) throw fail("ambiguousKey", { columns: top.map((c) => c.dataBy) });
  return { treeBy: top[0].treeBy, dataBy: top[0].dataBy };
}

function metaColumn(col, target, N) {
  if (col.type === "num") {
    const num = new Float64Array(N).fill(NaN);
    for (let v = 0; v < N; v++) {
      const x = target[v] >= 0 ? col.values[target[v]] : null;
      if (x != null && Number.isFinite(x)) num[v] = x;
    }
    return { kind: "num", num };
  }
  const str = new Array(N).fill(null);
  for (let v = 0; v < N; v++) {
    const x = target[v] >= 0 ? col.values[target[v]] : null;
    if (x != null) str[v] = col.type === "lgl" ? (x ? "TRUE" : "FALSE") : String(x);
  }
  return { kind: "cat", str };
}

// Join as add_extra_data(tree_by, data_by, join): returns the node columns and the match report.
// R raises an error for duplicate data keys; here meta = null and the list of duplicate keys are returned.
export function buildMeta(tree, table, { treeBy, dataBy, join = "left" } = {}, memo = createJoinMemo()) {
  if (!table.nrow || table.columns.length < 2) throw fail("empty");
  if (!TREE_KEYS.includes(treeBy)) throw fail("treeBy");
  if (!JOINS.includes(join)) throw fail("join");
  const keyCol = table.columns.find((c) => c.name === dataBy);
  if (!keyCol) throw fail("dataBy");
  const { rowOf, dup, missing } = columnIndex(memo, keyCol);

  // Look up node by node: hit rows are written to target; hits and duplicates of tips are counted per row, tip keys without a hit are counted separately.
  const rows = keyCol.values.length;
  const target = new Int32Array(tree.N).fill(-1);
  const hit = new Uint8Array(rows);
  const tipHits = new Uint32Array(rows);
  const tipOnly = new Map();
  let matchedNodes = 0;
  let matchedInternal = 0;
  let nodeKeys = 0;
  const labels = treeBy === "label" ? labelKeys(tree, memo) : null;
  for (let v = 0; v < tree.N; v++) {
    const k = labels ? labels[v] : String(idOf(tree, v));
    if (k == null) continue;
    nodeKeys++;
    const i = rowOf.get(k);
    if (i === undefined) {
      if (v < tree.n) tipOnly.set(k, (tipOnly.get(k) ?? 0) + 1);
      continue;
    }
    target[v] = i;
    hit[i] = 1;
    matchedNodes++;
    if (v >= tree.n) matchedInternal++;
    else tipHits[i]++;
  }

  let rateMatched = 0;
  let rateTotal = 0;
  let treeDuplicates = 0;
  if (treeBy === "label") {
    for (let i = 0; i < rows; i++) {
      if (tipHits[i] > 0) rateMatched++;
      if (tipHits[i] > 1) treeDuplicates++;
    }
    rateTotal = rateMatched + tipOnly.size;
    for (const c of tipOnly.values()) if (c > 1) treeDuplicates++;
  } else {
    rateMatched = matchedNodes;
    rateTotal = nodeKeys;
  }

  // Rows whose data key is not in the tree (including duplicate-key rows): the first row of a key was hit by no node.
  const unmatched = [];
  let unmatchedCount = 0;
  const values = keyCol.values;
  for (let i = 0; i < rows; i++) {
    const k = cellKey(keyCol, values[i]);
    if (k == null) continue;
    const first = dup.size ? rowOf.get(k) : i;
    if (hit[first]) continue;
    unmatchedCount++;
    if (unmatched.length < EXAMPLES) unmatched.push(k);
  }

  const others = table.columns.filter((c) => c !== keyCol);
  const renamed = others.filter((c) => TREE_COLUMNS.includes(c.name)).map((c) => c.name);
  const { name } = joinNames(table.columns.map((c) => c.name), dataBy);
  const finalName = (c) => name(c.name);
  const names = others.map(finalName);
  const all = [dataBy, ...names];
  const clash = all.find((n, i) => all.indexOf(n) !== i);

  const report = {
    treeBy,
    dataBy,
    join,
    rows: table.nrow,
    rate: { matched: rateMatched, total: rateTotal, unit: treeBy === "label" ? "tips" : "nodes" },
    matchedNodes,
    matchedInternal,
    missingKeys: missing,
    unmatched: { count: unmatchedCount, examples: unmatched },
    duplicates: { count: dup.size, examples: [...dup].slice(0, EXAMPLES) },
    treeDuplicates,
    renamed,
    dates: others.filter((c) => c.type === "date").map(finalName),
  };
  if (dup.size || clash) return { meta: null, report: { ...report, error: dup.size ? "duplicateKey" : "nameClash", clash } };

  const columns = new Map();
  others.forEach((c, i) => columns.set(names[i], metaColumn(c, target, tree.N)));
  const meta = {
    name: table.name ?? null,
    sheet: table.sheet ?? null,
    sheets: table.sheets ?? null,
    format: table.format ?? null,
    key: dataBy,
    mode: treeBy,
    join,
    matched: rateMatched,
    total: rateTotal,
    columns,
    report,
  };
  return { meta, report };
}

// Node data sent by the R side with the widget: each column arranged by node id (1..N).
export function metaFromPayload(tree, payload) {
  if (!payload) return null;
  const columns = new Map();
  const N = tree.N;
  for (const [name, c] of Object.entries(payload)) {
    const values = Array.isArray(c.values) ? c.values : [c.values];
    const at = (v) => values[idOf(tree, v) - 1];
    if (c.kind === "range") {
      const lo = new Float64Array(N).fill(NaN);
      const hi = new Float64Array(N).fill(NaN);
      const lower = Array.isArray(c.lower) ? c.lower : [c.lower];
      const upper = Array.isArray(c.upper) ? c.upper : [c.upper];
      for (let v = 0; v < N; v++) {
        const i = idOf(tree, v) - 1;
        if (lower[i] != null && lower[i] !== "NA") lo[v] = Number(lower[i]);
        if (upper[i] != null && upper[i] !== "NA") hi[v] = Number(upper[i]);
      }
      columns.set(name, { kind: "range", lo, hi });
    } else if (c.kind === "num") {
      const num = new Float64Array(N).fill(NaN);
      for (let v = 0; v < N; v++) {
        const x = at(v);
        if (x != null && x !== "NA") num[v] = Number(x);
      }
      columns.set(name, { kind: "num", num });
    } else {
      const str = new Array(N).fill(null);
      const literal = new Set([].concat(c.literalNA ?? []));
      for (let v = 0; v < N; v++) {
        const x = at(v);
        if (x != null && (x !== "NA" || literal.has(idOf(tree, v)))) str[v] = String(x);
      }
      columns.set(name, { kind: "cat", str, levels: c.levels ? (Array.isArray(c.levels) ? c.levels : [c.levels]) : undefined });
    }
  }
  return { name: null, key: "node", mode: "node", matched: tree.N, total: tree.N, columns };
}
