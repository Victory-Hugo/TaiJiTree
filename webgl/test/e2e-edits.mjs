import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-edits-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const code = async () => {
  await frames();
  return page.evaluate(() => window.TT_generateR?.() ?? document.querySelector("#codeText").textContent);
};
if ((await page.getAttribute("#codeToggle, #toggleCode", "aria-expanded").catch(() => null)) === "false") await page.click("#codeToggle, #toggleCode");

const NEWICK = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;";
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await page.waitForFunction(() => !window.taijitree.ticking);
await page.evaluate(() => {
  const a = window.taijitree;
  window.tt = {
    node: (first, last) => {
      const t = a.tree;
      const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
      for (let v = 0; v < t.N; v++) {
        const lo = v < t.n ? v : t.tipLo[v];
        const hi = v < t.n ? v : lo + t.tipCount[v] - 1;
        if (lab(lo) === first && lab(hi) === last) return v;
      }
      return -1;
    },
    order: () => {
      const t = a.tree;
      return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1])).filter((_, v) => !a.lay.hidden[v]);
    },
    // Patristic distances between all tip pairs, by label.
    distances: () => {
      const t = a.tree;
      const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
      const anc = (v) => {
        const out = [];
        for (let u = v; u >= 0; u = t.parent[u]) out.push(u);
        return out;
      };
      const out = {};
      for (let i = 0; i < t.n; i++) {
        for (let j = i + 1; j < t.n; j++) {
          const A = anc(i);
          const B = new Set(anc(j));
          const lca = A.find((u) => B.has(u));
          const key = [lab(i), lab(j)].sort().join("|");
          out[key] = Math.round((t.x[i] + t.x[j] - 2 * t.x[lca]) * 1e5) / 1e5;
        }
      }
      return out;
    },
    clades: () => {
      const t = a.tree;
      const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
      const out = [];
      for (let v = t.n; v < t.N; v++) out.push(Array.from({ length: t.tipCount[v] }, (_, i) => lab(t.tipLo[v] + i)).sort().join(","));
      return out.sort();
    },
    tipColorMap: () => a.tipLabelColors(),
    nodeLabels: () => {
      const t = a.tree;
      const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
      const out = {};
      for (let v = t.n; v < t.N; v++) out[Array.from({ length: t.tipCount[v] }, (_, i) => lab(t.tipLo[v] + i)).sort().join(",")] = lab(v);
      return out;
    },
  };
});

