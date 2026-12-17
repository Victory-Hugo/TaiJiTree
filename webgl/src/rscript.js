// Structured reading of TaiJiTree R scripts: a tokenizer and a parser for the R expression grammar, and a static
// evaluator for the subset TaiJiTree code uses (assignments, literals, c() / list() / data.frame(), the native pipe and
// %>%, namespaced calls). Nothing is executed: loops, conditions, functions and computed values are reported as
// unsupported with their position, so such scripts are run in R and exported with export_studio_project().

export class RScriptError extends Error {
  constructor(code, detail = {}, pos = null) {
    super(code);
    this.code = code;
    this.detail = detail;
    this.pos = pos;
  }
}

const fail = (code, detail, pos) => {
  throw new RScriptError(code, detail, pos ?? null);
};

// ---- Tokenizer ----

const KEYWORDS = new Set(["TRUE", "FALSE", "T", "F", "NULL", "NA", "NA_integer_", "NA_real_", "NA_character_", "Inf", "NaN", "function", "if", "else", "for", "while", "repeat", "break", "next", "in"]);
const OPERATORS = ["<<-", "->>", "|>", ":::", "::", "<-", "->", "<=", ">=", "==", "!=", "&&", "||", "[[", "\\", "+", "-", "*", "/", "^", "<", ">", "!", "&", "|", "~", "?", ":", "=", "$", "@", "(", ")", "{", "}", "[", "]", ",", ";"];
const ESCAPE = { n: "\n", t: "\t", r: "\r", 0: "\0", a: "\x07", b: "\b", f: "\f", v: "\v", "\\": "\\", '"': '"', "'": "'", "`": "`", " ": " " };

export function tokenize(src) {
  const out = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const pos = () => ({ line, col, offset: i });
  const advance = (k) => {
    for (let j = 0; j < k; j++) {
      if (src[i] === "\n") {
        line++;
        col = 1;
      } else col++;
      i++;
    }
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") {
      out.push({ t: "nl", pos: pos() });
      advance(1);
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === " " || c === "﻿") {
      advance(1);
      continue;
    }
    if (c === "#") {
      while (i < src.length && src[i] !== "\n") advance(1);
      continue;
    }
    const at = pos();
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\") {
          const e = src[j + 1];
          if (e === "x") {
            const m = /^[0-9a-fA-F]{1,2}/.exec(src.slice(j + 2));
            if (!m) fail("badEscape", {}, at);
            s += String.fromCharCode(parseInt(m[0], 16));
            j += 2 + m[0].length;
          } else if (e === "u" || e === "U") {
            const m = /^\{?([0-9a-fA-F]{1,8})\}?/.exec(src.slice(j + 2));
            if (!m) fail("badEscape", {}, at);
            s += String.fromCodePoint(parseInt(m[1], 16));
            j += 2 + m[0].length;
          } else if (e in ESCAPE) {
            s += ESCAPE[e];
            j += 2;
          } else fail("badEscape", { char: e }, at);
        } else s += src[j++];
      }
      if (j >= src.length) fail("unterminatedString", {}, at);
      out.push(c === "`" ? { t: "sym", v: s, pos: at } : { t: "str", v: s, pos: at });
      advance(j + 1 - i);
      continue;
    }
    const num = /^(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)[Li]?/.exec(src.slice(i, i + 64));
    if (num && /[\d.]/.test(c) && !(c === "." && !/\d/.test(src[i + 1] ?? ""))) {
      const text = num[0];
      if (text.endsWith("i")) fail("unsupportedValue", { text }, at);
      out.push({ t: "num", v: Number(text.replace(/L$/, "")), pos: at });
      advance(text.length);
      continue;
    }
    const sym = /^(?:[\p{L}.][\p{L}\p{N}._]*)/u.exec(src.slice(i, i + 256));
    if (sym && !(sym[0].startsWith(".") && /^\.\d/.test(sym[0]))) {
      const name = sym[0];
      out.push(KEYWORDS.has(name) ? { t: "kw", v: name, pos: at } : { t: "sym", v: name, pos: at });
      advance(name.length);
      continue;
    }
    if (c === "%") {
      const j = src.indexOf("%", i + 1);
      if (j < 0 || src.slice(i, j).includes("\n")) fail("unexpectedChar", { char: c }, at);
      out.push({ t: "op", v: src.slice(i, j + 1), pos: at });
      advance(j + 1 - i);
      continue;
    }
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (!op) fail("unexpectedChar", { char: c }, at);
    out.push({ t: "op", v: op, pos: at });
    advance(op.length);
  }
  out.push({ t: "eof", pos: pos() });
  return out;
}

