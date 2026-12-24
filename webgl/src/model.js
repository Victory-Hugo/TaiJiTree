import { NUMBER_RE } from "./annotation.js";

const DELIMS = new Set([44, 40, 41, 58, 59]);

export function parseNewick(text) {
  const s = text.trim();
  const par = [], blen = [], lab = [], tipFlag = [], notes = [];
  const stack = [];
  let pending = [];
  let i = 0, current = -1, expect = true, ended = false;
  const whitespace = () => { while (/\s/.test(s[i] ?? "") && i < s.length) i++; };
  const node = (tip) => {
    const id = par.length;
    par.push(stack.at(-1) ?? -1); blen.push(NaN); lab.push(""); tipFlag.push(tip); notes.push(tip ? pending : []);
    pending = [];
    return id;
  };
  const comment = () => {
    const start = ++i;
    let depth = 1, quote = null;
    while (i < s.length && depth) {
      const c = s[i++];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === "[") depth++;
      else if (c === "]") depth--;
    }
    if (depth) throw new Error("Unterminated Newick comment");
    return s.slice(start, i - 1);
  };
  const label = () => {
    if (s[i] === "'") {
      i++; let out = "", closed = false;
      while (i < s.length) {
        const c = s[i++];
        if (c === "'") {
          if (s[i] === "'") { out += "'"; i++; }
          else { closed = true; break; }
        } else out += c;
      }
      if (!closed) throw new Error("Unterminated Newick label");
      return out;
    }
    const start = i;
    while (i < s.length && !"(),:;[]".includes(s[i])) i++;
    return s.slice(start, i).trim();
  };
  while (i < s.length) {
    whitespace(); const c = s[i];
    if (c === "[") {
      const value = comment();
      // A comment before a node's name belongs to the node that follows, not to the open parent.
      if (expect) pending.push(value);
      else if (current >= 0) notes[current].push(value);
      continue;
    }
    if (c === "(") {
      if (!expect) throw new Error("Unexpected '(' in Newick");
      current = node(false); stack.push(current); i++; expect = true; pending = [];
    } else if (c === ",") {
      if (!stack.length) throw new Error("Unexpected ',' in Newick");
      if (expect) current = node(true);
      i++; expect = true; current = -1;
    } else if (c === ")") {
      if (!stack.length) throw new Error("Unbalanced Newick parentheses");
      if (expect) current = node(true);
      current = stack.pop(); i++; whitespace();
      if (s[i] && !"(),:;[]".includes(s[i])) lab[current] = label();
      expect = false;
    } else if (c === ":") {
      if (expect || current < 0 || Number.isFinite(blen[current])) throw new Error("Unexpected branch length");
      i++; whitespace();
      // BEAST writes branch annotations between the colon and the length: "A[&x=1]:[&rate=2]0.5".
      while (s[i] === "[") { notes[current].push(comment()); whitespace(); }
      const start = i;
      while (i < s.length && !"(),;[]".includes(s[i])) i++;
      const token = s.slice(start, i).trim();
      if (!token || !Number.isFinite(Number(token))) throw new Error(`Invalid branch length: ${token}`);
      blen[current] = Number(token);
    } else if (c === ";") {
      if (expect || stack.length || !par.length) throw new Error("Incomplete Newick tree");
      i++; whitespace();
      if (i < s.length) throw new Error("Multiple trees or trailing content: select one tree before importing");
      ended = true; break;
    } else if (c == null) break;
    else {
      if (!expect) throw new Error("Unexpected Newick label");
      current = node(true); lab[current] = label();

      expect = false;
    }
  }
  if (stack.length || expect || !par.length) throw new Error("Incomplete Newick tree");
  if (!ended && !s.length) throw new Error("Empty tree");
  const tree = assemble(par, blen, lab, tipFlag, null);
  const attrs = {};
  let tip = 0, internal = tree.n;
  for (let k = 0; k < par.length; k++) {
    const v = tipFlag[k] ? tip++ : internal++;
    const set = (field, value) => { (attrs[field] ??= new Array(tree.N).fill(null))[v] = value; };
    if (!tipFlag[k] && lab[k] && Number.isFinite(Number(lab[k]))) set("support", Number(lab[k]));
    if (notes[k].length) {
      set("newick_comments", notes[k]);
      for (const note of notes[k]) {
        const pairs = note.startsWith("&&NHX:") ? note.slice(6).split(":") : note.startsWith("&") ? splitTop(note.slice(1)) : [];
        for (const pair of pairs) {
          const eq = pair.indexOf("=");
          if (eq < 1) continue;
          const value = annotationValue(pair.slice(eq + 1).trim());
          if (value != null) set(pair.slice(0, eq).trim(), value);
        }
      }
    }
  }
  if (Object.keys(attrs).length) tree.attributes = attrs;
  return tree;
}

