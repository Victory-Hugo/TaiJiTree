// Annotation table reader: parses and infers column types the way add_extra_data() reads them on the R side.
// CSV / TSV / TXT correspond to readr::read_csv() / read_tsv(), XLSX to readxl::read_excel().

export const TABLE_EXTENSIONS = [".csv", ".tsv", ".txt", ".xlsx"];

const fail = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

export function extensionOf(name) {
  const m = /\.([^.]+)$/.exec(name ?? "");
  return m ? m[1].toLowerCase() : "";
}

// Name repair as R's "unique": empty and duplicate names become name...j (j is the column position).
export function repairNames(names) {
  const count = new Map();
  for (const n of names) if (n !== "") count.set(n, (count.get(n) ?? 0) + 1);
  return names.map((n, j) => (n === "" || count.get(n) > 1 ? `${n}...${j + 1}` : n));
}

export function parseDelimited(text, delim) {
  const src = text.replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      endRow();
    } else cell += c;
  }
  if (cell !== "" || row.length) endRow();
  const header = (rows.shift() ?? []).map((h) => h.trim());
  return { header, rows };
}

// Type inference of readr (readr 2.x defaults: na = c("", "NA"), trim_ws = TRUE).
const READR_NA = new Set(["", "NA"]);
const LOGICAL = new Map([
  ["T", true], ["TRUE", true], ["true", true], ["True", true],
  ["F", false], ["FALSE", false], ["false", false], ["False", false],
]);
const DOUBLE = /^[-+]?(?:(?:\d+\.?\d*|\.\d+)(?:[eEdD][-+]?\d+)?|inf|nan)$/i;
const LEADING_ZERO = /^[-+]?0\d/;

function readrDouble(s) {
  const x = Number(s);
  if (x === x) return x;
  const l = s.toLowerCase().replace(/^[-+]/, "");
  if (l === "inf") return s[0] === "-" ? -Infinity : Infinity;
  if (l === "nan") return NaN;
  return Number(s.replace(/[dD]/, "e"));
}

// Type inference and conversion; cells is a one-off array and character columns reuse it directly (trimmed strings).
function readrColumn(cells) {
  const n = cells.length;
  let present = 0;
  let allLogical = true;
  let allDouble = true;
  for (let i = 0; i < n; i++) {
    const c = cells[i];
    if (c == null) {
      cells[i] = null;
      continue;
    }
    const s = c.trim();
    if (READR_NA.has(s)) {
      cells[i] = null;
      continue;
    }
    cells[i] = s;
    present++;
    if (allLogical && !LOGICAL.has(s)) allLogical = false;
    if (allDouble && !(DOUBLE.test(s) && !LEADING_ZERO.test(s) && !(/^[+-]?\d+$/.test(s) && !Number.isSafeInteger(Number(s))))) allDouble = false;
  }
  if (present && allLogical) return { type: "lgl", values: cells.map((v) => (v == null ? null : LOGICAL.get(v))) };
  if (present && allDouble) {
    const values = new Array(n);
    for (let i = 0; i < n; i++) values[i] = cells[i] == null ? null : readrDouble(cells[i]);
    return { type: "num", values };
  }
  return { type: present ? "chr" : "lgl", values: cells };
}

// Text without quotes: split line by line and collect directly by column without building a row array. Same result as parseDelimited() (empty lines skipped, missing cells null).
function parseColumns(text, delim) {
  const src = (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).replace(/\r\n?/g, "\n");
  const n = src.length;
  let header = null;
  const cols = [];
  let nrow = 0;
  for (let pos = 0, eol; pos < n; pos = eol + 1) {
    eol = src.indexOf("\n", pos);
    if (eol < 0) eol = n;
    if (eol === pos) continue;
    if (header === null) {
      header = src.slice(pos, eol).split(delim).map((h) => h.trim());
      for (let j = 0; j < header.length; j++) cols.push([]);
      continue;
    }
    let p = pos;
    let j = 0;
    while (j < cols.length) {
      let q = src.indexOf(delim, p);
      if (q < 0 || q > eol) q = eol;
      cols[j++].push(src.slice(p, q));
      if (q === eol) break;
      p = q + 1;
    }
    for (; j < cols.length; j++) cols[j].push(null);
    nrow++;
  }
  return { header: header ?? [], cols, nrow };
}

export function readDelimited(text, ext) {
  const delim = ext === "csv" ? "," : "\t";
  if (!text.includes('"')) {
    const { header, cols, nrow } = parseColumns(text, delim);
    return { columns: repairNames(header).map((name, j) => ({ name, ...readrColumn(cols[j]) })), nrow };
  }
  const { header, rows } = parseDelimited(text, delim);
  const names = repairNames(header);
  const columns = names.map((name, j) => ({ name, ...readrColumn(rows.map((r) => r[j])) }));
  return { columns, nrow: rows.length };
}