// ---- rotation ----
const before = await page.evaluate(() => ({ order: tt.order(), clades: tt.clades(), dist: tt.distances() }));
const W = await page.evaluate(() => tt.node("f", "h"));
await page.evaluate((v) => window.taijitree.rotateNode(v), W);
let order = await page.evaluate(() => tt.order());
assert.deepEqual(before.order, ["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
assert.deepEqual(order, ["a", "b", "c", "d", "e", "g", "h", "f", "i"], "the first child moves to the end");
assert.notDeepEqual(order, before.order);
assert.deepEqual(await page.evaluate(() => tt.clades()), before.clades, "rotation keeps the topology");
assert.deepEqual(await page.evaluate(() => tt.distances()), before.dist, "rotation keeps the branch lengths");
await page.evaluate((v) => window.taijitree.rotateNode(v), W);
await page.evaluate((v) => window.taijitree.rotateNode(v), W);
assert.deepEqual(await page.evaluate(() => tt.order()), before.order, "three rotations of three children return to the start");
await page.evaluate((v) => window.taijitree.rotateNode(v), W);
const rotated = await page.evaluate(() => tt.order());
assert.equal(await page.evaluate(() => window.taijitree.canUndo), true);
await page.evaluate(() => window.taijitree.undo());
assert.deepEqual(await page.evaluate(() => tt.order()), before.order, "undo restores the order");
await page.evaluate(() => window.taijitree.redo());
assert.deepEqual(await page.evaluate(() => tt.order()), rotated, "redo repeats the rotation");
// ladderize + rotation: rotation is kept on top of the ladder order
await page.evaluate(() => window.taijitree.setLadderize(true));
await frames();
const ladderRot = await page.evaluate(() => tt.order());
await page.evaluate(() => window.taijitree.setLadderize(false));
assert.deepEqual(await page.evaluate(() => tt.order()), rotated, "turning ladderize off keeps the rotation");

console.log("phase rotation ok");

// ---- running the generated R code ----
let runCount = 0;
function runR(text, post = "") {
  const prog = text
    .replace(/^library\(taijitree\)\n/, "")
    .replace(/^(tj|sub) \|>$/m, "g <- $1 |>")
    .replace(/^taijitree\(/m, "g <- taijitree(");
  const file = join(dir, `run${++runCount}.R`);
  writeFileSync(
    file,
    `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${prog}
tips <- g$layout_data[g$layout_data$isTip & !g$layout_data$.is_collapsed %in% TRUE, ]
tips <- tips[order(tips$y), ]
cat("TIPS:", tips$label, "\\n")
tr <- g$tree
n <- length(tr$tip.label)
kids <- tree_child_index(tr)
nodes <- vapply(seq(n + 1L, n + tr$Nnode), function(nd) {
  m <- descendant_nodes(tr, nd, TRUE, kids)
  lab <- if (is.null(tr$node.label)) "" else tr$node.label[nd - n]
  paste0(paste(sort(tr$tip.label[m[m <= n]]), collapse = ","), "=", lab)
}, "")
cat("NODES:", sort(nodes), sep = "\\n")
cat("\\nEND\\n")
${post}
`
  );
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
const rTips = (out) => out.split("\n").find((l) => l.startsWith("TIPS:")).slice(5).trim().split(" ");
const rNodes = (out) => Object.fromEntries(out.split("\nNODES:")[1].split("\nEND")[0].split("\n").filter(Boolean).map((l) => l.replace(/^NODES: ?/, "")).map((l) => l.split("=")));
async function compareWithR(label) {
  const text = await code();
  const out = runR(text);
  assert.deepEqual(rTips(out), await page.evaluate(() => tt.order()), `${label}: R and Studio draw the tips in the same order`);
  const studio = await page.evaluate(() => tt.nodeLabels());
  const r = rNodes(out);
  for (const [clade, lab] of Object.entries(studio)) assert.equal(r[clade] ?? "", lab, `${label}: internal label of ${clade}`);
  return text;
}
await compareWithR("rotation");

// ---- re-rooting ----
await page.evaluate(() => window.taijitree.setLadderize(false));
const dist0 = before.dist;
const Y = await page.evaluate(() => tt.node("d", "e"));
assert.equal(await page.evaluate((v) => window.taijitree.rerootAt(v), Y), true);
await page.waitForFunction(() => !window.taijitree.ticking);
assert.deepEqual(await page.evaluate(() => tt.distances()), dist0, "re-rooting keeps all tip-to-tip distances");
assert.notDeepEqual(await page.evaluate(() => tt.clades()), before.clades);
assert.equal(await page.evaluate(() => window.taijitree.tree.root === window.taijitree.tree.n), true);
let text = await compareWithR("reroot at node");
assert.match(text, /adjust_reroot\(tips = c\("d", "e"\)\)/);
assert.match(text, /adjust_rotate\(tips = c\("g", "f"\)\)/);
assert.match(text, /tj <- taijitree\(tree\) \|>/);
// branch re-rooting
const I = await page.evaluate(() => tt.node("i", "i"));
assert.equal(await page.evaluate((v) => window.taijitree.rerootAt(v, { branch: true, position: 0.3 }), I), true);
assert.deepEqual(await page.evaluate(() => tt.distances()), dist0, "re-rooting on a branch keeps the distances");
text = await compareWithR("reroot on branch");
assert.match(text, /adjust_reroot\(tips = "i", branch = TRUE, position = 0\.3\)/);
assert.equal(await page.evaluate(() => window.taijitree.source.reroots.length), 2);
// undo, redo and restoring the original root
await page.evaluate(() => window.taijitree.undo());
assert.equal(await page.evaluate(() => window.taijitree.source.reroots.length), 1);
assert.deepEqual(await page.evaluate(() => tt.distances()), dist0);
await page.evaluate(() => window.taijitree.redo());
assert.equal(await page.evaluate(() => window.taijitree.source.reroots.length), 2);
assert.equal(await page.isVisible("#resetRoot"), true);
await page.click("#resetRoot");
await frames();
assert.deepEqual(await page.evaluate(() => tt.clades()), before.clades, "the original root is back");
assert.equal(await page.evaluate(() => window.taijitree.source.reroots?.length ?? 0), 0);
assert.deepEqual(await page.evaluate(() => tt.nodeLabels()), await page.evaluate(() => tt.nodeLabels()));
await page.evaluate(() => window.taijitree.undo());
assert.equal(await page.evaluate(() => window.taijitree.source.reroots.length), 2, "undo brings the re-rooting back after a reset");
console.log("phase reroot ok");

// ---- clade colours and tip label colours ----
await page.evaluate(() => {
  const a = window.taijitree;
  window.tt.painted = () => {
    const c = a.effectiveBranchColor();
    const t = a.tree;
    const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
    const out = {};
    for (let v = 0; v < t.N; v++) {
      const lo = v < t.n ? v : t.tipLo[v];
      const key = (v < t.n ? lab(v) : Array.from({ length: t.tipCount[v] }, (_, i) => lab(lo + i)).sort().join(","));
      const rgba = c?.rgba ? [...c.rgba.slice(v * 4, v * 4 + 3)] : null;
      const hex = rgba ? "#" + rgba.map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase() : null;
      out[key] = hex === "#000000" ? null : hex;
    }
    return out;
  };
});
const base = await page.evaluate(() => tt.painted());
assert.equal(Object.values(base).filter(Boolean).length, 0, "no clade colours: the renderer's own colour is used");
const AB = await page.evaluate(() => tt.node("a", "b"));
const FGH = await page.evaluate(() => tt.node("g", "f"));
const CLADE = await page.evaluate(() => {
  const t = window.taijitree.tree;
  return t.parent[window.tt.node("g", "f")];
});
await page.evaluate(([v]) => window.taijitree.setCladeColor(v, "#ff0000"), [AB]);
let painted = await page.evaluate(() => tt.painted());
assert.equal(painted["a,b"], "#FF0000");
assert.equal(painted["a"], "#FF0000");
assert.equal(painted["b"], "#FF0000");
assert.equal(painted["c"], null, "tips outside the clade are not painted");
await page.evaluate(([v]) => window.taijitree.setCladeColor(v, "#0000ff"), [CLADE]);
await page.evaluate(([v]) => window.taijitree.setCladeColor(v, "#00aa00"), [FGH]);
painted = await page.evaluate(() => tt.painted());
assert.equal(painted["f,g,h"], "#00AA00", "the inner clade wins");
assert.equal(painted["c"], "#0000FF", "the outer clade colours the rest");
assert.equal(painted["a,b"], "#FF0000");
await page.evaluate(([v]) => window.taijitree.setCladeColor(v, null), [FGH]);
painted = await page.evaluate(() => tt.painted());
assert.equal(painted["f,g,h"], "#0000FF", "clearing the inner clade restores the parent's colour");
text = await compareWithR("clade colours");
assert.match(text, /adjust_clade_color\(tips = c\("a", "b"\), color = "#FF0000"\)/);
// the same per-node colours in R
const rClade = runR(text, `eff <- clade_color_values(g)[node_ids_of(g)]
for (nd in seq_len(n + tr$Nnode)) {
  m <- descendant_nodes(tr, nd, TRUE, kids)
  cat("EFF", paste(sort(tr$tip.label[m[m <= n]]), collapse = ","), if (is.na(eff[nd])) "-" else eff[nd], "\\n")
}`);
const eff = Object.fromEntries(rClade.split("\n").filter((l) => l.startsWith("EFF ")).map((l) => l.split(" ").slice(1, 3)));
for (const [key, color] of Object.entries(painted)) {
  const want = eff[key.includes(",") ? key : key];
  assert.equal(want === "-" || want === undefined ? null : want.toUpperCase(), color, `clade colour of ${key} in R`);
}
await page.evaluate(() => window.taijitree.undo());
assert.equal((await page.evaluate(() => tt.painted()))["f,g,h"], "#00AA00", "undo");
await page.evaluate(() => window.taijitree.redo());
// tip labels
const tipC = await page.evaluate(() => window.tt.node("c", "c"));
await page.evaluate(([v]) => window.taijitree.setTipLabelColor(v, "#112233"), [tipC]);
await page.evaluate(([v]) => window.taijitree.setTipLabelColor(v, "#445566"), [CLADE]);
let tipColors = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const m = a.tipColors;
  return { rules: m.length, c: a.tipLabelColorOf(window.tt.node("c", "c")), clade: a.tipLabelColorOf(window.tt.node("g", "f")) };
});
assert.equal(tipColors.c, "#445566", "a later rule for the clade covers the tip");
await page.evaluate(([v]) => window.taijitree.setTipLabelColor(v, "#778899"), [tipC]);
await page.evaluate(([v]) => window.taijitree.setTipLabelColor(v, null), [AB]);
text = await compareWithR("tip label colours");
assert.match(text, /adjust_tip_label_color\(tips = c\("c", "f"\), color = "#445566"\)/);
const rTip = runR(text, `cat("TLC", paste(names(g$tip_label_colors), g$tip_label_colors), "\\n")`);
const tlc = rTip.split("\n").find((l) => l.startsWith("TLC")).slice(4).trim().split(" ");
const studioTip = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const out = [];
  const colors = window.tt.tipColorMap();
  for (let v = 0; v < t.n; v++) if (colors[v]) out.push(t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) + " " + colors[v]);
  return out;
});
const rPairs = [];
for (let i = 0; i < tlc.length; i += 2) rPairs.push(`${tlc[i]} ${tlc[i + 1]}`);
assert.deepEqual(rPairs.sort(), studioTip.sort(), "tip label colours are the same in R and Studio");
console.log("phase colours ok");

