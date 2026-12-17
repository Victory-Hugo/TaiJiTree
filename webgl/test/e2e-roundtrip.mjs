import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generateR } from "../src/rcode.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-roundtrip-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const setup = `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(11)
tr <- ape::rtree(1500)
nodes <- data.frame(node = seq_len(1500 + tr$Nnode), grp = rep(c("a", "b", "c", "d"), length.out = 1500 + tr$Nnode))
`;
const layouts = { rectangular: "add_rectangular_tree", fan: "add_fan_tree", circular: "add_circular_tree", ape: "add_ape_tree", radial: "add_radial_tree", inward_circular: "add_inward_circular_tree", slanted: "add_slanted_tree", dendrogram: "add_dendrogram_tree" };

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});

function run(script) {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
const field = (out, k) => out.split("\n").find((l) => l.startsWith(k + ":")).slice(k.length + 1).trim();

for (const [layout, fn] of Object.entries(layouts)) {
  const extra = layout === "fan" ? "open_angle = 30, " : "";
  const label = layout === "ape" ? "" : ` |> add_clade_label(node = open[2], label = "Clade \\"B\\"", bar_offset = 0.05, color = "darkred", angle = "auto", hjust = 0)`;
  const draw = `x <- taijitree(tr) |> add_extra_data(nodes) |> ${fn}(color = grp, ${extra}ladderize = TRUE, collapse_min = 15, collapse_max = 80, auto_collapse_min_tips = 200)
open <- with(x$layout_data, node[!isTip & !.is_collapsed & node != ${1501}])
open <- open[vapply(open, function(v) any(x$layout_data$isTip & x$layout_data$node %in% highlight_descendant_nodes(x$tree, v)), logical(1))]
hidden <- as.integer(names(x$collapse_state$hidden_to_collapsed)[1])
x <- x |> add_highlight(node = open[1], fill_color = "#CC6677", alpha = 0.4) |> add_highlight(node = hidden, border_color = "grey20", to_bottom = TRUE)${label} |>
  add_tip_points(color = grp, size = 1) |> add_node_points(shape = "square", color = "#3366CC") |> add_tip_labels(fontsize = 4, align = TRUE, color = "navy")`;
  const html = join(dir, `${layout}.html`);
  run(`${setup}
${draw}
htmlwidgets::saveWidget(show_webgl(x, elementId = "tt"), "${html}", selfcontained = FALSE)
`);
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    let api;
    Object.defineProperty(window, "TaijitreeWebGL", {
      configurable: true,
      get: () => api,
      set: (x) => {
        api = { ...x, mount: (...a) => ((window.__tt = x.mount(...a).app), { app: window.__tt }) };
      },
    });
  });
  await page.goto(pathToFileURL(html).href);
  await page.waitForFunction(() => window.__tt?.tree);

  const state = await page.evaluate(() => {
    const a = window.__tt;
    const ids = [];
    for (let v = a.tree.n; v < a.tree.N; v++) if (a.collapsed[v] && !a.lay.hidden[v] && v !== a.tree.root) ids.push(a.tree.nodeId[v]);
    a.renderNow(true);
    const c = document.createElement("canvas");
    c.width = a.canvas.width;
    c.height = a.canvas.height;
    const g = c.getContext("2d");
    g.drawImage(a.canvas, 0, 0);
    g.drawImage(a.overlay, 0, 0, c.width, c.height);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const hues = new Set();
    for (let i = 0; i < px.length; i += 4) {
      const [r, gg, b] = [px[i], px[i + 1], px[i + 2]];
      if (Math.max(r, gg, b) - Math.min(r, gg, b) > 60) hues.add(`${r >> 5},${gg >> 5},${b >> 5}`);
    }
    const tipPoints = a.layers.find((l) => l.type === "tip_points");
    const tg = a.built.get(tipPoints.id).group;
    const tipColors = new Set();
    for (let i = 0; i < tg.count; i++) tipColors.add(tg.rgba.slice(i * 4, i * 4 + 4).join(","));
    const config = JSON.parse(JSON.stringify(a.exportConfig()));
    const groups = a.layers.filter((l) => l.visible && a.built.get(l.id)?.group).map((l) => [a.built.get(l.id).group.count, a.built.get(l.id).group.shape]);
    const texts = a.layers.reduce((n, l) => n + (a.built.get(l.id)?.texts?.length ?? 0), 0);
    return { layout: a.layout, openAngle: a.openAngle, ids: ids.sort((p, q) => p - q), colored: hues.size, source: a.source, config, texts, groups, tipColors: tipColors.size };
  });
  assert.equal(state.layout, layout);
  assert.equal(state.openAngle, layout === "fan" ? 30 : 15);
  assert.ok(state.ids.length > 0, `${layout}: 应继承自动折叠结果`);
  assert.ok(state.colored >= 3, `${layout}: 分支应按分组着色（${state.colored}）`);
  const kinds = state.config.layers.map((l) => l.type);
  assert.deepEqual(kinds, ["highlight", "tree", "highlight", ...(layout === "ape" ? [] : ["clade_label"]), "tip_points", "node_points", "tip_labels"], `${layout}: 应继承图层及其叠放顺序`);
  assert.equal(state.texts, layout === "ape" ? 0 : 1);
  assert.deepEqual(state.groups.map((g) => g[1]), [16, 15], `${layout}: 点形状`);
  assert.ok(state.tipColors >= 3, `${layout}: tip 点按分组着色`);
  const labels = state.config.layers.find((l) => l.type === "tip_labels").params;
  assert.equal(labels.fontsize, 4);
  assert.ok(labels.align);

  const cfg = await page.evaluate(() => {
    const a = window.__tt;
    const { source } = a;
    return { source, layout: a.layout, openAngle: a.openAngle, wedgeMode: a.wedgeMode, h: a.collapseHeight };
  });
  const config = { ...state.config, collapse: { ...state.config.collapse, nodes: state.ids } };
  const { code } = generateR(config);
  assert.ok(code.includes(fn), code);
  if (process.env.SHOW) console.log(code.slice(0, 700));
  const cfgFile = join(dir, `${layout}.json`);
  writeFileSync(cfgFile, JSON.stringify(config));

  const out = run(`${setup}