// ---- XLSX ----

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function unzip(buffer) {
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw fail("xlsxInvalid");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let k = 0; k < count; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw fail("xlsxInvalid");
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
    const raw = u8.subarray(start, start + e.size);
    if (e.method === 0) return dec.decode(raw);
    if (e.method === 8) return dec.decode(await inflateRaw(raw));
    throw fail("xlsxInvalid");
  };
}

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s) =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITY[e]
  );
const attr = (tag, name) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]) : null;
};
// Text of <si> / <is>: concatenate all <t> and skip phonetic <rPh>.
const richText = (xml) => {
  let out = "";
  for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) out += unescapeXml(m[1] ?? "");
  return out;
};

// Built-in format numbers and custom formats that readxl treats as date-time.
const DATE_FMT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81]);
const isDateFormat = (code) => /[dmyhs]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));

function dateStyles(stylesXml) {
  if (!stylesXml) return [];
  const custom = new Map();
  for (const m of stylesXml.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], "numFmtId")), attr(m[0], "formatCode") ?? "");
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!xfs) return [];
  return [...xfs[1].matchAll(/<xf\b[^>]*>/g)].map((m) => {
    const id = Number(attr(m[0], "numFmtId") ?? 0);
    return custom.has(id) ? isDateFormat(custom.get(id)) : DATE_FMT_IDS.has(id);
  });
}

const colIndex = (ref) => {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
};

// C's "%.15g", used by readxl when converting numbers in text columns to character.
export function formatG15(x) {
  if (x === 0) return "0";
  const [m, e] = x.toExponential(14).split("e");
  const exp = Number(e);
  const digits = m.replace("-", "").replace(".", "").replace(/0+$/, "") || "0";
  const sign = x < 0 ? "-" : "";
  if (exp < -4 || exp >= 15) return `${sign}${digits[0]}${digits.length > 1 ? "." + digits.slice(1) : ""}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  if (exp >= 0) {
    const int = digits.slice(0, exp + 1).padEnd(exp + 1, "0");
    const frac = digits.slice(exp + 1);
    return sign + int + (frac ? "." + frac : "");
  }
  return `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
}

function excelDate(serial, date1904) {
  const days = date1904 ? serial + 1462 : serial < 61 ? serial + 1 : serial;
  const ms = Math.round((days - 25569) * 86400000);
  return new Date(ms);
}

const isoDate = (d, withTime) => {
  const iso = d.toISOString();
  return withTime ? iso.slice(0, 10) + " " + iso.slice(11, 19) : iso.slice(0, 10);
};

// Column inference of readxl::read_excel(): any text makes a text column, otherwise date / numeric / logical; empty cells and empty strings are NA, the text "NA" is kept.
function readxlColumn(cells, date1904) {
  const kinds = new Set(cells.filter((c) => c).map((c) => c.t));
  if (kinds.has("s")) {
    return {
      type: "chr",
      values: cells.map((c) => {
        if (!c) return null;
        if (c.t === "s") return c.v;
        if (c.t === "b") return c.v ? "TRUE" : "FALSE";
        if (c.t === "d") return isoDate(excelDate(c.v, date1904), c.v % 1 !== 0);
        return formatG15(c.v);
      }),
    };
  }
  if (kinds.has("d") && !kinds.has("n")) {
    const withTime = cells.some((c) => c && c.v % 1 !== 0);
    return { type: "date", values: cells.map((c) => (c ? isoDate(excelDate(c.v, date1904), withTime) : null)) };
  }
  if (kinds.has("n") || kinds.has("d")) return { type: "num", values: cells.map((c) => (c ? Number(c.v) : null)) };
  return { type: "lgl", values: cells.map((c) => (c ? c.v : null)) };
}

