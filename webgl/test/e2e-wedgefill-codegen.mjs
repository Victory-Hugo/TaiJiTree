// Starting from Studio operations: the R code generated for the fill of collapsed clades (tip colours, fixed colour, data mapping), rerun in R,
// must give the same pieces (colours and area shares) per clade as Studio, in every layout.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const dir = mkdtempSync(join(tmpdir(), "tt-wedgefill-"));
const exe = ["1217", "1208"].map((v) => join(homedir(), `.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`)).find(existsSync);

// Three clades of 12, 9 and 7 tips, a pair and two single tips; every internal node is named.
const clade = (name, n) => `(${Array.from({ length: n }, (_, i) => `${name}${i + 1}:${1 + (i % 3) * 0.5}`).join(",")})${name}:1`;
const newick = `(${clade("A", 12)},${clade("B", 9)},${clade("C", 7)},(d1:1,d2:1)D:1,e1:2,f1:2)root;`;
const tips = [...newick.matchAll(/[(,]([a-zA-Z]\d+)(?=:)/g)].map((m) => m[1]);
const internals = ["A", "B", "C", "D", "root"];
const rows = [...tips, ...internals].map((l, i) => `${l},${i % 7 === 3 ? "NA" : ((i * 37) % 100) / 10},${i % 5 === 2 ? "NA" : ["a", "b", "c", "d"][(i * 3) % 4 + (i % 2 ? 0 : 0)]},${["x", "y", "z"][i % 3]}`);
writeFileSync(join(dir, "meta.csv"), ["label,val,grp,kind", ...rows].join("\n"));
writeFileSync(join(dir, "tree.nwk"), newick);

const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
await page.evaluate((t) => window.taijitree.load(t), newick);
await page.setInputFiles("#dvImportFile", join(dir, "meta.csv"));
await page.waitForFunction(() => window.taijitree.extraData.has("t1"));

const LAYOUTS = process.env.LAYOUTS ? process.env.LAYOUTS.split(",") : ["rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape"];
const CONFIGS = {
  // Colours of the tips: a categorical mapping with missing values, a gradient, a fixed colour with a colour set on a clade.
  categorical: { branch: { data: "t1", field: "grp", palette: null, naColor: "#AA00AA" } },
  numeric: { branch: { data: "t1", field: "val", palette: "viridis", naColor: null } },
  fixed: { cladeColors: { A: "#FF0000" }, branchStatic: [0, 100, 200] },
  // A fixed colour for one clade, a data mapping for another, the colours of the tips for the third.
  mixed: { branch: { data: "t1", field: "grp", palette: null, naColor: null }, wedges: { A: { fill: "#00AA00" }, B: { fillBy: { data: "t1", field: "kind", from: "tips", palette: null, naColor: null } } } },
  mapped: { wedges: { A: { fillBy: { data: "t1", field: "grp", from: "tips", palette: "okabeito", naColor: "#445566" } }, B: { fillBy: { data: "t1", field: "val", from: "tips", summary: "median", palette: "magma", naColor: null } }, C: { fillBy: { data: "t1", field: "val", from: "node", palette: "magma", naColor: null } } } },
  sharedFill: { wedgeFill: "#334455", cladeColors: { B: "#0000FF" } },
};

const cases = [];
for (const layout of LAYOUTS) {
  for (const [name, cfg] of Object.entries(CONFIGS)) {
    await page.click(`#layoutMode button[data-value="${layout}"]`);
    const got = await page.evaluate(({ cfg }) => {
      const a = window.taijitree;
      const t = a.tree;
      const find = (label) => { for (let v = 0; v < t.N; v++) if (t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === label) return v; return -1; };
      a.expandAll();
      a.setColorBy("branch", null);
      a.setBranchColor(cfg.branchStatic ? { static: [...cfg.branchStatic, 255] } : null);
      for (const [v] of [...a.wedgeStyles]) a.setWedgeColors(v, { fill: null, fillBy: null, border: null }, { record: false });
      a.clearWedgeFill();
      for (const r of [...a.cladeColors]) a.setCladeColor(r.node, null, { record: false });
      for (const name of ["A", "B", "C"]) a.toggleCollapse(find(name));
      if (cfg.branch) a.setColorBy("branch", cfg.branch);
      for (const [name, color] of Object.entries(cfg.cladeColors ?? {})) a.setCladeColor(find(name), color, { record: false });
      for (const [name, patch] of Object.entries(cfg.wedges ?? {})) a.setWedgeColors(find(name), patch, { record: false });
      if (cfg.wedgeFill) a.setWedgeStyle({ fill: cfg.wedgeFill });
      a.renderNow(true);
      const pieces = [...a.wedgeNodes].map((v) => {
        const p = a.wedgePiecesOf(v);
        return { label: t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]), pieces: p ? p.colors.map((c, i) => ({ color: c.slice(0, 3), share: p.counts[i] / p.counts.reduce((x, y) => x + y, 0) })) : null, fixed: p ? null : a.wedgeStyleOf(v).fill };
      });
      return { pieces, legends: a.legends.map((l) => l.title) };
    }, { cfg });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    got.code = await page.textContent("#codeText");
    cases.push({ layout, name, ...got });
  }
}
assert.deepEqual(errors, [], errors.join("\n"));

