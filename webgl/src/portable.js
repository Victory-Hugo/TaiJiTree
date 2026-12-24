import { generateScript, rString } from "./rcode.js";
import { tableToCsv } from "./datatable.js";
import { idOf, labelOf } from "./model.js";
import { t } from "./i18n.js";

const version = typeof __PACKAGE_VERSION__ === "undefined" ? "development" : __PACKAGE_VERSION__;
const missing = () => { throw new Error(t("dv.missingInput")); };

// Read as text first. In particular, quoted "NA", "" and integer-like identifiers are data.
export function tableSnapshot(table, file, variable) {
  const { columns, nrow } = table;
  if (!columns.length || !nrow || columns.some(c => c.values.length !== nrow)) missing();
  let na = "NA";
  while (columns.some(c => c.values.includes(na))) na += "_";
  const lines = [
    `${variable} <- read.csv(${rString(file)}, colClasses = "character", na.strings = ${rString(na)}, check.names = FALSE, fileEncoding = "UTF-8", blank.lines.skip = FALSE)`,
    `stopifnot(nrow(${variable}) == ${nrow}, ncol(${variable}) == ${columns.length})`,
  ];
  columns.forEach((c, i) => {
    const x = `${variable}[[${i + 1}]]`;
    if (c.levels) lines.push(`${x} <- factor(${x}, levels = c(${c.levels.map(rString).join(", ")}))`);
    else if (c.type === "num") lines.push(`${x} <- as.numeric(${x})`);
    else if (c.type === "lgl") lines.push(`${x} <- as.logical(${x})`);
    else if (c.type === "date") lines.push(`${x} <- as.POSIXct(${x}, tz = "UTC")`);
  });
  return { lines, file: { name: file, text: tableToCsv(table, na) } };
}

function widgetTree(a, put, lines, layers) {
  const tree = a.tree;
  const ids = Array.from({ length: tree.N }, (_, i) => idOf(tree, i));
  if (ids.some(id => id > tree.N || id < 1)) missing();
  if (ids[tree.root] !== tree.n + 1 || a.source.reroots?.length) missing();
  const col = (name, type, f) => ({ name, type, values: ids.map((_, v) => f(v)) });
  const edges = put({ nrow: tree.N, columns: [
    col("node", "num", v => ids[v]), col("parent", "num", v => ids[tree.parent[v]] ?? ids[v]),
    col("label", "chr", v => labelOf(tree, v)), col("length", "num", v => a.branchLoaded[v]),
  ] }, "nodes.csv");
  const expr = `local({
  d <- ${edges}
  rows <- d$node != d$parent
  e <- cbind(as.integer(d$parent[rows]), as.integer(d$node[rows]))
  labs <- d$label[order(d$node)]
  tr <- structure(list(edge = e, tip.label = head(labs, ${tree.n}), node.label = tail(labs, ${tree.N - tree.n}), Nnode = ${tree.N - tree.n}L), class = "phylo")
  ${tree.lengthCount ? "tr$edge.length <- d$length[rows]" : ""}
  ${tree.rootEdge != null ? "tr$root.edge <- " + tree.rootEdge : ""}
  ape::reorder.phylo(tr)
})`;
  const columns = [col("node", "num", v => ids[v])];
  const ranges = [];
  const taken = new Set(["node", ...(a.meta?.columns.keys() ?? [])]);
  const temporary = () => {
    let key = ".studio" + taken.size;
    while (taken.has(key)) key += "_";
    taken.add(key);
    return key;
  };
  for (const [name, c] of a.meta?.columns ?? []) {
    if (c.kind === "range") {
      const lo = temporary(), hi = temporary();
      for (const key of [lo, hi]) columns.push(col(key, "num", v => {
        const x = (key === lo ? c.lo : c.hi)[v];
        return Number.isFinite(x) ? x : null;
      }));
      ranges.push([name, lo, hi]);
      continue;
    }
    columns.push({ name, type: c.num ? "num" : "chr", levels: c.levels, values: Array.from(c.num ?? c.str, v => Number.isNaN(v) ? null : v) });
  }
  for (const { type, params: st } of layers) {
    if (type !== "annotation_text" || !st.codeLabel) continue;
    if (st.values?.length !== st.nodes?.length) missing();
    const name = temporary();
    const labels = new Map(st.nodes.map((id, i) => [id, st.values[i]]));
    columns.push(col(name, "chr", v => labels.get(ids[v]) ?? null));
    Object.assign(st, { codeLabel: name, codeFormat: null });
  }
  if (columns.length === 1) return { expr, data: null };
  const variable = put({ nrow: tree.N, columns }, "attributes.csv");
  const field = k => variable + "[[" + rString(k) + "]]";
  for (const [key, lo, hi] of ranges) {
    lines.push(field(key) + " <- Map(c, " + field(lo) + ", " + field(hi) + ")",
      field(lo) + " <- " + field(hi) + " <- NULL");
  }
  return { expr, data: variable + ', by = "node"' };
}

