import { parseNewick, randomNewick } from "./model.js";
import { labelOf } from "./model.js";
import { EXAMPLE_TREE_FILE, exampleOf } from "./examples.js";
import { EXAMPLE_FILES } from "./exampledata.js";
import { defaultLayers } from "./layers.js";

const GROUPS = ["Clade A", "Clade B", "Clade C", "Clade D"];
const HOSTS = ["human", "bird", "pig", "bat"];

function stream(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Annotated demo tree: continuous fields dnds / support and categorical fields group / host, all with missing values and values on internal nodes too (matched by the node column);
// tips also have dN, dS, abundance; composition is a long table of three component counts per tip (peripheral stacked bars);
// replicates is a long table of 8 repeated measurements per tip (peripheral boxplot, a few outliers).
export function demoData(nTips = 120, seed = 7) {
  const newick = randomNewick(nTips, seed);
  const tree = parseNewick(newick);
  const rnd = stream(seed);
  const dnds = new Float64Array(tree.N);
  const group = new Array(tree.N);
  const host = new Array(tree.N);
  dnds[tree.root] = 0.5;
  group[tree.root] = GROUPS[0];
  host[tree.root] = HOSTS[0];
  const stack = [tree.root];
  const order = [];
  while (stack.length) {
    const p = stack.pop();
    order.push(p);
    for (let c = tree.firstChild[p]; c >= 0; c = tree.nextSibling[c]) {
      dnds[c] = Math.max(0.01, dnds[p] + (rnd() - 0.45) * 0.35);
      group[c] = rnd() < 0.12 ? GROUPS[Math.floor(rnd() * GROUPS.length)] : group[p];
      host[c] = rnd() < 0.2 ? HOSTS[Math.floor(rnd() * HOSTS.length)] : host[p];
      stack.push(c);
    }
  }
  const rows = ["node,dnds,group,host,support,dN,dS,abundance"];
  const tip = stream(seed + 1);
  for (let v = 0; v < tree.N; v++) {
    const miss = rnd() < 0.06;
    const support = v < tree.n ? "" : Math.round(60 + rnd() * 40);
    const extra = v < tree.n ? [(0.02 + tip() * 0.3).toFixed(3), (0.1 + tip() * 0.9).toFixed(3), Math.round(5 + tip() * 95)] : ["", "", ""];
    rows.push([v + 1, miss ? "NA" : dnds[v].toFixed(3), rnd() < 0.04 ? "" : group[v], rnd() < 0.05 ? "NA" : host[v], support, ...extra].join(","));
  }
  const comp = ["sample_id,component,count"];
  for (let v = 0; v < tree.n; v++) {
    ["core", "accessory", "mobile"].forEach((c, k) => comp.push([labelOf(tree, v), c, Math.round(tip() * [40, 25, 12][k])].join(",")));
  }
  const reps = ["sample_id,measure"];
  for (let v = 0; v < tree.n; v++) {
    const mean = 20 + dnds[v] * 20;
    for (let k = 0; k < 8; k++) reps.push([labelOf(tree, v), (mean + (tip() - 0.5) * 10 + (tip() < 0.03 ? 14 : 0)).toFixed(2)].join(","));
  }
  const tips = new Int32Array(tree.N);
  for (let i = order.length - 1; i >= 0; i--) {
    const v = order[i];
    if (v < tree.n) tips[v] = 1;
    if (tree.parent[v] >= 0) tips[tree.parent[v]] += tips[v];
  }
  const pies = ["node,human,bird,pig,bat"];
  for (const v of order) {
    if (v < tree.n || v === tree.root || tips[v] < 8 || tips[v] > 40) continue;
    pies.push([v + 1, ...HOSTS.map(() => Math.round(tip() * 10) + 1)].join(","));
  }
  return { newick, csv: rows.join("\n") + "\n", composition: comp.join("\n") + "\n", replicates: reps.join("\n") + "\n", pies: pies.join("\n") + "\n" };
}

// Default demo: circular tree with five peripheral layers (heatmap, stacked bars, bubble chart, tip line and boxplot) and node pies; the tip label layer of the 120 tips is hidden by default.
export async function loadDemo(app) {
  const { newick } = demoData();
  const before = app.layout;
  app.layout = "circular";
  const timings = await app.load(newick, { name: "demo.nwk" });
  // The example starts from the default layers, exactly as on first load (a second load must not keep the reset
  // layers of the previous tree, e.g. uncoloured tip symbols).
  app.layers = defaultLayers();
  app.activeLayer = null;
  app.refreshLayers();
  // The example tree and tables ship with the R package (inst/extdata), so the R code loads them from there.
  app.source = { ...app.source, example: EXAMPLE_TREE_FILE };
  app.loadExample("tip_metadata");
  app.setColorBy("branch", { data: "tip_metadata", field: "dnds", palette: null, naColor: null });
  const points = app.addLayer("tip_points", { size: 1 }, { at: 1 });
  app.setColorBy(points.id, { data: "tip_metadata", field: "group", palette: null, naColor: null });
  const labels = app.layers.find((l) => l.type === "tip_labels");
  if (labels) app.setLayerVisible(labels.id, false);
  for (const key of ["compositional_data", "replicate_measurements", "node_compositions"]) app.loadExample(key);
  const tips = { data: "tip_metadata", treeBy: "node", dataBy: "node" };
  app.addLayer("extra_heatmap", { ...tips, columns: ["dN", "dS"], palette: "viridis" });
  app.addLayer("extra_absolute_bar", { data: "compositional_data", treeBy: "label", dataBy: "sample_id", value: "count", colorField: "component", palette: "Set2" });
  app.addLayer("extra_point", { ...tips, value: "abundance", colorField: "group", sizeField: "dN", sizeRange: [0.5, 2.5], axis: true, grid: true });
  app.addLayer("extra_line", { ...tips, value: "dS", closed: true, axis: true });
  app.addLayer("extra_boxplot", { data: "replicate_measurements", treeBy: "label", dataBy: "sample_id", value: "measure", fill: "#88CCEE", color: "#1F5F8B", alpha: 0.8, linewidth: 0.3, width: 0.5, gap: 0.08 });
  app.addLayer("node_pie", { data: "node_compositions", treeBy: "node", dataBy: "node", format: "wide", columns: HOSTS, size: 5, palette: "Set2" });
  app.selectLayer(null);
  app.fit();
  app.demoState = { layout: { demo: "circular", before }, labels: labels?.id ?? null };
  return timings;
}

let cache = null;
// Text of an example table (see examples.js) and of the example tree; reproducible from demoData().
export function exampleText(key) {
  cache ??= demoData();
  const e = exampleOf(key);
  return e?.part in EXAMPLE_FILES ? EXAMPLE_FILES[e.part] : e ? cache[e.part] : null;
}
export const exampleTree = () => (cache ??= demoData()).newick;

export const SCIENTIFIC_EXAMPLES = [
  {
    key: "codeml", layout: "rectangular", palette: "viridis", group: "dN", by: "node", tipLabels: true, tipPoints: false,
    layers: [["root_point", {}], ["node_labels", {}]],
  },
  {
    key: "life", layout: "dendrogram", palette: "okabeito", group: "domain",
    layers: [
      ["extra_tile", { columns: ["major_phylum"], palette: "friendly_long" }],
      ["extra_point", { value: "root_to_tip", color: "#0072B2", size: 0.6 }],
      ["extra_line", { value: "terminal_length", color: "#D55E00", linewidth: 0.3 }],
    ],
  },
  {
    key: "bacteria", layout: "inward_circular", palette: "friendly_long", group: "major_phylum",
    layers: [
      ["extra_heatmap", { columns: ["gc_percentage", "coding_density"], palette: "mako" }],
      ["extra_point", { value: "genome_size_mb", color: "#7A5195", sizeField: "checkm_completeness", sizeRange: [0.3, 1.1] }],
      ["extra_line", { value: "protein_count", color: "#4D4D4D", linewidth: 0.3 }],
    ],
  },
  {
    key: "virus", layout: "slanted", palette: "okabeito", group: "country",
    layers: [
      ["extra_heatmap", { columns: ["decimal_year"], palette: "viridis" }],
      ["extra_point", { value: "root_to_tip", color: "#CC79A7", size: 0.6 }],
      ["extra_line", { value: "terminal_length", color: "#009E73", linewidth: 0.3 }],
    ],
  },
];

export async function loadScientificExample(app, key = "life") {
  const spec = SCIENTIFIC_EXAMPLES.find(x => x.key === key);
  if (!spec) throw new Error(`Unknown example: ${key}`);
  app.demoState = null;
  app.layout = spec.layout;
  const file = `${key}_tree.nwk`;
  const timings = await app.load(EXAMPLE_FILES[file], { name: file, worker: true });
  app.layers = defaultLayers();
  app.activeLayer = null;
  app.refreshLayers();
  app.source = { ...app.source, example: file };
  app.setLadderize(true);
  if (!app.loadExample(`${key}_metadata`)) throw new Error(`Could not load ${key}_metadata`);
  const labels = app.layers.find(l => l.type === "tip_labels");
  if (labels && !spec.tipLabels) app.setLayerVisible(labels.id, false);
  const table = `${key}_metadata`;
  app.setColorBy("branch", { data: table, field: spec.group, palette: spec.palette, naColor: null });
  if (spec.tipPoints !== false) {
    const points = app.addLayer("tip_points", { size: 1 }, { at: 1 });
    app.setColorBy(points.id, { data: table, field: spec.group, palette: spec.palette, naColor: null });
  }
  const by = spec.by ?? "label";
  const data = { data: table, treeBy: by, dataBy: by };
  for (const [type, params] of spec.layers) app.addLayer(type, type.startsWith("extra_") ? { ...data, ...params } : params);
  app.selectLayer(null);
  app.fit();
  app.demoState = { layout: { demo: spec.layout, before: "rectangular" }, labels: labels?.id ?? null };
  return timings;
}