// ---- curvature: the geometry is the one R draws ----
const flat = await page.evaluate(() => window.taijitree.geom.count);
await page.evaluate(() => window.taijitree.setCurvature(0.8));
await page.waitForFunction(() => window.taijitree.curvature === 0.8);
const curved = await page.evaluate(() => window.taijitree.geom.count);
assert.ok(curved > flat, `curved branches use more segments (${flat} -> ${curved})`);
text = await compareWithR("curvature");
assert.match(text, /adjust_branch_curvature\(0\.8\)/);
const rGeom = runR(text, `for (gr in unique(g$arcs$group)) { a <- g$arcs[g$arcs$group == gr, ]; cat("ARC", gr, as.vector(rbind(a$x, a$y)), "\\n") }
cs <- g$segments[g$segments$.segment_type == "connector", ]
for (i in seq_len(nrow(cs))) cat("CONN", cs$node[i], cs$x[i], cs$y[i], cs$xend[i], cs$yend[i], "\\n")
tp <- g$layout_data[g$layout_data$isTip, ]
cat("TIPY", tp$label[1], tp$y[1], "\\n")`);
const studioGeom = await page.evaluate(() => {
  const a = window.taijitree;
  const { seg, ids } = a.geom;
  const t = a.tree;
  const byId = {};
  for (let i = 0; i < seg.length / 4; i++) {
    if (!(ids[i * 2] & 0x40000000)) continue;
    const v = ids[i * 2] & 0x3fffffff;
    const key = String(a.tree.nodeId ? a.tree.nodeId[v] : v + 1);
    (byId[key] ??= []).push([seg[i * 4], seg[i * 4 + 1], seg[i * 4 + 2], seg[i * 4 + 3]]);
  }
  const conn = {};
  for (let i = 0; i < seg.length / 4; i++) {
    if (ids[i * 2] & 0x40000000) continue;
    const v = ids[i * 2];
    (conn[String(t.nodeId ? t.nodeId[v] : v + 1)] ??= []).push([seg[i * 4], seg[i * 4 + 1], seg[i * 4 + 2], seg[i * 4 + 3]]);
  }
  const lab0 = t.labelText.slice(t.labelOff[0], t.labelOff[1]);
  return { byId, conn, tip: [lab0, a.lay.y[0]] };
});
const tipY = rGeom.split("\n").find((l) => l.startsWith("TIPY")).split(" ");
const dy = Number(tipY[2]) - studioGeom.tip[1];
const close = (p, q) => Math.abs(p - q) < 2e-3 * Math.max(1, Math.abs(q));
const dedupe = (pts) => pts.filter((p, i) => !i || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > 1e-6);
let arcs = 0;
for (const line of rGeom.split("\n").filter((l) => l.startsWith("ARC "))) {
  const parts = line.split(" ").slice(1);
  const id = parts[0];
  const nums = parts.slice(1).filter(Boolean).map(Number);
  const rp = dedupe(Array.from({ length: nums.length / 2 }, (_, i) => [nums[2 * i], nums[2 * i + 1]]));
  const segs = studioGeom.byId[id];
  assert.ok(segs, `Studio has the curved branch ${id}`);
  const sp = [[segs[0][0], segs[0][1]]];
  // chain the segments of the branch by their start points
  let rest = segs.slice();
  let cur = rest.findIndex((q) => !rest.some((o) => o !== q && Math.hypot(o[2] - q[0], o[3] - q[1]) < 1e-5));
  while (cur >= 0) {
    const q = rest.splice(cur, 1)[0];
    if (sp.length === 1 && sp[0][0] === segs[0][0] && sp[0][1] === segs[0][1] && q !== segs[0]) sp.length = 0;
    if (!sp.length) sp.push([q[0], q[1]]);
    sp.push([q[2], q[3]]);
    cur = rest.findIndex((o) => Math.hypot(o[0] - q[2], o[1] - q[3]) < 1e-5);
  }
  const studioPts = dedupe(sp).map(([x, y]) => [x, y + dy]);
  assert.equal(studioPts.length, rp.length, `branch ${id}: number of points`);
  studioPts.forEach(([x, y], i) => assert.ok(close(x, rp[i][0]) && close(y, rp[i][1]), `branch ${id} point ${i}: (${x}, ${y}) vs (${rp[i]})`));
  arcs++;
}
assert.ok(arcs > 3, `${arcs} curved branches compared`);
for (const line of rGeom.split("\n").filter((l) => l.startsWith("CONN "))) {
  const [, id, x0, y0, x1, y1] = line.trim().split(" ");
  const segs = studioGeom.conn[id] ?? [];
  assert.ok(segs.some(([a, b, c, d]) => close(a, Number(x0)) && close(b + dy, Number(y0)) && close(c, Number(x1)) && close(d + dy, Number(y1))), `connector of ${id}`);
}
// layouts without right-angled corners: the slider is off and the R code does not carry the curvature
await page.evaluate(() => window.taijitree.setLayout("circular"));
await frames();
assert.equal(await page.isDisabled("#curvature"), true);
assert.doesNotMatch(await code(), /adjust_branch_curvature/);
await page.evaluate(() => window.taijitree.setLayout("dendrogram"));
await frames();
assert.equal(await page.isDisabled("#curvature"), false);
assert.match(await code(), /adjust_branch_curvature\(0\.8\)/);
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.evaluate(() => window.taijitree.setCurvature(0));
assert.equal(await page.evaluate(() => window.taijitree.geom.count), flat, "curvature 0 returns the original geometry");
console.log("phase curvature ok");

