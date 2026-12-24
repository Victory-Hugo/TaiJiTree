import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNewick, rotated, reorderTree, rerootTree, extractSubtree, labelOf, idOf } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { buildGeometry, BRANCH_BIT, ID_MASK, curvedBranch, elbowGaps } from "../src/geometry.js";
import { paintClades, withCladeColor, withTipBranchColors, withTipColor, tipColorMap, cladeOrder } from "../src/localstyle.js";
import { generateR } from "../src/rcode.js";
import { generate } from "../tools/trees.mjs";

const tipSet = (t, v) => Array.from({ length: v < t.n ? 1 : t.tipCount[v] }, (_, i) => labelOf(t, v < t.n ? v : t.tipLo[v] + i)).sort().join(",");
const order = (t) => Array.from({ length: t.n }, (_, v) => labelOf(t, v));
const distances = (t, len = t.branch) => {
  const depth = new Float64Array(t.N);
  const stack = [t.root];
  while (stack.length) {
    const v = stack.pop();
    for (let c = t.firstChild[v]; c >= 0; c = t.nextSibling[c]) {
      depth[c] = depth[v] + len[c];
      stack.push(c);
    }
  }
  const out = {};
  for (let i = 0; i < t.n; i++) {
    const anc = new Set();
    for (let u = i; u >= 0; u = t.parent[u]) anc.add(u);
    for (let j = i + 1; j < t.n; j++) {
      let u = j;
      while (!anc.has(u)) u = t.parent[u];
      out[[labelOf(t, i), labelOf(t, j)].sort().join("|")] = Math.round((depth[i] + depth[j] - 2 * depth[u]) * 1e4) / 1e4;
    }
  }
  return out;
};

test("rotated(): the first child moves to the end, repeated and in both directions", () => {
  assert.deepEqual(rotated([1, 2, 3], 1), [2, 3, 1]);
  assert.deepEqual(rotated([1, 2, 3], 2), [3, 1, 2]);
  assert.deepEqual(rotated([1, 2, 3], 3), [1, 2, 3]);
  assert.deepEqual(rotated([1, 2, 3], -1), [3, 1, 2]);
  assert.deepEqual(rotated([1, 2], 1), [2, 1]);
  assert.deepEqual(rotated([1], 4), [1]);
  assert.deepEqual(rotated([1, 2, 3], 0), [1, 2, 3]);
});

test("rotations apply after ladderize and the loaded order breaks ties", () => {
  const t = parseNewick("((a,b),(c,d,e),f);");
  assert.deepEqual(order(reorderTree(t, "original").tree), ["a", "b", "c", "d", "e", "f"]);
  assert.deepEqual(order(reorderTree(t, "left").tree), ["f", "a", "b", "c", "d", "e"]);
  const withRot = { ...t, rot: new Int32Array(t.N) };
  const cde = [...Array(t.N).keys()].find((v) => v >= t.n && tipSet(t, v) === "c,d,e");
  withRot.rot[cde] = 1;
  assert.deepEqual(order(reorderTree(withRot, "original").tree), ["a", "b", "d", "e", "c", "f"]);
  assert.deepEqual(order(reorderTree(withRot, "left").tree), ["f", "a", "b", "d", "e", "c"]);
  // ladderize of an already ladderized and rotated tree gives the same result (ties follow the loaded order)
  const once = reorderTree(withRot, "left").tree;
  assert.deepEqual(order(reorderTree(once, "left").tree), order(once));
  assert.deepEqual(order(reorderTree(once, "original").tree), ["a", "b", "d", "e", "c", "f"]);
});

test("re-rooting keeps tips and tip-to-tip distances for every node and branch", () => {
  const t = parseNewick(generate("random", 40, 9));
  const want = distances(t);
  let n = 0;
  for (let v = 0; v < t.N; v++) {
    if (v === t.root) continue;
    for (const opts of v >= t.n ? [{ branch: false }, { branch: true, position: 0.3 }] : [{ branch: true, position: 0.7 }]) {
      const r = rerootTree(t, t.branch, v, opts);
      assert.equal(r.tree.n, t.n);
      assert.deepEqual(distances(r.tree, r.loaded), want, `node ${v} ${JSON.stringify(opts)}`);
      n++;
    }
  }
  assert.ok(n > 60);
});