writeFileSync(join(dir, "codes.json"), JSON.stringify(cases.map((c) => c.code)));
writeFileSync(
  join(dir, "run.R"),
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
codes <- jsonlite::read_json("${join(dir, "codes.json")}", simplifyVector = TRUE)
area <- function(x, y) abs(sum(x * c(y[-1], y[1]) - c(x[-1], x[1]) * y)) / 2
out <- lapply(codes, function(code) {
  g <- suppressMessages(eval(parse(text = sub("library(taijitree)", "", code, fixed = TRUE))))
  b <- ggplot2::ggplot_build(g$plot)$data
  rows <- list()
  for (i in seq_along(g$plot$layers)) {
    l <- g$plot$layers[[i]]
    if (!inherits(l$geom, "GeomPolygon") || isTRUE(is.na(l$aes_params$fill))) next
    d <- l$data
    if (!".fill" %in% names(d) && !".value" %in% names(d)) next
    d$color <- b[[i]]$fill
    rows[[length(rows) + 1L]] <- d[, c("x", "y", "group", "color")]
  }
  d <- do.call(rbind, rows)
  clade <- as.integer(sub(" .*$", "", d$group))
  nodes <- g$collapse_state$nodes
  lapply(nodes, function(nd) {
    r <- d[clade == nd, ]
    by <- split(r, r$group)
    a <- vapply(by, function(p) area(p$x, p$y), numeric(1))
    col <- vapply(by, function(p) p$color[1], "")
    tot <- tapply(a, col, sum)
    list(label = g$tree$node.label[node_index_of(g, nd) - length(g$tree$tip.label)], color = names(tot), share = as.numeric(tot) / sum(tot))
  })
})
jsonlite::write_json(out, "${join(dir, "out.json")}", auto_unbox = TRUE, null = "null", na = "null", digits = NA)
`
);
execFileSync("timeout", ["550", "Rscript", join(dir, "run.R")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
const R = JSON.parse(readFileSync(join(dir, "out.json"), "utf8"));

const hex = (c) => `#${c.map((x) => x.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const bad = [];
let compared = 0;
cases.forEach((c, i) => {
  const tag = `${c.layout}/${c.name}`;
  const rClades = R[i];
  if (rClades.length !== c.pieces.length) return bad.push(`${tag}: 折叠支系数 R ${rClades.length} ≠ Studio ${c.pieces.length}`);
  c.pieces.forEach((s, k) => {
    const r = rClades[k];
    const wanted = s.pieces ?? [{ color: rgb(s.fixed), share: 1 }];
    const gotColors = [].concat(r.color).map((h) => rgb(h));
    const gotShares = [].concat(r.share);
    if (gotColors.length !== wanted.length) return bad.push(`${tag} ${s.label}: 色块数 R ${gotColors.length} ≠ Studio ${wanted.length}`);
    wanted.forEach((w, j) => {
      // R lists the colours by first appearance in its own order; match by colour.
      const m = gotColors.findIndex((rc) => rc.every((v, q) => Math.abs(v - w.color[q]) <= 4));
      if (m < 0) return bad.push(`${tag} ${s.label}: 颜色 ${hex(w.color)} 在 R 中不存在 (${gotColors.map(hex).join(",")})`);
      const tol = ["fan", "circular", "inward_circular", "radial"].includes(c.layout) ? 0.012 : 1e-6;
      if (Math.abs(gotShares[m] - w.share) > tol) bad.push(`${tag} ${s.label}: 颜色 ${hex(w.color)} 面积占比 R ${gotShares[m]} ≠ Studio ${w.share}`);
      compared++;
    });
  });
});
assert.deepEqual(bad, [], bad.slice(0, 15).join("\n"));
console.log(`ok ${cases.length} 组配置，${compared} 个折叠色块的颜色与面积占比在 R 与 Studio 中一致`);
await browser.close();
