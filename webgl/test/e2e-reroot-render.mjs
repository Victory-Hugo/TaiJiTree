// Re-rooting must draw exactly what a fresh load of the re-rooted tree draws: same topology, lengths, coordinates and
// pixels, in every layout, for both ways of re-rooting, after repeated re-rooting, undo, reset, collapse, expand,
// zoom and layout changes, and for small and large trees. Also checks the tree arrays and the geometry for gaps.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";

const started = performance.now();
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const settle = () => page.waitForFunction(() => !window.taijitree.ticking, null, { timeout: 120000 });

await page.evaluate(() => {
  const a = window.taijitree;
  const lab = (t, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  window.rr = {
    // Newick of the tree as drawn (display order, loaded lengths); iterative so that large trees work.
    newick() {
      const t = a.tree;
      const out = [];
      const stack = [{ v: t.root, state: 0 }];
      while (stack.length) {
        const e = stack[stack.length - 1];
        const u = e.v;
        if (u < t.n) {
          out.push(`${lab(t, u)}:${a.branchLoaded[u]}`);
          stack.pop();
          continue;
        }
        if (e.state === 0) {
          e.kids = [];
          for (let c = t.firstChild[u]; c >= 0; c = t.nextSibling[c]) e.kids.push(c);
          e.i = 0;
          out.push("(");
          e.state = 1;
        }
        if (e.i < e.kids.length) {
          if (e.i > 0) out.push(",");
          stack.push({ v: e.kids[e.i++], state: 0 });
          continue;
        }
        out.push(`)${u === t.root ? "" : ":" + a.branchLoaded[u]}`);
        stack.pop();
      }
      return out.join("") + ";";
    },
    // Distance of every tip to the root-independent reference: sum of tip-to-tip distances for a sample of pairs.
    pairs(sample) {
      const t = a.tree;
      const depth = (v) => {
        let d = 0;
        for (let u = v; u !== t.root; u = t.parent[u]) d += a.branchLoaded[u];
        return d;
      };
      const out = {};
      const byLabel = new Map();
      for (let v = 0; v < t.n; v++) byLabel.set(lab(t, v), v);
      const names = [...byLabel.keys()].sort();
      let s = 12345;
      const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      for (let k = 0; k < sample; k++) {
        const i = byLabel.get(names[Math.floor(rnd() * names.length)]);
        const j = byLabel.get(names[Math.floor(rnd() * names.length)]);
        if (i === j) continue;
        const anc = new Set();
        for (let u = i; u >= 0; u = t.parent[u]) anc.add(u);
        let m = j;
        while (!anc.has(m)) m = t.parent[m];
        out[[lab(t, i), lab(t, j)].sort().join("|")] = Math.round((depth(i) + depth(j) - 2 * depth(m)) * 1e3) / 1e3;
      }
      return out;
    },
    labels: () => Array.from({ length: a.tree.n }, (_, v) => lab(a.tree, v)).sort(),
    // Structure of the tree arrays and, for the straight layouts, a segment for every branch.
    rememberTips() {
      const t = a.tree;
      this.tipIds = new Map(Array.from({ length: t.n }, (_, i) => [lab(t, i), t.nodeId?.[i] ?? i + 1]));
    },
    check() {
      const t = a.tree;
      const bad = [];
      for (let v = 0; v < t.n; v++) {
        if (this.tipIds.get(lab(t, v)) !== (t.nodeId?.[v] ?? v + 1)) bad.push(`tip ID ${v}`);
      }
      if (t.root !== t.n) bad.push("root index");
      for (let v = 0; v < t.N; v++) {
        if (v === t.root) continue;
        const p = t.parent[v];
        if (p < t.n || p >= t.N) bad.push(`parent ${v}`);
        else if (v >= t.n && p >= v) bad.push(`order ${v}`);
        else if (Math.abs(t.x[v] - (t.x[p] + t.branch[v])) > 1e-3 * Math.max(1, t.x[v])) bad.push(`x ${v}`);
      }
      let tips = 0;
      for (let v = t.n; v < t.N; v++) {
        let kids = 0;
        let count = 0;
        for (let c = t.firstChild[v]; c >= 0; c = t.nextSibling[c]) {
          kids++;
          count += t.tipCount[c];
        }
        if (!kids || count !== t.tipCount[v]) bad.push(`clade ${v}`);
        tips += kids;
      }
      if (a.layout === "rectangular" && a.curvature === 0) {
        const g = a.geom;
        const have = new Set();
        for (let i = 0; i < g.count; i++) have.add(Array.from(g.seg.subarray(i * 4, i * 4 + 4), (x) => x.toFixed(3)).join(","));
        for (let v = 0; v < t.N; v++) {
          if (v === t.root || a.lay.hidden[v]) continue;
          const key = [t.x[t.parent[v]], a.lay.y[v], t.x[v], a.lay.y[v]].map((x) => x.toFixed(3)).join(",");
          if (!have.has(key)) bad.push(`gap ${v}`);
        }
      }
      return bad.slice(0, 5);
    },
    canvasPixels() {
      a.select(-1);
      a.fit();
      a.view.sx *= window.__zoom;
      a.view.sy *= window.__zoom;
      if (window.__zoom > 1) {
        a.view.cy = a.lay.rows * 0.3;
        a.view.cx *= 0.4;
      }
      a.renderNow(true);
      const o = document.createElement("canvas");
      o.width = a.canvas.width;
      o.height = a.canvas.height;
      const g = o.getContext("2d");
      g.drawImage(a.canvas, 0, 0);
      g.drawImage(a.overlay, 0, 0, o.width, o.height);
      return g.getImageData(0, 0, o.width, o.height);
    },
    // Compare both full buffers here to avoid serializing millions of channel values per frame.
    comparePixels() {
      const A = this.reference;
      const B = this.canvasPixels();
      this.reference = null;
      if (A.width !== B.width || A.height !== B.height) throw Error("Canvas dimensions changed");
      const a = A.data, b = B.data;
      let n = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) n++;
      }
      return n;
    },
    collapsedTips: () => {
      const t = a.tree;
      return [...Array(t.N).keys()].filter((v) => v >= t.n && a.collapsed[v]).map((v) => [lab(t, t.tipLo[v]), lab(t, t.tipLo[v] + t.tipCount[v] - 1)]);
    },
    collapseByTips(list) {
      const t = a.tree;
      for (const [x, y] of list) {
        const lo = [...Array(t.n).keys()].find((i) => lab(t, i) === x);
        const hi = [...Array(t.n).keys()].find((i) => lab(t, i) === y);
        let v = t.parent[lo];
        while (t.tipLo[v] + t.tipCount[v] - 1 < hi) v = t.parent[v];
        a.toggleCollapse(v);
      }
    },
  };
});

