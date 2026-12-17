// Data viewer layout: single-line dataset dropdown, height / width adjustment, maximise and restore, remembered size, independent table scrolling, and the data file path in the advanced settings of the R code.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const errors = [];

for (const [locale, appearance] of [["zh-CN", "light"], ["en-US", "dark"]]) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale, colorScheme: appearance });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const box = (sel) => page.locator(sel).boundingBox();
  const inView = async (sel) => {
    const b = await box(sel);
    const vp = page.viewportSize();
    return b.x >= -1 && b.y >= -1 && b.x + b.width <= vp.width + 1 && b.y + b.height <= vp.height + 1;
  };
  const drag = async (sel, dx, dy) => {
    const b = await box(sel);
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up();
    await frames();
  };

  await page.click("#toggleData");
  await page.click("#dvTabExtra");
  await frames();
  assert.equal(await page.locator("#dvPathBar").count(), 0);
  assert.equal(await page.locator("#dvSplit").count(), 0);
  assert.equal(await page.locator(".dv-chips").count(), 0);

  // Default: the table takes most of the panel height and the header stays fixed in the scroll area.
  const panel0 = await box("#dataViewer");
  const table0 = await box("#dvScroll");
  assert.ok(table0.height > panel0.height * 0.38, `table height ${table0.height} of ${panel0.height}`);
  const scrollInfo = await page.evaluate(() => {
    const s = document.getElementById("dvScroll");
    s.scrollTop = 200;
    return { top: s.scrollTop, head: document.getElementById("dvHead").getBoundingClientRect().top - s.getBoundingClientRect().top, bar: document.querySelector(".dv-bar").getBoundingClientRect().top };
  });
  assert.ok(scrollInfo.top > 0 && Math.abs(scrollInfo.head) < 3);

  // The file selection area is always one line: with 1 and 100 datasets imported the dropdown height and table height do not change.
  const pickerBox0 = await box("#dvPicker");
  const secHead0 = await box(".dv-sec-head");
  const tableBefore = await box("#dvScroll");
  const paneBefore = await box("#dvPaneExtra");
  const shown = await page.textContent("#dvPickerName");
  assert.ok(secHead0.height <= 40, `selector row ${secHead0.height}px`);
  for (let k = 0; k < 100; k++) {
    await page.evaluate((k) => {
      const f = new File([`label,value\nt1,${k}\nt2,2\n`], `file-number-${k}-with-a-fairly-long-name.csv`, { type: "text/csv" });
      const dt = new DataTransfer();
      dt.items.add(f);
      const input = document.getElementById("dvImportFile");
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, k);
    if (k % 20 === 19) await frames();
  }
  await page.waitForFunction(() => window.taijitree.dataTables().length >= 104, null, { timeout: 60000 });
  // The same table as before is shown again (each table shows its own match report).
  await page.evaluate((label) => window.taijitreeViewer.open(window.taijitree.dataTables().find((x) => x.label === label).id), shown);
  await frames();
  const pickerBox1 = await box("#dvPicker");
  assert.equal(pickerBox1.height, pickerBox0.height, "picker keeps one row");
  assert.equal((await box(".dv-sec-head")).height, secHead0.height);
  assert.ok(Math.abs((await box("#dvScroll")).height + (await box("#dvPaneExtra")).height - tableBefore.height - paneBefore.height) < 2, "the number of data sets takes no table space");
  assert.equal(await page.evaluate(() => document.getElementById("dvPaneExtra").scrollWidth <= document.getElementById("dvPaneExtra").clientWidth), true, "no horizontal overflow");

  // Dropdown list: drawn outside the dialog, scrollable, stays within the window; switch and delete.
  await page.click("#dvPicker");
  const menuBox = await box(".dv-menu");
  const vp = page.viewportSize();
  assert.ok(menuBox.x >= 0 && menuBox.y >= 0 && menuBox.x + menuBox.width <= vp.width && menuBox.y + menuBox.height <= vp.height, "menu inside the window");
  assert.equal(await page.locator(".dv-menu").evaluate((m) => m.scrollHeight > m.clientHeight && getComputedStyle(m).overflowY === "auto"), true, "menu scrolls");
  assert.equal(await page.locator(".dv-menu .dv-chip").count(), 104);
  assert.equal(await page.locator('.dv-menu .dv-pick[aria-selected="true"]').count(), 1);
  await page.locator(".dv-menu .dv-pick", { hasText: "file-number-7-" }).scrollIntoViewIfNeeded();
  await page.locator(".dv-menu .dv-pick", { hasText: "file-number-7-" }).click();
  await frames();
  assert.equal(await page.locator(".dv-menu").count(), 0, "menu closes after picking");
  assert.match(await page.textContent("#dvPickerName"), /file-number-7-/);
  assert.match(await page.textContent("#dvInfo"), /file-number-7-/);
  assert.ok((await page.evaluate(() => window.taijitreeViewer.state())).view === 2);
  // After deleting the current dataset it switches safely to another; after deleting all it enters the empty state.
  await page.click("#dvPicker");
  await page.locator(".dv-menu .dv-chip", { hasText: "file-number-7-" }).locator(".dv-del").click();
  await frames();
  assert.equal(await page.locator(".dv-menu").count(), 1, "menu stays open while data sets remain");
  assert.notEqual(await page.textContent("#dvPickerName"), "");
  assert.equal(await page.locator(".dv-menu .dv-chip").count(), 103);
  await page.keyboard.press("Escape");
  await page.evaluate(() => { for (const x of window.taijitree.dataTables()) if (x.fileName.startsWith("file-number-") || x.fileName.startsWith("traits")) window.taijitree.removeTable(x.id); });
  await page.evaluate(() => window.taijitreeViewer.refresh());
  await frames();
  assert.equal(await page.evaluate(() => window.taijitree.dataTables().length), 4);
  await page.evaluate(() => { for (const x of window.taijitree.dataTables()) window.taijitree.removeTable(x.id); });
  await page.evaluate(() => window.taijitreeViewer.refresh());
  await frames();
  assert.equal(await page.locator("#dvPicker").isDisabled(), true);
  assert.equal(await page.locator("#dvViewer").isHidden(), true);
  assert.equal(await page.locator("#dvEmpty").isVisible(), true);
  await page.reload();
  await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
  await page.click("#toggleData");
  await page.click("#dvTabExtra");
  await frames();

  // Bottom edge and bottom-left corner: adjust height and width, limited by the visible area.
  const p1 = await box("#dataViewer");
  await drag("#dvResizeBottom", 0, -150);
  assert.ok((await box("#dataViewer")).height < p1.height - 100);
  await drag("#dvResizeBottom", 0, 3000);
  assert.ok(await inView("#dataViewer"));
  const p2 = await box("#dataViewer");
  await drag("#dvResizeCorner", -120, -60);
  const p3 = await box("#dataViewer");
  assert.ok(p3.width > p2.width + 80 && p3.height < p2.height - 40);
  assert.ok(await inView("#dataViewer"));

  // Maximise and restore; when maximised the table fills the remaining space and the divider can still be dragged.
  const tableAtRestored = await box("#dvScroll");
  await page.click("#dvMax");
  await page.waitForTimeout(500);
  const m = await box("#dataViewer");
  assert.ok(m.width > p3.width + 100 && m.height > p3.height);
  assert.ok(await inView("#dataViewer"));
  const tm = await box("#dvScroll");
  assert.ok(tm.height >= 80);
  assert.ok(tm.height > tableAtRestored.height + 40, "maximized table gets the extra height");
  const pager = await box("#dvPager");
  assert.ok(pager.y + pager.height <= m.y + m.height, "pager stays inside the maximized panel");
  await page.click("#dvMax");
  await page.waitForTimeout(500);
  const r = await box("#dataViewer");
  assert.ok(Math.abs(r.width - p3.width) < 2 && Math.abs(r.height - p3.height) < 2, "restore returns to the previous size");

  // After closing and reopening, the size and split ratio are kept.
  const sc = await box("#dvScroll");
  await page.click("#dvClose");
  await page.waitForFunction(() => document.getElementById("dataViewer").getBoundingClientRect().width === 0);
  await page.click("#toggleData");
  await page.waitForFunction((w) => Math.abs(document.getElementById("dataViewer").getBoundingClientRect().width - w) < 2, r.width);
  await frames();
  assert.ok(Math.abs((await box("#dataViewer")).height - r.height) < 2);
  assert.ok(Math.abs((await box("#dvScroll")).height - sc.height) < 2);

  // Table content causes no page-level horizontal overflow and the scroll area scrolls independently.
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  assert.equal(await page.evaluate(() => { const s = document.getElementById("dvScroll"); return getComputedStyle(s).overflowX === "auto" && getComputedStyle(s).overflowY === "auto"; }), true);

  // The data file path is in the advanced settings of the R code: collapsed by default, files are read by name when empty and by this path when filled.
  const rows = Array.from({ length: 1999 }, (_, i) => `t${i + 1},${i % 7},g${i % 5}`).join("\n");
  await page.setInputFiles("#dvImportFile", { name: "traits.csv", mimeType: "text/csv", buffer: Buffer.from(`label,value,group\n${rows}\n`) });
  await page.waitForFunction(() => window.taijitreeViewer.state()?.view === 1999);
  await frames();
  const grid = await page.evaluate(() => { const s = document.getElementById("dvScroll"); s.scrollTop = s.scrollHeight; return { scrollable: s.scrollHeight > s.clientHeight, rendered: document.getElementById("dvRows").childElementCount }; });
  assert.ok(grid.scrollable && grid.rendered > 0 && grid.rendered < 200);
  // A mapping that reads the table brings its add_extra_data() into the code.
  await page.evaluate(() => { const a = window.taijitree; a.setColorBy("branch", { data: [...a.extraData.keys()].at(-1), field: "group", palette: null, naColor: null }); });
  await frames();
  const adv = page.locator("#codeAdvanced");
  assert.equal(await adv.isVisible(), true);
  assert.equal(await adv.evaluate((d) => d.open), false);
  const code = () => page.evaluate(() => document.getElementById("codeBody").textContent);
  const before = await code();
  assert.match(before, /read_(csv|tsv)|read_excel/);
  await adv.locator("summary").click();
  const rowOf = page.locator("#codePaths .field-row", { hasText: "traits.csv" });
  const input = rowOf.locator("input");
  const file = "traits.csv";
  await input.fill(`/data/set/${file}`);
  await input.press("Tab");
  await frames();
  assert.ok((await code()).includes(`"/data/set/${file}"`), "full path is used\n" + (await code()).slice(0, 1500) + "\n" + file);
  await input.fill("");
  await input.press("Tab");
  await frames();
  assert.ok(!(await code()).includes("/data/set/"));
  await input.fill("C:\\fakepath\\x.csv");
  await input.press("Tab");
  await frames();
  assert.equal(await input.inputValue(), "");
  await ctx.close();
}
assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-dataviewer-layout OK");
