// Starting from Studio operations: the R code generated for each layout and mapping type, rerun in R, must give the same layer colours and legends as Studio.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";
import { generate } from "../tools/trees.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const dir = mkdtempSync(join(tmpdir(), "tt-codegen-"));
const exe = ["1217", "1208"]
  .map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`))
  .find(existsSync);

let k = 0;
const newick = generate("random", 240, 5).replace(/\)(?=[:,);])/g, () => `)n${++k}`);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), newick);

const labels = await page.evaluate(() => {
  const a = window.taijitree;
  return Array.from({ length: a.tree.n + 1 }, (_, i) => a.tree.labelText.slice(a.tree.labelOff[i], a.tree.labelOff[i + 1]));
});
const all = [...newick.matchAll(/[(,)]([A-Za-z]\w*)(?=[:,);])/g)].map((m) => m[1]);
const rows = all.map((l, i) => `${l},${i % 9 === 0 ? "NA" : ((i * 37) % 100) / 10},${i % 11 === 0 ? "NA" : ["a", "b", "c", "d"][(i * 7) % 4]},${i % 13 === 0 ? "NA" : i % 3 === 0}`);
writeFileSync(join(dir, "meta.csv"), ["label,val,grp,flag", ...rows].join("\n"));
await page.setInputFiles("#dvImportFile", join(dir, "meta.csv"));
await page.waitForFunction(() => window.taijitree.extraData.has("t1"));

const LAYOUTS = ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"];
const spec = (field, palette = null, naColor = null) => ({ data: "t1", field, palette, naColor });
const CONFIGS = {
  // Different fields, palettes and missing colours; tip points and labels of a categorical field share a colour scale.
  mixed: { branch: { ...spec("val", "viridis", "#FF00FF"), continuous: false }, tipPoints: spec("grp", "okabeito", "#00AA00"), tipLabels: spec("grp", "okabeito", "#00AA00"), nodePoints: spec("flag", ["#111111", "#EEEEEE"]) },
  // Default palette of the same field: identical continuous mappings are merged into one scale.
  shared: { branch: { ...spec("grp"), continuous: false }, tipPoints: spec("grp"), nodePoints: spec("grp"), tipLabels: spec("grp") },
  // A disabled layer takes no part in the scale: a tip point disabled in between must not split the sharing of branches and node points.
  offLayer: { branch: { ...spec("val", "magma"), continuous: false }, tipPoints: spec("grp"), nodePoints: spec("val", "magma"), tipLabels: null, off: ["tipPoints"] },
  // Changing the palette of only one layer of the same field gives an independent scale.
  split: { branch: null, tipPoints: spec("val", "viridis"), nodePoints: spec("val", "magma"), tipLabels: spec("val", "viridis") },
};

const cases = [];
for (const layout of LAYOUTS) {
  for (const [name, cfg] of Object.entries(CONFIGS)) {
    await page.click(`#layoutMode button[data-value="${layout}"]`);
    const got = await page.evaluate(
      ([cfg]) => {
        const a = window.taijitree;
        a.setColorBy("branch", null);
        for (const key of ["tipPoints", "nodePoints", "tipLabels"]) {
          window.tt.style(key, { on: false });
          if (window.tt.layer(key)) a.setColorBy(window.tt.layer(key).id, null);
        }
        if (cfg.branch) a.setColorBy("branch", cfg.branch);
        for (const key of ["tipPoints", "nodePoints", "tipLabels"]) {
          if (!cfg[key]) continue;
          window.tt.style(key, { on: true });
          a.setColorBy(window.tt.layer(key).id, cfg[key]);
        }
        for (const key of cfg.off ?? []) window.tt.style(key, { on: false });
        a.remap(true);
        const rgba = (x) => (x ? Array.from(x) : null);
        return {
          code: document.getElementById("codeText").textContent,
          legends: a.legends.map((l) => [l.title, l.kind]),
          n: a.tree.n,
          N: a.tree.N,
          branch: rgba(a.branchColor?.rgba),
          tipPoints: window.tt.on("tipPoints") ? rgba(window.tt.params("tipPoints").rgba) : null,
          nodePoints: window.tt.on("nodePoints") ? rgba(window.tt.params("nodePoints").rgba) : null,
          tipLabels: window.tt.on("tipLabels") ? rgba(window.tt.params("tipLabels").rgba) : null,
        };
      },
      [cfg]
    );
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    got.code = await page.textContent("#codeText");
    cases.push({ layout, name, ...got });
  }
}
assert.deepEqual(errors, [], errors.join("\n"));