// Splits "a=1,b={1,2},c="x,y"" at the commas outside braces and quotes.
function splitTop(text) {
  const out = [];
  let depth = 0, quote = null, start = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (quote) { if (c === quote) quote = null; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === "," && depth === 0) { out.push(text.slice(start, k)); start = k + 1; }
  }
  out.push(text.slice(start));
  return out;
}

const unquote = (x) => x.replace(/^(['"])(.*)\1$/, "$2");
const scalarValue = (x) => (NUMBER_RE.test(x) ? Number(x) : unquote(x));

// A BEAST/NHX annotation value: number, string or set ({...}); null for a missing value.
function annotationValue(raw) {
  if (raw === "" || raw === "NA") return null;
  if (raw.startsWith("{") && raw.endsWith("}")) return splitTop(raw.slice(1, -1)).map((x) => x.trim()).filter((x) => x !== "").map(scalarValue);
  return scalarValue(raw);
}

export function treeFromPreorder({ parent, branch, label, id, rootEdge = null, idMax = null }) {
  const N = parent.length;
  if (!N || parent[0] !== -1 || branch.length !== N || label.length !== N || id && (id.length !== N || new Set(id).size !== N)) throw new Error("Invalid preorder tree arrays");
  if (branch.some(b => b != null && !Number.isFinite(b))) throw new Error("Invalid branch length");
  const hasChild = new Uint8Array(N);
  for (let i = 1; i < N; i++) {
    if (!(parent[i] >= 0 && parent[i] < i)) throw new Error("parent 数组不是先序排列");
    hasChild[parent[i]] = 1;
  }
  const tipFlag = new Array(N);
  for (let i = 0; i < N; i++) tipFlag[i] = !hasChild[i];
  const tree = assemble(Array.from(parent), Array.from(branch, (b) => (b === null ? NaN : b)), Array.from(label), tipFlag, id ?? null);
  tree.rootEdge = rootEdge > 0 ? rootEdge : null;
  if (Number.isInteger(idMax) && idMax > 0) tree.idMax = Math.max(idMax, idMaxOf(tree));
  return tree;
}

function assemble(par, blen, lab, tipFlag, ids) {
  // length64 keeps the lengths exactly as given (NaN: none), for tree export; `branch` is the single-precision drawing copy.
  const N = par.length;
  let n = 0;
  for (let o = 0; o < N; o++) if (tipFlag[o]) n++;
  const map = new Int32Array(N);
  let t = 0;
  let k = n;
  for (let o = 0; o < N; o++) map[o] = tipFlag[o] ? t++ : k++;

  const parent = new Int32Array(N).fill(-1);
  const branch = new Float32Array(N);
  const length64 = new Float64Array(N);
  const labels = new Array(N);
  for (let o = 0; o < N; o++) {
    const v = map[o];
    parent[v] = par[o] < 0 ? -1 : map[par[o]];
    branch[v] = Number.isFinite(blen[o]) ? blen[o] : 1;
    length64[v] = Number.isFinite(blen[o]) ? blen[o] : NaN;
    labels[v] = lab[o];
  }
  let lengthCount = 0;
  for (let o = 1; o < N; o++) if (Number.isFinite(blen[o])) lengthCount++;
  const root = N > n ? n : 0;
  // Branches without a length in the file are drawn with length 1; the mask keeps which ones they are.
  let hasLength = null;
  if (lengthCount < N - 1) {
    hasLength = new Uint8Array(N);
    for (let o = 0; o < N; o++) hasLength[map[o]] = Number.isFinite(blen[o]) ? 1 : 0;
  }
  // A root edge ("(...):0.1;") is not part of the layout; it is kept for add_root_edge().
  const rootEdge = Number.isFinite(blen[0]) && blen[0] > 0 ? blen[0] : null;
  branch[root] = 0;

  const firstChild = new Int32Array(N).fill(-1);
  const nextSibling = new Int32Array(N).fill(-1);
  for (let o = N - 1; o >= 1; o--) {
    const c = map[o];
    const p = parent[c];
    nextSibling[c] = firstChild[p];
    firstChild[p] = c;
  }

  let nodeId = null;
  if (ids) {
    nodeId = new Int32Array(N);
    for (let o = 0; o < N; o++) nodeId[map[o]] = ids[o];
  }
  return finalize({ n, N, root, parent, branch, length64, labels, firstChild, nextSibling, nodeId, rootEdge, lengthCount, hasLength });
}

function finalize(tree) {
  const { n, N, root, parent, branch } = tree;
  // Sibling order at load; reorderTree(tree, "original") returns to it.
  const rank = new Int32Array(N);
  for (let v = 0; v < N; v++) {
    let i = 0;
    for (let c = tree.firstChild[v]; c >= 0; c = tree.nextSibling[c]) rank[c] = i++;
  }
  tree.rank = rank;
  const x = new Float32Array(N);
  for (let v = n; v < N; v++) if (v !== root) x[v] = x[parent[v]] + branch[v];
  for (let v = 0; v < n; v++) x[v] = x[parent[v]] + branch[v];

  const tipCount = new Int32Array(N);
  const tipLo = new Int32Array(N);
  const intEnd = new Int32Array(N);
  const maxX = new Float32Array(N);
  const minX = new Float32Array(N).fill(Infinity);
  tipLo.fill(0x7fffffff);
  for (let v = 0; v < n; v++) {
    tipCount[v] = 1;
    tipLo[v] = v;
    maxX[v] = x[v];
    minX[v] = x[v];
    const p = parent[v];
    if (p >= 0) {
      tipCount[p]++;
      if (x[v] < minX[p]) minX[p] = x[v];
      if (v < tipLo[p]) tipLo[p] = v;
      if (x[v] > maxX[p]) maxX[p] = x[v];
    }
  }
  const intCount = new Int32Array(N);
  for (let v = N - 1; v >= n; v--) {
    intCount[v]++;
    intEnd[v] = v + intCount[v];
    const p = parent[v];
    if (p >= 0) {
      tipCount[p] += tipCount[v];
      intCount[p] += intCount[v];
      if (tipLo[v] < tipLo[p]) tipLo[p] = tipLo[v];
      if (maxX[v] > maxX[p]) maxX[p] = maxX[v];
      if (minX[v] < minX[p]) minX[p] = minX[v];
    }
  }

  const yFull = new Float32Array(N);
  const ySum = new Float64Array(N);
  const cnt = new Int32Array(N);
  for (let v = 0; v < n; v++) {
    yFull[v] = v;
    if (parent[v] >= 0) {
      ySum[parent[v]] += v;
      cnt[parent[v]]++;
    }
  }
  for (let v = N - 1; v >= n; v--) {
    yFull[v] = ySum[v] / cnt[v];
    if (parent[v] >= 0) {
      ySum[parent[v]] += yFull[v];
      cnt[parent[v]]++;
    }
  }
  const { text, off } = packLabels(tree.labels);
  delete tree.labels;
  return Object.assign(tree, { x, tipCount, tipLo, intEnd, maxX, minX, yFull, labelText: text, labelOff: off });
}

// Depths (x), and the largest and smallest depth below each node, from the branch lengths.
export function refreshDepths(tree, branch) {
  const { n, N, root, parent } = tree;
  tree.branch.set(branch);
  tree.branch[root] = 0;
  const { x, maxX, minX } = tree;
  x.fill(0);
  for (let v = n; v < N; v++) if (v !== root) x[v] = x[parent[v]] + tree.branch[v];
  for (let v = 0; v < n; v++) x[v] = x[parent[v]] + tree.branch[v];
  maxX.fill(-Infinity);
  minX.fill(Infinity);
  for (let v = 0; v < n; v++) {
    maxX[v] = x[v];
    minX[v] = x[v];
    const p = parent[v];
    if (p >= 0) {
      if (x[v] > maxX[p]) maxX[p] = x[v];
      if (x[v] < minX[p]) minX[p] = x[v];
    }
  }
  for (let v = N - 1; v >= n; v--) {
    const p = parent[v];
    if (p >= 0) {
      if (maxX[v] > maxX[p]) maxX[p] = maxX[v];
      if (minX[v] < minX[p]) minX[p] = minX[v];
    }
  }
}

// adjust_rotate(): the first child moves to the end, `times` times (a cyclic shift of the children).
export function rotated(list, times) {
  const m = list.length;
  const shift = m > 1 && times ? ((times % m) + m) % m : 0;
  return shift ? list.slice(shift).concat(list.slice(0, shift)) : list;
}

// Children order of ape::ladderize(): by number of tips, smallest first (right = FALSE) or largest first
// (right = TRUE); equal clades keep the order they had when the tree was loaded (`rank`), which "original" restores.
// The rotations of adjust_rotate() (`tree.rot`) are applied after that order.
// Returns the nodes in the new preorder (tips and internal nodes numbered like `assemble`) and old -> new indices.
export function reorderChildren(tree, mode) {
  const { n, N, root, firstChild, nextSibling, tipCount } = tree;
  const rank = tree.rank ?? new Int32Array(N);
  const kids = (v) => {
    const out = [];
    for (let c = firstChild[v]; c >= 0; c = nextSibling[c]) out.push(c);
    return out;
  };
  const rot = tree.rot;
  const sorted = (v) => {
    const list = kids(v);
    const sign = mode === "right" ? -1 : 1;
    const out = mode === "original" ? list.sort((a, b) => rank[a] - rank[b]) : list.sort((a, b) => sign * (tipCount[a] - tipCount[b]) || rank[a] - rank[b]);
    return rotated(out, rot ? rot[v] : 0);
  };
  const perm = new Int32Array(N);
  const order = [];
  let t = 0;
  let k = n;
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    perm[v] = v < n ? t++ : k++;
    order.push(v);
    const list = sorted(v);
    for (let i = list.length - 1; i >= 0; i--) stack.push(list[i]);
  }
  return { perm, order };
}

// A copy of the tree with the children reordered (see reorderChildren) and the map from old to new node indices.
// Node ids, labels and branch lengths travel with the nodes; so does the load-time sibling order.
export function reorderTree(tree, mode) {
  const { perm, order } = reorderChildren(tree, mode);
  const N = tree.N;
  const pos = new Int32Array(N);
  order.forEach((old, o) => (pos[old] = o));
  const par = new Array(N);
  const blen = new Array(N);
  const lab = new Array(N);
  const flag = new Array(N);
  const ids = new Array(N);
  order.forEach((old, o) => {
    par[o] = tree.parent[old] < 0 ? -1 : pos[tree.parent[old]];
    blen[o] = old === tree.root ? tree.rootEdge ?? NaN : tree.hasLength && !tree.hasLength[old] ? NaN : tree.branch[old];
    lab[o] = labelOf(tree, old);
    flag[o] = old < tree.n;
    ids[o] = idOf(tree, old);
  });
  const next = assemble(par, blen, lab, flag, ids);
  next.rootEdge = tree.rootEdge;
  if (tree.idMax) next.idMax = tree.idMax;
  for (let old = 0; old < N; old++) next.rank[perm[old]] = tree.rank[old];
  if (tree.rot) {
    next.rot = new Int32Array(N);
    for (let old = 0; old < N; old++) next.rot[perm[old]] = tree.rot[old];
  }
  return { tree: next, perm };
}

// Clades chosen by taijitree's automatic collapsing: internal nodes with between `min` and `max` tips, outermost
// first (fewest edges to the root, then lowest node number), skipping clades inside one already chosen.
export function autoCollapseNodes(tree, min, max) {
  const { n, N, root, parent, tipCount } = tree;
  const depth = new Int32Array(N);
  for (let v = n; v < N; v++) if (v !== root) depth[v] = depth[parent[v]] + 1;
  const candidates = [];
  for (let v = n; v < N; v++) if (tipCount[v] >= min && tipCount[v] <= max) candidates.push(v);
  candidates.sort((a, b) => depth[a] - depth[b] || idOf(tree, a) - idOf(tree, b));
  const covered = new Uint8Array(N);
  const out = [];
  for (const v of candidates) {
    if (covered[v]) continue;
    out.push(v);
    for (let u = v + 1; u < tree.intEnd[v]; u++) covered[u] = 1;
  }
  return out;
}

export const BRANCH_MODES = ["tree", "none", "fixed"];

// Branch lengths for `taijitree(branch.length = )`: the loaded ones ("tree"), a cladogram whose tips line up and
// whose internal nodes sit one step closer to the root than their deepest child ("none") or one value for every
// branch ("fixed"). A numeric annotation column ("column") needs the original treedata object in R and is not offered.
export function branchLengthsFor(tree, loaded, mode, value, meta) {
  const { n, N, root, parent } = tree;
  const out = new Float32Array(N);
  if (mode === "none") {
    const height = new Int32Array(N);
    for (let v = 0; v < n; v++) if (parent[v] >= 0) height[parent[v]] = Math.max(height[parent[v]], 1);
    for (let v = N - 1; v >= n; v--) if (parent[v] >= 0) height[parent[v]] = Math.max(height[parent[v]], height[v] + 1);
    for (let v = 0; v < N; v++) if (v !== root) out[v] = height[parent[v]] - height[v];
  } else if (mode === "fixed") {
    for (let v = 0; v < N; v++) if (v !== root) out[v] = value;
  } else if (mode === "column") {
    const col = meta?.columns.get(value);
    for (let v = 0; v < N; v++) if (v !== root) out[v] = col?.kind === "num" && Number.isFinite(col.num[v]) ? col.num[v] : 0;
  } else out.set(loaded);
  return out;
}

export function packLabels(labels) {
  const off = new Uint32Array(labels.length + 1);
  for (let i = 0; i < labels.length; i++) off[i + 1] = off[i] + labels[i].length;
  return { text: labels.join(""), off };
}

// Node numbers are those of the loaded tree and survive topology edits; a node an edit creates gets idMaxOf(tree) + 1 and a
// number is never reused (R: R/node_ids.R). `idMax` is the highest number given so far.
export function idOf(tree, v) {
  return tree.nodeId ? tree.nodeId[v] : v + 1;
}

export function idMaxOf(tree) {
  if (tree.idMax) return tree.idMax;
  if (!tree.nodeId) return tree.N;
  let top = 0;
  for (let v = 0; v < tree.N; v++) top = Math.max(top, tree.nodeId[v]);
  return top;
}

export function labelOf(tree, v) {
  return tree.labelText.slice(tree.labelOff[v], tree.labelOff[v + 1]);
}

// Tips are numbered in preorder, so the tips below any node are one contiguous index range.
export function cladeTipLabels(tree, v) {
  const out = [];
  const lo = v < tree.n ? v : tree.tipLo[v];
  const hi = v < tree.n ? v + 1 : lo + tree.tipCount[v];
  for (let t = lo; t < hi; t++) out.push(labelOf(tree, t) || String(idOf(tree, t)));
  return out;
}

export function randomNewick(nTips, seed = 1) {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const leaves = [];
  for (let i = 0; i < nTips; i++) leaves.push(`t${i + 1}:${(rnd() * 0.9 + 0.1).toFixed(4)}`);
  let level = leaves;
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i + 1 < level.length; i += 2) {
      next.push(`(${level[i]},${level[i + 1]}):${(rnd() * 0.5 + 0.05).toFixed(4)}`);
    }
    if (level.length % 2) next.push(level[level.length - 1]);
    level = next;
  }
  return level[0].replace(/:[0-9.]+$/, "") + ";";
}

