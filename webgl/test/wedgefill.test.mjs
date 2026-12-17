import test from "node:test";
import assert from "node:assert/strict";
import { parseNewick, randomNewick } from "../src/model.js";
import { tally, shares, inheritedPieces, solidPieces, rawFill, mappedPieces, packPieces, baseParameter, pieceAt, pieceTriangles, fillSpecKey, SEG_WIDTH } from "../src/wedgefill.js";
import { discreteColors, hexRgba } from "../src/colormap.js";

const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];
const GREEN = [0, 255, 0, 255];

// A caterpillar of n tips; node n + 1 is the clade that holds every tip.
function ladder(n) {
  return parseNewick(`${"(".repeat(n - 1)}t0:1${Array.from({ length: n - 1 }, (_, i) => `,t${i + 1}:1)`).join("")};`);
}

function paint(tree, colors) {
  const rgba = new Uint8Array(tree.N * 4);
  for (let v = 0; v < tree.N; v++) rgba.set(colors[v] ?? [0, 0, 0, 255], v * 4);
  return rgba;
}

const area = (t) => Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) / 2;
const cumOf = (p) => p.cum.map((x) => Number(x.toFixed(10)));

test("tally orders by count, then by first appearance", () => {
  assert.deepEqual(tally(["a", "b", "b", "c", "c", "a"], 0, 6).map((g) => g.code), ["a", "b", "c"]);
  assert.deepEqual(tally(["x", "a", "b", "b", "c"], 1, 4).map((g) => [g.code, g.n]), [["b", 2], ["a", 1], ["c", 1]]);
  assert.deepEqual(shares([2, 3, 5]), [0.2, 0.5, 1]);
});

test("tip colour shares: 50:50, 70:30 and three colours", () => {
  for (const [spec, want] of [
    [[5, 5, 0], [0.5, 1]],
    [[7, 3, 0], [0.7, 1]],
    [[2, 3, 5], [0.5, 0.8, 1]],
  ]) {
    const tree = ladder(10);
    const tips = [];
    [RED, BLUE, GREEN].forEach((c, k) => { for (let i = 0; i < spec[k]; i++) tips.push(c); });
    const p = inheritedPieces(tree, tree.root, paint(tree, tips));
    assert.deepEqual(cumOf(p), want);
    assert.equal(p.counts.reduce((a, b) => a + b, 0), 10);
  }
  const tree = ladder(10);
  const p = inheritedPieces(tree, tree.root, paint(tree, [RED, BLUE, BLUE, GREEN, GREEN, GREEN, GREEN, GREEN, RED, RED].map((c) => c)));
  assert.deepEqual(p.colors, [GREEN, RED, BLUE]);
});

test("a single colour is one piece and repeated calls agree", () => {
  const tree = ladder(6);
  const rgba = paint(tree, Array(6).fill(RED));
  const a = inheritedPieces(tree, tree.root, rgba);
  assert.deepEqual(a.colors, [RED]);
  assert.deepEqual(a.cum, [1]);
  assert.deepEqual(inheritedPieces(tree, tree.root, rgba), a);
  assert.deepEqual(solidPieces(BLUE).cum, [1]);
});

test("the pieces of a triangle have the areas of their shares for any triangle", () => {
  const tri = [0.3, -1.2, 5, 2, 4.1, -3.3];
  const counts = [5, 3, 1, 1];
  const cum = shares(counts);
  const parts = pieceTriangles(tri, cum);
  const total = area(tri);
  parts.forEach((t, i) => assert.ok(Math.abs(area(t) / total - counts[i] / 10) < 1e-12));
  parts.forEach((t, i) => {
    const centre = [(t[0] + t[2] + t[4]) / 3, (t[1] + t[3] + t[5]) / 3];
    assert.equal(pieceAt(cum, baseParameter([tri[0], tri[1]], [tri[2], tri[3]], [tri[4], tri[5]], centre)), i);
  });
});

test("many colours keep every colour and their order", () => {
  const n = 3000;
  const tree = ladder(n);
  const colors = Array.from({ length: n }, (_, i) => [i % 256, (i >> 8) & 255, i % 7, 255]);
  const p = inheritedPieces(tree, tree.root, paint(tree, colors));
  assert.equal(p.colors.length, new Set(colors.map((c) => c.join(","))).size);
  assert.equal(p.cum.at(-1), 1);
  for (let i = 1; i < p.counts.length; i++) assert.ok(p.counts[i - 1] >= p.counts[i]);
});

