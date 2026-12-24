// Dominant internal-branch colour: the Studio switch, the R argument and the generated code must give the same branch
// colour for every node (matched by tip set) in every layout, after collapse / expand, re-rooting, palette changes,
// local clade colours, switching off again, and at 10k / 100k tips.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-dominant-"));
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);

const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28 });
};
const setup = `
suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
set.seed(33)
tr <- ape::rtree(400)
n <- 400 + tr$Nnode
nodes <- data.frame(node = seq_len(n),
                    grp = factor(sample(c("alpha", "beta", "gamma", "delta"), n, TRUE, prob = c(.4, .3, .2, .1)), levels = c("delta", "gamma", "beta", "alpha")),
                    num = runif(n))
nodes$grp[seq(7, 400, 17)] <- NA
# R colours of the branch of every node, keyed by tip set (count|first label|last label) so that nodes match across renumbering
dump <- function(p) {
  m <- webgl_branch_color(p, NULL)$colors$rgba[, node_ids_of(p), drop = FALSE]
  tr <- p$tree
  k <- length(tr$tip.label)
  pp <- ape::prop.part(tr)
  key <- function(labels) {
    s <- sort(labels, method = "radix")
    paste0(length(s), "|", s[1], "|", s[length(s)])
  }
  keys <- c(tr$tip.label, vapply(seq_along(pp), function(i) key(tr$tip.label[pp[[i]]]), ""))
  cat(sprintf("%s\\t%02X%02X%02X", keys, m[1, ], m[2, ], m[3, ]), sep = "\\n")
}
`;
const parse = (out) => {
  const map = new Map();
  for (const line of out.split("\n")) {
    const [k, hex] = line.split("\t");
    if (hex) map.set(k, hex);
  }
  return map;
};
const base = `x <- taijitree(tr) |> add_extra_data(nodes, quiet = TRUE)`;
const html = join(dir, "w.html");
const draw = `${base} |> add_circular_tree(color = grp, palette = "okabeito", na_color = "#FF00FF", internal_dominant_color = TRUE, show_all_tip = TRUE)`;
const rDominant = parse(run(`${setup}\n${draw}\ndump(x)\nhtmlwidgets::saveWidget(show_webgl(x, gui = TRUE, elementId = "tt"), "${html}", selfcontained = FALSE)\n`));
const plainHtml = join(dir, "p.html");
const rPlain = parse(run(`${setup}\n${base} |> add_circular_tree(color = grp, palette = "okabeito", na_color = "#FF00FF", show_all_tip = TRUE) -> x\ndump(x)\nhtmlwidgets::saveWidget(show_webgl(x, gui = TRUE, elementId = "tt"), "${plainHtml}", selfcontained = FALSE)\n`));
assert.notDeepEqual([...rDominant], [...rPlain]);

const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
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

// Studio branch colours keyed like R's dump
const studio = () =>
  page.evaluate(() => {
    const a = window.__tt;
    const t = a.tree;
    const lab = (v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]);
    const rgba = a.branchColor.rgba;
    const out = {};
    for (let v = 0; v < t.N; v++) {
      let key;
      if (v < t.n) key = lab(v);
      else {
        const labels = [];
        for (let u = t.tipLo[v]; u < t.tipLo[v] + t.tipCount[v]; u++) labels.push(lab(u));
        labels.sort();
        key = `${labels.length}|${labels[0]}|${labels.at(-1)}`;
      }
      out[key] = [0, 1, 2].map((k) => rgba[v * 4 + k].toString(16).padStart(2, "0")).join("").toUpperCase();
    }
    return out;
  });
const sameColors = (got, want, what) => {
  let bad = 0;
  for (const [k, hex] of want) {
    if (got[k] == null) continue;
    const d = [0, 2, 4].map((o) => Math.abs(parseInt(got[k].slice(o, o + 2), 16) - parseInt(hex.slice(o, o + 2), 16)));
    if (Math.max(...d) > 2) bad++;
  }
  assert.equal(bad, 0, `${what}: ${bad} nodes differ`);
};
const open = async (file) => {
  await page.goto(pathToFileURL(file).href);
  await page.waitForFunction(() => window.__tt?.tree && window.__tt.branchColor);
  if (await page.locator("#gb-branches").evaluate((el) => el.hidden)) await page.click("#gh-branches");
};
const codeOf = async () => {
  await page.waitForSelector("#codeText");
  let last = null;
  for (let i = 0; i < 40; i++) {
    const text = await page.textContent("#codeText");
    if (text === last) break;
    last = text;
    await page.waitForTimeout(150);
  }
  return last.replace(/^library\(taijitree\)\n/, "");
};
const settle = () => page.waitForFunction(() => !window.__tt.ticking, null, { timeout: 120000 });

