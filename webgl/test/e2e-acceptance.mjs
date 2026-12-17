// Combined acceptance: node pies, peripheral lines, peripheral boxplots and peripheral heatmaps, tiles, bars, points, node labels and the coordinate reference grid used together.
// For each layout the R object enters Studio through show_webgl(); layer order, tracks and scales, legends, pie centres and sectors,
// and the number of boxes and lines are checked; SVG / PDF are exported; the R code generated from the Studio config is rerun in R with apply_webgl_config()
// and records, tracks and scales are compared layer by layer.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generateR } from "../src/rcode.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-accept-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const setup = `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(41)
tr <- ape::rtree(60)
tr$tip.label <- paste0("s", 1:60)
tr$node.label <- paste0("n", 1:59)
meta <- data.frame(label = tr$tip.label, dN = round(runif(60), 3), dS = round(runif(60), 3),
                   pop = sample(c("A", "B", "C"), 60, TRUE), abundance = round(runif(60, 0, 50)))
comp <- data.frame(label = rep(tr$tip.label, each = 2), part = rep(c("x", "y"), 60), n = round(runif(120, 1, 9)))
gc <- data.frame(label = tr$tip.label, gc = round(runif(60, 10, 40), 2))
gc$gc[c(7, 33)] <- NA
raw <- data.frame(label = rep(tr$tip.label, each = 6), y = round(rnorm(360, 25, 6), 2))
pies <- data.frame(node = 61:119, A = sample(0:9, 59, TRUE), B = sample(1:9, 59, TRUE), C = sample(0:5, 59, TRUE))
mrca <- data.frame(tips = c("s1,s2", "s10;s20", "s30|s31|s40"), state = c("p", "q", "p"), w = c(2, 3, 1))
`;
const EXTRA_LAYOUTS = ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial"];
const layouts = [...EXTRA_LAYOUTS, "inward_circular", "ape"];
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
function run(script) {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000 });
}

// Summary printed by R for an object: layer types, tracks / limits of outer layers, pie records and box records.
const SUMMARY = `
summ <- function(p) {
  types <- vapply(p$layers, function(l) l$type, "")
  ex <- extra_entries(p)
  pies <- Filter(function(l) l$type == "node_pie", p$layers)
  boxes <- Filter(function(l) l$type == "extra_boxplot", p$layers)
  lines <- Filter(function(l) l$type == "extra_line", p$layers)
  list(
    types = types,
    tracks = lapply(p$layers[ex], function(l) c(l$params$track, if (!is.null(l$params$track_limits)) signif(l$params$track_limits, 9))),
    pies = lapply(pies, function(l) { r <- l$params$records; paste(r$node, as.character(r$category), signif(r$fraction, 9)) }),
    pie_colors = lapply(pies, function(l) unname(toupper(l$params$colors))),
    boxes = lapply(boxes, function(l) { r <- l$params$records; paste(r$node, signif(r$ymin, 9), signif(r$middle, 9), signif(r$ymax, 9)) }),
    lines = lapply(lines, function(l) nrow(p$plot$layers[[l$params$layer_index[["main"]]]]$data)),
    legends = sort(unique(vapply(p$plot$scales$scales, function(s) if (is.character(s$name)) s$name else "", "")))
  )
}
`;

const results = [];
for (const layout of layouts) {
  const extra = EXTRA_LAYOUTS.includes(layout);
  const grid = !["ape"].includes(layout);
  const draw = `x <- suppressMessages(taijitree(tr, verbose = FALSE) |> add_extra_data(meta, by = "label", quiet = TRUE) |> add_${layout}_tree(show_all_tip = TRUE, ladderize = FALSE))
${grid ? "x <- x |> add_scale_grid()" : ""}
x <- x |> add_node_labels(fontsize = 3)
${extra ? `x <- suppressWarnings(x |>
  add_extra_heatmap(columns = c("dN", "dS"), palette = "viridis") |>
  add_extra_tile(value = pop, palette = "Set2") |>
  add_extra_absolute_bar(data = comp, value = n, color = part, palette = "metro", track = 3) |>
  add_extra_point(value = abundance, color = pop, track = 3) |>
  add_extra_tip_connect_line(value = gc, data = gc, closed = TRUE, axis = TRUE) |>
  add_extra_boxplot(value = y, data = raw, alpha = 0.5, grid = TRUE))` : ""}
x <- x |> add_node_pie(pies, columns = c("A", "B", "C"), size = 3) |>
  add_node_pie(mrca, tips = "tips", category = state, value = w, palette = c(p = "#D95F02", q = "#1B9E77"), size = 5)`;
  const html = join(dir, `${layout}.html`);
  run(`${setup}
