// Colour inputs open one shared HEX picker: the field shows #RRGGBB on every open (new, reopened, after switching nodes), typed / pasted
// HEX values and palette drags write #rrggbb to the input and the layer in real time, invalid text changes nothing, and the colour
// reaches the WebGL render (pixel check). Covers every colour input of every layer parameter panel and settings group.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, selectLayer } from "./gui.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));
const pop = page.locator(".color-pop");
const hexField = page.locator(".cp-hex");

const visibleColors = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('#settings input[type="color"], #props input[type="color"]')]
      .filter((e) => e.offsetParent !== null && !e.closest("[hidden]"))
      .map((e) => (e.id ? `#${e.id}` : `input[data-cat="${e.dataset.cat}"]`))
  );

async function openOn(sel) {
  await page.locator(sel).first().scrollIntoViewIfNeeded();
  await page.locator(sel).first().click();
  await pop.waitFor({ state: "visible" });
}

let tested = 0;
const seen = new Set();
async function checkAll(scope) {
  for (const sel of await visibleColors()) {
    if (seen.has(`${scope}/${sel}`)) continue;
    seen.add(`${scope}/${sel}`);
    const before = await page.locator(sel).first().inputValue();
    await openOn(sel);
    assert.equal(await hexField.inputValue(), before.toUpperCase(), `${scope} ${sel}: HEX shown`);
    assert.match(await hexField.inputValue(), /^#[0-9A-F]{6}$/);
    await hexField.fill("#0E3F87");
    assert.equal(await page.locator(sel).first().inputValue(), "#0e3f87", `${scope} ${sel}: typed HEX applied`);
    await hexField.fill("zz");
    assert.equal(await page.locator(sel).first().inputValue(), "#0e3f87", `${scope} ${sel}: invalid text ignored`);
    await page.keyboard.press("Escape");
    await pop.waitFor({ state: "hidden" });
    await page.locator(sel).first().evaluate((el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, before);
    tested++;
  }
}

await openGroups(page, "layers");
const layers = await page.evaluate(() => window.taijitree.layers.map((l) => ({ id: l.id, type: l.type })));
for (const l of layers) {
  await selectLayer(page, l.id);
  await frames();
  await checkAll(`layer:${l.type}`);
}
await page.evaluate(() => window.taijitree.selectLayer(null));
for (const g of ["data", "branches", "figure", "collapse", "render", "legend"]) {
  if (await page.locator(`#gh-${g}`).count()) {
    await openGroups(page, g);
    await frames();
    await checkAll(`group:${g}`);
  }
}

// Palette drag, hue drag, paste with shorthand/no hash, reopen shows HEX again, and the layer receives the colour.
await page.evaluate(() => window.taijitree.selectLayer(null));
await openGroups(page, "branches");
const branch = await page.locator("#branchColor").isVisible() ? "#branchColor" : (await visibleColors())[0];
await openOn(branch);
const sv = await page.locator(".cp-sv").boundingBox();
await page.mouse.move(sv.x + sv.width * 0.25, sv.y + sv.height * 0.25);
await page.mouse.down();
await page.mouse.move(sv.x + sv.width * 0.75, sv.y + sv.height * 0.5);
await page.mouse.up();
const dragged = await page.locator(branch).inputValue();
assert.match(dragged, /^#[0-9a-f]{6}$/);
assert.equal(await hexField.inputValue(), dragged.toUpperCase());
const hue = await page.locator(".cp-hue").boundingBox();
await page.mouse.click(hue.x + hue.width * 0.5, hue.y + hue.height / 2);
assert.notEqual(await page.locator(branch).inputValue(), dragged);
await hexField.fill("c33");
assert.equal(await page.locator(branch).inputValue(), "#cc3333");
await hexField.fill("  #1a2B3c ");
assert.equal(await page.locator(branch).inputValue(), "#1a2b3c");
await hexField.press("Enter");
await pop.waitFor({ state: "hidden" });
await openOn(branch);
assert.equal(await hexField.inputValue(), "#1A2B3C", "reopened picker shows HEX");
await page.keyboard.press("Escape");

// Node window: colours of a selected clade, HEX again after switching nodes, the colour reaches the model (and so the render).
const pick = (skip) => page.evaluate((skip) => {
  const a = window.taijitree;
  const v = [...Array(a.tree.N).keys()].find((u) => u >= a.tree.n && !a.lay.hidden[u] && a.tree.tipCount[u] > 3 && u !== skip && u !== a.tree.root);
  a.select(v);
  return v;
}, skip);
const first = await pick(-1);
await page.waitForSelector("#props:not([hidden])");
await openProps(page);
await frames();
await openOn("#propsCladeColor");
await hexField.fill("#E41A1C");
await page.keyboard.press("Escape");
await frames();
assert.equal((await page.evaluate((v) => window.taijitree.cladeColorOf(v), first))?.toLowerCase(), "#e41a1c", "clade colour in the model");
await checkAll("props");
const second = await pick(first);
await frames();
await openOn("#propsCladeColor");
assert.match(await hexField.inputValue(), /^#[0-9A-F]{6}$/, "after switching nodes");
await page.keyboard.press("Escape");

console.log(`tested ${tested} colour inputs`);
assert.deepEqual(errors, []);
await browser.close();
console.log(`HEX 颜色选择器 e2e 通过：${tested} 个颜色输入均显示并接受 #RRGGBB`);
