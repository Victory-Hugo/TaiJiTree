import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-mapping-r-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
const setup = `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(21)
tr <- ape::rtree(3000)
n <- 3000 + tr$Nnode
nodes <- data.frame(node = seq_len(n), dnds = runif(n, 0, 2),
                    grp = factor(sample(c("alpha", "beta", "gamma", "delta"), n, TRUE), levels = c("delta", "gamma", "beta", "alpha")),
                    flag = sample(c(TRUE, FALSE), n, TRUE))
nodes$dnds[seq(5, n, 13)] <- NA
nodes$grp[seq(7, n, 17)] <- NA
`;
const draw = `x <- taijitree(tr) |> add_extra_data(nodes, quiet = TRUE) |>
  add_circular_tree(color = dnds, palette = "magma", na_color = "#00AA00", continuous = FALSE, show_all_tip = TRUE) |>
  add_tip_points(color = grp, palette = "okabeito", na_color = "#FF00FF") |>
  add_node_points(color = flag, palette = c("#111111", "#EEEEEE")) |>
  add_tip_labels(color = grp, palette = "okabeito", na_color = "#FF00FF") |>
  adjust_legend_position("left")`;
const html = join(dir, "w.html");
run(`${setup}
${draw}
htmlwidgets::saveWidget(show_webgl(x, gui = TRUE, elementId = "tt"), "${html}", selfcontained = FALSE)
`);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript(() => {
  let api;
  Object.defineProperty(window, "TaijitreeWebGL", {
    configurable: true,
    get: () => api,
    set: (x) => {
      api = { ...x, mountGui: (...a) => ((window.__tt = x.mountGui(...a).app), { app: window.__tt, resize() {}, destroy() {} }) };
    },
  });
});
await page.goto(pathToFileURL(html).href);
await page.waitForFunction(() => window.__tt?.tree);

const state = await page.evaluate(() => {
  const a = window.__tt;
  const copy = (x) => (x ? Array.from(x) : null);
  const P = (type) => a.layers.find((l) => l.type === type).params;
  const typeOf = (k) => (k === "branch" ? k : a.layers.find((l) => l.id === k).type);
  const before = {
    branch: copy(a.branchColor?.rgba),
    tipPoints: copy(P("tip_points").rgba),
    nodePoints: copy(P("node_points").rgba),
    tipLabels: copy(P("tip_labels").rgba),
  };
  const legends = a.legends.map((l) => [l.kind, l.title, l.keys.map(typeOf).join("+")]);
  a.remap(true);
  const after = {
    branch: copy(a.branchColor?.rgba),
    tipPoints: copy(P("tip_points").rgba),
    nodePoints: copy(P("node_points").rgba),
    tipLabels: copy(P("tip_labels").rgba),
  };
  return { before, after, legends, cols: [...a.meta.columns.keys()], legend: a.legend, n: a.tree.n, N: a.tree.N, specs: [a.branchSpec, P("tip_points").colorBy, P("node_points").colorBy] };
});
assert.deepEqual(state.cols.sort(), ["dnds", "flag", "grp"]);
assert.equal(state.legend.position, "left");
// Tip points and tip labels map grp with the same palette: one colour scale, one legend (as in R).
assert.deepEqual(state.legends, [["continuous", "dnds", "branch"], ["discrete", "grp", "tip_points+tip_labels"], ["discrete", "flag", "node_points"]]);
assert.equal(state.specs[0].palette, "magma");
assert.equal(state.specs[0].continuous, false, "R 以 continuous = FALSE 绘制时不渐变");
assert.equal(await page.evaluate(() => window.__tt.branchColor.gradient), null);