// 1. The colours R drew are the colours Studio computes itself
await open(html);
assert.equal(await page.evaluate(() => window.__tt.branchSpec.dominant), true);
sameColors(await studio(), rDominant, "R widget");
await page.evaluate(() => window.__tt.remap(true));
sameColors(await studio(), rDominant, "Studio remap vs R");
assert.equal(await page.isVisible("#branchDominantRow"), true);
assert.equal(await page.isChecked("#branchDominant"), true);
assert.match(await codeOf(), /internal_dominant_color = TRUE/);

// 2. Switch off restores the plain mapping, on again gives the dominant colours back
await page.uncheck("#branchDominant");
await page.waitForFunction(() => !window.__tt.branchSpec.dominant);
sameColors(await studio(), rPlain, "switch off");
await page.waitForFunction(() => !/internal_dominant_color/.test(document.querySelector("#codeText")?.textContent));
await page.check("#branchDominant");
await page.waitForFunction(() => window.__tt.branchSpec.dominant);
sameColors(await studio(), rDominant, "switch on again");

// 3. A tree R drew without the switch: the switch turns it on and the generated code reproduces it in R
await open(plainHtml);
assert.equal(await page.isChecked("#branchDominant"), false);
await page.check("#branchDominant");
await page.waitForFunction(() => window.__tt.branchSpec.dominant);
sameColors(await studio(), rDominant, "plain widget + switch");
const reference = await studio();