// ---- Topology edits (adjust_reroot(), adjust_prune()) ----
// Both return the edited tree in its base sibling order (the order a tree has when it is loaded, before ladderize and
// rotations); every node keeps its number (idOf) and the node added on a branch gets the next free one, as in R. `from[u]` is the old node whose annotation record node u takes (-1: none): internal
// annotations belong to the branch above the node and follow it when the path to the new root is reversed.

function baseChildren(tree) {
  const { firstChild, nextSibling, rank } = tree;
  return (v) => {
    const out = [];
    for (let c = firstChild[v]; c >= 0; c = nextSibling[c]) out.push(c);
    return out.sort((a, b) => rank[a] - rank[b]);
  };
}

const joinLength = (a, b) => (Number.isNaN(a) && Number.isNaN(b) ? NaN : (Number.isNaN(a) ? 0 : a) + (Number.isNaN(b) ? 0 : b));

// Builds the tree rooted at `root` from per-slot arrays (slot = old node index, N for the node added on a branch).
function buildEdited(tree, root, getKids, length, src, label, changed, dead) {
  const { n, N } = tree;
  const order = [];
  const pos = new Map();
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    pos.set(v, order.length);
    order.push(v);
    const kids = getKids(v);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  const M = order.length;
  const par = new Array(M);
  const blen = new Array(M);
  const lab = new Array(M);
  const flag = new Array(M);
  order.forEach((slot, o) => {
    const kids = getKids(slot);
    for (const c of kids) par[pos.get(c)] = o;
    flag[o] = kids.length === 0;
  });
  par[0] = -1;
  const ids = new Array(M);
  let idMax = idMaxOf(tree);
  order.forEach((slot, o) => {
    blen[o] = o === 0 ? NaN : length[slot];
    lab[o] = flag[o] ? label(slot) : src[slot] >= n ? label(src[slot]) : "";
    ids[o] = slot < N ? idOf(tree, slot) : ++idMax;
  });
  const next = assemble(par, blen, lab, flag, ids);
  next.idMax = idMax;
  const from = new Int32Array(M);
  const alive = new Int32Array(N).fill(-1);
  const keep = new Int32Array(N).fill(-1);
  let t = 0;
  let k = next.n;
  order.forEach((slot, o) => {
    const idx = flag[o] ? t++ : k++;
    from[idx] = flag[o] ? slot : src[slot];
    if (slot < N) {
      alive[slot] = idx;
      if (!changed.has(slot) && !dead.has(slot)) keep[slot] = idx;
    }
  });
  return { tree: next, from, alive, keep, loaded: Float32Array.from(next.branch) };
}