test("pieces are packed into a float texture", () => {
  const a = { colors: [RED, BLUE], counts: [3, 1], cum: [0.75, 1] };
  const b = solidPieces(GREEN);
  const { data, rows, slots } = packPieces([[7, a], [9, b]]);
  assert.deepEqual(slots.get(7), { offset: 0, count: 2 });
  assert.deepEqual(slots.get(9), { offset: 2, count: 1 });
  assert.equal(data.length, rows * SEG_WIDTH * 4);
  assert.deepEqual([...data.subarray(0, 8)], [1, 0, 0, 1, 0.75, 0, 0, 0]);
  assert.deepEqual([...data.subarray(16, 20)], [0, 1, 0, 1]);
});

function columnFor(tree, values) {
  if (typeof values[0] === "number" || values.every((x) => x == null || typeof x === "number")) return { kind: "num", num: Float64Array.from({ length: tree.N }, (_, i) => values[i] ?? NaN) };
  return { kind: "cat", str: Array.from({ length: tree.N }, (_, i) => values[i] ?? null) };
}

test("categorical mapping: composition with missing values, shared scale", () => {
  const tree = ladder(10);
  const col = columnFor(tree, ["a", "a", "a", "b", "b", "c", null, null, null, null]);
  const spec = { field: "g", from: "tips", summary: "composition", naColor: "#112233" };
  const raws = new Map([[tree.root, rawFill(tree, col, spec, tree.root)]]);
  const { pieces, stats } = mappedPieces(col, spec, raws);
  const p = pieces.get(tree.root);
  assert.deepEqual(p.counts, [4, 3, 2, 1]);
  const pal = discreteColors(null, 3);
  assert.deepEqual(p.colors, [hexRgba("#112233"), pal[0], pal[1], pal[2]]);
  assert.deepEqual([...stats.seen].sort(), ["a", "b", "c"]);
});

test("all missing values give the missing-value colour", () => {
  const tree = ladder(5);
  const col = { kind: "cat", str: Array(tree.N).fill(null) };
  const spec = { field: "g", naColor: "#ABCDEF" };
  const { pieces } = mappedPieces(col, spec, new Map([[tree.root, rawFill(tree, col, spec, tree.root)]]));
  assert.deepEqual(pieces.get(tree.root).colors, [hexRgba("#ABCDEF")]);
});

test("continuous mapping summarises the tips and is trained on the clades drawn", () => {
  const tree = parseNewick("((a:1,b:1):1,(c:1,d:1):1);");
  const col = { kind: "num", num: Float64Array.from({ length: tree.N }, (_, v) => [1, 3, 10, 20][v] ?? NaN) };
  const nodes = [...Array(tree.N - tree.n).keys()].map((i) => tree.n + i).filter((v) => tree.tipCount[v] === 2);
  for (const [summary, want] of [["mean", [2, 15]], ["median", [2, 15]], ["min", [1, 10]], ["max", [3, 20]]]) {
    const spec = { field: "x", from: "tips", summary };
    const raws = new Map(nodes.map((v) => [v, rawFill(tree, col, spec, v)]));
    assert.deepEqual(nodes.map((v) => raws.get(v).value), want);
    const { pieces, stats } = mappedPieces(col, spec, raws);
    assert.deepEqual([stats.lo, stats.hi], want);
    assert.deepEqual(pieces.get(nodes[0]).colors.length, 1);
    assert.notDeepEqual(pieces.get(nodes[0]).colors, pieces.get(nodes[1]).colors);
  }
  const own = { field: "x", from: "node" };
  assert.equal(rawFill(tree, col, own, tree.root).value, col.num[tree.root]);
  assert.notEqual(fillSpecKey(own), fillSpecKey({ ...own, from: "tips" }));
});

test("categorical data of the node itself gives one colour", () => {
  const tree = ladder(4);
  const col = columnFor(tree, ["x", "y"]);
  col.str = Array.from({ length: tree.N }, (_, v) => (v === tree.root ? "z" : "x"));
  const spec = { field: "g", from: "node" };
  const { pieces } = mappedPieces(col, spec, new Map([[tree.root, rawFill(tree, col, spec, tree.root)]]));
  assert.equal(pieces.get(tree.root).colors.length, 1);
});

test("a clade of a random tree: tip counts add up to the clade size", () => {
  const tree = parseNewick(randomNewick(2000, 7));
  const rgba = paint(tree, Array.from({ length: tree.N }, (_, v) => [(v * 37) % 5 * 50, 0, 0, 255]));
  for (let v = tree.n; v < tree.N; v += 97) {
    const p = inheritedPieces(tree, v, rgba);
    assert.equal(p.counts.reduce((a, b) => a + b, 0), tree.tipCount[v]);
  }
});