// ---- selecting a branch and re-rooting on it ----
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await page.waitForFunction(() => !window.taijitree.ticking);
await page.evaluate(() => window.taijitree.setLadderize(false));
await frames();
const spot = await page.evaluate(() => {
  const a = window.taijitree;
  const v = window.tt.node("i", "i");
  const t = a.tree;
  const [x0, y0] = a.scene.point(t.parent[v]);
  const [x1, y1] = a.scene.point(v);
  const view = a.view;
  const px = (((x0 + x1) / 2 - view.cx) * view.sx + view.w / 2);
  const py = view.screenY(y1);
  const box = a.canvas.getBoundingClientRect();
  return { v, px, py, left: box.left, top: box.top, width: x1 - x0 };
});
await page.mouse.click(spot.left + spot.px, spot.top + spot.py);
await page.waitForFunction((v) => window.taijitree.selected === v, spot.v);
await page.waitForSelector("#props:not([hidden])");
const proposed = Number(await page.inputValue("#propsRerootPos"));
assert.ok(Math.abs(proposed - 0.5) < 0.1, `a click in the middle of the branch proposes the middle (${proposed})`);
await page.fill("#propsRerootPos", "0.25");
await page.click("#propsRerootBranch");
await page.waitForFunction(() => window.taijitree.source.reroots?.length === 1);
assert.deepEqual(await page.evaluate(() => window.taijitree.source.reroots[0]), { ref: ["i", "i"], branch: true, position: 0.25 });
assert.match(await code(), /adjust_reroot\(tips = "i", branch = TRUE, position = 0\.25\)/);
await compareWithR("reroot on a clicked branch");
await page.click("#editUndo");
await page.waitForFunction(() => !window.taijitree.rerooted);
assert.equal(await page.isDisabled("#editUndo"), true);
assert.equal(await page.isDisabled("#editRedo"), false);
await page.click("#editRedo");
await page.waitForFunction(() => window.taijitree.rerooted);
console.log("phase branch click ok");

