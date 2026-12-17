// Display rules for node annotations; R/format_annotation.R implements the same rules.

export const NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
export const ANNOTATION_FORMAT = { digits: 2, left: "[", right: "]", sep: ", " };

// Attributes written by the importers for other purposes than display.
const TECHNICAL = new Set(["newick_comments", "phyloxml_metadata"]);

export const isAnnotationName = (name) => !TECHNICAL.has(name) && !name.endsWith("_details");

// Annotations the tree file carries, as the columns of the tree's metadata that keep the original values (`raw`).
export function annotationNames(meta) {
  return [...(meta?.columns ?? [])].filter(([name, col]) => col.raw && isAnnotationName(name)).map(([name]) => name);
}

// Column name written by treeio::read.beast() for an annotation name: "95%" becomes "0.95" and "(x)" becomes "_x".
export const rAnnotationName = (name) => name.replace(/(\d+)%/g, "0.$1").replace(/\(([^)]+)\)/g, "_$1");

// Fixed notation with `digits` decimals as C's printf: exact ties go to the even digit, which toFixed() does not do.
export function fixed(x, digits) {
  let s;
  if (Math.abs(x) >= 1e21) s = BigInt(x).toString() + (digits ? `.${"0".repeat(digits)}` : "");
  else {
    s = x.toFixed(digits);
    const [int, frac] = Math.abs(x).toFixed(100).split(".");
    const kept = digits ? `${int}.${frac.slice(0, digits)}` : int;
    if (/^50*$/.test(frac.slice(digits)) && Number(kept.at(-1)) % 2 === 0) s = (x < 0 ? "-" : "") + kept;
  }
  return /^-0(?:\.0*)?$/.test(s) ? s.slice(1) : s;
}

function token(v, digits) {
  if (typeof v === "number") return Number.isFinite(v) ? fixed(v, digits) : null;
  if (v == null || v === "" || v === "NA") return null;
  const s = String(v);
  if (!NUMBER_RE.test(s)) return s;
  return Number.isFinite(Number(s)) ? fixed(Number(s), digits) : null;
}

// One annotation value (scalar, string or set) as display text; null when it has nothing to show.
export function formatAnnotation(value, { digits = 2, left = "[", right = "]", sep = ", " } = {}) {
  if (value == null) return null;
  if (!Array.isArray(value)) return token(value, digits);
  const parts = value.map((v) => token(v, digits)).filter((s) => s != null);
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : left + parts.join(sep) + right;
}
