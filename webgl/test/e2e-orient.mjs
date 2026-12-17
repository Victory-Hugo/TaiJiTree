import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { installHelpers } from "./layerhelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-orient-"));
const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await installHelpers(page);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const NEWICK = generate("random", 30, 5);
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await frames();

// Visual position (x right, y down, px) of every node.
const positions = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const out = [];
    for (let v = 0; v < a.tree.N; v++) {
      if (a.lay.hidden[v]) continue;
      const [x, y] = a.scene.point(v);
      out.push([a.view.screenX(x), a.view.screenY(y)]);
    }
    return out;
  });
const rootAt = () => page.evaluate(() => { const a = window.taijitree; const [x, y] = a.scene.point(a.tree.root); return [a.view.screenX(x), a.view.screenY(y)]; });
const tipsAt = () => page.evaluate(() => { const a = window.taijitree; const t = []; for (let v = 0; v < a.tree.n; v++) { const [x, y] = a.scene.point(v); t.push([a.view.screenX(x), a.view.screenY(y)]); } return t; });
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const side = async () => {
  const [rx, ry] = await rootAt();
  const t = await tipsAt();
  const dx = mean(t.map((p) => p[0])) - rx;
  const dy = mean(t.map((p) => p[1])) - ry;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "tips right" : "tips left") : dy > 0 ? "tips down" : "tips up";
};

// ---- the controls ----
assert.equal(await side(), "tips right");
assert.equal(await page.isVisible("#rotateAngleRow"), false, "quarter turns only in the rectangular family");
await page.click("#rotateRight");
await frames();
assert.equal(await side(), "tips down");
assert.deepEqual(await page.evaluate(() => ({ ...window.taijitree.orient })), { angle: 90, mirror: "none" });
await page.click("#rotateRight");
await frames();
assert.equal(await side(), "tips left");
await page.click("#rotateRight");
await frames();
assert.equal(await side(), "tips up");
await page.click("#rotateLeft");
await page.click("#rotateLeft");
await page.click("#rotateLeft");
await frames();
assert.equal(await side(), "tips right");
await page.click('#mirrorMode [data-value="horizontal"]');
await frames();
assert.equal(await side(), "tips left");
await page.click('#mirrorMode [data-value="vertical"]');
await frames();
assert.equal(await side(), "tips right");
const flippedRows = await tipsAt();
assert.ok(flippedRows[0][1] < flippedRows[flippedRows.length - 1][1], "vertical mirror: the first tip is at the top");
assert.equal(await page.isDisabled("#orientReset"), false);
await page.click("#orientReset");
await frames();
assert.deepEqual(await page.evaluate(() => ({ ...window.taijitree.orient })), { angle: 0, mirror: "none" });
assert.equal(await page.isDisabled("#orientReset"), true);
const defaultTips = await tipsAt();
assert.ok(defaultTips[0][1] > defaultTips[defaultTips.length - 1][1], "default: the first tip is at the bottom");
console.log("phase controls ok");

// ---- topology, branch lengths and ids are untouched ----
const snapshot = () => page.evaluate(() => { const t = window.taijitree.tree; return JSON.stringify([Array.from(t.parent), Array.from(t.branch), t.labelText]); });
const before = await snapshot();
for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "ape", "radial", "inward_circular"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  for (const o of [{ angle: 90, mirror: "none" }, { angle: 180, mirror: "horizontal" }, { angle: 37, mirror: "vertical" }, { angle: 0, mirror: "none" }]) {
    await page.evaluate((o) => window.taijitree.setOrientation(o), o);
    await frames();
  }
}
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
assert.equal(await snapshot(), before);
console.log("phase tree ok");