// ---- Parser ----
// Binding powers follow R's operator precedence (?Syntax); `right` marks right-associative operators.

const INFIX = {
  "?": [1, false],
  "=": [2, true],
  "<-": [3, true],
  "<<-": [3, true],
  "->": [4, false],
  "->>": [4, false],
  "~": [5, false],
  "||": [6, false],
  "|": [6, false],
  "&&": [7, false],
  "&": [7, false],
  "==": [9, false],
  "!=": [9, false],
  "<": [9, false],
  ">": [9, false],
  "<=": [9, false],
  ">=": [9, false],
  "+": [10, false],
  "-": [10, false],
  "*": [11, false],
  "/": [11, false],
  "%%": [12, false],
  "|>": [12, false],
  ":": [13, false],
  "^": [15, true],
};
const UNARY_NOT = 8;
const UNARY_MINUS = 14;

const tokenText = (tok) => (tok.t === "eof" ? "end of input" : tok.t === "nl" ? "newline" : tok.t === "str" ? JSON.stringify(tok.v) : String(tok.v));

export function parseR(src) {
  const toks = tokenize(src);
  let k = 0;
  // Newlines end an expression only at the top level of a statement: inside ( and [ they are skipped.
  const depth = [false];
  const peek = () => {
    if (depth.at(-1)) while (toks[k].t === "nl") k++;
    return toks[k];
  };
  const next = () => {
    const tok = peek();
    k++;
    return tok;
  };
  const skipNl = () => {
    while (toks[k].t === "nl") k++;
  };
  const isOp = (tok, v) => tok.t === "op" && tok.v === v;
  const expect = (v) => {
    const tok = next();
    if (!isOp(tok, v)) fail("expected", { expected: v, found: tokenText(tok) }, tok.pos);
    return tok;
  };
  const nested = (inside, fn) => {
    depth.push(inside);
    try {
      return fn();
    } finally {
      depth.pop();
    }
  };

  function infixOf(tok) {
    if (tok.t !== "op") return null;
    if (tok.v.startsWith("%") && tok.v.length > 1) return INFIX["%%"];
    return INFIX[tok.v] ?? null;
  }

  function args(close) {
    const list = [];
    return nested(true, () => {
      if (isOp(peek(), close)) {
        next();
        return list;
      }
      for (;;) {
        const tok = peek();
        let name = null;
        let a = k + 1;
        while (toks[a]?.t === "nl") a++;
        if ((tok.t === "sym" || tok.t === "str") && isOp(toks[a], "=")) {
          name = tok.v;
          k = a + 1;
        }
        const t2 = peek();
        let value = null;
        if (!(isOp(t2, ",") || isOp(t2, close))) value = expr(0);
        list.push({ name, value, pos: tok.pos });
        const sep = next();
        if (isOp(sep, close)) return list;
        if (!isOp(sep, ",")) fail("expected", { expected: `, or ${close}`, found: tokenText(sep) }, sep.pos);
      }
    });
  }

  function primary() {
    const tok = next();
    const pos = tok.pos;
    if (tok.t === "num") return { k: "num", v: tok.v, pos };
    if (tok.t === "str") return { k: "str", v: tok.v, pos };
    if (tok.t === "sym") return { k: "sym", name: tok.v, pos };
    if (tok.t === "kw") {
      switch (tok.v) {
        case "TRUE":
        case "T":
          return { k: "lgl", v: true, pos };
        case "FALSE":
        case "F":
          return { k: "lgl", v: false, pos };
        case "NULL":
          return { k: "null", pos };
        case "NA":
        case "NA_integer_":
        case "NA_real_":
        case "NA_character_":
          return { k: "na", pos };
        case "Inf":
          return { k: "num", v: Infinity, pos };
        case "NaN":
          return { k: "num", v: NaN, pos };
        case "function": {
          expect("(");
          const params = args(")");
          skipNl();
          const body = nested(false, () => expr(0));
          return { k: "function", params, body, pos };
        }
        case "if": {
          expect("(");
          const cond = nested(true, () => expr(0));
          expect(")");
          skipNl();
          const yes = nested(false, () => expr(0));
          let no = null;
          let save = k;
          while (toks[save].t === "nl") save++;
          if (toks[save].t === "kw" && toks[save].v === "else") {
            k = save + 1;
            skipNl();
            no = nested(false, () => expr(0));
          }
          return { k: "if", cond, yes, no, pos };
        }
        case "for": {
          expect("(");
          const head = nested(true, () => {
            const v = next();
            const kw = next();
            if (kw.t !== "kw" || kw.v !== "in") fail("expected", { expected: "in", found: tokenText(kw) }, kw.pos);
            return { v: v.v, seq: expr(0) };
          });
          expect(")");
          skipNl();
          return { k: "for", head, body: nested(false, () => expr(0)), pos };
        }
        case "while": {
          expect("(");
          const cond = nested(true, () => expr(0));
          expect(")");
          skipNl();
          return { k: "while", cond, body: nested(false, () => expr(0)), pos };
        }
        case "repeat":
          skipNl();
          return { k: "repeat", body: nested(false, () => expr(0)), pos };
        case "break":
        case "next":
          return { k: tok.v, pos };
        default:
          fail("unexpected", { found: tok.v }, pos);
      }
    }
    if (isOp(tok, "(")) {
      const inner = nested(true, () => expr(0));
      expect(")");
      return { k: "paren", x: inner, pos };
    }
    if (isOp(tok, "{")) {
      const body = nested(false, () => statements("}"));
      return { k: "block", body, pos };
    }
    if (isOp(tok, "-") || isOp(tok, "+")) return { k: "unary", op: tok.v, x: expr(UNARY_MINUS), pos };
    if (isOp(tok, "!")) return { k: "unary", op: "!", x: expr(UNARY_NOT), pos };
    if (isOp(tok, "~")) return { k: "formula", x: expr(INFIX["~"][0]), pos };
    if (isOp(tok, "\\")) {
      expect("(");
      const params = args(")");
      skipNl();
      return { k: "function", params, body: nested(false, () => expr(0)), pos };
    }
    fail(tok.t === "eof" ? "unexpectedEnd" : "unexpected", { found: tokenText(tok) }, pos);
  }

  function postfix(node) {
    for (;;) {
      const tok = toks[k];
      if (isOp(tok, "(")) {
        k++;
        node = { k: "call", fn: node, args: args(")"), pos: node.pos };
      } else if (isOp(tok, "[[")) {
        k++;
        const a = args("]");
        expect("]");
        node = { k: "index", x: node, args: a, double: true, pos: node.pos };
      } else if (isOp(tok, "[")) {
        k++;
        node = { k: "index", x: node, args: args("]"), double: false, pos: node.pos };
      } else if (isOp(tok, "$") || isOp(tok, "@")) {
        k++;
        const name = next();
        if (!(name.t === "sym" || name.t === "str" || name.t === "kw")) fail("expected", { expected: "name", found: tokenText(name) }, name.pos);
        node = { k: tok.v === "$" ? "dollar" : "slot", x: node, name: name.v, pos: node.pos };
      } else if ((isOp(tok, "::") || isOp(tok, ":::")) && node.k === "sym") {
        k++;
        const name = next();
        if (!(name.t === "sym" || name.t === "str")) fail("expected", { expected: "name", found: tokenText(name) }, name.pos);
        node = { k: "ns", pkg: node.name, name: name.v, internal: tok.v === ":::", pos: node.pos };
      } else return node;
    }
  }

  function expr(minBp) {
    let left = postfix(primary());
    for (;;) {
      const tok = peek();
      const info = infixOf(tok);
      if (!info) break;
      const [bp, right] = info;
      if (bp < minBp) break;
      k++;
      skipNl();
      const rhs = expr(right ? bp : bp + 1);
      const op = tok.v;
      if (op === "<-" || op === "<<-" || op === "=") left = { k: "assign", target: left, value: rhs, op, pos: tok.pos };
      else if (op === "->" || op === "->>") left = { k: "assign", target: rhs, value: left, op, pos: tok.pos };
      else left = pipeOrBinary(op, left, rhs, tok.pos);
    }
    return left;
  }

  function statements(close) {
    const out = [];
    for (;;) {
      while (toks[k].t === "nl" || isOp(toks[k], ";")) k++;
      const tok = toks[k];
      if (close ? isOp(tok, close) : tok.t === "eof") {
        if (close) k++;
        return out;
      }
      if (tok.t === "eof") fail("unexpectedEnd", { found: tokenText(tok) }, tok.pos);
      out.push(expr(0));
      const end = toks[k];
      if (!(end.t === "nl" || end.t === "eof" || isOp(end, ";") || (close && isOp(end, close)))) fail("unexpected", { found: tokenText(end) }, end.pos);
    }
  }

  return statements(null);
}

