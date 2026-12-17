import { idOf, labelOf } from "./model.js";

// Clades of a tree as data, independent of drawing. A tip label is what identifies a sample, the MRCA of the matched tips
// is the node a group resolves to, and a Clade ID only names the group: nothing here looks a node up by its ID or number.
// R/clade_map.R implements the same rules; tests/testthat/fixtures/clades/cases.json holds their common expectations.

export const ALL_ROW = "(all)";
export const MISSING_LEVEL = "(missing)";
const MAX_ID = 200;

// null when `id` can name a clade, otherwise why not.
export function checkCladeId(id) {
  if (typeof id !== "string" || id.trim() === "") return "empty";
  // eslint-disable-next-line no-control-regex
  if (id !== id.trim() || id.length > MAX_ID || id === ALL_ROW || /[\u0000-\u001f\u007f]/.test(id)) return "invalid";
  return null;
}

// The smallest internal node above tips `lo` and `hi` (tips below a node are consecutive), climbing from `lo`.
export function mrcaOfRange(tree, lo, hi) {
  if (lo === hi) return lo;
  const { parent, tipLo, tipCount } = tree;
  let u = parent[lo];
  while (!(tipLo[u] <= lo && hi < tipLo[u] + tipCount[u])) u = parent[u];
  return u;
}

function labelIndex(tree) {
  const index = new Map();
  const repeated = new Set();
  for (let v = 0; v < tree.n; v++) {
    const l = labelOf(tree, v);
    if (l === "") continue;
    if (index.has(l)) repeated.add(l);
    else index.set(l, v);
  }
  return { index, repeated };
}

// A root with more than two children is what ape calls an unrooted tree: MRCAs are then relative to the drawn root.
function basalPolytomy(tree) {
  let kids = 0;
  for (let c = tree.firstChild[tree.root]; c >= 0; c = tree.nextSibling[c]) kids++;
  return kids > 2;
}

const cladeTips = (tree, v) => tree.tipCount[v];

