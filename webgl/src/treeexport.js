import { labelOf } from "./model.js";

// Tree files: Newick, NEXUS and phyloXML. Labels are quoted by the rules of each format and written as they are;
// phyloXML also keeps scalar node annotations as <property> elements. The writers follow R's taijiwrite_tree().
export const TREE_EXPORT_FORMATS = ["newick", "nexus", "phyloxml"];
export const TREE_EXPORT_EXTENSION = { newick: "nwk", nexus: "nex", phyloxml: "xml" };
export const TREE_EXPORT_MIME = { newick: "text/plain", nexus: "text/plain", phyloxml: "application/xml" };

// Attributes the importers derive from the file itself rather than read from it.
const DERIVED = new Set(["newick_comments", "phyloxml_metadata"]);

const NEWICK_SPECIAL = /[\s()[\]:;,'"]/;
const NEXUS_SPECIAL = /[\s()[\]{}/\\,;:=*'"`+<>-]/;

export function quoteLabel(label, nexus = false) {
  return (nexus ? NEXUS_SPECIAL : NEWICK_SPECIAL).test(label) ? `'${label.replaceAll("'", "''")}'` : label;
}

const xmlEscape = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// The shortest decimal that reads back as the same single-precision number.
function singleText(x) {
  for (let p = 6; p < 10; p++) {
    const s = Number(x.toPrecision(p));
    if (Math.fround(s) === x) return String(s);
  }
  return String(x);
}

const isScalar = (v) => typeof v === "number" || typeof v === "string" || typeof v === "boolean";

function attributeKeys(tree) {
  return Object.keys(tree.attributes ?? {}).filter((k) => !DERIVED.has(k) && !k.endsWith("_details"));
}

// Node annotations a format cannot hold: all of them for Newick and NEXUS, the non-scalar ones for phyloXML.
export function droppedAttributes(tree, format) {
  const keys = attributeKeys(tree);
  const out = [];
  for (const key of keys) {
    const values = tree.attributes[key];
    if (format === "phyloxml") {
      if (values.some((v) => v != null && !isScalar(v))) out.push(key);
    } else if (key === "support") {
      // A numeric internal label is read as support; the label itself is written.
      let own = true;
      for (let v = tree.n; v < tree.N; v++) if (values[v] != null && Number(labelOf(tree, v)) !== values[v]) own = false;
      if (!own) out.push(key);
    } else if (values.some((v) => v != null)) out.push(key);
  }
  return out;
}

// Children of every node in the order the tree was loaded (`rank`), whatever ladderizing or rotations show.
function orderedChildren(tree) {
  const { firstChild, nextSibling, rank } = tree;
  return (v) => {
    const out = [];
    for (let c = firstChild[v]; c >= 0; c = nextSibling[c]) out.push(c);
    if (rank) out.sort((a, b) => rank[a] - rank[b]);
    return out;
  };
}

function walk(tree, open, close, sep) {
  const kids = orderedChildren(tree);
  const out = [];
  const stack = [tree.root];
  const SEP = -(2 ** 31);
  while (stack.length) {
    const item = stack.pop();
    if (item === SEP) out.push(sep);
    else if (item < 0) out.push(close(-1 - item));
    else {
      out.push(open(item));
      const list = kids(item);
      if (!list.length) continue;
      stack.push(-1 - item);
      for (let i = 0; i < list.length; i++) {
        if (i) stack.push(SEP);
        stack.push(list[list.length - 1 - i]);
      }
    }
  }
  return out.join("");
}

function lengthWriter(tree, { length, single }) {
  const text = single ? singleText : String;
  return (v) => {
    const len = v === tree.root ? tree.rootEdge : length(v);
    return len != null && Number.isFinite(len) ? text(len) : null;
  };
}

function newickText(tree, opts, nexus = false) {
  const len = lengthWriter(tree, opts);
  const suffix = (v) => {
    const l = len(v);
    return l == null ? "" : `:${l}`;
  };
  const label = (v) => quoteLabel(labelOf(tree, v), nexus);
  return `${walk(tree, (v) => (v < tree.n ? label(v) + suffix(v) : "("), (v) => `)${label(v)}${suffix(v)}`, ",")};`;
}

function nexusText(tree, opts) {
  const tips = Array.from({ length: tree.n }, (_, v) => quoteLabel(labelOf(tree, v), true));
  // TAXLABELS follow the tree's own tip order.
  const kids = orderedChildren(tree);
  const order = [];
  const stack = [tree.root];
  while (stack.length) {
    const v = stack.pop();
    if (v < tree.n) order.push(tips[v]);
    else {
      const list = kids(v);
      for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
    }
  }
  return `#NEXUS\n\nBEGIN TAXA;\n  DIMENSIONS NTAX=${tree.n};\n  TAXLABELS\n${order.map((s) => `    ${s}`).join("\n")}\n  ;\nEND;\n\nBEGIN TREES;\n  TREE tree1 = [&R] ${newickText(tree, opts, true)}\nEND;\n`;
}

function propertyType(values) {
  const present = values.filter((v) => v != null);
  if (present.every((v) => typeof v === "boolean")) return "xsd:boolean";
  return present.every((v) => typeof v === "number") ? "xsd:double" : "xsd:string";
}

function phyloxmlText(tree, opts) {
  const len = lengthWriter(tree, opts);
  const keys = attributeKeys(tree).filter((k) => !tree.attributes[k].some((v) => v != null && !isScalar(v)));
  const types = Object.fromEntries(keys.map((k) => [k, propertyType(tree.attributes[k])]));
  const head = (v) => {
    const name = labelOf(tree, v);
    const l = len(v);
    let s = "<clade>";
    if (name !== "") s += `<name>${xmlEscape(name)}</name>`;
    if (l != null) s += `<branch_length>${l}</branch_length>`;
    for (const key of keys) {
      const value = tree.attributes[key][v];
      if (value == null) continue;
      if (key === "support" && v >= tree.n && Number(name) === value) continue;
      s += `<property ref="taijitree:${xmlEscape(key)}" datatype="${types[key]}" applies_to="node">${xmlEscape(value)}</property>`;
    }
    return s;
  };
  const body = walk(tree, (v) => (v < tree.n ? `${head(v)}</clade>` : head(v)), () => "</clade>", "");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<phyloxml xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.phyloxml.org http://www.phyloxml.org/1.10/phyloxml.xsd" xmlns="http://www.phyloxml.org">\n<phylogeny rooted="true">\n${body}\n</phylogeny>\n</phyloxml>\n`;
}

// `length(v)`: branch length of node v, or null when the branch has none. `single`: the lengths are single precision.
export function treeToText(tree, format, { length, single = false } = {}) {
  if (!TREE_EXPORT_FORMATS.includes(format)) throw new Error(`Unsupported tree format: ${format}`);
  const opts = { length: length ?? (() => null), single };
  if (format === "newick") return `${newickText(tree, opts)}\n`;
  return format === "nexus" ? nexusText(tree, opts) : phyloxmlText(tree, opts);
}

// A fixed record of the tree as loaded, for "original tree" exports. Everything the writers read is immutable once a
// tree is built, except the single-precision drawing lengths, so the tree object itself can be kept.
export function exactLength(tree) {
  const exact = tree.length64;
  return (v) => (exact && Number.isFinite(exact[v]) ? exact[v] : null);
}
