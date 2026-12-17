import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "en-US" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const rows = () => page.locator("#wedgeList .wedge-row");

assert.equal(await page.isVisible("#grp-wedges"), false, "no collapsed clade, no group");
const v = await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  for (let u = t.n; u < t.N; u++) if (u !== t.root && t.tipCount[u] > 8 && t.tipCount[u] < 40) return (a.toggleCollapse(u), u);
  return -1;
});
await frames();
assert.equal(await page.isVisible("#grp-wedges"), true);
assert.match(await page.textContent("#wedgeTitle"), /Collapsed clades \(1\)/);
assert.equal(await rows().count(), 0, "the group is closed: no rows are built");

// The editor opens in place and edits the clade without the node window.
await page.click("#gh-wedges");
await frames();
assert.equal(await rows().count(), 1);
assert.match(await rows().first().textContent(), /Collapsed clade/);
await page.click("#wedgeList .wedge-row .layer-name");
await frames();
assert.equal(await page.isVisible(`#propsWedgeMode_${v}`), true);
assert.equal(await page.isVisible("#props"), false, "the node window stays closed");
assert.equal(await page.inputValue(`#propsWedgeMode_${v}`), "auto");
await page.selectOption(`#propsWedgeMode_${v}`, "fixed");
await frames();
assert.equal(await page.isVisible(`#propsWedgeFill_${v}`), true);
await page.evaluate((v) => {
  const i = document.querySelector(`#propsWedgeFill_${v}`);
  i.value = "#00aa55";
  i.dispatchEvent(new Event("input", { bubbles: true }));
  i.dispatchEvent(new Event("change", { bubbles: true }));
}, v);
await page.evaluate((v) => {
  const i = document.querySelector(`#propsWedgeBorder_${v}`);
  i.value = "#112233";
  i.dispatchEvent(new Event("input", { bubbles: true }));
  i.dispatchEvent(new Event("change", { bubbles: true }));
}, v);
await frames();
assert.deepEqual(await page.evaluate((v) => window.taijitree.wedgeStyles.get(v), v), { fill: "#00AA55", border: "#112233" });
assert.equal(await page.isVisible(`#propsWedgeBlock_${v}`), true, "the editor survives the edits");

// The node window shows the same state; an edit there shows in the list.
await page.click("#wedgeList .wedge-row button[title='Locate and select']");
await frames();
assert.equal(await page.inputValue("#propsWedgeMode"), "fixed");
assert.equal((await page.inputValue("#propsWedgeFill")).toLowerCase(), "#00aa55");
await page.selectOption("#propsWedgeMode", "auto");
await frames();
assert.equal(await page.inputValue(`#propsWedgeMode_${v}`), "auto");

// Undo reaches the edits made from the list.
await page.click("#editUndo");
await frames();
assert.equal(await page.inputValue(`#propsWedgeMode_${v}`), "fixed");

// Language and expansion.
await page.click('#lang button[data-lang="zh-CN"]');
assert.match(await rows().first().textContent(), /折叠簇/);
assert.match(await page.textContent("#wedgeTitle"), /折叠簇（1）/);
await page.click('#lang button[data-lang="en"]');
await page.click("#wedgeList .wedge-row button[title='Expand this clade']");
await frames();
assert.equal(await rows().count(), 0);
assert.equal(await page.locator("#wedgeList .wedge-edit").count(), 0);
assert.equal(await page.isVisible("#grp-wedges"), false);

// Many collapsed clades: the rows come in pages.
await page.evaluate(() => window.taijitree.collapseBySize(4));
await frames();
const total = await page.evaluate(() => window.taijitree.wedgeNodes.length);
assert.ok(total > 12, `${total} clades`);
assert.equal(await rows().count(), Math.min(total, 100));
await page.click("#gh-wedges");
await frames();
assert.equal(await page.locator("#wedgeList li").count(), 0, "a closed group builds nothing");
await page.click("#gh-wedges");
await frames();
await frames();
assert.equal(await rows().count(), Math.min(total, 100));
assert.deepEqual(errors, []);
await browser.close();
console.log("wedge layers ok");