const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

let rendered = 0;
async function scenario(n, seed, layout, steps, zoom, { collapse = false } = {}) {
  const ms = { setup: 0, edit: 0, checks: 0, snapshot: 0, reload: 0, compare: 0, replay: 0 };
  let stamp = performance.now();
  const mark = key => {
    const now = performance.now();
    ms[key] += Math.round(now - stamp);
    stamp = now;
  };
  const tag = `${n} tips seed ${seed} ${layout} zoom ${zoom}`;
  await page.evaluate(([nw]) => window.taijitree.load(nw), [generate("random", n, seed)]);
  await settle();
  await page.evaluate(([l, z]) => {
    window.taijitree.setLayout(l);
    window.__zoom = z;
  }, [layout, zoom]);
  await settle();
  await page.evaluate(() => window.rr.rememberTips());
  const before = await page.evaluate(() => ({ labels: window.rr.labels(), pairs: window.rr.pairs(400) }));
  if (collapse) {
    await page.evaluate(() => {
      const a = window.taijitree;
      const t = a.tree;
      let k = 0;
      for (let v = t.n + 1; v < t.N && k < 4; v++) if (!a.lay.hidden[v] && t.tipCount[v] >= 3 && t.tipCount[v] <= Math.max(4, t.n / 20) && v % 3 === 0) {
        a.toggleCollapse(v);
        k++;
      }
    });
    await settle();
  }
  mark("setup");
  for (const [i, step] of steps.entries()) {
    const ok = await page.evaluate(([step]) => {
      const a = window.taijitree;
      const t = a.tree;
      if (step.op === "reroot") {
        let v = t.n + 1 + Math.floor(step.at * (t.N - t.n - 1));
        if (step.tip) v = Math.floor(step.at * t.n);
        if (v === t.root) v++;
        return a.rerootAt(v, { branch: step.branch || step.tip, position: step.position ?? 0.5 });
      }
      if (step.op === "undo") return a.undo();
      if (step.op === "redo") return a.redo();
      if (step.op === "reset") return a.resetRoot();
      if (step.op === "expand") return a.expandAll() ?? true;
      return false;
    }, [step]);
    await settle();
    mark("edit");
    const ctx = `${tag} step ${i} ${JSON.stringify(step)}`;
    if (step.op === "reroot") assert.equal(ok, true, `${ctx}: re-rooted`);
    const state = await page.evaluate(() => ({ labels: window.rr.labels(), pairs: window.rr.pairs(400), bad: window.rr.check() }));
    assert.deepEqual(state.bad, [], `${ctx}: tree arrays and geometry`);
    assert.deepEqual(state.labels, before.labels, `${ctx}: no tip lost or renamed`);
    assert.deepEqual(Object.keys(state.pairs).sort(), Object.keys(before.pairs).sort(), `${ctx}: same tip pairs`);
    for (const [k, d] of Object.entries(before.pairs)) assert.ok(Math.abs(state.pairs[k] - d) < 2e-3 * Math.max(1, d), `${ctx}: distance ${k} ${state.pairs[k]} vs ${d}`);
    mark("checks");
    // pixels against a fresh load of the same tree
    const { nw, collapsedList } = await page.evaluate(() => ({ nw: window.rr.newick(), collapsedList: window.rr.collapsedTips() }));
    await page.evaluate(() => { window.rr.reference = window.rr.canvasPixels(); });
    mark("snapshot");
    await page.evaluate(([nw]) => window.taijitree.load(nw), [nw]);
    await settle();
    await page.evaluate(([l, c]) => {
      window.taijitree.setLayout(l);
      window.rr.collapseByTips(c);
    }, [layout, collapsedList]);
    await settle();
    await frame();
    mark("reload");
    const differing = await page.evaluate(() => window.rr.comparePixels());
    mark("compare");
    assert.equal(differing, 0, `${ctx}: drawn like a fresh load`);
    rendered++;
    // go back to the edited state for the next step by replaying the steps so far
    if (i < steps.length - 1) {
      await page.evaluate(([nw]) => window.taijitree.load(nw), [generate("random", n, seed)]);
      await settle();
      await page.evaluate(([l, c]) => {
        window.taijitree.setLayout(l);
      }, [layout]);
      await settle();
      if (collapse) {
        await page.evaluate(() => {
          const a = window.taijitree;
          const t = a.tree;
          let k = 0;
          for (let v = t.n + 1; v < t.N && k < 4; v++) if (!a.lay.hidden[v] && t.tipCount[v] >= 3 && t.tipCount[v] <= Math.max(4, t.n / 20) && v % 3 === 0) {
            a.toggleCollapse(v);
            k++;
          }
        });
        await settle();
      }
      for (const prev of steps.slice(0, i + 1)) {
        await page.evaluate(([step]) => {
          const a = window.taijitree;
          const t = a.tree;
          if (step.op === "reroot") {
            let v = t.n + 1 + Math.floor(step.at * (t.N - t.n - 1));
            if (step.tip) v = Math.floor(step.at * t.n);
            if (v === t.root) v++;
            a.rerootAt(v, { branch: step.branch || step.tip, position: step.position ?? 0.5 });
          } else if (step.op === "undo") a.undo();
          else if (step.op === "redo") a.redo();
          else if (step.op === "reset") a.resetRoot();
          else if (step.op === "expand") a.expandAll();
        }, [prev]);
        await settle();
      }
    }
    mark("replay");
  }
  console.log(JSON.stringify({ tag, collapse, frames: steps.length, ms }));
}