// Moves the root to node `target` (internal), or onto the branch above it with the share `position` of the branch
// length staying on the side of `target`. `loaded` holds the branch lengths of the tree by node index.
export function rerootTree(tree, loaded, target, { branch = false, position = 0.5 } = {}) {
  const { n, N, root, parent } = tree;
  if (target === root && !branch) return null;
  if (branch && target === root) throw new Error("The root has no branch above it");
  if (!branch && target < n) throw new Error("A tip cannot become the root");
  const length = new Float64Array(N + 1);
  // A branch without a length in the file is drawn with length 1; re-rooting splits and joins the lengths as drawn.
  for (let v = 0; v < N; v++) length[v] = v === root ? NaN : loaded[v];
  const par = new Int32Array(N + 1);
  par.set(parent);
  const src = new Int32Array(N + 1);
  for (let v = 0; v <= N; v++) src[v] = v;
  const kids = new Map();
  const base = baseChildren(tree);
  const getKids = (v) => kids.get(v) ?? (v === N ? [] : base(v));
  let top = target;
  if (branch) {
    const p = parent[target];
    const total = length[target];
    length[N] = Number.isNaN(total) ? NaN : (1 - position) * total;
    length[target] = Number.isNaN(total) ? NaN : position * total;
    src[N] = target >= n ? src[target] : -1;
    kids.set(p, getKids(p).map((c) => (c === target ? N : c)));
    kids.set(N, [target]);
    par[N] = p;
    par[target] = N;
    top = N;
  }
  const path = [];
  for (let u = top; u >= 0; u = par[u]) path.push(u);
  path.reverse();
  const K = path.length;
  const oldLength = path.map((u) => length[u]);
  const oldSrc = path.map((u) => src[u]);
  for (let i = 0; i < K - 1; i++) {
    par[path[i]] = path[i + 1];
    length[path[i]] = oldLength[i + 1];
    src[path[i]] = oldSrc[i + 1];
  }
  par[top] = -1;
  length[top] = NaN;
  src[top] = -1;
  const changed = new Set(path);
  for (let i = 1; i < K - 1; i++) kids.set(path[i], getKids(path[i]).map((c) => (c === path[i + 1] ? path[i - 1] : c)));
  const oldRoot = path[0];
  kids.set(oldRoot, getKids(oldRoot).filter((c) => c !== path[1]));
  kids.set(top, [...getKids(top), path[K - 2]]);
  const dead = new Set();
  const rest = kids.get(oldRoot);
  if (rest.length <= 1) {
    let list = getKids(path[1]);
    const at = list.indexOf(oldRoot);
    if (rest.length === 1) {
      list = list.slice();
      list[at] = rest[0];
      par[rest[0]] = path[1];
      length[rest[0]] = joinLength(length[rest[0]], length[oldRoot]);
    } else list = list.filter((c) => c !== oldRoot);
    kids.set(path[1], list);
    kids.set(oldRoot, []);
    dead.add(oldRoot);
  }
  const label = (v) => labelOf(tree, v);
  const out = buildEdited(tree, top, getKids, length, src, label, changed, dead);
  if (tree.rot) {
    out.tree.rot = new Int32Array(out.tree.N);
    for (let v = 0; v < N; v++) if (out.keep[v] >= 0) out.tree.rot[out.keep[v]] = tree.rot[v];
  }
  return out;
}