const script = join(dir, "run.R");
writeFileSync(
  script,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
codes <- jsonlite::read_json("${join(dir, "codes.json")}", simplifyVector = TRUE)
tips <- ape::read.tree("${join(dir, "tree.nwk")}")$tip.label
hex <- function(d) {
  col <- d[[grep("^colour", names(d), value = TRUE)[1]]]
  toupper(grDevices::rgb(t(grDevices::col2rgb(col)), maxColorValue = 255))
}
out <- lapply(codes, function(code) {
  g <- suppressMessages(eval(parse(text = code)))
  b <- ggplot2::ggplot_build(g$plot)$data
  nm <- vapply(g$plot$scales$scales, function(s) format(s$name), "")
  tipcols <- function(i) {
    if (is.null(i)) return(NULL)
    d <- b[[i]]
    list(label = tips, color = hex(d))
  }
  list(legends = nm[nzchar(nm)],
       branch = unique(hex(b[[1]])),
       tipPoints = tipcols(g$point_params$tip$layer_index),
       tipLabels = tipcols(g$tip_label_params$layer_index),
       nodePoints = if (is.null(g$point_params$node$layer_index)) NULL else hex(b[[g$point_params$node$layer_index]]))
})
jsonlite::write_json(out, "${join(dir, "out.json")}", auto_unbox = TRUE, null = "null", na = "null")
`
);
writeFileSync(join(dir, "tree.nwk"), newick);
writeFileSync(join(dir, "codes.json"), JSON.stringify(cases.map((c) => c.code)));
execFileSync("timeout", ["550", "Rscript", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
const R = JSON.parse(await (await import("node:fs/promises")).readFile(join(dir, "out.json"), "utf8"));

const rgb = (hexStr) => [1, 3, 5].map((i) => parseInt(hexStr.slice(i, i + 2), 16));
const close = (a, b, tol = 4) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const bad = [];
cases.forEach((c, i) => {
  const r = R[i];
  const tag = `${c.layout}/${c.name}`;
  const fail = (msg) => bad.push(`${tag}: ${msg}`);
  const rl = [].concat(r.legends);
  if (JSON.stringify(rl) !== JSON.stringify(c.legends.map((l) => l[0]))) fail(`图例 R ${JSON.stringify(rl)} ≠ Studio ${JSON.stringify(c.legends.map((l) => l[0]))}`);
  for (const key of ["tipPoints", "tipLabels"]) {
    const s = c[key];
    const t = r[key];
    if (!s !== !t) return fail(`${key} 存在性不一致`);
    if (!s) continue;
    const byLabel = new Map(t.label.map((l, j) => [l, rgb([].concat(t.color)[j])]));
    let worst = 0;
    for (let v = 0; v < c.n; v++) {
      const want = byLabel.get(labels[v]);
      if (!want) return fail(`${key} 缺少 ${labels[v]}`);
      worst = Math.max(worst, ...want.map((x, q) => Math.abs(x - s[v * 4 + q])));
    }
    if (worst > 3) fail(`${key} 最大通道差 ${worst}`);
  }
  if (c.nodePoints || r.nodePoints) {
    const s = [];
    for (let v = c.n; v < c.N; v++) s.push(Array.from(c.nodePoints.slice(v * 4, v * 4 + 3)));
    const t = [].concat(r.nodePoints).map(rgb);
    const key = (x) => x[0] * 3 + x[1] * 5 + x[2];
    s.sort((x, y) => key(x) - key(y));
    t.sort((x, y) => key(x) - key(y));
    if (process.env.DBG && i === Number(process.env.DBG)) { const h = (a) => Object.entries(a.reduce((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})); console.log(c.name, JSON.stringify(h(s.map(String))), JSON.stringify(h(t.map(String)))); }
    if (s.length !== t.length) fail(`nodePoints 数量 ${s.length} ≠ ${t.length}`);
    else if (!s.every((x, j) => close(x, t[j], 6))) fail(`nodePoints 颜色分布不一致 ${JSON.stringify(s.map((x, j) => (close(x, t[j], 6) ? null : [j, x, t[j]])).filter(Boolean).slice(0, 3))}`);
  }
  if (c.branch) {
    const t = [].concat(r.branch).map(rgb);
    const s = new Set();
    for (let v = 0; v < c.N - 1; v++) s.add(Array.from(c.branch.slice(v * 4, v * 4 + 3)).join());
    const sv = [...s].map((x) => x.split(",").map(Number));
    const lone = (x, set) => set.some((y) => close(x, y, 6));
    if (!sv.every((x) => lone(x, t)) || !t.every((x) => lone(x, sv))) fail("branch 颜色集合不一致");
  }
});
assert.deepEqual(bad, [], bad.slice(0, 12).join("\n"));
await browser.close();
console.log(`e2e-mapping-codegen ok：${cases.length} 个组合（8 布局 × ${Object.keys(CONFIGS).length} 种映射）的 Studio 颜色、图例与 R 重跑结果一致`);