test("re-rooting: numbering, dissolved root, kept polytomy root and errors", () => {
  const t = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const ab = [...Array(t.N).keys()].find((v) => v >= t.n && tipSet(t, v) === "a,b");
  const r = rerootTree(t, t.branch, ab);
  assert.equal(r.tree.N, t.N - 1, "the binary root is dissolved");
  assert.deepEqual(order(r.tree), ["a", "b", "c", "d"]);
  assert.equal(idOf(r.tree, r.tree.root), idOf(t, ab), "the new root keeps its number");
  const onBranch = rerootTree(t, t.branch, 0, { branch: true, position: 0.5 });
  assert.equal(idOf(onBranch.tree, onBranch.tree.root), t.N + 1, "a node added on a branch gets the next number");
  assert.equal(onBranch.tree.idMax, t.N + 1);
  const poly = parseNewick("(a:1,b:1,(c:1,d:1):1,(e:1,f:1):1);");
  const cd = [...Array(poly.N).keys()].find((v) => v >= poly.n && tipSet(poly, v) === "c,d");
  assert.equal(rerootTree(poly, poly.branch, cd).tree.N, poly.N, "a polytomy root stays");
  assert.equal(rerootTree(t, t.branch, t.root), null);
  assert.throws(() => rerootTree(t, t.branch, 0), /tip/);
  assert.throws(() => rerootTree(t, t.branch, t.root, { branch: true }), /no branch/);
  // maps: unchanged clades keep their nodes
  const big = parseNewick(generate("random", 30, 4));
  const v = [...Array(big.N).keys()].find((u) => u >= big.n && u !== big.root && big.tipCount[u] > 4 && big.tipCount[u] < 15);
  const rr = rerootTree(big, big.branch, v);
  for (let u = 0; u < big.N; u++) {
    if (rr.keep[u] < 0) continue;
    assert.equal(tipSet(rr.tree, rr.keep[u]), tipSet(big, u), "an unchanged node keeps its tips");
  }
  assert.equal(rr.keep[v], -1, "the new root is not an unchanged clade");
});

test("internal labels follow their branches when the root moves", () => {
  const t = parseNewick("((a:1,b:2)X:3,(c:1,(d:1,e:2)Y:1)Z:2)R;");
  const Y = [...Array(t.N).keys()].find((v) => labelOf(t, v) === "Y");
  const r = rerootTree(t, t.branch, Y).tree;
  const labelOfSet = {};
  for (let v = r.n; v < r.N; v++) labelOfSet[tipSet(r, v)] = labelOf(r, v);
  assert.equal(labelOfSet["a,b,c,d,e"], "");
  assert.equal(labelOfSet["a,b,c"], "Y", "the branch above Y is now above the clade without d and e... as seen from the new root");
  assert.equal(labelOfSet["a,b"], "X");
});

test("extractSubtree keeps the clade with its lengths and drops the branch above it", () => {
  const t = parseNewick("((a:1,b:2)X:3,(c:1,(d:1,e:2)Y:1)Z:2)R;");
  const Z = [...Array(t.N).keys()].find((v) => labelOf(t, v) === "Z");
  const r = extractSubtree(t, t.branch, Z);
  assert.deepEqual(order(r.tree), ["c", "d", "e"]);
  assert.equal(labelOf(r.tree, r.tree.root), "Z");
  assert.equal(r.tree.n, 3);
  assert.deepEqual(distances(r.tree, r.loaded), { "c|d": 3, "c|e": 4, "d|e": 3 });
  assert.equal(r.tree.rootEdge, null);
  assert.throws(() => extractSubtree(t, t.branch, 0), /internal/);
});

test("clade colour rules: replace, clear, and inner clades painted over outer ones", () => {
  const t = parseNewick("((a:1,b:1)X:1,(c:1,(d:1,e:1)Y:1)Z:1)R;");
  const node = (l) => [...Array(t.N).keys()].find((v) => labelOf(t, v) === l);
  let rules = withCladeColor([], node("Z"), "#00ff00");
  rules = withCladeColor(rules, node("Y"), "#ff0000");
  rules = withCladeColor(rules, node("Z"), "#0000ff");
  assert.deepEqual(rules.map((r) => r.color).sort(), ["#0000FF", "#FF0000"]);
  assert.equal(withCladeColor(rules, node("Y"), null).length, 1);
  assert.deepEqual(cladeOrder(t, rules).map((r) => labelOf(t, r.node)), ["Z", "Y"]);
  const app = { tree: t, cladeColors: rules, theme: { fgcolor: "#000000" } };
  const painted = paintClades(app, null);
  const hex = (v) => "#" + [...painted.rgba.slice(v * 4, v * 4 + 3)].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  assert.equal(hex(node("Y")), "#FF0000");
  assert.equal(hex(node("d")), "#FF0000");
  assert.equal(hex(node("c")), "#0000FF");
  assert.equal(hex(node("Z")), "#0000FF");
  assert.equal(hex(node("a")), "#000000");
  assert.equal(hex(node("R")), "#000000");
  // a mapped base keeps its colours outside the clades, and painted nodes are drawn flat
  const base = { rgba: new Uint8Array(t.N * 4).fill(7), gradient: { values: new Float32Array(t.N * 2).fill(0.5), na: [1, 1, 1, 255] } };
  const over = paintClades(app, base);
  assert.equal(over.rgba[node("a") * 4], 7);
  assert.equal(over.gradient.values[node("a") * 2], 0.5);
  assert.equal(over.gradient.values[node("d") * 2], -2);
  assert.equal(base.gradient.values[node("d") * 2], 0.5, "the base colours are not changed");
  assert.equal(paintClades({ ...app, cladeColors: [] }, base), base);
});