// The subtree below internal node `target` as a tree of its own: topology, inner branch lengths, labels and rotations
// are kept; the branch above the subtree root is not part of it.
export function extractSubtree(tree, loaded, target) {
  const { n, N } = tree;
  if (!(target >= n && target < N)) throw new Error("A subtree needs an internal node");
  const length = new Float64Array(N);
  for (let v = 0; v < N; v++) length[v] = v === target ? NaN : tree.hasLength && !tree.hasLength[v] ? NaN : loaded[v];
  const src = new Int32Array(N);
  for (let v = 0; v < N; v++) src[v] = v;
  const out = buildEdited(tree, target, baseChildren(tree), length, src, (v) => labelOf(tree, v), new Set(), new Set());
  if (tree.rot) {
    out.tree.rot = new Int32Array(out.tree.N);
    for (let v = 0; v < N; v++) if (out.alive[v] >= 0) out.tree.rot[out.alive[v]] = tree.rot[v];
  }
  return out;
}

// ---- Removal of tips and clades (remove_tip(), remove_clade()) ----
// Resolved on the tree as it is: the set of tips to delete is computed first, then every node left with one child is
// merged into the child below it (lengths added, the lower node keeps its own annotation) and the tree is renumbered.

const removalError = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

// Tips under the internal nodes `nodes` (the root and tips are not allowed).
export function tipsOfClades(tree, nodes) {
  const { n, N, root } = tree;
  const drop = new Set();
  if (!nodes?.length) throw removalError("removeNone");
  for (const v of nodes) {
    if (!(v >= 0 && v < N)) throw removalError("removeRange");
    if (v < n) throw removalError("removeTipNode");
    if (v === root) throw removalError("removeRoot");
    for (let u = tree.tipLo[v]; u < tree.tipLo[v] + tree.tipCount[v]; u++) drop.add(u);
  }
  return drop;
}