// ---- picking, zooming and panning under every flip ----
const canvasBox = await page.evaluate(() => { const r = window.taijitree.canvas.getBoundingClientRect(); return { x: r.left, y: r.top }; });
for (const layout of ["rectangular", "dendrogram", "circular", "ape"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  const angles = ["circular", "ape"].includes(layout) ? [0, 90, 233] : [0, 90, 180, 270];
  for (const angle of angles) for (const mirror of ["none", "horizontal", "vertical"]) {
    await page.evaluate((o) => window.taijitree.setOrientation(o), { angle, mirror });
    await frames();
    const [tip, px, py] = await page.evaluate(() => {
      const a = window.taijitree;
      const v = Math.floor(a.tree.n / 3);
      const [x, y] = a.scene.point(v);
      return [v, a.view.screenX(x), a.view.screenY(y)];
    });
    await page.mouse.click(canvasBox.x + px, canvasBox.y + py);
    await frames();
    const picked = await page.evaluate(() => window.taijitree.selected);
    assert.equal(picked, tip, `${layout} ${angle} ${mirror}: a click on a tip selects it`);
    await page.evaluate(() => window.taijitree.select(-1));
    // wheel zoom keeps the world point under the cursor
    const at = await page.evaluate(([px, py]) => { const a = window.taijitree; const w = a.view.toWorld(px, py); return w; }, [px + 30, py + 20]);
    await page.mouse.move(canvasBox.x + px + 30, canvasBox.y + py + 20);
    await page.mouse.wheel(0, -300);
    await frames();
    await page.waitForFunction(() => !window.taijitree.ticking);
    const back = await page.evaluate(([w]) => { const a = window.taijitree; return [a.view.screenX(w.x), a.view.screenY(w.y)]; }, [at]);
    assert.ok(Math.abs(back[0] - (px + 30)) < 1.5 && Math.abs(back[1] - (py + 20)) < 1.5, `${layout} ${angle} ${mirror}: zoom anchored at the cursor ${back} vs ${px + 30},${py + 20}`);
    await page.evaluate(() => window.taijitree.scene.fit(window.taijitree.view, window.taijitree.extraOuter));
  }
}
console.log("phase pick ok");

// ---- annotations, labels and the scale bar follow ----
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.evaluate(() => window.taijitree.setOrientation({ angle: 0, mirror: "none" }));
const info = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  const v = [...Array(t.N).keys()].find((u) => u >= t.n && t.tipCount[u] >= 4 && u !== t.root);
  a.addLayer("highlight", { node: v });
  a.addLayer("scale_bar", { length: 0.2 });
  a.addLayer("node_labels", {});
  a.addLayer("tip_points", {});
  return { v };
});
await frames();
const fonts = async () => {
  await page.evaluate(() => {
    const ctx = window.taijitree.overlay.getContext("2d");
    const proto = Object.getPrototypeOf(ctx);
    window.calls = [];
    for (const name of ["fillText", "rotate"]) {
      const orig = proto[name];
      Object.defineProperty(ctx, name, { configurable: true, value(...args) { window.calls.push([name, ...args]); return orig.apply(this, args); } });
    }
    window.taijitree.renderNow(true);
  });
  return page.evaluate(() => window.calls);
};
for (const [angle, mirror, vertical] of [[0, "none", false], [90, "none", true], [180, "none", false], [270, "horizontal", true]]) {
  await page.evaluate((o) => window.taijitree.setOrientation(o), { angle, mirror });
  await frames();
  const calls = await fonts();
  const rotated = calls.filter((c) => c[0] === "rotate" && Math.abs(c[1]) > 1e-6).length;
  assert.equal(rotated > 0, vertical, `${angle} ${mirror}: tip labels are rotated only when the tips point up or down`);
  const text = calls.filter((c) => c[0] === "fillText").map((c) => c[1]);
  assert.ok(text.some((s) => /^[0-9.]+$/.test(s)), "scale bar label drawn");
}
console.log("phase layers ok");

// ---- the generated R code reproduces the picture in R ----
await page.evaluate(() => { window.taijitree.setOrientation({ angle: 90, mirror: "horizontal" }); });
await frames();
const code = await page.textContent("#codeText");
assert.match(code, /adjust_tree_rotation\(angle = 90, mirror = "horizontal"\)/);
const prog = code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(");
const out = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
${prog}
p <- taijitree_plot(g)
b <- ggplot2::ggplot_build(p)$data
seg <- Filter(function(i) inherits(p$layers[[i]]$geom, "GeomSegment") && !is.null(b[[i]]$xend) && nrow(b[[i]]) > 20, seq_along(b))
d <- b[[seg[1]]]
cat("RANGE:", range(c(d$x, d$xend)), range(c(d$y, d$yend)), "\\n")
cat("ROT:", g$view_rotation$angle, g$view_rotation$mirror, "\\n")
`);
assert.match(out, /ROT: 90 horizontal/);
// Studio: 90° clockwise then horizontal mirror -> rows run along x (mirrored), depth along y (down); R's panel ranges agree.
const studio = await page.evaluate(() => {
  const a = window.taijitree;
  const xs = [];
  const ys = [];
  for (let v = 0; v < a.tree.N; v++) { const [x, y] = a.scene.point(v); xs.push(x); ys.push(y); }
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
});
const m = /RANGE: ([-\d.e+]+) ([-\d.e+]+) ([-\d.e+]+) ([-\d.e+]+)/.exec(out);
const rw = Number(m[2]) - Number(m[1]);
const rh = Number(m[4]) - Number(m[3]);
assert.ok(Math.abs(rw - studio.w) < 1e-3 * studio.w && Math.abs(rh - studio.h) < 1e-3 * studio.h, `extent ${rw}x${rh} vs ${studio.w}x${studio.h}`);
console.log("phase code ok");

// ---- exports ----
const svgOf = async () => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return readFileSync(file, "utf8");
};
await page.evaluate(() => { window.taijitree.setOrientation({ angle: 90, mirror: "none" }); });
await frames();
const svg = await svgOf();
assert.match(svg, /rotate\(90\)/, "tip labels are rotated in the SVG");
assert.match(svg, />0\.2<\/text>/, "scale bar label is exported");
await page.evaluate(() => { window.taijitree.setOrientation({ angle: 0, mirror: "horizontal" }); });
await frames();
const svg2 = await svgOf();
assert.doesNotMatch(svg2, /rotate\(/, "mirrored rectangular labels stay horizontal");
assert.match(svg2, /text-anchor="end"/, "labels right-aligned to their tips");
console.log("phase export ok");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("orientation ok");
