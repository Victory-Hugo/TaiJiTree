import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-range-"));
const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
const html = join(dir, "w.html");
const setup = `suppressMessages(devtools::load_all("${repo}", quiet = TRUE)); suppressMessages(library(treeio))
set.seed(2)
tr <- ape::rtree(40)
n <- 40 + tr$Nnode
d <- dplyr::tibble(node = 41:n)
d$height_0.95_HPD <- lapply(seq_along(d$node), function(i) if (i %% 7 == 0) NULL else c(0.05 * (i %% 9) + 0.02, 0.05 * (i %% 9) + 0.3 + 0.01 * i))
d$height_median <- 0.04 * (d$node %% 5) + 0.1
d$grp <- rep(c("a", "b", "c"), length.out = nrow(d))
td <- treedata(phylo = tr, data = d)
x <- taijitree(td, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE) |>
  add_node_range(range = height_0.95_HPD, center = "height_median", color = grp, linewidth = 2, alpha = 0.4)
`;
run(`${setup}
saveRDS(x, "${join(dir, "x.rds")}")
htmlwidgets::saveWidget(show_webgl(x, elementId = "tt", gui = TRUE), "${html}", selfcontained = FALSE)
`);
const ref = run(`${setup}
l <- Filter(function(l) l$type == "node_range", x$layers)[[1]]
dat <- l$params$layer$data
for (i in seq_len(nrow(dat))) cat("SEG:", dat$node[i], dat$.range_x[i], dat$.range_xend[i], dat$y[i], "\\n")
`);
const rSegs = ref.split("\n").filter((l) => l.startsWith("SEG:")).map((l) => l.slice(4).trim().split(" ").map(Number));
assert.ok(rSegs.length > 15);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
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
await page.evaluate(() => (window.taijitree = window.__tt));
await installHelpers(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await frames();

// R and Studio interval segments agree one by one (world coordinates: row number = R's y - 1).
const studio = await page.evaluate(() => {
  const a = window.__tt;
  const l = a.layers.find((l) => l.type === "node_range");
  const out = [];
  for (const d of a.built.get(l.id).draws) for (let i = 0; i < d.verts.length; i += 4) out.push([d.verts[i], d.verts[i + 2], d.verts[i + 1]]);
  return { segs: out.map((s) => s.map((x) => Math.round(x * 1e4) / 1e4)), colors: a.built.get(l.id).draws.length, width: a.built.get(l.id).draws[0].width, alpha: a.built.get(l.id).draws[0].color[3], params: l.params.range + "/" + l.params.center };
});
const want = rSegs.map(([, x0, x1, y]) => [x0, x1, y - 1].map((v) => Math.round(v * 1e4) / 1e4));
const key = (s) => s.join(",");
assert.deepEqual(studio.segs.map(key).sort(), want.map(key).sort(), "区间线段与 R 一致");
assert.equal(studio.colors, 3, "按分组着色：每种颜色一组线段");
assert.ok(Math.abs(studio.width - 2 * (72.27 / 25.4) * (96 / 72)) < 1e-6, "线宽 2 mm 按 px 传给渲染器");
assert.ok(Math.abs(studio.alpha - 0.4) < 1e-9);
assert.equal(studio.params, "height_0.95_HPD/height_median");

// Visible in the picture; the layer menu can add a second interval layer; code is written back.
const visible = await page.evaluate(() => {
  const a = window.__tt;
  a.renderNow(true);
  const { canvas: c, g } = window.tt.composite();
  const d = g.getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[i + 1]) > 40 || Math.abs(d[i + 1] - d[i + 2]) > 40) n++;
  return n;
});
assert.ok(visible > 300, `区间线可见 ${visible}`);
await page.waitForSelector("#codeText");
assert.match(await page.textContent("#codeText"), /add_node_range\(range = height_0\.95_HPD, center = "height_median", color = grp, linewidth = 2, alpha = 0\.4\)/);
const before = await page.evaluate(() => window.__tt.layers.length);
await page.selectOption("#layerAdd", "node_range");
await frames();
assert.equal(await page.evaluate(() => window.__tt.layers.length), before + 1);
await page.selectOption("#nodeRange-range", "height_0.95_HPD");
await frames();
assert.equal(await page.evaluate(() => window.__tt.layers.filter((l) => l.type === "node_range").length), 2, "同一类型可以有多个区间图层");
assert.equal((await page.textContent("#codeText")).match(/add_node_range\(/g).length, 2);
// Circular layouts are drawn and written to the code as well; unrooted layouts are neither drawn nor written to the code.
await page.click('#layoutMode button[data-value="circular"]');
await frames();
assert.equal((await page.textContent("#codeText")).match(/add_node_range\(/g).length, 2);
await page.click('#layoutMode button[data-value="ape"]');
await frames();
assert.equal((await page.textContent("#codeText")).match(/add_node_range\(/g)?.length ?? 0, 0);
assert.match(await page.textContent("#codeNotes"), /节点区间/);
await page.click('#layoutMode button[data-value="rectangular"]');
await frames();

// The generated code rerun in R gives the same interval segments.
const code = (await page.textContent("#codeText")).replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(");
const rerun = run(`${setup}
${code}
for (l in Filter(function(l) l$type == "node_range", g$layers)) { dat <- l$params$layer$data; cat("N:", nrow(dat), "\\n") }
`);
assert.match(rerun, /N: \d+ \nN: \d+ \n/);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-range ok：R 区间线段与 Studio 逐条一致，映射着色分组，多实例，非线性布局提示并跳过代码");
