import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);

const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await page.evaluate((t) => window.taijitree.load(t), generate("random", 600, 9));
await page.evaluate(() => window.taijitree.autoCollapse?.(20, 80));
await openGroups(page, "collapse", "wedges");
const wedges = () => page.evaluate(() => window.taijitree.wedgeNodes.length);
assert.ok((await wedges()) > 0, "collapsed clades exist");

// Apex-to-base-midpoint offset, as a fraction of the base length, over all wedges
const skew = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    let worst = 0;
    for (const v of a.wedgeNodes) {
      const t = a.scene.wedgePolygon(v, a.wedgeMode);
      const mx = (t[2] + t[4]) / 2;
      const my = (t[3] + t[5]) / 2;
      const base = Math.hypot(t[2] - t[4], t[3] - t[5]);
      const ax = t[0] - mx;
      const ay = t[1] - my;
      const bx = (t[4] - t[2]) / base;
      const by = (t[5] - t[3]) / base;
      worst = Math.max(worst, Math.abs(ax * bx + ay * by) / base);
    }
    return worst;
  });

const apply = async (layout, shape) => {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  await page.click(`#wedgeMode button[data-value="${shape}"]`);
};
for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular"]) {
  await apply(layout, "max");
  await page.evaluate(() => window.taijitree.setCollapseCentered(false));
  const plain = await skew();
  await page.locator("#wedgeCentered").check();
  assert.equal(await page.evaluate(() => window.taijitree.collapseCentered), true);
  const iso = await skew();
  assert.ok(iso < 0.02, `${layout}: isosceles skew ${iso}`);
  assert.ok(plain >= iso, `${layout}: ${plain} vs ${iso}`);
  await page.locator("#grp-wedges").scrollIntoViewIfNeeded();
  await page.locator("#wedgeCentered").uncheck();
  assert.ok(Math.abs((await skew()) - plain) < 1e-6, `${layout}: restores`);
  console.log(layout, "plain", plain.toFixed(3), "isosceles", iso.toFixed(4));
}

// Topology and tip count unaffected; config round trip
const cfg = await page.evaluate(() => {
  const a = window.taijitree;
  a.setCollapseCentered(true);
  return { tips: a.tree.n, wedges: a.wedgeNodes.length };
});
assert.equal(cfg.tips, 600);
assert.equal(errors.length, 0, errors.join("\n"));
await browser.close();
console.log("ok");