test("tip branch colours: one rule per tip, painted over the clade around it, alpha kept", () => {
  const t = parseNewick("((a:1,b:1)X:1,(c:1,(d:1,e:1)Y:1)Z:1)R;");
  const node = (l) => [...Array(t.N).keys()].find((v) => labelOf(t, v) === l);
  let rules = withCladeColor([], node("Z"), "#0000ff");
  rules = withTipBranchColors(rules, [node("c"), node("d")], ["#e64b35", "#4DBBD580"]);
  rules = withTipBranchColors(rules, [node("c")], ["#00A087"]);
  assert.equal(rules.length, 3);
  const painted = paintClades({ tree: t, cladeColors: rules, theme: { fgcolor: "#000000" } }, null);
  const at = (v) => [...painted.rgba.slice(v * 4, v * 4 + 4)];
  assert.deepEqual(at(node("c")), [0, 160, 135, 255]);
  assert.deepEqual(at(node("d")), [77, 187, 213, 128]);
  assert.deepEqual(at(node("e")), [0, 0, 255, 255]);
  assert.deepEqual(at(node("Y")), [0, 0, 255, 255], "a tip rule does not reach the node above it");
});

test("tip label colour rules apply in order and clearing keeps only what is needed", () => {
  const t = parseNewick("((a:1,b:1)X:1,(c:1,(d:1,e:1)Y:1)Z:1)R;");
  const node = (l) => [...Array(t.N).keys()].find((v) => labelOf(t, v) === l);
  let rules = withTipColor(t, [], { node: node("Z") }, "#0000ff");
  rules = withTipColor(t, rules, { labels: ["d"] }, "#00ff00");
  rules = withTipColor(t, rules, { labels: ["c"] }, "#ff0000");
  const m = tipColorMap(t, rules);
  assert.deepEqual(order(t).map((l, v) => `${l}${m[v] ?? "-"}`), ["a-", "b-", "c#FF0000", "d#00FF00", "e#0000FF"]);
  // clearing a tip inside a coloured clade needs a rule; clearing an uncoloured one does not
  const cleared = withTipColor(t, rules, { labels: ["e"] }, null);
  assert.equal(tipColorMap(t, cleared)[4], null);
  assert.equal(withTipColor(t, rules, { labels: ["a"] }, null).length, rules.length);
  // clearing a clade clears all its tips, also those with a colour of their own (as in R)
  const noClade = withTipColor(t, rules, { node: node("Z") }, null);
  assert.deepEqual(tipColorMap(t, noClade).map((c) => c ?? "-"), ["-", "-", "-", "-", "-"]);
  // a later rule for a clade covers the earlier tip rules inside it
  const later = withTipColor(t, rules, { node: node("Z") }, "#123456");
  assert.deepEqual(tipColorMap(t, later).slice(2), ["#123456", "#123456", "#123456"]);
});