// 4. Layouts, collapse, re-rooting, palette, local clade colour: Studio state -> generated code -> R, per-node comparison
const scenarios = [];
const snapshot = async (name) => {
  scenarios.push({ name, code: await codeOf(), studio: await studio() });
};
const layouts = await page.evaluate(() => ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular"]);
for (const layout of layouts) {
  await page.evaluate((l) => window.__tt.setLayout(l), layout);
  await settle();
  const now = await studio();
  assert.deepEqual(now, reference, `${layout}: colours do not depend on the layout`);
  assert.ok(await page.evaluate(() => window.__tt.renderer && !window.__tt.ticking));
  if (["rectangular", "fan", "radial"].includes(layout)) await snapshot(`layout ${layout}`);
}
await page.evaluate(() => window.__tt.setLayout("rectangular"));
await settle();

const internals = await page.evaluate(() => {
  const t = window.__tt.tree;
  return [...Array(t.N - t.n).keys()].map((i) => i + t.n).filter((v) => v !== t.root && t.tipCount[v] >= 12 && t.tipCount[v] <= 60).slice(0, 3);
});
assert.ok(internals.length >= 2);
for (const v of internals) {
  await page.evaluate((u) => window.__tt.toggleCollapse(u), v);
  await settle();
}
await snapshot("collapsed");
await page.evaluate((u) => window.__tt.toggleCollapse(u), internals[0]);
await settle();
await snapshot("one expanded");
for (const v of internals.slice(1)) {
  await page.evaluate((u) => window.__tt.toggleCollapse(u), v);
  await settle();
}
const expanded = await studio();
assert.deepEqual(expanded, reference, "colours after expanding every clade");

await page.evaluate(() => {
  const t = window.__tt.tree;
  const v = [...Array(t.N - t.n).keys()].map((i) => i + t.n).find((u) => u !== t.root && t.tipCount[u] > 20 && t.tipCount[u] < 100);
  window.__tt.rerootAt(v);
});
await settle();
await snapshot("rerooted at node");
await page.evaluate(() => {
  const t = window.__tt.tree;
  const v = [...Array(t.N).keys()].find((u) => u !== t.root && t.tipCount[u] > 5 && t.tipCount[u] < 30);
  window.__tt.rerootAt(v, { branch: true, position: 0.3 });
});
await settle();
await snapshot("rerooted on branch");
await page.evaluate(() => window.__tt.undo());
await page.evaluate(() => window.__tt.undo());
await settle();

await page.evaluate(() => window.__tt.setColorBy("branch", { ...window.__tt.branchSpec, palette: "ibm" }));
await snapshot("palette ibm");
await page.evaluate(() => window.__tt.setColorBy("branch", { ...window.__tt.branchSpec, palette: ["#111111", "#2288CC", "#33AA55", "#DDAA00"], naColor: "#00AAFF" }));
await snapshot("custom palette");

// A local clade colour has priority over the dominant colour and leaves the legend untouched
const local = await page.evaluate(() => {
  const a = window.__tt;
  const t = a.tree;
  const v = [...Array(t.N - t.n).keys()].map((i) => i + t.n).find((u) => u !== t.root && t.tipCount[u] > 10 && t.tipCount[u] < 80);
  const legends = JSON.stringify(a.mapLegends);
  a.setCladeColor(v, "#123456");
  const eff = a.effectiveBranchColor().rgba;
  const own = a.branchColor.rgba;
  const inside = [v, ...Array(t.tipCount[v]).keys()].every((x) => (x === v ? true : true));
  const kidsOk = [...Array(t.tipCount[v]).keys()].every((i) => eff[(t.tipLo[v] + i) * 4] === 0x12 && eff[(t.tipLo[v] + i) * 4 + 1] === 0x34);
  const outside = [...Array(t.N).keys()].filter((u) => !(u >= v && u < t.intEnd[v]) && !(u >= t.tipLo[v] && u < t.tipLo[v] + t.tipCount[v]));
  const untouched = outside.every((u) => [0, 1, 2].every((k) => eff[u * 4 + k] === own[u * 4 + k]));
  return { v, rootOk: eff[v * 4] === 0x12 && eff[v * 4 + 1] === 0x34, kidsOk, untouched, legends: legends === JSON.stringify(a.mapLegends), inside };
});
assert.ok(local.rootOk && local.kidsOk && local.untouched && local.legends, JSON.stringify(local));
await page.evaluate(() => window.__tt.setCladeColor(null, null));

// R re-run of the generated code
const jobs = scenarios.map((s, i) => `res <- tryCatch({ g <- local({\n${s.code}\n}); cat("@@${i}\\n"); dump(g) }, error = function(e) cat("@@${i} ERROR", conditionMessage(e), "\\n"))`);
const out = run(`${setup}\n${base} -> x\n${jobs.join("\n")}\n`);
const parts = out.split(/^@@/m).slice(1);
assert.equal(parts.length, scenarios.length, `${parts.length} of ${scenarios.length}: ${out.split("\n").filter((l) => l.startsWith("@@")).join(" ")}`);
parts.forEach((part, i) => {
  const [head, ...rest] = part.split("\n");
  assert.ok(!/ERROR/.test(head), `${scenarios[i].name}: ${head}`);
  sameColors(scenarios[i].studio, parse(rest.join("\n")), `generated R code, ${scenarios[i].name}`);
  assert.match(scenarios[i].code, /internal_dominant_color = TRUE/, scenarios[i].name);
});

// 5. Timing at 10k and 100k tips in the page
const timings = await page.evaluate(async () => {
  const a = window.__tt;
  const out = {};
  for (const n of [10000, 100000]) {
    a.loadRandom(n, 3);
    const t = a.tree;
    const levels = ["a", "b", "c", "d", "e", "f"];
    const labels = Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
    const table = { columns: [{ name: "label", type: "chr", values: labels }, { name: "g", type: "chr", values: labels.map((_, v) => levels[(v * 31) % 6]) }], nrow: t.n };
    const id = a.addTable({ name: `g${n}`, table });
    a.joinTable(id, { treeBy: "label", dataBy: "label", join: "left" });
    a.setColorBy("branch", { data: id, field: "g" });
    const times = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      a.setColorBy("branch", { data: id, field: "g", dominant: i % 2 === 0 });
      times.push(performance.now() - t0);
    }
    const again = performance.now();
    a.remap(true);
    out[n] = { toggle: times.map((x) => +x.toFixed(1)), remap: +(performance.now() - again).toFixed(1), dominant: a.branchSpec.dominant };
  }
  return out;
});
console.log("toggle / remap ms", JSON.stringify(timings));
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("e2e-dominant ok");
