// Table logic of the data viewer: a read-only base table plus a sparse layer of edits over an imported typed table, without copying the table.
// Cell edits are validated against the column type (types never change silently); sorting, search and filters only produce a row-index view and leave row order and joins unchanged.
import { keyString, rDoubleString } from "./table.js";

const fail = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

const LGL = new Map([["TRUE", true], ["T", true], ["true", true], ["True", true], ["FALSE", false], ["F", false], ["false", false], ["False", false]]);
const NUM = /^[-+]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?|inf|nan)$/i;
const DATE = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}:\d{2})?$/;
const collator = new Intl.Collator(undefined, { numeric: false });

// Display name of a table: table file extension removed (names without extension unchanged); duplicates get (2), (3), ... appended.
export const displayName = (name) => String(name ?? "").replace(/\.(csv|tsv|txt|xlsx)$/i, "");

// titled[i] = true: the name is a given title (shown as it is), else a file name (extension dropped).
export function displayLabels(names, titled = []) {
  const used = new Map();
  return names.map((n, i) => {
    const base = (titled[i] ? String(n) : displayName(n)) || String(n);
    const k = (used.get(base) ?? 0) + 1;
    used.set(base, k);
    return k > 1 ? `${base} (${k})` : base;
  });
}

export const isMissing = (v) => v == null;

export function formatCell(col, v) {
  if (v == null) return "NA";
  if (col.type === "num") return rDoubleString(v);
  if (col.type === "lgl") return v ? "TRUE" : "FALSE";
  return String(v);
}

// Text -> value of the column type; empty and NA are missing. Throws { code: num
// lgl
// date
// level } when conversion fails.
export function parseCell(col, text) {
  const s = String(text).trim();
  if (s === "" || s === "NA") return null;
  if (col.type === "num") {
    if (!NUM.test(s)) throw fail("num");
    const l = s.toLowerCase().replace(/^[-+]/, "");
    if (l === "inf") return s[0] === "-" ? -Infinity : Infinity;
    if (l === "nan") return NaN;
    return Number(s);
  }
  if (col.type === "lgl") {
    if (!LGL.has(s)) throw fail("lgl");
    return LGL.get(s);
  }
  if (col.type === "date" && !DATE.test(s)) throw fail("date");
  if (col.levels && !col.levels.includes(String(text))) throw fail("level", { levels: col.levels });
  return col.levels ? String(text) : s;
}

const sameValue = (a, b) => a === b || (typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b));

// Filter expression: numeric columns support > >= < <= = != and a..b, other columns case-insensitive substring; NA matches missing values.
function filterTest(col, query) {
  const q = query.trim();
  if (!q) return null;
  if (q === "NA") return (v) => v == null;
  if (col.type === "num") {
    const range = /^(-?[\d.eE+]+)\.\.(-?[\d.eE+]+)$/.exec(q);
    if (range && !Number.isNaN(Number(range[1])) && !Number.isNaN(Number(range[2]))) {
      const lo = Number(range[1]);
      const hi = Number(range[2]);
      return (v) => v != null && v >= lo && v <= hi;
    }
    const m = /^(>=|<=|!=|>|<|=)\s*(-?[\d.eE+]+)$/.exec(q);
    if (m && !Number.isNaN(Number(m[2]))) {
      const x = Number(m[2]);
      const ops = { ">": (v) => v > x, ">=": (v) => v >= x, "<": (v) => v < x, "<=": (v) => v <= x, "=": (v) => v === x, "!=": (v) => v !== x };
      return (v) => v != null && ops[m[1]](v);
    }
  }
  const needle = q.toLowerCase();
  return (v) => v != null && formatCell(col, v).toLowerCase().includes(needle);
}

export class TableEditor {
  constructor(table) {
    this.table = table;
    this.ncol = table.columns.length;
    this.nrow = table.nrow;
    this.edits = new Map();
    this.undoStack = [];
    this.redoStack = [];
    this.sort = null;
    this.filters = new Map();
    this.search = "";
    this.rows = null;
    this.version = 0;
  }

  get dirty() {
    return this.edits.size > 0;
  }

  get(r, c) {
    const k = r * this.ncol + c;
    return this.edits.has(k) ? this.edits.get(k) : this.table.columns[c].values[r];
  }

  text(r, c) {
    return formatCell(this.table.columns[c], this.get(r, c));
  }

  isEdited(r, c) {
    return this.edits.has(r * this.ncol + c);
  }

