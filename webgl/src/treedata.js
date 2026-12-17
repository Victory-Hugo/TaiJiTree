// Data carried by the tree file: basic information, node attributes and branch attributes, read-only. Only fields that actually exist in the file are included
// (empty labels and missing branch lengths produce no empty columns); node attributes sent from R (support, HPD intervals, ...) are merged into the node table.
import { idOf, labelOf } from "./model.js";
import { fmtNum } from "./legend.js";
import { getLang, t } from "./i18n.js";

const cache = new WeakMap();

const col = (name, type, values) => ({ name, type, values });
const num = (x) => (Number.isFinite(x) ? x : null);

const statsCache = new WeakMap();
const HIST_BINS = 24;

// Summary statistics of the tree file, computed once per tree and per set of loaded branch lengths (`loaded`: the
// lengths read from the file, unchanged by cladogram or fixed-length display modes). Branches without a length in the
// file are left out of the length statistics.
export function treeStats(tree, loaded = tree.branch) {
  let per = statsCache.get(tree);
  if (per?.loaded === loaded) return per.stats;
  const { n, N, root } = tree;
  const kids = new Int32Array(N);
  for (let v = 0; v < N; v++) if (tree.parent[v] >= 0) kids[tree.parent[v]]++;
  let poly = 0;
  let maxKids = 0;
  for (let v = n; v < N; v++) {
    if (kids[v] > 2) poly++;
    maxKids = Math.max(maxKids, kids[v]);
  }
  const branches = N - 1;
  const present = tree.lengthCount ?? branches;
  const values = new Float64Array(present);
  let k = 0;
  if (present) for (let v = 0; v < N; v++) if (v !== root && (!tree.hasLength || tree.hasLength[v])) values[k++] = loaded[v];
  let lengths = null;
  if (k) {
    const sorted = values.subarray(0, k).sort();
    let sum = 0;
    for (let i = 0; i < k; i++) sum += sorted[i];
    const median = k % 2 ? sorted[(k - 1) / 2] : (sorted[k / 2 - 1] + sorted[k / 2]) / 2;
    const min = sorted[0];
    const max = sorted[k - 1];
    let zero = 0;
    while (zero < k && sorted[zero] === 0) zero++;
    // Equal-width bins over [min, max]; one bin when every length is the same.
    const bins = min === max ? 1 : HIST_BINS;
    const counts = new Array(bins).fill(0);
    const w = (max - min) / bins;
    for (let i = 0; i < k; i++) counts[w ? Math.min(bins - 1, Math.floor((sorted[i] - min) / w)) : 0]++;
    lengths = { count: k, min, median, max, sum, mean: sum / k, zero, hist: { lo: min, hi: max, counts } };
  }
  let labelled = 0;
  let numeric = 0;
  for (let v = n; v < N; v++) {
    const l = labelOf(tree, v);
    if (l === "") continue;
    labelled++;
    if (Number.isFinite(Number(l))) numeric++;
  }
  const stats = { tips: n, internal: N - n, branches, poly, maxKids, present: k, lengths, labelled, numeric };
  statsCache.set(tree, { loaded, stats });
  return stats;
}

function infoTable(tree, meta, source, loaded) {
  const s = treeStats(tree, loaded);
  const rows = [];
  const add = (property, value) => rows.push([property, String(value)]);
  if (source?.name) add(t("tree.info.source"), source.name);
  add(t("tree.info.tips"), s.tips);
  add(t("tree.info.internal"), s.internal);
  add(t("tree.info.poly"), s.poly);
  add(t("tree.info.lengths"), s.present ? t("tree.info.lengthsOf", { n: s.present, total: s.branches }) : t("tree.info.none"));
  if (s.lengths) {
    const L = s.lengths;
    add(t("tree.info.range"), `${fmtNum(L.min)} / ${fmtNum(L.median)} / ${fmtNum(L.max)}`);
    add(t("tree.info.mean"), fmtNum(L.mean));
    add(t("tree.info.total"), fmtNum(L.sum));
  }
  if (s.labelled) add(t("tree.info.labels"), s.numeric ? t("tree.info.labelsNumeric", { n: s.labelled, k: s.numeric }) : s.labelled);
  if (meta) add(t("tree.info.attrs"), [...meta.columns.keys()].join(", "));
  return { nrow: rows.length, columns: [col(t("tree.col.property"), "chr", rows.map((r) => r[0])), col(t("tree.col.value"), "chr", rows.map((r) => r[1]))] };
}

function nodeTable(tree, meta) {
  const { n, N } = tree;
  const id = new Array(N);
  const parent = new Array(N);
  const type = new Array(N);
  const labels = new Array(N);
  const tips = new Array(N);
  let anyLabel = false;
  for (let v = 0; v < N; v++) {
    id[v] = idOf(tree, v);
    parent[v] = tree.parent[v] >= 0 ? idOf(tree, tree.parent[v]) : null;
    type[v] = v < n ? "tip" : "internal";
    const l = labelOf(tree, v);
    labels[v] = l === "" ? null : l;
    if (l !== "") anyLabel = true;
    tips[v] = tree.tipCount ? tree.tipCount[v] : null;
  }
  const columns = [col("node", "num", id)];
  if (anyLabel) columns.push(col("label", "chr", labels));
  columns.push(col("type", "chr", type), col("parent", "num", parent));
  if (tree.tipCount) columns.push(col("tips", "num", tips));
  if (meta) {
    for (const [name, c] of meta.columns) {
      if (c.kind === "range") {
        columns.push(col(`${name} (low)`, "num", Array.from(c.lo, num)), col(`${name} (high)`, "num", Array.from(c.hi, num)));
      } else if (c.kind === "num") columns.push(col(name, "num", Array.from(c.num, num)));
      else columns.push(col(name, "chr", Array.from(c.str)));
    }
  }
  return { nrow: N, columns };
}

function branchTable(tree, loaded) {
  const { N } = tree;
  const child = [];
  const parent = [];
  const length = [];
  const any = (tree.lengthCount ?? 1) > 0;
  for (let v = 0; v < N; v++) {
    if (tree.parent[v] < 0) continue;
    child.push(idOf(tree, v));
    parent.push(idOf(tree, tree.parent[v]));
    length.push(any && (!tree.hasLength || tree.hasLength[v]) ? loaded[v] : null);
  }
  const columns = [col("parent", "num", parent), col("child", "num", child)];
  if (any) columns.push(col("length", "num", length));
  return { nrow: child.length, columns };
}

// Read-only views of the tree file: info (property / value), nodes and branches, with the lengths as loaded.
export function treeTables(tree, meta, source, loaded = tree.branch) {
  let hit = cache.get(tree);
  if (!hit || hit.meta !== meta || hit.lang !== getLang() || hit.name !== source?.name || hit.loaded !== loaded) {
    hit = { meta, lang: getLang(), name: source?.name, loaded, tables: [{ id: "tree:info", key: "info", table: infoTable(tree, meta, source, loaded) }, { id: "tree:nodes", key: "nodes", table: nodeTable(tree, meta) }, { id: "tree:branches", key: "branches", table: branchTable(tree, loaded) }] };
    cache.set(tree, hit);
  }
  return hit.tables;
}
