import { App } from "../src/app.js";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { makeLayer, treeLayer } from "../src/layers.js";
import { View } from "../src/view.js";
import { THEME_DEFAULT } from "../src/theme.js";
import { generate } from "../tools/trees.mjs";

export function makeApp(layout, n, { collapse = true, annotate = true, newick = null } = {}) {
  const tree = parseNewick(newick ?? generate("random", n, 3));
  const collapsed = new Uint8Array(tree.N);
  const apart = (u, v) => v < 0 || tree.tipLo[u] + tree.tipCount[u] <= tree.tipLo[v] || tree.tipLo[v] + tree.tipCount[v] <= tree.tipLo[u];
  const pick = (lo, hi, skip = []) => {
    for (let v = tree.n + 1; v < tree.N; v++) if (tree.tipCount[v] >= lo && tree.tipCount[v] <= hi && skip.every((u) => apart(v, u))) return v;
    return -1;
  };
  const cv = collapse ? pick(5, 12) : -1;
  if (cv >= 0) collapsed[cv] = 1;
  const lay = layoutY(tree, collapsed);
  const scene = createScene(layout, tree, lay, undefined, 15);
  const view = new View();
  view.resize(1000, 700);
  view.flip = !!scene.flipY;
  scene.fit(view);
  const app = Object.create(App.prototype);
  Object.assign(app, { font: { family: "sans", size: "auto", color: null, bold: false, italic: false }, cladeColors: [], tipColors: [], wedgeStyles: new Map(), wedgeExplicit: {}, wedgeRev: 0, inherited: new Map(), wedgeRaw: { key: null, map: new Map() }, piecePack: null, paint: null, wedgeNodes: scene.wedgeNodes, theme: { ...THEME_DEFAULT }, curvature: 0, wedgeStyle: { fill: "#D9D9D9", border: "#7F7F7F", alpha: 0.8 }, tree, lay, collapsed, scene, view, wedgeMode: "max", lineWidth: "auto", branchColor: null, legends: [], legend: { position: "right", titles: {} }, built: new Map(), renderer: { setAnnotations() {}, setMarks() {}, setFills() {}, setPies() {}, setWedgePieces() {} } });
  const hl = annotate ? pick(15, 40, [cv]) : -1;
  const lb = annotate ? pick(4, 10, [cv, hl]) : -1;
  app.layers = [
    treeLayer(),
    ...(annotate ? [makeLayer("highlight", { node: hl }), makeLayer("clade_label", { nodes: [lb], label: "Clade A" })] : []),
    makeLayer("tip_points"),
    makeLayer("tip_labels"),
  ];
  app.refreshLayers();
  return app;
}

export const shownTips = (app) => {
  const out = [];
  for (let t = 0; t < app.tree.n; t++) if (!app.lay.hidden[t]) out.push(t);
  return out;
};

export const annoDrawsOf = (app) => [...app.built.values()].flatMap((b) => b.draws ?? []);
export const annoTextsOf = (app) => [...app.built.values()].flatMap((b) => b.texts ?? []);