  // Number of view rows and the base row of view row i.
  get viewCount() {
    return this.rows ? this.rows.length : this.nrow;
  }

  rowAt(i) {
    return this.rows ? this.rows[i] : i;
  }

  put(r, c, v) {
    const k = r * this.ncol + c;
    if (sameValue(v, this.table.columns[c].values[r])) this.edits.delete(k);
    else this.edits.set(k, v);
    this.version++;
  }

  // Edit one cell; returns true if something changed. Throws without changing anything on a type mismatch.
  set(r, c, text) {
    const col = this.table.columns[c];
    const value = parseCell(col, text);
    const old = this.get(r, c);
    if (sameValue(value, old)) return false;
    this.put(r, c, value);
    this.undoStack.push({ r, c, old, value });
    this.redoStack.length = 0;
    return true;
  }

  undo() {
    const e = this.undoStack.pop();
    if (!e) return null;
    this.put(e.r, e.c, e.old);
    this.redoStack.push(e);
    return e;
  }

  redo() {
    const e = this.redoStack.pop();
    if (!e) return null;
    this.put(e.r, e.c, e.value);
    this.undoStack.push(e);
    return e;
  }

  // Restore the unmodified version (discards all draft edits; cannot be undone afterwards).
  reset() {
    this.edits.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.version++;
  }

  changedColumns() {
    const out = new Set();
    for (const k of this.edits.keys()) out.add(this.table.columns[k % this.ncol].name);
    return [...out];
  }

  // New table after applying edits: only edited columns are copied, others keep their value arrays.
  materialize() {
    const touched = new Set();
    for (const k of this.edits.keys()) touched.add(k % this.ncol);
    const columns = this.table.columns.map((col, c) => {
      if (!touched.has(c)) return col;
      return { ...col, values: col.values.slice() };
    });
    for (const [k, v] of this.edits) columns[k % this.ncol].values[Math.floor(k / this.ncol)] = v;
    return { ...this.table, columns, nrow: this.nrow, edited: true };
  }

  // After applying, the new table becomes the base and drafts and the undo stack are cleared.
  rebase(table) {
    this.table = table;
    this.edits.clear();
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.version++;
  }

  setSort(c, dir) {
    this.sort = dir ? { c, dir } : null;
    this.refresh();
  }

  setFilter(c, query) {
    if (query.trim()) this.filters.set(c, query);
    else this.filters.delete(c);
    this.refresh();
  }

  setSearch(query) {
    this.search = query;
    this.refresh();
  }

  // Recompute the row-index view from sorting, filter and search (the base table is unchanged).
  refresh() {
    const cols = this.table.columns;
    const tests = [...this.filters].map(([c, q]) => [c, filterTest(cols[c], q)]).filter(([, f]) => f);
    const needle = this.search.trim().toLowerCase();
    if (!tests.length && !needle && !this.sort) {
      this.rows = null;
      return;
    }
    let rows = new Uint32Array(this.nrow);
    let n = 0;
    for (let r = 0; r < this.nrow; r++) {
      let ok = true;
      for (const [c, f] of tests) {
        if (!f(this.get(r, c))) {
          ok = false;
          break;
        }
      }
      if (ok && needle) {
        ok = false;
        for (let c = 0; c < this.ncol; c++) {
          const v = this.get(r, c);
          if (v != null && formatCell(cols[c], v).toLowerCase().includes(needle)) {
            ok = true;
            break;
          }
        }
      }
      if (ok) rows[n++] = r;
    }
    rows = rows.subarray(0, n);
    if (this.sort) {
      const { c, dir } = this.sort;
      const col = cols[c];
      const sign = dir === "desc" ? -1 : 1;
      const val = new Array(n);
      for (let i = 0; i < n; i++) val[i] = this.get(rows[i], c);
      const order = Uint32Array.from({ length: n }, (_, i) => i);
      const cmp =
        col.type === "num"
          ? (a, b) => (val[a] == null ? 1 : val[b] == null ? -1 : sign * (val[a] < val[b] ? -1 : val[a] > val[b] ? 1 : 0) || 0)
          : col.type === "lgl"
            ? (a, b) => (val[a] == null ? 1 : val[b] == null ? -1 : sign * (Number(val[a]) - Number(val[b])))
            : (a, b) => (val[a] == null ? 1 : val[b] == null ? -1 : sign * collator.compare(String(val[a]), String(val[b])));
      order.sort(cmp);
      rows = Uint32Array.from(order, (i) => rows[i]);
    }
    this.rows = rows;
  }