// The same resolved references feed the script and the archive. Never evaluate an imported R expression.
export async function portableFiles(spec, figureMode, apps, geoHub, name) {
  const files = [], lines = [], differences = [], origins = new Set();
  const tables = new Map(), geo = new Map();
  const stem = s => String(s || "data").split(/[\\/]/).pop().replace(/\.[^.]*$/, "").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "data";
  function unique(file) {
    const name = stem(file);
    const base = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? "_" + name : name;
    let candidate = base + ".csv";
    for (let i = 2; files.some(f => f.name.toLowerCase() === candidate.toLowerCase()); i++) candidate = base + "_" + i + ".csv";
    return candidate;
  }
  function put(table, file) {
    const variable = ".input" + (files.length + 1);
    const snap = tableSnapshot(table, unique(file), variable);
    lines.push(...snap.lines);
    files.push(snap.file);
    return variable;
  }
  function bind(d) {
    if (!d?.table) missing();
    if (!tables.has(d.id)) {
      if (d.builtin) origins.add(d.builtin);
      tables.set(d.id, put(d.table, d.edited ? d.editedFile : d.file ?? d.name));
    }
    return { ...d, expr: tables.get(d.id), path: null };
  }
  const dependencies = new Set(["ape"]);
  for (const [index, panel] of spec.panels.entries()) {
    const cfg = panel.config;
    if (panel.type === "map") {
      if (cfg.basemap === "osm") {
        cfg.basemap = "offline";
        differences.push(t("dv.offline"));
      }
      for (const l of cfg.layers) {
        if (!l.src) {
          l.source.data = bind(l.source.data);
          continue;
        }
        const g = geoHub.get(l.src.id);
        if (!g || g.status !== "ready" || g.derived) missing();
        dependencies.add("terra");
        if (!geo.has(g.id)) {
          const originals = g.fileObjs ?? [g.file];
          if (!originals.length || originals.some(f => !f) || originals.reduce((n, f) => n + f.size, 0) > 512 * 1024 ** 2) missing();
          for (const f of originals) {
            const ext = f.name.match(/\.(shp|shx|dbf|prj|cpg|tiff?|zip)$/i)?.[0].toLowerCase();
            if (!ext) missing();
            const path = "geo" + (index + 1) + "_" + (cfg.layers.indexOf(l) + 1) + ext;
            files.push({ name: path, bytes: new Uint8Array(await f.arrayBuffer()) });
            if (/^\.(shp|tiff?|zip)$/.test(ext)) geo.set(g.id, path);
          }
        }
        if (!geo.has(g.id)) missing();
        l.src = { ...l.src, portable: true, path: geo.get(g.id), files: [geo.get(g.id)] };
      }
      continue;
    }
    const app = apps.get(panel.id);
    for (const issue of cfg.source.issues ?? []) {
      differences.push(String(issue).replace(/(?:[A-Za-z]:)?[/\\][^"']+/g, "[path]"));
    }
    for (const { params: st } of cfg.layers) {
      if (st?.codeData) {
        if (!st.nodes) missing();
        st.codeData = null;
      }
      if ((st?.codeLabel || st?.codeFormat) && cfg.source.kind !== "widget") missing();
    }
    const references = (cfg.collapse?.nodes.length || cfg.rotations?.length || cfg.cladeColors?.length ||
      cfg.source.reroots?.length || cfg.layers.some(l => l.params?.nodes?.length || l.params?.node != null || l.params?.pairs?.length));
    if (cfg.source.kind !== "widget" && references) {
      const tree = app.tree, labels = new Set();
      for (let v = 0; v < tree.n; v++) {
        const key = labelOf(tree, v);
        if (!key || labels.has(key)) missing();
        labels.add(key);
      }
      for (let v = tree.n; v < tree.N; v++) if (tree.nextSibling[tree.firstChild[v]] < 0) missing();
    }
    const sourceOf = s => {
      if (s.kind === "subtree") {
        if (s.parent.data) missing();
        return { ...s, parent: { ...s.parent, source: sourceOf(s.parent.source) } };
      }
      if (s.kind === "widget") {
        if (s !== cfg.source || (s.color && !cfg.branch?.colorBy && !cfg.branch?.color)) missing();
        return { ...s, ...widgetTree(app, put, lines, cfg.layers), color: null };
      }
      if (!s.newick) missing();
      if (s.example) origins.add(s.example);
      if (s.name === "showcase.nwk" && panel.datasets.some(d => d.example?.startsWith("showcase_"))) origins.add("Simulated traits, seed 2025");
      const ext = ({ nexus: "nex", phyloxml: "xml", nextstrain: "json", jplace: "jplace" })[s.format] ?? "nwk";
      const file = "tree" + (index + 1) + "." + ext;
      files.push({ name: file, text: s.newick });
      if (s.format || s.newick.includes("[")) dependencies.add("treeio");
      const quoted = !s.format && s.newick.includes("'");
      return { ...s, name: file, newick: null, example: null, color: null, quoted, format: s.format || "newick" };
    };
    cfg.source = sourceOf(cfg.source);
    const byId = new Map(panel.datasets.map(d => [d.id, d]));
    const expr = id => bind(byId.get(panel.hubOf[id])).expr;
    cfg.joins = cfg.joins.map(j => ({ ...j, expr: expr(j.id), path: null }));
    for (const [id, d] of Object.entries(cfg.extraData ?? {})) {
      if (cfg.rename?.table === id || cfg.layers.some(l => l.visible !== false && l.params?.data === id && (l.type.startsWith("extra_") || l.type === "node_pie"))) {
        cfg.extraData[id] = { ...d, expr: expr(id), path: null };
      } else delete cfg.extraData[id];
    }
    panel.datasets = panel.datasets.filter(d => tables.has(d.id)).map(bind);
  }
  for (const link of spec.links) link.data = bind(link.data);
  const base = /^[a-z][a-z0-9_-]{0,79}$/i.test(name) ? name : "plot";
  const { code, notes } = generateScript(figureMode ? spec : spec.panels[0].config, base + ".pdf", { preview: false });
  differences.push(...notes.map(n => t(`code.note.${n}`)));
  if (differences.length && !window.confirm(differences.join("\n") + "\n" + t("dv.proceed"))) return null;
  const script = code.replace("library(taijitree)", () => ["library(taijitree)", "options(device = function(...) grDevices::pdf(NULL, ...))", "", ...lines].join("\n"));
  const text = [
    "TaiJiTree Studio " + version, "Extract all files. In this folder run:", 'Rscript --vanilla "' + base + '.R"',
    "Output: " + base + ".pdf", "R >= 4.1, taijitree " + version + " (including Imports), " + [...dependencies].join(", "),
    "Install dependencies before running. GitHub repository: Victory-Hugo/TaiJiTree",
    "Use the indicated package version. For an archived source package, run R CMD INSTALL taijitree_" + version + ".tar.gz with Imports already installed.",
    "Applied plot only. Paths are relative. CSV snapshots use the types and missing tokens specified in the script.",
    "The separate script uses original paths or objects. Save the full project to resume Studio editing.",
    "User inputs retain their original terms. Review all included data before sharing.",
    ...files.map(f => f.name), ...differences,
  ];
  if (origins.size && typeof __NOTICES__ !== "undefined") {
    text.push("Example inputs (possibly edited): " + [...origins].join(", "), __NOTICES__.sources);
    if ([...origins].some(s => /^(bacteria|virus)_/.test(s))) text.push(__NOTICES__.sa);
    if ([...origins].some(s => /^life_/.test(s))) text.push(__NOTICES__.by);
  }
  return [{ name: base + ".R", text: script }, ...files, { name: "README.txt", text: text.join("\n") + "\n" }];
}
