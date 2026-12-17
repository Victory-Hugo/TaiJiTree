import { parseNewick, treeFromPreorder } from "./model.js";

export const TREE_FORMATS = ["auto", "newick", "nexus", "nhx", "beast", "phyloxml", "jplace", "phylip", "nextstrain", "taijitree"];
const quote = (s) => `'${String(s).replaceAll("'", "''")}'`;

export function detectTreeFormat(text, name = "") {
  const s = text.trimStart();
  if (/^#nexus\b/i.test(s)) return "nexus";
  if (/^</.test(s)) return "phyloxml";
  if (/^[{[]/.test(s)) {
    const j = JSON.parse(s);
    if (j.taijitree_version) return "taijitree";
    if (j.placements && typeof j.tree === "string") return "jplace";
    if (j.tree && typeof j.tree === "object") return "nextstrain";
    throw new Error("Unknown JSON tree schema. Convert with taijiwrite_tree() in R.");
  }
  if (/^\d+\s*\n/.test(s)) return "phylip";
  if (s.includes("&&NHX:")) return "nhx";
  if (/\[&/.test(s)) return "beast";
  if (/\.(iqtree|mlc|rst|json)$/i.test(name)) throw new Error("This analysis file requires R: taijiread_tree(), then taijiwrite_tree().");
  return "newick";
}

function objectTree(root, nextstrain = false) {
  const parent = [], branch = [], label = [], attrs = {}, stack = [[root, -1, 0]];
  while (stack.length) {
    const [node, p, parentDiv] = stack.pop();
    const i = parent.length;
    parent.push(p); label.push(node.name ?? "");
    const div = node.node_attrs?.div;
    const d = typeof div === "object" ? div.value : div;
    if (nextstrain && p >= 0 && d != null && parentDiv == null) throw new Error("Missing parent divergence in Nextstrain tree");
    branch.push(nextstrain ? (p < 0 ? null : d == null ? null : d - parentDiv) : node.branch_length ?? null);
    const data = nextstrain ? { ...node.node_attrs, branch_attrs: node.branch_attrs } : node.attributes;
    for (const [key, value] of Object.entries(data ?? {})) {
      if (value == null) continue;
      (attrs[key] ??= [])[i] = value?.value ?? value;
      if (value && typeof value === "object" && "value" in value && Object.keys(value).length > 1) (attrs[`${key}_details`] ??= [])[i] = value;
    }
    const children = node.children ?? [];
    for (let k = children.length - 1; k >= 0; k--) stack.push([children[k], i, d ?? null]);
  }
  for (const values of Object.values(attrs)) values.length = parent.length;
  return fromPreorder({ parent, branch, label, attributes: attrs });
}

export function fromPreorder(j) {
  const tree = treeFromPreorder(j);
  const child = new Uint8Array(j.parent.length);
  for (let i = 1; i < j.parent.length; i++) child[j.parent[i]] = 1;
  let tip = 0, internal = tree.n;
  const map = j.parent.map((_, i) => child[i] ? internal++ : tip++);
  const attrs = {};
  for (const [key, values] of Object.entries(j.attributes ?? {})) {
    if (!Array.isArray(values) || values.length !== j.parent.length) throw new Error(`Invalid attribute array: ${key}`);
    const out = new Array(tree.N).fill(null);
    for (let i = 0; i < map.length; i++) out[map[i]] = values[i] ?? null;
    attrs[key] = out;
  }
  if (Object.keys(attrs).length) tree.attributes = attrs;
  if (j.extra) tree.importExtra = j.extra;
  if (j.rank) for (let i = 0; i < map.length; i++) tree.rank[map[i]] = j.rank[i];
  if (j.rot) {
    tree.rot = new Int32Array(tree.N);
    for (let i = 0; i < map.length; i++) tree.rot[map[i]] = j.rot[i];
  }
  return tree;
}

function nexusTree(text, treeIndex) {
  const entries = [...text.matchAll(/\btree\s+[^=;]+=(\s*(?:\[.*?\]\s*)?\([^;]+;)/gis)];
  if (!entries.length) throw new Error("NEXUS has no tree statements");
  if (treeIndex < 0 || treeIndex >= entries.length) throw new Error(`Tree index must be between 1 and ${entries.length}`);
  const tree = parseNewick(entries[treeIndex][1]);
  const block = /\btranslate\s+([\s\S]*?);/i.exec(text);
  if (block) {
    const translations = new Map();
    const re = /(?:^|,)\s*(\S+)\s+('(?:[^']|'')*'|[^,]+)/g;
    for (const m of block[1].matchAll(re)) translations.set(m[1], m[2].trim().replace(/^'|'$/g, "").replaceAll("''", "'"));
    // Labels are stored as one UTF-8 byte table; rebuild without changing node order or lengths.
    const attrs = tree.attributes;
    const labels = treeLabels(tree).map((s, i) => i < tree.n ? translations.get(s) ?? s : s);
    const rebuilt = relabelTree(tree, labels);
    rebuilt.attributes = attrs;
    return rebuilt;
  }
  return tree;
}

import { labelOf } from "./model.js";
const treeLabels = (tree) => Array.from({ length: tree.N }, (_, i) => labelOf(tree, i));
function relabelTree(tree, labels) {
  const parent = [], branch = [], label = [], stack = [[tree.root, -1]];
  const order = [];
  while (stack.length) {
    const [v, p] = stack.pop(), i = parent.length;
    order.push(v); parent.push(p); branch.push(tree.hasLength && !tree.hasLength[v] ? null : tree.branch[v]); label.push(labels[v]);
    const children = [];
    for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) children.push(c);
    for (let k = children.length - 1; k >= 0; k--) stack.push([children[k], i]);
  }
  return treeFromPreorder({ parent, branch, label, id: order.map(v => v + 1), rootEdge: tree.rootEdge });
}

function phyloxmlTree(text, treeIndex) {
  if (typeof DOMParser === "undefined") throw new Error("PhyloXML requires a browser DOM parser, or conversion with taijiwrite_tree() in R.");
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) throw new Error("Invalid PhyloXML document");
  const phylogenies = [...xml.getElementsByTagNameNS("*", "phylogeny")];
  const phy = phylogenies[treeIndex];
  if (!phy) throw new Error(`PhyloXML tree index must be between 1 and ${phylogenies.length}`);
  const root = [...phy.children].find(n => n.localName === "clade");
  if (!root) throw new Error("PhyloXML phylogeny has no root clade");
  const parent = [], branch = [], label = [], attributes = {}, stack = [[root, -1]];
  while (stack.length) {
    const [clade, p] = stack.pop(), i = parent.length;
    const children = [...clade.children];
    parent.push(p);
    label.push(children.find(n => n.localName === "name")?.textContent.trim() ?? "");
    const b = clade.getAttribute("branch_length") ?? children.find(n => n.localName === "branch_length")?.textContent;
    if (b != null && !Number.isFinite(Number(b))) throw new Error("Invalid PhyloXML branch length");
    branch.push(b == null ? null : Number(b));
    for (const el of children.filter(n => !["clade", "name", "branch_length"].includes(n.localName))) {
      const key = el.localName === "confidence" ? `confidence${el.getAttribute("type") ? `_${el.getAttribute("type")}` : ""}` : el.localName;
      const value = el.children.length || el.attributes.length ? new XMLSerializer().serializeToString(el) : el.textContent;
      const scalar = el.localName === "confidence" && Number.isFinite(Number(el.textContent)) ? Number(el.textContent) : value;
      const values = attributes[key] ??= [];
      if (values[i] != null) values[i] = [values[i], scalar].flat(); else values[i] = scalar;
      (attributes.phyloxml_metadata ??= [])[i] = [...(attributes.phyloxml_metadata[i] ?? []), new XMLSerializer().serializeToString(el)];
    }
    const kids = children.filter(n => n.localName === "clade");
    for (let k = kids.length - 1; k >= 0; k--) stack.push([kids[k], i]);
  }
  for (const values of Object.values(attributes)) values.length = parent.length;
  return fromPreorder({ parent, branch, label, attributes });
}

export function parseTree(text, { format = "auto", name = "", treeIndex = 0 } = {}) {
  if (!Number.isInteger(treeIndex) || treeIndex < 0) throw new Error("Tree index must be a positive integer (GUI: 1-based)");
  const kind = format === "auto" ? detectTreeFormat(text, name) : format;
  if (!TREE_FORMATS.includes(kind)) throw new Error(`Unsupported browser format '${kind}'. Use taijiread_tree() and taijiwrite_tree() in R.`);
  let tree;
  if (kind === "nexus" || kind === "beast" && /^#nexus/i.test(text.trimStart())) tree = nexusTree(text, treeIndex);
  else if (kind === "phyloxml") tree = phyloxmlTree(text, treeIndex);
  else if (["nextstrain", "taijitree", "jplace"].includes(kind)) {
    const j = JSON.parse(text);
    if (kind === "nextstrain") tree = objectTree(j.tree, true);
    else if (kind === "taijitree") {
      if (j.taijitree_version !== 1) throw new Error(`Unsupported Taijitree JSON version: ${j.taijitree_version}`);
      tree = fromPreorder(j);
    }
    else {
      const edges = [];
      const nwk = j.tree.replace(/\{(\d+)\}/g, (_, id) => { edges.push(Number(id)); return `[&&NHX:jplace_edge=${id}]`; });
      tree = parseNewick(nwk); tree.importExtra = { placements: j.placements, fields: j.fields, metadata: j.metadata, version: j.version };
    }
  } else if (kind === "phylip") {
    const m = /^\s*(\d+)\s*\r?\n([\s\S]*)$/.exec(text);
    if (!m) throw new Error("PHYLIP tree file must start with a tree count; sequence alignments are not trees");
    const trees = m[2].match(/[^;]+;/g) ?? [];
    if (trees.length !== Number(m[1]) || !trees[treeIndex]) throw new Error("PHYLIP tree count or index is invalid");
    tree = parseNewick(trees[treeIndex]);
  } else tree = parseNewick(text);
  return { tree, format: kind };
}

export function importedMeta(tree) {
  if (!tree.attributes) return null;
  const columns = new Map();
  for (const [name, values] of Object.entries(tree.attributes)) {
    const present = values.filter(v => v != null);
    if (present.length && present.every(v => typeof v === "number" && Number.isFinite(v))) {
      columns.set(name, { kind: "num", num: Float64Array.from(values, v => v == null ? NaN : v) });
    } else if (present.length && present.every(v => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))) {
      columns.set(name, { kind: "range", lo: Float64Array.from(values, v => v?.[0] ?? NaN), hi: Float64Array.from(values, v => v?.[1] ?? NaN) });
    } else columns.set(name, { kind: "cat", str: values.map(v => v == null ? null : typeof v === "object" ? JSON.stringify(v) : String(v)) });
  }
  for (const [name, col] of columns) col.raw = tree.attributes[name];
  return { name: null, key: "node", mode: "node", matched: tree.N, total: tree.N, columns };
}
