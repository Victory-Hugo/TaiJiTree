import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-widget-edits-"));
const html = join(dir, "widget.html");
const script = join(dir, "make.R");
writeFileSync(
  script,
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
tr <- ape::read.tree(text = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;")
p <- taijitree(tr, verbose = FALSE) |>
  adjust_reroot(tips = c("d", "e")) |>
  adjust_rotate(tips = c("f", "h")) |>
  add_rectangular_tree(ladderize = TRUE) |>
  adjust_branch_curvature(0.4) |>
  adjust_clade_color(tips = c("a", "b"), color = "#FF0000") |>
  adjust_tip_label_color(label = c("c", "d"), color = "#0000FF") |>
  add_tip_labels()
d <- p$layout_data
d <- d[d$isTip, ]
cat("RORDER:", d$label[order(d$y)], "\\n")
cat("RNODES:", p$tree$edge[, 2][p$tree$edge[, 1] == length(p$tree$tip.label) + 1L], "\\n")
htmlwidgets::saveWidget(show_webgl(p, elementId = "tt", code = TRUE), "${html}", selfcontained = FALSE)
`
);
const out = execFileSync("Rscript", [script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const rOrder = out.split("\n").find((l) => l.startsWith("RORDER:")).slice(7).trim().split(" ");

const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ locale: "en-US", viewport: { width: 1000, height: 700 } });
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
await page.waitForSelector("#tt canvas");
await page.waitForFunction(() => document.querySelector("#tt pre:first-of-type").textContent.includes("tips 9"));
const state = await page.evaluate(() => {
  const a = window.__tt;
  const t = a.tree;
  const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
  return {
    order: Array.from({ length: t.n }, (_, v) => lab(v)),
    clade: a.cladeColors.map((r) => [lab(t.tipLo[r.node]), r.color]),
    tips: a.tipColors.map((r) => r.labels ?? r.node),
    curvature: a.curvature,
    rot: a.rotations().length,
    ladderize: a.source.ladderize,
  };
});
assert.deepEqual(state.order, rOrder, "the widget draws the tips in the order R draws them (ladderize, then rotation)");
assert.deepEqual(state.clade, [["a", "#FF0000"]]);
assert.deepEqual(state.tips, [["c", "d"]]);
assert.equal(state.curvature, 0.4);
assert.equal(state.rot, 1);
assert.equal(state.ladderize, true);
const code = await page.textContent("#tt .tt-code");
assert.match(code, /adjust_branch_curvature\(0\.4\)/);
assert.match(code, /adjust_clade_color\(node = \d+, color = "#FF0000"\)/);
assert.match(code, /adjust_tip_label_color\(label = c\("c", "d"\), color = "#0000FF"\)/);
assert.match(code, /adjust_rotate\(node = \d+\)/);
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-edits-widget ok：show_webgl() 带出旋转、clade 着色、末端标签着色与曲率，顺序与 R 一致");
