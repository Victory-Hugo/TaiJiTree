// Properties of one node, read on demand from the tree and its node attributes (nothing is precomputed per node).
// Every row says whether it was read from the file ("file") or computed by the software ("derived").
import { idOf, labelOf } from "./model.js";

export const META_TYPES = ["numeric", "range", "boolean", "string", "set"];
const RANGE_NAME = /(?:hpd|range|interval|_ci$|_ci_|(?:^|_)(?:lo|hi|low|high|min|max)(?:_|$))/i;
const BASES = ["posterior", "height", "length", "rate", "age", "support", "bootstrap", "prob"];
const SUFFIXES = ["median", "mean", "range", "95_hpd", "hpd", "set"];

// Shortest decimal that keeps 6 significant digits; the copied text is not rounded.
export function formatNumber(x) {
  if (!Number.isFinite(x)) return String(x);
  return Number.isInteger(x) && Math.abs(x) < 1e15 ? String(x) : String(Number(x.toPrecision(6)));
}

// A well-known phylogenetic parameter ("height_95%_HPD" -> { base: "height", suffix: "95_hpd" }), or null.
export function knownParameter(name) {
  const key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  for (const base of BASES) {
    if (key === base) return { base, suffix: "" };
    if (!key.startsWith(`${base}_`)) continue;
    const suffix = key.slice(base.length + 1);
    if (SUFFIXES.includes(suffix)) return { base, suffix };
  }
  return null;
}

const finite = (x) => typeof x === "number" && Number.isFinite(x);

// Type and display text of one annotation value; `asRange` marks a column whose every value is a two-number interval.
export function classifyValue(name, value, asRange = false) {
  if (value == null || (typeof value === "number" && Number.isNaN(value))) return { type: "missing" };
  if (typeof value === "number") return { type: "numeric", text: formatNumber(value), copy: String(value) };
  if (typeof value === "boolean") return { type: "boolean", text: String(value), copy: String(value) };
  if (typeof value === "string") {
    if (/^(true|false)$/i.test(value.trim())) return { type: "boolean", text: value.trim().toLowerCase(), copy: value };
    return { type: "string", text: value, copy: value };
  }
  if (Array.isArray(value)) {
    if (value.length === 2 && value.every(finite) && (asRange || RANGE_NAME.test(name))) {
      const [lo, hi] = value;
      return { type: "range", lo: formatNumber(lo), hi: formatNumber(hi), text: `[${formatNumber(lo)}, ${formatNumber(hi)}]`, copy: `${lo}, ${hi}` };
    }
    return { type: "set", text: `{${value.map((x) => (typeof x === "number" ? formatNumber(x) : String(x))).join(", ")}}`, copy: value.join(", "), items: value.length };
  }
  const json = JSON.stringify(value);
  return { type: "string", text: json, copy: json };
}

// The value of attribute `name` at node `v`: the file's own value when kept (`raw`), else rebuilt from the column.
function rawValue(col, v) {
  if (col.raw) return col.raw[v];
  if (col.kind === "num") return Number.isNaN(col.num[v]) ? null : col.num[v];
  if (col.kind === "range") return Number.isNaN(col.lo[v]) ? null : [col.lo[v], col.hi[v]];
  return col.str[v];
}

function childCount(tree, v) {
  let k = 0;
  for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) k++;
  return k;
}

// Edges to the root, and the sum of the loaded branch lengths along the path (`missing`: edges without a length).
function pathToRoot(tree, loaded, v) {
  let depth = 0;
  let dist = 0;
  let missing = 0;
  for (let u = v; tree.parent[u] >= 0; u = tree.parent[u]) {
    depth++;
    if (tree.hasLength && !tree.hasLength[u]) missing++;
    else dist += loaded[u];
  }
  return { depth, dist, missing };
}