// ---- collapsed clades with their own colours ----
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await page.waitForFunction(() => !window.taijitree.ticking);
const wedgeA = await page.evaluate(() => window.tt.node("a", "b"));
const wedgeB = await page.evaluate(() => window.tt.node("f", "h"));
await page.evaluate(([x, y]) => {
  window.taijitree.toggleCollapse(x);
  window.taijitree.toggleCollapse(y);
}, [wedgeA, wedgeB]);
await page.waitForFunction(() => !window.taijitree.ticking);
await page.evaluate(([x, y]) => {
  window.taijitree.setWedgeColors(x, { fill: "#FF0000" });
  window.taijitree.setWedgeColors(y, { border: "#0000FF" });
}, [wedgeA, wedgeB]);
const styles = await page.evaluate(() => {
  const a = window.taijitree;
  return [...a.collapsed].map((c, v) => (c ? a.wedgeStyleOf(v) : null)).filter(Boolean);
});
assert.deepEqual(styles.map((s) => [s.fill, s.border]), [["#FF0000", "#7F7F7F"], ["#D9D9D9", "#0000FF"]]);
const painted2 = await page.evaluate(() => window.taijitree.effectiveBranchColor());
assert.equal(painted2, null, "collapsed clade colours are not branch colours");
text = await code();
assert.match(text, /collapse_fill_color = c\("#FF0000", NA\)/);
assert.match(text, /collapse_border_color = c\("#7F7F7F", "#0000FF"\)/);
const polys = runR(text, `fill <- Filter(function(l) isTRUE(attr(l$data, "taiji_collapse_fill")), g$plot$layers)[[1]]$data
cat("FILL", paste(unique(paste(sub(" .*$", "", fill$group), fill$.fill)), collapse = ","), "\\n")
for (l in g$plot$layers) if (inherits(l$geom, "GeomPolygon") && isTRUE(is.na(l$aes_params$fill))) cat("BORDER", l$aes_params$colour, "\\n")`)
  .split("\n").filter((l) => /^(FILL|BORDER) /.test(l));