// What deleting the tips `drop` does: tips left, internal nodes merged away and the nodes whose tip set shrinks.
export function planRemoval(tree, drop) {
  const { n, N, root } = tree;
  if (!drop?.size) throw removalError("removeNone");
  for (const v of drop) if (!(v >= 0 && v < n)) throw removalError("removeRange");
  const base = baseChildren(tree);
  const order = [];
  const stack = [root];
  while (stack.length) {
    const v = stack.pop();
    order.push(v);
    for (const c of base(v)) stack.push(c);
  }
  const alive = new Uint8Array(N);
  const left = new Int32Array(N);
  for (let v = 0; v < n; v++) if (!drop.has(v)) { alive[v] = 1; left[v] = 1; }
  const kids = new Array(N);
  let merged = 0;
  for (let i = order.length - 1; i >= 0; i--) {
    const v = order[i];
    if (v < n) continue;
    const list = base(v).filter((c) => alive[c]);
    kids[v] = list;
    for (const c of list) left[v] += left[c];
    alive[v] = list.length ? 1 : 0;
    if (list.length === 1) merged++;
  }
  const remaining = left[root];
  if (remaining < 2) throw removalError("removeAll", { remaining });
  return { alive, left, kids, order, merged, remaining, removed: drop.size };
}

export function removeTips(tree, loaded, drop) {
  const { n, N, root } = tree;
  const plan = planRemoval(tree, drop);
  const { kids, left } = plan;
  const length = new Float64Array(N);
  for (let v = 0; v < N; v++) length[v] = v === root || (tree.hasLength && !tree.hasLength[v]) ? NaN : loaded[v];
  const down = (v, len) => {
    while (v >= n && kids[v].length === 1) {
      v = kids[v][0];
      len = joinLength(len, length[v]);
    }
    return { v, len };
  };
  const top = down(root, NaN).v;
  const newKids = new Map();
  const newLength = Float64Array.from(length);
  newLength[top] = NaN;
  const stack = [top];
  while (stack.length) {
    const v = stack.pop();
    if (v < n) continue;
    const out = [];
    for (const c of kids[v]) {
      const d = down(c, length[c]);
      newLength[d.v] = d.len;
      out.push(d.v);
      stack.push(d.v);
    }
    newKids.set(v, out);
  }
  const changed = new Set();
  for (const v of plan.order) if (plan.alive[v] && left[v] !== tree.tipCount[v]) changed.add(v);
  const src = new Int32Array(N);
  for (let v = 0; v < N; v++) src[v] = v;
  const out = buildEdited(tree, top, (v) => newKids.get(v) ?? [], newLength, src, (v) => labelOf(tree, v), changed, new Set());
  if (top === root) out.tree.rootEdge = tree.rootEdge;
  if (tree.rot) {
    out.tree.rot = new Int32Array(out.tree.N);
    for (let v = 0; v < N; v++) if (out.keep[v] >= 0) out.tree.rot[out.keep[v]] = tree.rot[v];
  }
  return out;
}

export const removeClades = (tree, loaded, nodes) => removeTips(tree, loaded, tipsOfClades(tree, nodes));