// The front-end mapping engine agrees node by node with the R ggplot colour scale (comparing only nodes actually drawn by each layer).
const scope = { branch: [0, state.N], tipPoints: [0, state.n], tipLabels: [0, state.n], nodePoints: [state.n, state.N] };
for (const [key, [lo, hi]] of Object.entries(scope)) {
  const b = state.before[key];
  const a = state.after[key];
  assert.ok(b && a, `${key}: 缺少颜色`);
  let worst = 0;
  for (let v = lo; v < hi; v++) for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(b[v * 4 + k] - a[v * 4 + k]));
  if (worst > 3) {
    const bad = [];
    for (let v = lo; v < hi && bad.length < 5; v++) if (Math.abs(b[v * 4] - a[v * 4]) > 3 || Math.abs(b[v * 4 + 1] - a[v * 4 + 1]) > 3) bad.push([v, b.slice(v * 4, v * 4 + 4), a.slice(v * 4, v * 4 + 4)]);
    console.log(key, JSON.stringify(bad));
  }
  assert.ok(worst <= 3, `${key}: 最大通道差 ${worst}`);
}

// The generated R code can be rerun in R and gives the same mapped colours as the original R object.
await page.waitForSelector("#codeText");
const code = (await page.textContent("#codeText")).replace(/^library\(taijitree\)\n/, "");
assert.match(code, /color = dnds, palette = "magma", na_color = "#00AA00".*continuous = FALSE/);
assert.match(code, /add_tip_points\(color = grp, palette = "okabeito", na_color = "#FF00FF"\)/);
assert.match(code, /add_node_points\(color = flag, palette = c\("#111111", "#EEEEEE"\)\)/);
assert.match(code, /adjust_legend_position\("left"\)/);
const out = run(`${setup}
${draw}
g <- ${code}
col <- function(p, i) {
  d <- ggplot2::ggplot_build(p$plot)$data[[i]]
  d[[grep("^colour", names(d), value = TRUE)[1]]]
}
same <- c(
  branch = identical(col(g, 1), col(x, 1)),
  tip = identical(col(g, g$point_params$tip$layer_index), col(x, x$point_params$tip$layer_index)),
  node = identical(col(g, g$point_params$node$layer_index), col(x, x$point_params$node$layer_index)),
  labels = identical(col(g, g$tip_label_params$layer_index), col(x, x$tip_label_params$layer_index)),
  legend = identical(g$legend_position, x$legend_position)
)
cat(paste(names(same), same, collapse = " "), "\n")
`);
assert.match(out, /branch TRUE tip TRUE node TRUE labels TRUE legend TRUE/, out);

// R default continuous = TRUE: Studio inherits the gradient along branches, the generated code does not write continuous, and after rerunning in R the gradient layers have the same colours.
const html2 = join(dir, "w2.html");
const draw2 = `x <- taijitree(tr) |> add_extra_data(nodes, quiet = TRUE) |> add_slanted_tree(color = dnds, palette = "viridis", show_all_tip = TRUE)`;
run(`${setup}
${draw2}
htmlwidgets::saveWidget(show_webgl(x, gui = TRUE, elementId = "tt"), "${html2}", selfcontained = FALSE)
`);
await page.goto(pathToFileURL(html2).href);
await page.waitForFunction(() => window.__tt?.tree && window.__tt.branchColor);
const g2 = await page.evaluate(() => ({ continuous: window.__tt.branchSpec.continuous, gradient: !!window.__tt.branchColor.gradient }));
assert.deepEqual(g2, { continuous: true, gradient: true });
await page.waitForSelector("#codeText");
const code2 = (await page.textContent("#codeText")).replace(/^library\(taijitree\)\n/, "");
assert.match(code2, /add_slanted_tree\(color = dnds, palette = "viridis"/);
assert.doesNotMatch(code2, /continuous/);
const out2 = run(`${setup}
${draw2}
g <- ${code2}
col <- function(p) {
  d <- ggplot2::ggplot_build(p$plot)$data[[1]]
  d[[grep("^colour", names(d), value = TRUE)[1]]]
}
cat("gradient", identical(col(g), col(x)), nrow(ggplot2::ggplot_build(g$plot)$data[[1]]), "\n")
`);
assert.match(out2, /gradient TRUE \d{5,}/, out2);
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-mapping-r ok");
