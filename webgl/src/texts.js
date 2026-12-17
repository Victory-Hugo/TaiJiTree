import { idOf, labelOf } from "./model.js";
import { formatAnnotation } from "./annotation.js";

// as.character() of a number in R: up to 15 significant digits.
export const rNumber = (x) => String(Number(Number(x).toPrecision(15)));

function fieldText(meta, field, u) {
  const col = meta?.columns.get(field);
  if (!col) return null;
  if (col.kind === "num") return Number.isNaN(col.num[u]) ? null : rNumber(col.num[u]);
  return col.str[u] ?? null;
}

// The nodes an annotation_text layer labels and their texts. Collapsed-away nodes and nodes without a text are
// skipped; `values` are texts R evaluated for the given nodes.
export function textTargets(tree, lay, meta, p) {
  const nodes = [];
  const labels = [];
  const add = (u, text) => {
    if (u < 0 || u >= tree.N || lay.hidden[u] || text == null || text === "") return;
    nodes.push(u);
    labels.push(text);
  };
  const annotation = p.source === "annotation" ? meta?.columns.get(p.annotation)?.raw : null;
  const pick = (u, i) => {
    if (p.source === "annotation") return annotation ? formatAnnotation(annotation[u], p) : null;
    if (p.source === "values") return p.values?.[i] ?? null;
    if (p.source === "node") return String(idOf(tree, u));
    if (p.source === "label") return labelOf(tree, u);
    if (p.source === "field") return fieldText(meta, p.field, u);
    return p.text;
  };
  if (p.scope === "nodes") p.nodes.forEach((u, i) => add(u, pick(u, i)));
  else {
    const lo = p.scope === "internal" ? tree.n : 0;
    const hi = p.scope === "tips" ? tree.n : tree.N;
    for (let u = lo; u < hi; u++) add(u, pick(u, u));
  }
  return { nodes: Int32Array.from(nodes), labels };
}