// { v, id, basic, topology, branch, meta: { numeric, range, boolean, string, set }, missing }; each row is
// { name, nameKey?, type, origin, text, copy, lo?, hi?, known?, note? }.
export function nodeInfo(tree, meta, v, loaded = tree.branch) {
  const isTip = v < tree.n;
  const row = (nameKey, type, origin, text, extra = {}) => ({ nameKey, name: null, type, origin, text, copy: text, ...extra });
  const absent = (nameKey, note) => row(nameKey, "missing", "file", null, { note });
  const label = labelOf(tree, v);
  const isRoot = tree.parent[v] < 0;

  const basic = [
    row("node.id", "numeric", tree.nodeId ? "file" : "derived", String(idOf(tree, v))),
    row("node.type", "string", "derived", isTip ? "tip" : "internal", { valueKey: isTip ? "props.tip" : "props.internal" }),
    label === "" ? absent("node.label") : row("node.label", "string", "file", label),
  ];
  const support = tree.attributes?.support?.[v];
  if (finite(support)) basic.push(row("node.support", "numeric", "file", formatNumber(support), { copy: String(support), note: "node.supportNote" }));

  const topology = [
    isRoot ? row("node.parent", "string", "derived", null, { valueKey: "node.rootNode", copy: "" }) : row("node.parent", "numeric", "derived", String(idOf(tree, tree.parent[v]))),
    row("node.children", "numeric", "derived", String(isTip ? 0 : childCount(tree, v))),
    row("node.tips", "numeric", "derived", String(tree.tipCount[v])),
  ];
  if (!isTip) topology.push(row("node.internalBelow", "numeric", "derived", String(tree.intEnd[v] - v - 1)));
  const { depth, dist, missing: noLength } = pathToRoot(tree, loaded, v);
  topology.push(row("node.depth", "numeric", "derived", String(depth)));

  const branch = [];
  const lengthKnown = !isRoot && !(tree.hasLength && !tree.hasLength[v]) && (tree.lengthCount ?? 1) > 0;
  if (isRoot) branch.push(tree.rootEdge ? row("node.rootEdge", "numeric", "file", formatNumber(tree.rootEdge), { copy: String(tree.rootEdge) }) : absent("node.branchLength", "node.rootNoLength"));
  else if (lengthKnown) branch.push(row("node.branchLength", "numeric", "file", formatNumber(loaded[v]), { copy: String(loaded[v]) }));
  else branch.push(absent("node.branchLength", "node.noLength"));
  if (!(tree.lengthCount === 0)) {
    branch.push(row("node.rootDistance", "numeric", "derived", formatNumber(dist), { copy: String(dist), note: noLength ? "node.rootDistancePartial" : "node.rootDistanceNote", noteParams: { n: noLength } }));
  }

  const groups = Object.fromEntries(META_TYPES.map((k) => [k, []]));
  const missing = [];
  for (const [name, col] of meta?.columns ?? []) {
    if (name === "support" && finite(support)) continue;
    const c = classifyValue(name, rawValue(col, v), col.kind === "range");
    const known = knownParameter(name);
    if (c.type === "missing") {
      missing.push({ name, type: "missing", origin: "file", known });
      continue;
    }
    groups[c.type].push({ name, nameKey: null, origin: "file", known, ...c });
  }
  for (const k of META_TYPES) groups[k].sort((a, b) => Number(!!b.known) - Number(!!a.known));
  return { v, id: idOf(tree, v), isTip, basic, topology, branch, meta: groups, missing };
}

// Every present row as a "name<TAB>value" line; `name(row)` and `value(row)` give the shown name and the copied value.
export function nodeInfoText(info, name, value) {
  const lines = [];
  for (const k of ["basic", "topology", "branch"]) for (const r of info[k]) if (r.type !== "missing") lines.push(`${name(r)}\t${value(r)}`);
  for (const type of META_TYPES) for (const r of info.meta[type]) lines.push(`${r.name}\t${value(r)}`);
  return lines.join("\n");
}