${draw}
htmlwidgets::saveWidget(show_webgl(x, elementId = "tt", gui = TRUE), "${html}", selfcontained = FALSE)
${SUMMARY}
jsonlite::write_json(summ(x), "${join(dir, `${layout}-orig.json`)}", auto_unbox = FALSE, digits = NA)
pc <- lapply(Filter(function(l) l$type == "node_pie", x$layers), function(l) { d <- x$plot$layers[[l$params$layer_index]]$data; list(node = d$.node, x = d$x, y = d$y) })
jsonlite::write_json(list(pies = pc, depth = extra_tree_depth(x)), "${join(dir, `${layout}-coords.json`)}", auto_unbox = TRUE, digits = NA)
`);
  const orig = JSON.parse(readFileSync(join(dir, `${layout}-orig.json`), "utf8"));
  const coords = JSON.parse(readFileSync(join(dir, `${layout}-coords.json`), "utf8"));

  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    let api;
    Object.defineProperty(window, "TaijitreeWebGL", {
      configurable: true,
      get: () => api,
      set: (x) => {
        api = { ...x, mountGui: (...a) => {
          const m = x.mountGui(...a);
          window.__tt = m.app;
          return m;
        } };
      },
    });
  });
  await page.goto(pathToFileURL(html).href);
  await page.waitForFunction(() => window.__tt?.tree);
  const st = await page.evaluate(() => {
    const a = window.__tt;
    a.renderNow(true);
    const layers = a.layers.map((l) => {
      const b = a.built.get(l.id);
      return { type: l.type, error: b?.error?.code ?? null, track: b?.track ?? null, limits: b?.limits ?? null, pies: b?.pies ? { node: Array.from(b.pies.pieNode, (v) => a.tree.nodeId[v]), first: Array.from(b.pies.pieFirst), center: Array.from(b.pies.center) } : null, boxes: b?.fill && l.type === "extra_boxplot" ? b.fill.cells.length : null };
    });
    const legends = a.legends.map((l) => l.title);
    return { layers, legends, config: JSON.parse(JSON.stringify(a.exportConfig())), composed: a.composed };
  });
  // Layer order: the same sequence of layers as the R object (tree first, as R draws it).
  const studioTypes = st.layers.map((l) => l.type);
  assert.deepEqual(studioTypes, orig.types, `${layout}: layer order`);
  for (const l of st.layers) assert.equal(l.error, null, `${layout}: ${l.type} draws`);
  // Tracks and value scales match R.
  const studioTracks = st.layers.filter((l) => l.type.startsWith("extra_")).map((l) => [l.track, ...(l.limits ?? [])]);
  assert.equal(studioTracks.length, orig.tracks.length, `${layout}: outer layers`);
  studioTracks.forEach((t, i) => {
    assert.equal(t[0], orig.tracks[i][0], `${layout}: track ${i}`);
    for (let k = 1; k < orig.tracks[i].length; k++) assert.ok(Math.abs(t[k] - orig.tracks[i][k]) < 1e-9, `${layout}: limits ${i}`);
  });
  // Legends: every R scale title of the new and outer layers is in Studio's legend list.
  for (const title of orig.legends.filter((x) => ["category", "state", "dN", "dS", "value", "pop", "part"].includes(x))) assert.ok(st.legends.includes(title), `${layout}: legend ${title} in ${st.legends}`);
  // Pie centres sit on R's node coordinates.
  const toR = (x, y) => (layout === "rectangular" || layout === "slanted" ? [x, y + 1] : layout === "dendrogram" ? [x + 1, coords.depth - y] : [x, -y]);
  st.layers.filter((l) => l.type === "node_pie").forEach((l, i) => {
    const ref = coords.pies[i];
    const at = new Map(ref.node.map((v, k) => [v, [ref.x[k], ref.y[k]]]));
    l.pies.node.forEach((v, q) => {
      const s = l.pies.first[q];
      const [x, y] = toR(l.pies.center[s * 2], l.pies.center[s * 2 + 1]);
      const want = at.get(v);
      assert.ok(want && Math.abs(x - want[0]) < 1e-4 && Math.abs(y - want[1]) < 1e-4, `${layout}: pie ${v} at ${x},${y} vs ${want}`);
    });
  });
  // Vector exports through the widget GUI: pies, boxes and lines are in the SVG, the PDF is written.
  const saved = async (button) => {
    await page.click("#exportMenu");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click(button)]);
    const file = join(dir, `${layout}-${dl.suggestedFilename()}`);
    await dl.saveAs(file);
    return file;
  };
  const svg = readFileSync(await saved("#exportSvg"), "utf8");
  assert.match(svg, /#D95F02/i, `${layout}: MRCA pie colour in the SVG`);
  if (extra) {
    assert.match(svg, /#4682B4/i, `${layout}: line colour in the SVG`);
    assert.match(svg, /#4D4D4D/i, `${layout}: box line colour in the SVG`);
  }
  assert.equal(readFileSync(await saved("#exportPdf")).subarray(0, 4).toString(), "%PDF");
  assert.deepEqual(errors, [], `${layout}: page errors`);

  // R code generated from the Studio configuration, and apply_webgl_config(), reproduce the R object.
  const { code, notes } = generateR(st.config);
  const cfgFile = join(dir, `${layout}.json`);
  writeFileSync(cfgFile, JSON.stringify(st.config));
  run(`${setup}
${draw}
orig <- x
${SUMMARY}
g <- NULL
${code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(").replace(/^tree <- .*\n/m, "")}
h <- suppressWarnings(suppressMessages(apply_webgl_config(orig, paste(readLines("${cfgFile}", warn = FALSE), collapse = ""))))
jsonlite::write_json(list(code = summ(g), apply = summ(h)), "${join(dir, `${layout}-re.json`)}", auto_unbox = FALSE, digits = NA)
`);
  const re = JSON.parse(readFileSync(join(dir, `${layout}-re.json`), "utf8"));
  for (const which of ["code", "apply"]) {
    const r = re[which];
    for (const k of ["types", "tracks", "pies", "pie_colors", "boxes", "lines"]) assert.deepEqual(r[k], orig[k], `${layout}: ${which} reproduces ${k}`);
  }
  results.push({ layout, layers: studioTypes.length, notes });
  await page.close();
}
await browser.close();
console.log(`综合验收 e2e 通过：${results.map((r) => `${r.layout}（${r.layers} 层）`).join("、")}；图层顺序、轨道与刻度、图例、饼图中心、R 代码与 apply_webgl_config() 重跑结果一致`);