const SEQUENCE = [
  { op: "reroot", at: 0.1 },
  { op: "reroot", at: 0.8, branch: true, position: 0.3 },
  { op: "reroot", at: 0.5, tip: true, position: 0.7 },
  { op: "undo" },
  { op: "redo" },
  { op: "reroot", at: 0.02 },
  { op: "expand" },
  { op: "reset" },
  { op: "undo" },
];
for (const layout of ["rectangular", "circular", "ape", "fan", "dendrogram"]) {
  await scenario(60, 3, layout, SEQUENCE, layout === "rectangular" ? 1 : 1);
}
await scenario(60, 5, "rectangular", SEQUENCE.slice(0, 5), 6, { collapse: true });
await scenario(60, 6, "circular", SEQUENCE.slice(0, 3), 5, { collapse: true });
await scenario(2000, 4, "rectangular", SEQUENCE.slice(0, 4), 1);
await scenario(2000, 4, "rectangular", SEQUENCE.slice(0, 3), 20);
await scenario(2000, 4, "circular", SEQUENCE.slice(0, 3), 1, { collapse: true });
await scenario(2000, 4, "ape", SEQUENCE.slice(0, 2), 1);
await scenario(100000, 2, "rectangular", SEQUENCE.slice(0, 2), 1);
await scenario(100000, 2, "rectangular", SEQUENCE.slice(1, 2), 200);
await scenario(100000, 2, "circular", SEQUENCE.slice(0, 2), 1);
const colourStart = performance.now();
// Mapped branch colours: the new root and the node added on a branch take their colours from the mapping, so the
// connecting lines of every node stay visible (no transparent node colour), also through undo, redo and reset.
for (const [n, branchColor] of [[300, { field: "rate" }]]) {
  const nw = generate("random", n, 8).replace(/t(\d+):/g, "t$1[&rate=$1]:");
  await page.evaluate(([nw, spec]) => {
    window.taijitree.load(nw);
    return null;
  }, [nw, branchColor]);
  await settle();
  await page.evaluate(([spec]) => window.taijitree.setColorBy("branch", spec), [branchColor]);
  const clear = () =>
    page.evaluate(() => {
      const a = window.taijitree;
      const c = a.effectiveBranchColor();
      const t = a.tree;
      const bad = [];
      for (let v = 0; v < t.N; v++) if (!a.lay.hidden[v] && (!c?.rgba || c.rgba[v * 4 + 3] === 0)) bad.push(v);
      return bad.slice(0, 5);
    });
  assert.deepEqual(await clear(), [], "mapped colours before re-rooting");
  for (const step of [{ at: 0.2 }, { at: 0.6, branch: true, position: 0.4 }, { at: 0.9, tip: true }, { undo: true }, { redo: true }, { reset: true }, { at: 0.4 }]) {
    await page.evaluate(([step]) => {
      const a = window.taijitree;
      const t = a.tree;
      if (step.undo) return a.undo();
      if (step.redo) return a.redo();
      if (step.reset) return a.resetRoot();
      let v = step.tip ? Math.floor(step.at * t.n) : t.n + 1 + Math.floor(step.at * (t.N - t.n - 1));
      if (v === t.root) v++;
      return a.rerootAt(v, { branch: !!step.branch || !!step.tip, position: step.position ?? 0.5 });
    }, [step]);
    await settle();
    assert.deepEqual(await clear(), [], `mapped colours after ${JSON.stringify(step)}`);
  }
}
console.log(JSON.stringify({ mappedMs: Math.round(performance.now() - colourStart), totalMs: Math.round(performance.now() - started) }));
assert.deepEqual(errors, []);
await browser.close();
console.log(`e2e-reroot-render ok：${rendered} 次重新定根后的树数组、分支连续性、末端标签与两两距离不变，画面与重新载入逐像素一致`);