// Resolves a table of tips and Clade IDs on `tree` without changing anything. `rows` = { tips, ids } (strings, null or ""
// for an empty cell). `existing` = [{ node, id, listed }]: `listed` clades (collapsed, or kept on the root) are objects an
// import must agree with, the others only remember the ID a node had while it was collapsed. Every MRCA is computed before
// any is applied, so the order of the groups cannot matter. With `force`, the conflicts that only concern names are settled
// instead of reported: groups with one MRCA become one clade named `<first ID>_merged` (`merges`), and an ID that is taken
// or a node that is already collapsed under another ID gives the clade another ID (`renames`). Optional `colors` (branch
// colour of the tip of each row) give `tipColors` = { nodes, hex, blank, unmatched }; optional `fills` (fixed fill of the
// clade of each row) give each clade its `fill`. A colour that cannot be read or two colours for one tip are conflicts.
export function resolveCladeMap(tree, { tips, ids, colors = null, fills = null }, existing = [], { force = false } = {}) {
  const { index, repeated } = labelIndex(tree);
  const groups = new Map();
  const owner = new Map();
  const conflicts = [];
  const seen = new Set();
  const multi = new Map();
  const badIds = new Set();
  const colorOf = new Map();
  const colorClash = new Map();
  const badColors = new Map();
  const fillOf = new Map();
  const fillClash = new Map();
  const badFills = new Map();
  let emptyTipRows = 0;
  let duplicateRows = 0;
  const count = tips.length;
  for (let i = 0; i < count; i++) {
    const tip = (tips[i] ?? "").trim();
    const id = (ids[i] ?? "").trim();
    if (tip === "") {
      if (id !== "") emptyTipRows++;
      continue;
    }
    seen.add(tip);
    if (colors) {
      const text = (colors[i] ?? "").trim();
      const hex = normalizeHex(text);
      if (text !== "" && !hex) {
        if (!badColors.has(text)) badColors.set(text, tip);
      } else if (hex && !colorOf.has(tip)) colorOf.set(tip, hex);
      else if (hex && colorOf.get(tip) !== hex) {
        if (!colorClash.has(tip)) colorClash.set(tip, new Set([colorOf.get(tip)]));
        colorClash.get(tip).add(hex);
      }
    }
    if (id === "") continue;
    if (fills && !checkCladeId(id)) {
      const text = (fills[i] ?? "").trim();
      const hex = normalizeHex(text);
      if (text !== "" && !hex) {
        if (!badFills.has(text)) badFills.set(text, id);
      } else if (hex && !fillOf.has(id)) fillOf.set(id, hex);
      else if (hex && fillOf.get(id) !== hex) {
        if (!fillClash.has(id)) fillClash.set(id, new Set([fillOf.get(id)]));
        fillClash.get(id).add(hex);
      }
    }
    if (checkCladeId(id)) {
      badIds.add(id);
      continue;
    }
    const was = owner.get(tip);
    if (was === undefined) {
      owner.set(tip, id);
      let g = groups.get(id);
      if (!g) groups.set(id, (g = { id, source: [] }));
      g.source.push(tip);
    } else if (was === id) duplicateRows++;
    else {
      if (!multi.has(tip)) multi.set(tip, new Set([was]));
      multi.get(tip).add(id);
    }
  }
  for (const id of badIds) conflicts.push({ type: "invalidId", id });
  for (const [tip, names] of multi) conflicts.push({ type: "tipMultipleClades", tip, ids: [...names] });
  for (const [color, tip] of badColors) conflicts.push({ type: "invalidColor", color, tip });
  for (const [tip, set] of colorClash) conflicts.push({ type: "tipMultipleColors", tip, colors: [...set] });
  for (const [color, id] of badFills) conflicts.push({ type: "invalidFill", color, id });
  for (const [id, set] of fillClash) conflicts.push({ type: "cladeMultipleFills", id, colors: [...set] });

  // Branch colours of the tips, by node; a tip the tree does not have keeps nothing, one it has twice is a conflict.
  let tipColors = null;
  if (colors) {
    const nodes = [];
    const hex = [];
    let unmatchedColors = 0;
    for (const [tip, c] of colorOf) {
      const v = index.get(tip);
      if (v === undefined) unmatchedColors++;
      else if (repeated.has(tip)) conflicts.push({ type: "ambiguousColorTip", tip });
      else {
        nodes.push(v);
        hex.push(c);
      }
    }
    let blank = 0;
    for (const tip of seen) if (!colorOf.has(tip)) blank++;
    tipColors = { nodes: Int32Array.from(nodes), hex, blank, unmatched: unmatchedColors };
  }

  const clades = [];
  const skipped = [];
  const unmatched = [];
  let matchedTips = 0;
  for (const g of groups.values()) {
    let lo = Infinity;
    let hi = -1;
    let matched = 0;
    const missing = [];
    for (const tip of g.source) {
      const v = index.get(tip);
      if (v === undefined) {
        missing.push(tip);
        continue;
      }
      if (repeated.has(tip)) conflicts.push({ type: "ambiguousTip", tip, id: g.id });
      matched++;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    unmatched.push(...missing);
    matchedTips += matched;
    if (matched === 0) skipped.push({ id: g.id, reason: "noMatch", source: g.source.length });
    else if (lo === hi) skipped.push({ id: g.id, reason: "singleTip", source: g.source.length, tip: labelOf(tree, lo), unmatched: missing });
    else {
      const node = mrcaOfRange(tree, lo, hi);
      const covered = cladeTips(tree, node);
      clades.push({ id: g.id, node, source: g.source.length, matched, covered, extra: covered - matched, unmatched: missing, root: node === tree.root, reused: false, fill: fillOf.get(g.id) ?? null });
    }
  }

  const merges = [];
  const renames = [];
  const taken = new Set([...existing.filter((e) => e.listed).map((e) => e.id), ...clades.map((c) => c.id)]);
  let next = nextCladeNumber(taken);
  const freshId = () => {
    while (taken.has(`Clade_${next}`)) next++;
    taken.add(`Clade_${next}`);
    return `Clade_${next}`;
  };
  if (force) {
    const at = new Map();
    for (const c of clades) {
      if (!at.has(c.node)) at.set(c.node, []);
      at.get(c.node).push(c);
    }
    clades.length = 0;
    for (const group of at.values()) {
      if (group.length === 1) {
        clades.push(group[0]);
        continue;
      }
      const wanted = `${group[0].id.slice(0, MAX_ID - 7)}_merged`;
      const id = taken.has(wanted) ? freshId() : wanted;
      taken.add(id);
      const matched = group.reduce((n, c) => n + c.matched, 0);
      merges.push({ id, from: group.map((c) => c.id) });
      clades.push({ ...group[0], id, source: group.reduce((n, c) => n + c.source, 0), matched, extra: group[0].covered - matched, unmatched: group.flatMap((c) => c.unmatched) });
    }
  }

  const byNode = new Map();
  for (const c of clades) {
    if (!byNode.has(c.node)) byNode.set(c.node, []);
    byNode.get(c.node).push(c.id);
  }
  for (const [node, names] of byNode) if (names.length > 1) conflicts.push({ type: "sameMrca", ids: names, tips: cladeTips(tree, node), first: labelOf(tree, tree.tipLo[node]), last: labelOf(tree, tree.tipLo[node] + tree.tipCount[node] - 1) });

  const heldBy = new Map();
  const atNode = new Map();
  for (const e of existing) {
    if (e.listed) heldBy.set(e.id, e.node);
    atNode.set(e.node, e);
  }
  for (const c of clades) {
    const held = heldBy.get(c.id);
    const here = atNode.get(c.node);
    const inUse = held !== undefined && held !== c.node;
    const otherId = here?.listed && here.id !== c.id;
    if (force && otherId) {
      renames.push({ from: c.id, to: here.id });
      c.id = here.id;
      c.reused = true;
    } else if (force && inUse) {
      const to = freshId();
      renames.push({ from: c.id, to });
      c.id = to;
    } else if (inUse) conflicts.push({ type: "idInUse", id: c.id, tips: cladeTips(tree, held) });
    else if (otherId) conflicts.push({ type: "nodeHasOtherId", id: c.id, existing: here.id });
    else c.reused = !!here?.listed && here.id === c.id;
  }

  // Coverage over the clades that can be drawn; clades are nested or disjoint, so the outermost ones add up.
  const drawn = clades.filter((c) => !c.root).sort((a, b) => a.node - b.node);
  let coveredTips = 0;
  let matchedDrawn = 0;
  let end = -1;
  for (const c of drawn) {
    matchedDrawn += c.matched;
    if (c.node >= end) {
      coveredTips += c.covered;
      end = tree.intEnd[c.node];
    }
  }
  return {
    ok: conflicts.length === 0,
    conflicts,
    clades,
    merges,
    renames,
    tipColors,
    skipped,
    unmatched,
    unrooted: basalPolytomy(tree),
    totals: {
      fileTips: seen.size,
      assignedTips: owner.size,
      unassignedTips: seen.size - owner.size,
      matchedTips,
      unmatchedTips: unmatched.length,
      duplicateRows,
      emptyTipRows,
      foldable: drawn.length,
      rootClades: clades.length - drawn.length,
      coveredTips,
      extraTips: coveredTips - matchedDrawn,
      skipped: skipped.length,
    },
  };
}

// "#RRGGBB" (upper case), or "#RRGGBBAA" when not opaque, of a colour written as six or eight hex digits with or without "#";
// null for anything else.
export function normalizeHex(text) {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const alpha = (m[2] ?? "FF").toUpperCase();
  return `#${m[1].toUpperCase()}${alpha === "FF" ? "" : alpha}`;
}

// Tips whose value in a table column differs from the one the tree data holds: { count, examples }. Missing values on
// either side are not a difference. `known(v)` is the text of tip v, or null.
export function tipValueConflicts(tree, tips, values, known) {
  const { index, repeated } = labelIndex(tree);
  const examples = [];
  let count = 0;
  for (let i = 0; i < tips.length; i++) {
    const tip = (tips[i] ?? "").trim();
    const text = (values[i] ?? "").trim();
    const v = index.get(tip);
    if (text === "" || v === undefined || repeated.has(tip)) continue;
    const have = known(v);
    if (have == null || have === "" || have === text) continue;
    count++;
    if (examples.length < 3) examples.push(`${tip}: ${text} ≠ ${have}`);
  }
  return { count, examples };
}

// The clades of the current state in preorder: { node, id, state, parent, depth, tips }. A clade is listed while it is
// collapsed ("collapsed", or "nested" below another collapsed clade) or kept on the root, which cannot be drawn collapsed.
export function cladeEntries(tree, collapsed, cladeIds) {
  const nodes = [...cladeIds.keys()].filter((v) => collapsed[v] || v === tree.root).sort((a, b) => a - b);
  const out = [];
  const stack = [];
  for (const v of nodes) {
    while (stack.length && v >= tree.intEnd[stack[stack.length - 1].node]) stack.pop();
    const up = stack[stack.length - 1];
    const hidden = stack.some((e) => e.state !== "root");
    const entry = { node: v, id: cladeIds.get(v), state: v === tree.root ? "root" : hidden ? "nested" : "collapsed", parent: up?.id ?? null, depth: stack.length, tips: tree.tipCount[v] };
    out.push(entry);
    stack.push(entry);
  }
  return out;
}

// The next automatic IDs, numbered past every Clade_<k> in use so that an ID is never given twice.
export function nextCladeNumber(ids) {
  let top = 0;
  for (const id of ids) {
    const m = /^Clade_(\d+)$/.exec(id);
    if (m) top = Math.max(top, Number(m[1]));
  }
  return top + 1;
}

// Tips in the order of the tree data (their stable ids) with the innermost listed clade of each: a two-column table
// cannot hold more than one clade per tip, so an outer clade keeps only the tips outside its inner clades.
export function cladeMapRows(tree, entries) {
  const of = new Array(tree.n).fill("");
  for (const e of entries) {
    const lo = tree.tipLo[e.node];
    for (let v = lo; v < lo + tree.tipCount[e.node]; v++) of[v] = e.id;
  }
  const order = Array.from({ length: tree.n }, (_, v) => v).sort((a, b) => idOf(tree, a) - idOf(tree, b));
  return { tips: order.map((v) => labelOf(tree, v)), ids: order.map((v) => of[v]) };
}

export const TIP_COLUMNS = { tip: "tip_label", clade: "clade_id", color: "color_hex", fill: "clade_fill" };

// The exported table of the tips: tip_label and clade_id as in cladeMapRows(), then `hex` (branch colour per tip) as
// color_hex, the tip `fields` ({ name, text(v) }) and, when a clade has a fixed fill, `fills` (per entry) as clade_fill.
// Field names that repeat a column get a suffix.
export function cladeMapTable(tree, entries, { hex = null, fields = [], fills = null } = {}) {
  const inner = new Int32Array(tree.n).fill(-1);
  entries.forEach((e, i) => inner.fill(i, tree.tipLo[e.node], tree.tipLo[e.node] + tree.tipCount[e.node]));
  const withFill = !!fills?.some(Boolean);
  const columns = [TIP_COLUMNS.tip, TIP_COLUMNS.clade];
  if (hex) columns.push(TIP_COLUMNS.color);
  const taken = new Set([...columns, ...(withFill ? [TIP_COLUMNS.fill] : [])]);
  for (const f of fields) {
    let name = f.name;
    for (let k = 2; taken.has(name); k++) name = `${f.name}.${k}`;
    taken.add(name);
    columns.push(name);
  }
  if (withFill) columns.push(TIP_COLUMNS.fill);
  const order = Array.from({ length: tree.n }, (_, v) => v).sort((a, b) => idOf(tree, a) - idOf(tree, b));
  const rows = new Array(tree.n);
  for (let i = 0; i < order.length; i++) {
    const v = order[i];
    const e = inner[v];
    const row = [labelOf(tree, v), e >= 0 ? entries[e].id : ""];
    if (hex) row.push(hex[v]);
    for (const f of fields) row.push(f.text(v));
    if (withFill) row.push(e >= 0 ? (fills[e] ?? "") : "");
    rows[i] = row;
  }
  return { columns, rows };
}

// Where the clades go when tips are removed: nodeMap[old] is the place of a tip in `next`. Each clade is located again as
// the MRCA of the tips it keeps. `clades` = [{ node, id, collapsed }] on `tree`, in preorder. No tip left removes a clade,
// one tip cannot be a clade; when two clades come to one node the inner one stays (a collapsed one before an expanded one).
export function inheritClades(tree, next, nodeMap, clades) {
  const out = new Map();
  const dropped = [];
  for (const c of clades) {
    const lo = tree.tipLo[c.node];
    let min = Infinity;
    let max = -1;
    let left = 0;
    for (let v = lo; v < lo + tree.tipCount[c.node]; v++) {
      const u = nodeMap[v];
      if (u < 0) continue;
      left++;
      if (u < min) min = u;
      if (u > max) max = u;
    }
    if (left === 0) dropped.push({ id: c.id, reason: "noTips" });
    else if (left === 1) dropped.push({ id: c.id, reason: "singleTip", tip: labelOf(next, min) });
    else {
      const node = mrcaOfRange(next, min, max);
      const was = out.get(node);
      const entry = { node, id: c.id, collapsed: !!c.collapsed && node !== next.root, from: c.node };
      if (was && !(entry.collapsed || !was.collapsed)) dropped.push({ id: c.id, reason: "merged", into: was.id });
      else {
        if (was) dropped.push({ id: was.id, reason: "merged", into: c.id });
        out.set(node, entry);
      }
    }
  }
  return { clades: [...out.values()].sort((a, b) => a.node - b.node), dropped };
}

// ---- Table files ----

export const CLADE_FORMATS = ["csv", "tsv", "txt", "xlsx"];

const cellText = (s, delim) => (/["\r\n]/.test(s) || s.includes(delim) ? `"${s.replaceAll('"', '""')}"` : s);

export function delimitedRows(columns, rows, delim) {
  const line = (cells) => cells.map((c) => cellText(c ?? "", delim)).join(delim);
  return `${[line(columns), ...rows.map(line)].join("\n")}\n`;
}

export function delimitedText({ tips, ids }, delim) {
  const out = new Array(tips.length + 1);
  out[0] = `tip_label${delim}clade_id`;
  for (let i = 0; i < tips.length; i++) out[i + 1] = `${cellText(tips[i], delim)}${delim}${cellText(ids[i], delim)}`;
  return `${out.join("\n")}\n`;
}

// ---- Summaries ----

// `fields` are the columns of the tips: { name, kind: "num" | "cat", at(tip) -> number | string | null }.
export const numericValue = (x) => {
  if (typeof x === "number") return Number.isFinite(x) ? x : null;
  if (x == null || String(x).trim() === "") return null;
  const y = Number(x);
  return Number.isFinite(y) ? y : null;
};
const isMissing = (x) => x == null || x === "" || (typeof x === "number" && !Number.isFinite(x));

// Mean, median, sample standard deviation and range; statistics without enough values are null, never 0.
export function numericStats(xs) {
  const n = xs.length;
  if (!n) return { mean: null, median: null, sd: null, min: null, max: null, n: 0 };
  const s = Float64Array.from(xs).sort();
  let sum = 0;
  for (let i = 0; i < n; i++) sum += s[i];
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (s[i] - mean) ** 2;
  return { mean, median: n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2, sd: n > 1 ? Math.sqrt(ss / (n - 1)) : null, min: s[0], max: s[n - 1], n };
}

const compareLevels = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const tipsOfEntry = (tree, e) => ({ lo: tree.tipLo[e.node], hi: tree.tipLo[e.node] + tree.tipCount[e.node] });

// Each tip once, however many nested clades hold it.
function unionTips(tree, entries) {
  const seen = new Uint8Array(tree.n);
  const out = [];
  for (const e of entries) {
    const { lo, hi } = tipsOfEntry(tree, e);
    for (let v = lo; v < hi; v++) {
      if (!seen[v]) {
        seen[v] = 1;
        out.push(v);
      }
    }
  }
  return out.sort((a, b) => a - b);
}

// One row per clade over its full set of tips, hidden ones included, then ALL_ROW over the tips counted once. Column names
// are those of R's clade_summary().
export function summarizeClades(tree, entries, fields) {
  const levels = new Map();
  for (const f of fields) {
    if (f.kind === "num") continue;
    const set = new Set();
    for (const v of unionTips(tree, entries)) {
      const x = f.at(v);
      if (!isMissing(x)) set.add(String(x));
    }
    levels.set(f.name, [...set].sort(compareLevels));
  }
  const columns = ["clade_id", "n_tips", "state"];
  for (const f of fields) {
    if (f.kind === "num") columns.push(`${f.name}.mean`, `${f.name}.median`, `${f.name}.sd`, `${f.name}.min`, `${f.name}.max`, `${f.name}.n`, `${f.name}.missing`);
    else {
      for (const l of levels.get(f.name)) columns.push(`${f.name}[${l}].n`, `${f.name}[${l}].prop`);
      columns.push(`${f.name}.missing`);
    }
  }
  const rowOf = (head, list) => {
    const row = [...head];
    for (const f of fields) {
      if (f.kind === "num") {
        const xs = [];
        for (const v of list) {
          const x = numericValue(f.at(v));
          if (x !== null) xs.push(x);
        }
        const s = numericStats(xs);
        row.push(s.mean, s.median, s.sd, s.min, s.max, s.n, list.length - s.n);
      } else {
        const counts = new Map();
        let present = 0;
        for (const v of list) {
          const x = f.at(v);
          if (isMissing(x)) continue;
          present++;
          const k = String(x);
          counts.set(k, (counts.get(k) ?? 0) + 1);
        }
        for (const l of levels.get(f.name)) {
          const c = counts.get(l) ?? 0;
          row.push(c, present ? c / present : null);
        }
        row.push(list.length - present);
      }
    }
    return row;
  };
  const rows = entries.map((e) => {
    const { lo, hi } = tipsOfEntry(tree, e);
    const list = [];
    for (let v = lo; v < hi; v++) list.push(v);
    return rowOf([e.id, e.tips, e.state], list);
  });
  const all = unionTips(tree, entries);
  rows.push(rowOf([ALL_ROW, all.length, ""], all));
  return { columns, rows };
}

// ---- Display of the numbers of a table ----

const MEASURE_SUFFIX = /\.(prop|mean|median|sd|min|max)$/;
const MEASURE_FUNCTIONS = new Set(["prop", "mean", "median", "sd", "min", "max", "sum"]);

// What each column holds: "prop" (a share), "measure" (a statistic) or null (a count, a key or text). `fun` is the function
// of a pivot table, null for a summary table, whose columns name their statistic.
export function columnMeasures(columns, fun = null) {
  return columns.map((name) => {
    if (fun) return MEASURE_FUNCTIONS.has(fun) ? (fun === "prop" ? "prop" : "measure") : null;
    const m = MEASURE_SUFFIX.exec(name);
    return m ? (m[1] === "prop" ? "prop" : "measure") : null;
  });
}

// `format` = { mode: "auto" | "fixed" | "percent", digits }: fixed gives statistics that many decimals, percent also shows
// shares as percentages. Counts stay whole numbers. Returns the text of a number and the matching Excel format per column.
export function cladeNumberFormat(columns, fun, { mode = "auto", digits = 2 } = {}, auto = String) {
  const kinds = columnMeasures(columns, fun);
  const d = Math.min(10, Math.max(0, Math.round(Number(digits)) || 0));
  const decimals = d ? `.${"0".repeat(d)}` : "";
  return {
    text(x, j) {
      if (x == null) return "";
      if (typeof x !== "number") return String(x);
      if (mode === "auto" || !kinds[j]) return Number.isInteger(x) ? String(x) : auto(x);
      return mode === "percent" && kinds[j] === "prop" ? `${(x * 100).toFixed(d)}%` : x.toFixed(d);
    },
    excel: kinds.map((k) => (mode === "auto" || !k ? null : mode === "percent" && k === "prop" ? `0${decimals}%` : `0${decimals}`)),
  };
}

export const PIVOT_FUNCTIONS = ["count", "prop", "mean", "median", "sd", "min", "max", "sum", "n", "missing"];
export const FILTER_OPS = ["eq", "ne", "gt", "ge", "lt", "le", "contains", "missing", "present"];

// A filter compares numbers when both sides are numbers, otherwise text. Only "missing" admits a missing value.
function passes(value, { op, value: want }) {
  if (op === "missing") return isMissing(value);
  if (isMissing(value)) return false;
  if (op === "present") return true;
  if (op === "contains") return String(value).includes(String(want ?? ""));
  const a = numericValue(value);
  const b = numericValue(want);
  const num = a !== null && b !== null;
  const l = num ? a : String(value);
  const r = num ? b : String(want ?? "");
  if (op === "eq") return l === r;
  if (op === "ne") return l !== r;
  if (op === "gt") return l > r;
  if (op === "ge") return l >= r;
  if (op === "lt") return l < r;
  if (op === "le") return l <= r;
  throw new Error(`Unknown filter: ${op}`);
}

function cellValue(fun, list, field, denominator, level) {
  if (fun === "count" || fun === "prop") {
    let c = 0;
    if (field) for (const v of list) c += isMissing(field.at(v)) ? 0 : 1;
    else c = list.length;
    if (fun === "count") return c;
    return level === MISSING_LEVEL || !denominator ? null : c / denominator;
  }
  const xs = [];
  for (const v of list) {
    const x = numericValue(field.at(v));
    if (x !== null) xs.push(x);
  }
  if (fun === "n") return xs.length;
  if (fun === "missing") return list.length - xs.length;
  if (fun === "sum") return xs.length ? xs.reduce((s, x) => s + x, 0) : null;
  return numericStats(xs)[fun];
}

// A pivot of the tips of the clades. `rows`, `cols` and `group` name fields or "clade_id"; `values` is the field `fun` reads
// (count and prop may go without). With a clade field a tip counts once per clade that holds it, as nested clades each have
// their full set; every other cell and the ALL_ROW row count a tip once. Proportions are of the non-missing values of the row.
export function pivotClades(tree, entries, fields, { rows = "clade_id", cols = null, group = null, values = null, fun = "count", filter = [], sort = null } = {}) {
  if (!PIVOT_FUNCTIONS.includes(fun)) throw new Error(`Unknown function: ${fun}`);
  if (fun !== "count" && fun !== "prop" && !values) throw new Error(`\`${fun}\` needs a value field.`);
  const byName = new Map(fields.map((f) => [f.name, f]));
  const fieldOf = (name) => {
    const f = byName.get(name);
    if (!f) throw new Error(`Unknown field: ${name}`);
    return f;
  };
  const valueField = values ? fieldOf(values) : null;
  const usesClade = [rows, cols, group].includes("clade_id");
  const filters = filter.filter((c) => c.field !== "clade_id").map((c) => ({ c, f: fieldOf(c.field) }));
  const cladeFilters = filter.filter((c) => c.field === "clade_id");
  const shown = entries.filter((e) => cladeFilters.every((c) => passes(e.id, c)));
  const all = unionTips(tree, shown);
  if (filters.length) {
    let w = 0;
    for (const v of all) if (filters.every(({ c, f }) => passes(f.at(v), c))) all[w++] = v;
    all.length = w;
  }
  const kept = new Uint8Array(tree.n);
  for (const v of all) kept[v] = 1;

  // Levels as numbers per tip, so that a tip of many nested clades does not build a key each time.
  const cladeLevels = shown.map((e) => e.id);
  function dimension(name) {
    if (name == null) return { levels: [""], of: null };
    if (name === "clade_id") return { levels: cladeLevels, of: null, clade: true };
    const f = fieldOf(name);
    const index = new Map();
    const of = new Int32Array(tree.n);
    for (const v of all) {
      const x = f.at(v);
      const level = isMissing(x) ? MISSING_LEVEL : String(x);
      let code = index.get(level);
      if (code === undefined) index.set(level, (code = index.size));
      of[v] = code;
    }
    return { levels: [...index.keys()], of };
  }
  const rowDim = dimension(rows);
  const colDim = dimension(cols);
  const groupDim = dimension(group);
  const R = rowDim.levels.length;
  const C = colDim.levels.length;
  const cells = new Map();
  const addTip = (i, v) => {
    const pick = (d) => (d.clade ? i : d.of ? d.of[v] : 0);
    const key = (pick(groupDim) * R + pick(rowDim)) * C + pick(colDim);
    let list = cells.get(key);
    if (!list) cells.set(key, (list = []));
    list.push(v);
  };
  if (usesClade) {
    shown.forEach((e, i) => {
      const { lo, hi } = tipsOfEntry(tree, e);
      for (let v = lo; v < hi; v++) if (kept[v]) addTip(i, v);
    });
  } else for (const v of all) addTip(0, v);

  const orderOf = (dim) => {
    const order = dim.levels.map((_, i) => i);
    if (dim.clade) return order;
    const missing = dim.levels.indexOf(MISSING_LEVEL);
    return order.sort((a, b) => (a === missing ? 1 : b === missing ? -1 : compareLevels(dim.levels[a], dim.levels[b])));
  };
  const seenCols = new Set();
  const rowKeys = new Set();
  for (const key of cells.keys()) {
    seenCols.add(key % C);
    rowKeys.add(Math.floor(key / C));
  }
  const colCodes = cols ? orderOf(colDim).filter((c) => seenCols.has(c)) : [0];
  const colList = colCodes.map((c) => colDim.levels[c]);
  const rank = (dim) => {
    const out = new Int32Array(dim.levels.length);
    orderOf(dim).forEach((code, i) => (out[code] = i));
    return out;
  };
  const rowRank = rank(rowDim);
  const groupRank = rank(groupDim);
  const rowList = [...rowKeys].sort((a, b) => groupRank[Math.floor(a / R)] - groupRank[Math.floor(b / R)] || rowRank[a % R] - rowRank[b % R]);

  const counted = (list) => {
    if (valueField) {
      let c = 0;
      for (const v of list) c += isMissing(valueField.at(v)) ? 0 : 1;
      return c;
    }
    return list.length;
  };
  // The denominator of the proportions of a row: its values, leaving out those without a column level.
  const denominatorOf = (lists) => {
    if (!cols) return counted(all);
    let total = 0;
    colList.forEach((c, j) => {
      if (c !== MISSING_LEVEL) total += counted(lists[j]);
    });
    return total;
  };
  const makeRow = (head, lists) => {
    const den = denominatorOf(lists);
    return [...head, ...lists.map((list, j) => cellValue(fun, list, valueField, den, colList[j]))];
  };
  const out = rowList.map((key) => {
    const head = [rowDim.levels[key % R]];
    if (group) head.unshift(groupDim.levels[Math.floor(key / R)]);
    return makeRow(head, colCodes.map((c) => cells.get(key * C + c) ?? []));
  });
  const allLists = colCodes.map((c) => (cols && colDim.of ? all.filter((v) => colDim.of[v] === c) : cols ? [] : all));
  // With clades as columns a tip of several clades belongs to each, so the bottom row of such a table has no cells of its own.
  const total = makeRow(group ? [ALL_ROW, ALL_ROW] : [ALL_ROW], allLists);
  const valueCols = cols ? colList : [fun];
  const columns = [...(group ? [group] : []), rows, ...valueCols];
  if (sort?.by) {
    const j = columns.indexOf(sort.by);
    if (j < 0) throw new Error(`Unknown column: ${sort.by}`);
    const sign = sort.desc ? -1 : 1;
    const order = out.map((row, i) => ({ row, i }));
    order.sort((a, b) => {
      const x = a.row[j];
      const y = b.row[j];
      if (x == null || y == null) return x == null && y == null ? a.i - b.i : x == null ? 1 : -1;
      const d = typeof x === "number" && typeof y === "number" ? x - y : compareLevels(String(x), String(y));
      return sign * d || a.i - b.i;
    });
    return { columns, rows: [...order.map((o) => o.row), total] };
  }
  return { columns, rows: [...out, total] };
}