const rBorders = polys.filter((l) => l.startsWith("BORDER ")).map((l) => l.split(" ")[1].toUpperCase()).sort();
const rFills = polys.find((l) => l.startsWith("FILL ")).split(" ").slice(1).join(" ").split(",").map((x) => x.split(" ")[1].toUpperCase()).sort();
assert.deepEqual(rBorders, ["#0000FF", "#7F7F7F"], "R draws the borders of the two collapsed clades");
assert.deepEqual(rFills, ["#000000", "#FF0000"], "R fills the clade with its own colour and the other one with the colours of its tips");
console.log("phase collapse colours ok");

// ---- subtree view ----
await page.evaluate(() => window.taijitree.expandAll());
await page.waitForFunction(() => !window.taijitree.ticking);
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await page.waitForFunction(() => !window.taijitree.ticking);
const subRoot = await page.evaluate(() => window.tt.node("c", "h"));
await page.evaluate(() => window.taijitree.rotateNode(window.tt.node("f", "h")));
await page.evaluate(([v]) => window.taijitree.select(v), [subRoot]);
await page.waitForSelector("#props:not([hidden])");
assert.equal(await page.isVisible("#propsPrune"), true);
await page.click("#propsPrune");
await page.waitForFunction(() => window.taijitree.source.kind === "subtree");
await page.waitForFunction(() => !window.taijitree.ticking);
assert.equal(await page.isVisible("#viewTabs"), true);
assert.equal(await page.locator("#viewTabs .view-tab").count(), 2);
assert.deepEqual(await page.evaluate(() => tt.order()), ["c", "d", "e", "g", "h", "f"], "the subtree keeps the displayed order");
assert.deepEqual(await page.evaluate(() => tt.clades()), ["c,d,e,f,g,h", "d,e", "f,g,h"]);
text = await code();
assert.match(text, /parent <- taijitree\(tree\)/);
assert.match(text, /sub <- adjust_prune\(parent, tips = c\("c", "f"\)\)/);
assert.match(text, /tree <- sub\$tree/);
assert.match(text, /adjust_rotate\(tips = c\("g", "f"\)\)/);
const subOut = runR(text);
assert.deepEqual(rTips(subOut), await page.evaluate(() => tt.order()), "R draws the extracted subtree like Studio");
const nodesR = rNodes(subOut);
assert.deepEqual(Object.keys(nodesR).sort(), ["c,d,e,f,g,h", "d,e", "f,g,h"].sort());
assert.equal(nodesR["d,e"], "80");
assert.equal(nodesR["c,d,e,f,g,h"], "99");
// the subtree can be edited further and exported
await page.evaluate(() => window.taijitree.setCladeColor(window.tt.node("d", "e"), "#123456"));
text = await code();
assert.match(text, /adjust_clade_color\(tips = c\("d", "e"\), color = "#123456"\)/);
// back to the original view: the main tree is unchanged
await page.click("#viewTabs .view-tab:first-child button");
await page.waitForFunction(() => window.taijitree.source.kind !== "subtree");
assert.equal(await page.evaluate(() => window.taijitree.tree.n), 9);
assert.deepEqual(await page.evaluate(() => tt.order()), ["a", "b", "c", "d", "e", "g", "h", "f", "i"]);
// project round trip while in the subtree view
await page.click("#viewTabs .view-tab:last-child button");
await page.waitForFunction(() => window.taijitree.source.kind === "subtree");
const subJson = await page.evaluate(() => window.taijitreeGui.projectJson());
const tabsOf = () => page.locator("#viewTabs .view-tab").evaluateAll((es) => es.map((e) => e.textContent.trim()));
const tabsBefore = await tabsOf();
await page.click("#exportMenu");
const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const file = join(dir, "sub.taijitree.gz");
await download.saveAs(file);
await page.evaluate(() => window.taijitree.loadRandom(50, 3));
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", file);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.source.kind === "subtree");
assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson()), subJson, "the subtree view survives a project round trip");
assert.deepEqual(await page.evaluate(() => tt.order()), ["c", "d", "e", "g", "h", "f"]);
assert.ok(tabsBefore.length > 0);
assert.deepEqual(await tabsOf(), tabsBefore, "the project keeps its views");
console.log("phase subtree ok");
assert.deepEqual(errors, []);
await browser.close();