  // Type and missing count of each column.
  summary() {
    return this.table.columns.map((c, j) => {
      let na = 0;
      for (let r = 0; r < this.nrow; r++) if (this.get(r, j) == null) na++;
      return { name: c.name, type: c.type, na };
    });
  }
}

// ---- Key validation ----

const EXAMPLES = 5;

// Problems when a column is used as join key: missing, duplicate and unmatched rows. The set of tree-side keys is supplied by the caller.
export function keyIssues(table, dataBy, treeKeys) {
  const col = table.columns.find((c) => c.name === dataBy);
  if (!col) return { missingColumn: true, rows: table.nrow, missing: 0, duplicates: { count: 0, examples: [] }, unmatched: { count: 0, examples: [] } };
  const seen = new Set();
  const dup = new Set();
  const unmatched = [];
  let missing = 0;
  for (let i = 0; i < table.nrow; i++) {
    const k = keyString(col.type, col.values[i]);
    if (k == null) {
      missing++;
      continue;
    }
    if (seen.has(k)) dup.add(k);
    else seen.add(k);
    if (treeKeys && !treeKeys.has(k)) unmatched.push(k);
  }
  return {
    missingColumn: false,
    rows: table.nrow,
    missing,
    duplicates: { count: dup.size, examples: [...dup].slice(0, EXAMPLES) },
    unmatched: { count: unmatched.length, examples: [...new Set(unmatched)].slice(0, EXAMPLES) },
  };
}

// ---- CSV export ----

const csvField = (s) => (/[",\n\r]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

// The viewer uses display precision. Portable snapshots supply a missing token and retain all numeric digits.
export function tableToCsv(table, missing = null) {
  const lines = [table.columns.map((c) => csvField(c.name)).join(",")];
  for (let r = 0; r < table.nrow; r++) {
    let line = "";
    for (let c = 0; c < table.columns.length; c++) {
      const col = table.columns[c];
      const v = col.values[r];
      line += (c ? "," : "") + (v == null ? (missing ?? "NA") : missing && col.type === "num" ? String(v) : missing && v === "" ? '""' : csvField(formatCell(col, v)));
    }
    lines.push(line);
  }
  return lines.join("\n") + "\n";
}

// File name of a modified table: original name plus _edited, always CSV.
export function editedFileName(name) {
  const stem = String(name ?? "data").replace(/\.[^.]+$/, "") || "data";
  return `${stem}_edited.csv`;
}

// CSV file name per table for export and code references: all distinct (_2, _3 added for duplicates), so generated code and exported files agree.
export function uniqueEditedFiles(infos) {
  const used = new Set();
  const out = new Map();
  for (const info of infos) {
    const name = editedFileName(info.fileName ?? info.name);
    let file = name;
    for (let k = 2; used.has(file); k++) file = name.replace(/_edited\.csv$/, `_${k}_edited.csv`);
    used.add(file);
    out.set(info.id, file);
  }
  return out;
}

// ---- Minimal ZIP (store only) ----

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Uncompressed ZIP with UTF-8 names and text or binary entries.
export function zipStore(files) {
  const enc = new TextEncoder();
  const seen = new Set();
  if (!files.length || files.length > 65535) throw new Error("Invalid ZIP entry count");
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const key = f.name.normalize("NFC").toLowerCase();
    if (!name.length || name.length > 65535 || key.split("/").some(s => !s || s === "." || s === "..") || /[\\:\x00-\x1f]|[. ]$/.test(key) || seen.has(key)) throw new Error("Invalid or duplicate ZIP filename");
    seen.add(key);
    const data = f.bytes ?? enc.encode(f.text);
    if (offset + data.length > 512 * 1024 ** 2) throw new Error("ZIP exceeds 512 MiB");
    const crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);
    head.setUint16(12, 33, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    parts.push(new Uint8Array(head.buffer), name, data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(14, 33, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

export const PAGE_SIZES = [25, 50, 100, 200];
export const DEFAULT_PAGE_SIZE = 50;

// The rows of page `page` (0-based, clamped to the pages that exist) out of `total` view rows.
export function pageWindow(total, page, size) {
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(pages - 1, Math.max(0, Math.floor(page) || 0));
  return { page: p, pages, start: p * size, end: Math.min(total, (p + 1) * size) };
}