// `x |> f(a)` is f(x, a); `x %>% f(a)` too, unless `.` stands for x among the arguments.
function pipeOrBinary(op, lhs, rhs, pos) {
  if (op === "|>" || op === "%>%") {
    if (rhs.k === "sym" && op === "%>%") return { k: "call", fn: rhs, args: [{ name: null, value: lhs, pos }], pos, piped: true };
    if (rhs.k !== "call") fail("pipeTarget", { op }, rhs.pos);
    if (op === "%>%" && rhs.args.some((a) => a.value?.k === "sym" && a.value.name === ".")) fail("unsupportedSyntax", { what: "%>% with ." }, rhs.pos);
    return { ...rhs, args: [{ name: null, value: lhs, pos }, ...rhs.args], piped: true };
  }
  return { k: "binary", op, l: lhs, r: rhs, pos };
}

// R source of an expression (for codeData, filter expressions and messages); not a pretty-printer.
export function deparse(node) {
  switch (node.k) {
    case "num":
      return Number.isNaN(node.v) ? "NaN" : node.v === Infinity ? "Inf" : String(node.v);
    case "str":
      return JSON.stringify(node.v);
    case "lgl":
      return node.v ? "TRUE" : "FALSE";
    case "null":
      return "NULL";
    case "na":
      return "NA";
    case "sym":
      return /^[A-Za-z.][\w.]*$/.test(node.name) ? node.name : `\`${node.name}\``;
    case "ns":
      return `${node.pkg}${node.internal ? ":::" : "::"}${node.name}`;
    case "dollar":
      return `${deparse(node.x)}$${node.name}`;
    case "paren":
      return `(${deparse(node.x)})`;
    case "unary":
      return `${node.op}${deparse(node.x)}`;
    case "binary":
      return `${deparse(node.l)} ${node.op} ${deparse(node.r)}`;
    case "call":
      return `${deparse(node.fn)}(${node.args.map((a) => (a.name != null ? `${a.name} = ` : "") + (a.value ? deparse(a.value) : "")).join(", ")})`;
    case "index":
      return `${deparse(node.x)}${node.double ? "[[" : "["}${node.args.map((a) => (a.value ? deparse(a.value) : "")).join(", ")}${node.double ? "]]" : "]"}`;
    default:
      return node.k;
  }
}
