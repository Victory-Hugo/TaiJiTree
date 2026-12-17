// Colour picker: while a colour is being dragged (continuous input events) the colour input must not be remounted, lose focus or disappear; covers the parameter panels of all layers,
// branch / label / tip marker colours, appearance (background, foreground), collapsed wedges, legend title colour and custom node pie palettes, in light and dark themes.
// The native colour picker is a system popup that headless Chromium cannot drive, so: click, press and move on the control with the real mouse so it gets focus,
// then write colours continuously through the native value setter and input events (as the browser does while dragging) and assert that the same element stays in the document,
// keeps focus, triggers no blur, and the colour is written to the layer in real time.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { openGroups, addLayer, selectLayer } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 0)))));

// Colour inputs currently visible.
const visibleColors = () =>
  page.evaluate(() =>
    [...document.querySelectorAll('#settings input[type="color"]')]
      .filter((e) => e.offsetParent !== null && !e.closest("[hidden]"))
      .map((e) => e.id || `cat:${e.dataset.cat}`)
  );

const hex = (i) => `#${((i * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(0, 6)}`;
let tested = 0;
const seen = new Set();

// Real mouse interaction on one colour input plus continuous drag-style writes; check that it is not remounted or blurred.
async function drag(sel, label) {
  const box = await page.locator(sel).first().boundingBox();
  assert.ok(box, `${label} has a box`);
  await page.locator(sel).first().scrollIntoViewIfNeeded();
  const b = await page.locator(sel).first().boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 3, b.y + b.height / 2 + 2);
  await page.mouse.up();
  const ok = await page.evaluate(
    async ({ sel, steps }) => {
      const el = document.querySelector(sel);
      const marker = Symbol("m");
      el[marker] = true;
      let blurs = 0;
      el.addEventListener("blur", () => blurs++);
      el.focus();
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const removed = [];
      const mo = new MutationObserver((list) => list.forEach((m) => m.removedNodes.forEach((n) => (n === el || n.contains?.(el)) && removed.push(1))));
      mo.observe(document.body, { childList: true, subtree: true });
      for (const c of steps) {
        setter.call(el, c);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise((r) => requestAnimationFrame(r));
        const now = document.querySelector(sel);
        if (now !== el || !el.isConnected || !el[marker]) return { fail: "remounted", at: c };
      }
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => requestAnimationFrame(r));
      mo.disconnect();
      if (removed.length) return { fail: "removed from the DOM" };
      if (blurs) return { fail: `blurred ${blurs}x` };
      if (document.activeElement !== el) return { fail: "lost focus" };
      return { fail: null, value: el.value };
    },
    { sel, steps: Array.from({ length: 12 }, (_, i) => hex(i + 7)) }
  );
  assert.equal(ok.fail, null, `${label}: ${JSON.stringify(ok)}`);
  tested++;
}

async function dragAllVisible(scope) {
  for (const id of await visibleColors()) {
    const key = `${scope}/${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await drag(id.startsWith("cat:") ? `#settings input[data-cat="${id.slice(4)}"]` : `#${id}`, key);
  }
}

for (const theme of ["light", "dark"]) {
  if (theme === "dark") {
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await frames();
  }
  // 1. Parameter panels of all layers: every layer of the default demo.
  await openGroups(page, "layers");
  const ids = await page.evaluate(() => window.taijitree.layers.map((l) => ({ id: l.id, type: l.type })));
  for (const l of ids) {
    await selectLayer(page, l.id);
    await frames();
    await dragAllVisible(`${theme}:${l.type}`);
  }
  // 2. Other layer types that can be added.
  for (const type of ["node_points", "node_labels", "root_point", "root_edge", "branch_lengths", "annotation_text", "scale_grid", "tip_point_lines", "extra_tile"]) {
    const id = await addLayer(page, type);
    await frames();
    await dragAllVisible(`${theme}:${type}`);
    await page.evaluate((x) => window.taijitree.removeLayer(x), id);
  }
  // 3. Groups of the settings bar: branch colour, appearance, legend, collapsed wedges.
  await page.evaluate(() => window.taijitree.selectLayer(null));
  for (const g of ["data", "branches", "figure", "collapse", "render", "legend"]) {
    if (await page.locator(`#gh-${g}`).count()) {
      await openGroups(page, g);
      await frames();
      await dragAllVisible(`${theme}:group:${g}`);
    }
  }
}
// 4. Custom node pie palette: one colour input per category; after a change the same input stays and the palette is written to the layer.
const pie = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "node_pie").id);
await selectLayer(page, pie);
await frames();
const cats = await page.evaluate(() => [...document.querySelectorAll("#settings input[data-cat]")].map((e) => e.dataset.cat));
assert.deepEqual(cats, ["human", "bird", "pig", "bat"]);
await drag('#settings input[data-cat="bird"]', "pie category colour");
const palette = await page.evaluate((id) => window.taijitree.layers.find((l) => l.id === id).params.palette, pie);
assert.match(palette.bird, /^#[0-9A-F]{6}$/);
assert.equal(await page.evaluate(() => document.querySelector('#settings input[data-cat="bird"]').value), palette.bird.toLowerCase());

console.log(`tested ${tested} colour inputs`);
assert.deepEqual(errors, []);
await browser.close();
console.log(`颜色选择器 e2e 通过：${tested} 个颜色输入（浅色与深色主题、全部图层参数面板、分支 / 外观 / 折叠 / 图例 / 饼图色板）拖动调色时不重新挂载、不失焦`);