export async function readXlsx(buffer, sheet = null) {
  const read = await unzip(buffer);
  const workbook = await read("xl/workbook.xml");
  if (!workbook) throw fail("xlsxInvalid");
  const rels = (await read("xl/_rels/workbook.xml.rels")) ?? "";
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ name: attr(m[0], "name"), rid: attr(m[0], "r:id") }));
  if (!sheets.length) throw fail("xlsxInvalid");
  const pick = sheet == null ? sheets[0] : sheets.find((s) => s.name === sheet);
  if (!pick) throw fail("noSheet", { sheet });
  let path = target.get(pick.rid) ?? "";
  path = path.startsWith("/") ? path.slice(1) : "xl/" + path.replace(/^\.\//, "");
  const xml = await read(path);
  if (!xml) throw fail("xlsxInvalid");
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbook);
  const shared = [...((await read("xl/sharedStrings.xml")) ?? "").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)].map((m) => richText(m[1] ?? ""));
  const dates = dateStyles(await read("xl/styles.xml"));

  const grid = new Map();
  let minC = Infinity;
  let maxC = -1;
  let minR = Infinity;
  for (const m of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const tag = m[1];
    const body = m[2] ?? "";
    const ref = attr(tag, "r");
    if (!ref) continue;
    const t = attr(tag, "t") ?? "n";
    const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
    let cell = null;
    if (t === "s" && v != null) cell = { t: "s", v: shared[Number(v)] ?? "" };
    else if (t === "inlineStr") cell = { t: "s", v: richText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "") };
    else if (t === "str" && v != null) cell = { t: "s", v: unescapeXml(v) };
    else if (t === "b" && v != null) cell = { t: "b", v: v.trim() === "1" };
    else if (t === "n" && v != null && v.trim() !== "") cell = { t: dates[Number(attr(tag, "s") ?? 0)] ? "d" : "n", v: Number(v) };
    if (cell?.t === "s") {
      cell.v = cell.v.trim();
      if (cell.v === "") cell = null;
    }
    if (!cell) continue;
    const r = Number(/\d+$/.exec(ref)[0]) - 1;
    const c = colIndex(ref);
    grid.set(r * 16384 + c, cell);
    if (c < minC) minC = c;
    if (c > maxC) maxC = c;
    if (r < minR) minR = r;
  }
  if (maxC < 0) return { columns: [], nrow: 0, sheets: sheets.map((s) => s.name), sheet: pick.name };
  let maxR = minR;
  for (const k of grid.keys()) maxR = Math.max(maxR, Math.floor(k / 16384));
  const width = maxC - minC + 1;
  const header = [];
  for (let c = minC; c <= maxC; c++) {
    const h = grid.get(minR * 16384 + c);
    header.push(!h ? "" : h.t === "s" ? h.v : h.t === "b" ? (h.v ? "TRUE" : "FALSE") : formatG15(h.v));
  }
  const names = repairNames(header);
  const nrow = maxR - minR;
  const columns = [];
  for (let j = 0; j < width; j++) {
    const cells = new Array(nrow);
    for (let r = 0; r < nrow; r++) cells[r] = grid.get((minR + 1 + r) * 16384 + minC + j) ?? null;
    columns.push({ name: names[j], ...readxlColumn(cells, date1904) });
  }
  return { columns, nrow, sheets: sheets.map((s) => s.name), sheet: pick.name };
}

// Read a file into a typed table: { name, format, sheet, sheets, columns: [{ name, type, values }], nrow }.
export async function readTableFile(file, sheet = null) {
  const ext = extensionOf(file.name);
  if (ext === "xls") throw fail("xls");
  if (ext === "xlsx") return { name: file.name, format: "xlsx", ...(await readXlsx(await file.arrayBuffer(), sheet)) };
  if (ext === "csv" || ext === "tsv" || ext === "txt") return { name: file.name, format: ext, sheet: null, sheets: null, ...readDelimited(await file.text(), ext) };
  throw fail("format", { ext });
}

// Result of R's as.character() on a double (15 significant digits, the shorter of fixed and scientific notation).
export function rDoubleString(x) {
  if (Number.isNaN(x)) return "NaN";
  if (!Number.isFinite(x)) return x > 0 ? "Inf" : "-Inf";
  if (x === 0) return "0";
  const [m, e] = x.toExponential(14).split("e");
  const exp = Number(e);
  const digits = m.replace("-", "").replace(".", "").replace(/0+$/, "") || "0";
  const sign = x < 0 ? "-" : "";
  const sci = `${sign}${digits[0]}${digits.length > 1 ? "." + digits.slice(1) : ""}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  const fixed =
    sign +
    (exp >= 0
      ? digits.slice(0, exp + 1).padEnd(exp + 1, "0") + (digits.length > exp + 1 ? "." + digits.slice(exp + 1) : "")
      : `0.${"0".repeat(-exp - 1)}${digits}`);
  return fixed.length <= sci.length ? fixed : sci;
}

// As R's extra_key_chr(): character form of a join key, null if missing.
export function keyString(type, value) {
  if (value == null) return null;
  if (type === "num") {
    if (Number.isNaN(value)) return null;
    return Number.isInteger(value) && Math.abs(value) < 1e15 ? String(value === 0 ? 0 : value) : rDoubleString(value);
  }
  if (type === "lgl") return value ? "TRUE" : "FALSE";
  return String(value);
}