${draw}
orig <- x
g <- NULL
${code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(")}
cat("NODES:", paste(sort(g$collapse_state$nodes), collapse = ","), "\\n")
cat("ORIG:", paste(sort(orig$collapse_state$nodes), collapse = ","), "\\n")
cat("LAYOUT:", g$layout, orig$layout, "\\n")
cat("ANGLE:", g$layout_params$open_angle, orig$layout_params$open_angle, "\\n")
cat("COLOR:", identical(g$layout_data$grp, orig$layout_data$grp), "\\n")
cat("TIPS:", identical(g$layout_data$label, orig$layout_data$label), "\\n")
sig <- function(p) vapply(p$layers, function(l) paste(l$type, l$params$node %||% "", l$params$label %||% ""), "")
cat("ANNO:", identical(sig(g), sig(orig)), length(orig$layers), "\\n")
same <- function(a, b, k) identical(a[k], b[k])
h <- suppressMessages(apply_webgl_config(orig, paste(readLines("${cfgFile}", warn = FALSE), collapse = "")))
cat("APPLY:", identical(h$collapse_state$nodes, g$collapse_state$nodes), identical(h$layout, g$layout),
    identical(h$layout_params$open_angle, g$layout_params$open_angle), identical(h$layout_data$grp, g$layout_data$grp),
    identical(sig(h), sig(g)), same(h$point_params$tip, g$point_params$tip, c("size", "shape", "color")),
    same(h$tip_label_params, g$tip_label_params, c("fontsize", "align", "color_spec")), "\\n")
cat("STY:", same(g$point_params$tip, orig$point_params$tip, c("size", "shape", "color")),
    same(g$point_params$node, orig$point_params$node, c("size", "shape", "color")),
    same(g$tip_label_params, orig$tip_label_params, c("fontsize", "align", "color", "color_spec")), "\\n")
`);
  const nodesOut = field(out, "NODES");
  assert.equal(nodesOut, state.ids.join(","), `${layout}: 重跑代码的折叠节点`);
  assert.equal(nodesOut, field(out, "ORIG"));
  const [gl, ol] = field(out, "LAYOUT").split(" ");
  assert.equal(gl, ol);
  const [ga, oa] = field(out, "ANGLE").split(" ");
  assert.equal(ga, oa);
  assert.equal(field(out, "COLOR"), "TRUE");
  assert.equal(field(out, "TIPS"), "TRUE");
  assert.equal(field(out, "ANNO"), `TRUE ${state.config.layers.length}`, `${layout}: 重跑代码的图层顺序与注释参数`);
  assert.equal(field(out, "STY"), "TRUE TRUE TRUE", `${layout}: 重跑代码的点与标签参数`);
  assert.equal(field(out, "APPLY"), "TRUE TRUE TRUE TRUE TRUE TRUE TRUE", `${layout}: apply_webgl_config() 与生成代码一致`);
  assert.deepEqual(errors, []);
  await page.close();
}
await browser.close();
console.log("round-trip e2e 通过：全部布局的 R→WebGL→R 代码一致，折叠、开口角、树序、分支颜色、注释、点与 tip 标签图层保持，apply_webgl_config() 由配置重建的对象与生成代码一致");