test("curved branch geometry: curvature 0 is unchanged, arcs end on the branch and siblings do not cross", () => {
  const t = parseNewick("(a:1,b:1,c:1,(d:1,e:1,f:1,g:1)X:1,h:1,i:1);");
  const lay = layoutY(t, new Uint8Array(t.N));
  const flat = buildGeometry(t, lay, false, 0);
  const same = buildGeometry(t, lay, false);
  assert.deepEqual(Array.from(flat.seg), Array.from(same.seg));
  for (const k of [0.3, 1]) {
    const g = buildGeometry(t, lay, false, k);
    assert.ok(g.count > flat.count);
    const gap = elbowGaps(t, lay);
    // every branch ends at its node and every curved arc starts on the connecting line of its parent
    const byNode = new Map();
    for (let i = 0; i < g.count; i++) {
      const id = g.ids[i * 2];
      if (!(id & BRANCH_BIT)) continue;
      const v = id & ID_MASK;
      if (!byNode.has(v)) byNode.set(v, []);
      byNode.get(v).push(Array.from(g.seg.subarray(i * 4, i * 4 + 4)));
    }
    for (const [v, segs] of byNode) {
      const end = segs.find((s) => Math.abs(s[2] - t.x[v]) < 1e-5 && Math.abs(s[3] - lay.y[v]) < 1e-5);
      assert.ok(end, `branch ${v} ends at its node`);
      const p = t.parent[v];
      const start = segs.find((s) => Math.abs(s[0] - t.x[p]) < 1e-5);
      assert.ok(start, `branch ${v} starts on its parent's connecting line`);
    }
    // arcs of children on one side use disjoint stretches of the connecting line
    const X = [...Array(t.N).keys()].find((v) => labelOf(t, v) === "X");
    for (const p of [t.root, X]) {
      const kids = [];
      for (let c = t.firstChild[p]; c >= 0; c = t.nextSibling[c]) kids.push(c);
      for (const side of [-1, 1]) {
        const on = kids.filter((c) => Math.sign(lay.y[c] - lay.y[p]) === side).sort((a, b) => Math.abs(lay.y[a] - lay.y[p]) - Math.abs(lay.y[b] - lay.y[p]));
        let reach = 0;
        for (const c of on) {
          const arc = curvedBranch(t, lay, c, k, gap[c]);
          const d = Math.abs(lay.y[c] - lay.y[p]);
          if (arc) assert.ok(Math.abs(arc[1] - lay.y[p]) >= reach - 1e-6, "arc starts beyond the previous child");
          reach = d;
        }
      }
    }
  }
});

