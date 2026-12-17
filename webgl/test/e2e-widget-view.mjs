import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-widget-view-"));
const html = join(dir, "widget.html");

// R draws a tree with a global text style, a rotation and a scale bar; the widget must show the same.
execFileSync(
  "Rscript",
  [
    "-e",
    `suppressMessages(devtools::load_all("${repo}", quiet = TRUE)); set.seed(2); tr <- ape::rtree(40); ` +
      `p <- taijitree(tr, verbose = FALSE) |> adjust_font(family = "serif", fontsize = 9, italic = TRUE) |> adjust_tree_rotation(angle = 90, mirror = "horizontal") |> ` +
      `add_rectangular_tree(show_all_tip = TRUE) |> add_tip_labels(bold = TRUE) |> add_node_labels(font_family = "mono") |> add_scale_bar(unit = "s/s", position = "top_right"); ` +
      `htmlwidgets::saveWidget(show_webgl(p, elementId = "tt", code = TRUE), "${html}", selfcontained = FALSE)`,
  ],
  { stdio: "inherit" }
);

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
await page.waitForFunction(() => window.__tt?.layers?.some((l) => l.type === "scale_bar"));
const state = await page.evaluate(() => {
  const a = window.__tt;
  return {
    font: { ...a.font },
    orient: { ...a.orient },
    tip: a.layers.find((l) => l.type === "tip_labels").params,
    node: a.layers.find((l) => l.type === "node_labels").params,
    bar: a.layers.find((l) => l.type === "scale_bar").params,
    swap: !!a.scene.swap,
    flipX: !!a.view.flipX,
  };
});
assert.deepEqual(state.font, { family: "serif", size: 9, color: null, bold: false, italic: true });
assert.deepEqual(state.orient, { angle: 90, mirror: "horizontal" });
assert.equal(state.tip.bold, true);
assert.equal(state.tip.family ?? null, null);
assert.equal(state.node.family, "mono");
assert.equal(state.bar.unit, "s/s");
assert.equal(state.bar.position, "top_right");
assert.equal(state.swap, true, "90 degrees: the tips run down");
assert.equal(state.flipX, true, "mirrored horizontally");
const code = await page.evaluate(() => window.__tt && document.querySelector("#tt pre")?.textContent);
assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("widget view ok", typeof code);