test("generateR writes re-rootings, rotations and local styles in a reproducible order", () => {
  const base = {
    version: 4,
    source: { kind: "newick", name: null, newick: "((a:1,b:1):1,(c:1,d:1):1);", ladderize: false, right: false, reroots: [{ ref: ["c", "d"], branch: false, position: 0.5 }, { ref: ["a", "a"], branch: true, position: 0.25 }] },
    layout: "rectangular",
    openAngle: 15,
    lineWidth: "auto",
    branchLine: { linetype: "solid", lineend: "round" },
    branchLength: { mode: "tree", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 },
    collapse: { nodes: [["a", "b"]], shape: "max", style: { fill: "#D9D9D9", border: "#7F7F7F", alpha: 0.8 }, height: { rel: 1 } },
    layers: [{ id: "tree", type: "tree" }],
    rotations: [{ ref: ["a", "d"], times: 2 }],
    cladeColors: [{ ref: ["a", "b"], color: "#FF0000" }, { ref: ["c", "d"], color: "#FF0000" }],
    tipLabelColors: [{ ref: ["a", "b"], color: "#00FF00" }, { labels: ["c", "d"], color: null }],
    wedgeColors: [{ ref: ["a", "b"], fill: "#123456" }],
    curvature: 0.5,
  };
  const { code } = generateR(base);
  const at = (re) => code.search(re);
  assert.ok(at(/tj <- taijitree\(tree\) \|>/) >= 0);
  assert.ok(at(/adjust_reroot\(tips = c\("c", "d"\)\)/) < at(/adjust_reroot\(tips = "a", branch = TRUE, position = 0\.25\)/));
  assert.ok(at(/adjust_reroot\(tips = "a", branch/) < at(/adjust_rotate\(tips = c\("a", "d"\), times = 2\)/));
  assert.ok(at(/adjust_rotate/) < at(/tree <- tj\$tree/));
  assert.ok(at(/tree <- tj\$tree/) < at(/collapse_tips <- list/), "collapse nodes are resolved on the edited tree");
  assert.ok(at(/tj \|>\n\s+add_rectangular_tree/) > at(/collapse_nodes <- vapply/));
  assert.match(code, /adjust_branch_curvature\(0\.5\)/);
  assert.match(code, /adjust_clade_color\(tips = list\(c\("a", "b"\), c\("c", "d"\)\), color = "#FF0000"\)/);
  assert.match(code, /adjust_tip_label_color\(tips = c\("a", "b"\), color = "#00FF00"\)/);
  assert.match(code, /adjust_tip_label_color\(label = c\("c", "d"\), color = NULL\)/);
  assert.match(code, /collapse_fill_color = "#123456"/);
  // no edits: the plain pipeline of before
  const plain = generateR({ ...base, source: { ...base.source, reroots: [] }, rotations: undefined, cladeColors: undefined, tipLabelColors: undefined, wedgeColors: undefined, curvature: 0 }).code;
  assert.match(plain, /^taijitree\(tree\) \|>$/m);
  assert.doesNotMatch(plain, /tj <-|adjust_/);
  // other layouts have no curvature
  const circular = generateR({ ...base, layout: "circular" });
  assert.doesNotMatch(circular.code, /adjust_branch_curvature/);
  assert.ok(circular.notes.includes("curvature"));
  // a widget session refers to nodes by number and does not rename the tree
  const widget = generateR({ ...base, source: { kind: "widget", expr: "x$tree", ladderize: false, right: false, reroots: [{ ref: 13, branch: false, position: 0.5 }] }, collapse: { nodes: [], shape: "max", style: base.collapse.style, height: { rel: 1 } }, rotations: [{ ref: 14, times: 1 }], cladeColors: [{ ref: 12, color: "#FF0000" }], tipLabelColors: [], wedgeColors: [] }).code;
  assert.match(widget, /adjust_reroot\(node = 13\)/);
  assert.match(widget, /adjust_rotate\(node = 14\)/);
  assert.match(widget, /adjust_clade_color\(node = 12, color = "#FF0000"\)/);
  assert.doesNotMatch(widget, /tree <- tj\$tree/);
});

test("generateR defines a subtree view from the view it was taken from", () => {
  const parent = {
    source: { kind: "newick", name: null, newick: "((a:1,b:1):1,(c:1,d:1):1);", ladderize: false, right: false, reroots: [] },
    branchLength: { mode: "none", value: null },
    data: null,
    rotations: [{ ref: ["a", "d"], times: 1 }],
  };
  const cfg = {
    version: 4,
    source: { kind: "subtree", name: null, ladderize: true, right: false, ref: ["c", "d"], parent },
    layout: "rectangular",
    openAngle: 15,
    lineWidth: "auto",
    branchLine: { linetype: "solid", lineend: "round" },
    branchLength: { mode: "none", value: null },
    theme: { preset: "void", bgcolor: "#FFFFFF", fgcolor: "#000000", fontsize: 7 },
    collapse: { nodes: [], shape: "max", style: { fill: "#D9D9D9", border: "#7F7F7F", alpha: 0.8 }, height: { rel: 1 } },
    layers: [{ id: "tree", type: "tree" }],
  };
  const { code } = generateR(cfg);
  assert.match(code, /parent <- taijitree\(tree, branch\.length = "none"\) \|>\n\s+adjust_rotate\(tips = c\("a", "d"\)\)/);
  assert.match(code, /sub <- adjust_prune\(parent, tips = c\("c", "d"\)\)/);
  assert.match(code, /tree <- sub\$tree/);
  assert.match(code, /^sub \|>$/m);
  // a subtree of a subtree
  const nested = generateR({ ...cfg, source: { kind: "subtree", name: null, ladderize: false, right: false, ref: ["c", "c"], parent: { source: cfg.source, branchLength: cfg.branchLength, data: null, rotations: [] } } }).code;
  assert.match(nested, /sub2 <- adjust_prune\(parent2, tips = c\("c", "d"\)\)/);
  assert.match(nested, /parent <- sub2/);
  assert.match(nested, /sub <- adjust_prune\(parent, tips = "c"\)/);
});

test("re-rooting on a branch splits its length exactly, also for branches without a length", () => {
  const t = parseNewick("((a:1.5,b:2):3,(c:1,d:1):2);");
  const a = [...Array(t.N).keys()].find((v) => labelOf(t, v) === "a");
  for (const position of [0.1, 0.5, 0.9]) {
    const r = rerootTree(t, t.branch, a, { branch: true, position });
    const at = [...Array(r.tree.N).keys()].find((v) => labelOf(r.tree, v) === "a");
    const root = r.tree.root;
    assert.equal(r.tree.parent[at], root, "the tip hangs from the new root");
    const other = [...Array(r.tree.N).keys()].find((v) => r.tree.parent[v] === root && v !== at);
    assert.ok(Math.abs(r.loaded[at] - position * 1.5) < 1e-5);
    assert.ok(Math.abs(r.loaded[at] + (1 - position) * 1.5 - 1.5) < 1e-5);
    assert.deepEqual(distances(r.tree, r.loaded), distances(t));
  }
  // no lengths in the file: every branch is drawn with length 1 and keeps that length
  const bare = parseNewick("((a,b),(c,(d,e)));");
  const want = distances(bare);
  for (let v = 0; v < bare.N; v++) {
    if (v === bare.root) continue;
    for (const opts of [{ branch: true, position: 0.5 }, ...(v >= bare.n ? [{ branch: false }] : [])]) {
      const r = rerootTree(bare, bare.branch, v, opts);
      assert.deepEqual(distances(r.tree, r.loaded), want, `node ${v}`);
    }
  }
});
