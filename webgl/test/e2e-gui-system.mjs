// Shared GUI components and the data manager: select menus (full names, placement, keyboard), the multi-column
// picker, palette previews, parameter groups, terms, title hierarchy, node pies, the overview dashboard and the
// paged tables. Screenshots for light / dark themes at two widths go to test/reports/gui-system/.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import assert from "node:assert/strict";

const exe = ["1217", "1208"].map((v) => `${homedir()}/.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const shots = new URL("./reports/gui-system/", import.meta.url).pathname;
mkdirSync(shots, { recursive: true });
const report = { timings: {} };
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.setItem("taijitree.lang", "en"));
  await page.goto((new URL("../index.html", import.meta.url).href + "?legacyFixture"));
  await page.waitForFunction(() => window.taijitree?.layers.some((l) => l.type === "node_pie"));
  const layerOf = (type) => page.evaluate((type) => window.taijitree.layers.find((l) => l.type === type).params, type);
  const select = (type) => page.evaluate((type) => { const a = window.taijitree; a.selectLayer(a.layers.find((l) => l.type === type).id); }, type);
  const openGroups = (key) => page.locator(`#grp-${key} details.param-group`).evaluateAll((es) => es.forEach((e) => (e.open = true)));

  // ---- select menu: full names, width, placement, keyboard ----
  const LONG = "Very long sample metadata table for the outer heatmap annotation, final revision 2026";
  await page.evaluate((name) => {
    const a = window.taijitree, t = a.tree;
    const labels = Array.from({ length: t.n }, (_, i) => t.labelText.slice(t.labelOff[i], t.labelOff[i + 1]));
    a.extraData.set("long", { id: "long", name: `${name}.csv`, table: { nrow: t.n, columns: [
      { name: "sample", type: "chr", values: labels },
      { name: "an extremely long numeric measurement column name, in micrograms per litre", type: "num", values: labels.map((_, i) => i / 3) },
      { name: "dN", type: "num", values: labels.map((_, i) => (i % 7) / 7) },
      { name: "group", type: "chr", values: labels.map((_, i) => (i % 2 ? "a" : "b")) },
    ] } });
    a.emitChange();
  }, LONG);
  await select("extra_heatmap");
  await page.selectOption("#extraHeatmap-data", "long");
  const src = page.locator("#extraHeatmap-data");
  await src.hover();
  await page.waitForSelector(".select-tip");
  assert.match(await page.textContent(".select-tip"), new RegExp(LONG.slice(0, 40)), "hover shows the full table name");
  assert.match(await page.textContent(".select-tip"), /120 rows × 4 columns/, "and its size");
  await page.mouse.move(800, 600);
  assert.equal(await page.locator(".select-tip").count(), 0);
  await src.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await page.waitForSelector(".select-tip");
  assert.match(await page.textContent(".select-tip"), new RegExp(LONG.slice(0, 40)), "keyboard focus shows the full table name");
  await page.keyboard.press("ArrowDown");
  const menu = page.locator(".select-menu");
  await menu.waitFor();
  assert.equal(await page.locator(".select-tip").count(), 0, "the tip gives way to the open list");
  const opt = menu.locator('[role="option"]', { hasText: LONG });
  assert.equal(await opt.locator(".select-menu-text > span").textContent(), LONG, "the open list shows the whole name");
  const [mb, sb] = [await menu.boundingBox(), await src.boundingBox()];
  assert.ok(mb.width > sb.width, "the list may be wider than its control");
  assert.ok(mb.x >= 0 && mb.x + mb.width <= 1360 && mb.y + mb.height <= 900, "and stays inside the viewport");
  const optBox = await opt.boundingBox();
  assert.ok(optBox.height > 30, "a long option wraps instead of being cut");
  await page.screenshot({ path: `${shots}menu-open-light-1360.png`, clip: { x: 0, y: 0, width: 760, height: 700 } });
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("role")), "option", "arrow keys move between options");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  assert.equal((await layerOf("extra_heatmap")).data, "tip_metadata", "keyboard choice applies");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  assert.equal(await menu.count(), 0, "Escape closes");
  assert.equal(await page.evaluate(() => document.activeElement.id), "extraHeatmap-data", "focus returns to the control");
  await page.selectOption("#extraHeatmap-data", "long");

  // ---- multi-column picker ----
  await openGroups("extraHeatmap");
  const ms = page.locator("#extraHeatmap-columns");
  await ms.click();
  const pop = page.locator("#extraHeatmap-columns-pop");
  assert.equal(await pop.locator('[data-value="sample"]').getAttribute("aria-disabled"), "true", "the key column cannot be a data column");
  await pop.locator('input[type="search"]').fill("micro");
  assert.equal(await pop.locator('[role="option"]:visible').count(), 1, "search filters the columns");
  await pop.locator('input[type="search"]').fill("");
  await pop.locator('[data-act="clear"]').click();
  assert.deepEqual((await layerOf("extra_heatmap")).columns, []);
  await pop.locator('[data-value="dN"]').click();
  await pop.locator('[role="option"]').filter({ hasText: "micrograms" }).click();
  await page.keyboard.press("End");
  await page.keyboard.press(" ");
  let cols = (await layerOf("extra_heatmap")).columns;
  assert.deepEqual(cols, ["dN", "an extremely long numeric measurement column name, in micrograms per litre", "group"], "picks keep the order of clicks; Space picks with the keyboard");
  await pop.locator('[data-value="dN"]').click();
  await pop.locator('[data-value="dN"]').click();
  cols = (await layerOf("extra_heatmap")).columns;
  assert.equal(cols.at(-1), "dN", "unpicking and picking again appends, the others keep their order");
  await page.screenshot({ path: `${shots}multiselect-light-1360.png`, clip: { x: 0, y: 0, width: 760, height: 760 } });
  await page.keyboard.press("Escape");
  assert.equal(await pop.count(), 0);
  assert.match(await ms.textContent(), /selected · /, "the closed picker summarises the selection");
  assert.ok((await ms.getAttribute("title")).includes("micrograms per litre"), "the full list is on the title");

  // ---- palettes: previews from the palette definitions, kind constraints, rendering, R code ----
  await page.selectOption("#extraHeatmap-data", "tip_metadata");
  await page.evaluate(() => { const a = window.taijitree; a.setLayerParams(a.activeLayer, { columns: ["dN", "dS"] }); });
  await openGroups("extraHeatmap");
  const pal = page.locator("#extraHeatmap-palette");
  await pal.click();
  const pm = page.locator(".select-menu");
  assert.equal(await pm.locator('[role="option"]').filter({ hasText: /^viridis$/ }).locator(".swatch").count(), 1, "palette options show a preview");
  const viridis = await pm.locator('[role="option"]').filter({ hasText: /^viridis$/ }).locator(".swatch").getAttribute("style");
  assert.match(viridis, /linear-gradient\(90deg, rgb\(68, 1, 84\)/, "continuous preview is the palette's own gradient (#440154 first)");
  const set2 = await pm.locator('[role="option"]').filter({ hasText: /^Set2$/ });
  assert.ok(await set2.isDisabled(), "discrete palettes are not offered for continuous values");
  assert.match(await set2.locator(".swatch").getAttribute("style"), /rgb\(102, 194, 165\) 0%/, "discrete preview: blocks with hard stops");
  assert.deepEqual(await pm.locator(".select-menu-group").allTextContents(), ["Continuous", "Diverging", "Discrete", "MetBrewer", "lisa", "Customize"], "fitting palettes come first, the artist palettes follow, then the palette editor");
  assert.equal(await pm.locator('[role="option"]').filter({ hasText: /^VanGogh1$/ }).isDisabled(), false, "artist palettes fit continuous values");
  assert.equal(await pm.locator('[role="option"]').count(), 1 + 11 + 9 + 6 + 56 + 128 + 4, "every palette is listed, and the four palette editor actions");
  await pm.locator(".select-menu-search").fill("vangogh1");
  assert.deepEqual(await pm.locator('[role="option"]:visible').allTextContents(), ["VanGogh1"]);
  await pm.locator('[role="option"]:visible').first().click();
  await page.waitForFunction(() => /add_extra_heatmap\([^\n]*palette = "VanGogh1"/.test(document.getElementById("codeText").textContent));
  await pal.click();
  await pm.locator(".select-menu-search").fill("pla");
  assert.deepEqual(await pm.locator('[role="option"]:visible').allTextContents(), ["plasma"]);
  await page.keyboard.press("Enter");
  assert.equal((await layerOf("extra_heatmap")).palette, "plasma");
  assert.match(await pal.getAttribute("style"), /--swatch: linear-gradient\(90deg, #0D0887/, "the closed control keeps a preview");
  const ramp = await page.evaluate(() => { const a = window.taijitree; const l = a.layers.find((l) => l.type === "extra_heatmap"); return a.built.get(l.id).legends.find((g) => g.kind === "continuous").ramp[0]; });
  assert.deepEqual([...ramp].slice(0, 3), [13, 8, 135], "the rendered ramp starts with the previewed colour");
  await page.waitForFunction(() => /add_extra_heatmap\([^\n]*palette = "plasma"/.test(document.getElementById("codeText").textContent));
  await pal.click();
  assert.equal(await page.locator('.select-menu [aria-selected="true"]').textContent(), "plasma", "the current palette is marked");
  await page.screenshot({ path: `${shots}palette-light-1360.png`, clip: { x: 0, y: 0, width: 760, height: 900 } });
  await page.keyboard.press("Escape");
  // Near the bottom edge the list opens upwards.
  await page.setViewportSize({ width: 1360, height: 620 });
  await pal.evaluate((el) => el.scrollIntoView({ block: "end" }));
  await pal.click();
  assert.equal(await page.locator(".select-menu").getAttribute("data-side"), "above", "opens upwards near the bottom");
  const up = await page.locator(".select-menu").boundingBox();
  assert.ok(up.y >= 0 && up.y + up.height <= (await pal.boundingBox()).y + 1, "and fits above its control");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1360, height: 900 });

  // ---- empty advanced group, collapse spacing ----
  assert.ok(!(await page.locator('#grp-extraHeatmap details[data-group="advanced"]').isVisible()), "no empty advanced group");
  await select("extra_boxplot");
  const adv = page.locator('#grp-extraBoxplot details[data-group="advanced"]');
  assert.ok(await adv.isVisible(), "raw boxplot: whisker length is advanced");
  const coef = (await layerOf("extra_boxplot")).coef;
  await openGroups("extraBoxplot");
  await page.selectOption("#extraBoxplot-mode", "stats");
  assert.ok(!(await adv.isVisible()), "summary boxplot: the group disappears");
  await page.selectOption("#extraBoxplot-mode", "raw");
  assert.ok(await adv.isVisible(), "and returns in raw mode");
  assert.equal((await layerOf("extra_boxplot")).coef, coef, "hiding the group keeps the value");
  const heads = await page.locator("#grp-extraBoxplot details.param-group:visible > summary").evaluateAll((es) => es.map((e) => e.getBoundingClientRect().height));
  assert.equal(new Set(heads.map(Math.round)).size, 1, "every group header has the same height");
  await adv.evaluate((d) => (d.open = false));
  const closed = await adv.evaluate((d) => d.getBoundingClientRect().height - d.querySelector("summary").getBoundingClientRect().height);
  assert.ok(closed <= 1.01, `a collapsed group keeps only its header (+ border), got ${closed}`);

  // ---- terms ----
  assert.deepEqual(await page.locator("#extraBoxplot-mode option").allTextContents(), ["Raw values (long)", "Summary values (summary)"]);
  assert.equal(await page.locator("#extraBoxplot-fillField-control .field-row span").first().textContent(), "Fill color");
  await page.locator('[data-lang="zh-CN"]').click();
  assert.deepEqual(await page.locator("#extraBoxplot-mode option").allTextContents(), ["原始数值（长表）", "汇总数值（摘要）"]);
  assert.equal(await page.locator("#extraBoxplot-fillField-control .field-row span").first().textContent(), "填充颜色");
  await page.selectOption("#extraBoxplot-mode", "stats");
  assert.equal(typeof (await layerOf("extra_boxplot")).stats, "object", "the stored mode is still the stats mapping");
  await page.selectOption("#extraBoxplot-mode", "raw");
  // Fixed colour and field mapping are exclusive.
  await page.selectOption("#extraBoxplot-fillField-mode", "field");
  assert.ok(await page.locator("#extraBoxplot-fillField").isVisible());
  assert.ok(!(await page.locator("#extraBoxplot-fillField-fixedRow").isVisible()));
  await page.selectOption("#extraBoxplot-fillField-mode", "fixed");
  assert.ok(!(await page.locator("#extraBoxplot-fillField").isVisible()));
  assert.ok(await page.locator("#extraBoxplot-fillField-fixedRow").isVisible());
  assert.equal((await layerOf("extra_boxplot")).fillField, null);
  await page.locator('[data-lang="en"]').click();

  // ---- same parameters, same rows in every outer layer and the node pie ----
  for (const [key, type] of [["extraHeatmap", "extra_heatmap"], ["extraTile", "extra_tile"], ["extraAbsoluteBar", "extra_absolute_bar"], ["extraPoint", "extra_point"], ["extraLine", "extra_line"], ["extraBoxplot", "extra_boxplot"], ["nodePie", "node_pie"]]) {
    await page.evaluate((type) => { const a = window.taijitree; const l = a.layers.find((l) => l.type === type) ?? a.addLayer(type, { data: "tip_metadata" }); a.selectLayer(l.id); }, type);
    await openGroups(key);
    assert.ok(await page.locator(`#${key}-data`).isVisible(), `${type}: data source`);
    assert.ok(await page.locator(`#grp-${key} .source-controls .icon-btn`).isVisible(), `${type}: the same preview button`);
    if (await page.locator(`#${key}-palette`).isVisible()) assert.ok(await page.locator(`#${key}-palette`).evaluate((e) => e.classList.contains("palette-select")), `${type}: palette preview`);
    // Controls of plain rows share one left edge.
    const lefts = await page.locator(`#grp-${key} .field-row:visible > select, #grp-${key} .field-row:visible > input[type="number"], #grp-${key} .field-row:visible > .multi-select`).evaluateAll((es) => es.map((e) => Math.round(e.getBoundingClientRect().left)));
    assert.ok(lefts.length >= 2 && new Set(lefts).size === 1, `${type}: aligned control column ${lefts}`);
    const labels = await page.locator(`#grp-${key} .field-row:visible > span:first-child`).evaluateAll((es) => es.map((e) => getComputedStyle(e).fontSize));
    assert.equal(new Set(labels).size, 1, `${type}: one label size`);
  }

  // ---- node pie: groups, size mode, colour chips, tips picker ----
  await select("node_pie");
  assert.deepEqual(await page.locator("#grp-nodePie details.param-group").evaluateAll((es) => es.map((e) => [e.dataset.group, !e.hidden])), [["data", true], ["mapping", true], ["style", true], ["size", true], ["advanced", false]]);
  await openGroups("nodePie");
  assert.ok(await page.locator("#nodePie-size").isVisible());
  await page.selectOption("#nodePie-sizeBy-mode", "field");
  assert.ok(await page.locator("#nodePie-sizeBy").isVisible());
  assert.ok(!(await page.locator("#nodePie-size").isVisible()));
  const num = await page.evaluate(() => { const a = window.taijitree; const p = a.layers.find((l) => l.type === "node_pie").params; return a.extraData.get(p.data).table.columns.find((c) => c.type === "num" && c.name !== p.dataBy && !p.columns.includes(c.name))?.name; });
  if (num) {
    await page.selectOption("#nodePie-sizeBy", num);
    assert.ok(await page.locator("#nodePie-sizeRange").isVisible(), "size range follows field mode");
    await page.waitForFunction((num) => document.getElementById("codeText").textContent.includes(`size_by = ${num}`) || document.getElementById("codeText").textContent.includes(`size_by = "${num}"`), num);
  }
  await page.selectOption("#nodePie-sizeBy-mode", "fixed");
  assert.equal((await layerOf("node_pie")).sizeBy, null);
  assert.ok(await page.locator("#nodePie-size").isVisible());
  const chips = await page.locator("#nodePie-colors .color-chip").count();
  assert.ok(chips >= 2, "category colours are compact chips");
  const chipBox = await page.locator("#nodePie-colors").boundingBox();
  assert.ok(chipBox.height <= 180, "and do not fill the panel");
  assert.equal(await page.locator('#nodePie-columns').getAttribute("aria-haspopup"), "listbox", "pie columns use the shared picker");
  await page.locator("#nodePie-columns").click();
  assert.equal(await page.locator('#nodePie-columns-pop [role="option"][aria-disabled="true"]').count() >= 1, true, "the key column is not a category");
  await page.keyboard.press("Escape");
  await page.selectOption("#nodePie-treeBy", "mrca");
  assert.ok(await page.locator("#nodePie-tips").isVisible(), "MRCA tips use the same picker");
  await page.selectOption("#nodePie-treeBy", "node");

  // ---- title hierarchy ----
  const weight = (sel) => page.locator(sel).first().evaluate((e) => { const s = getComputedStyle(e); return [parseFloat(s.fontSize), Number(s.fontWeight)]; });
  const levels = [await weight("#settingsTitle"), await weight("#gh-layers"), await weight("#gh-nodePie"), await weight('#grp-nodePie details.param-group > summary'), await weight("#grp-nodePie .field-row > span")];
  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i][0] <= levels[i - 1][0] && levels[i][1] <= levels[i - 1][1], `level ${i + 1} is not heavier than level ${i}: ${JSON.stringify(levels)}`);
  }
  assert.ok(levels[0][0] > levels[3][0] && levels[1][1] > levels[4][1]);

  // ---- data manager: dashboard ----
  await page.click("#toggleData");
  await page.waitForSelector("#dvDash:not([hidden])");
  const stats = await page.evaluate(() => window.taijitree.treeStats());
  const cards = await page.locator(".dv-stat-v").allTextContents();
  assert.deepEqual(cards.slice(0, 3), [String(stats.tips), String(stats.internal), String(stats.poly)]);
  assert.equal(cards[3], "100%");
  assert.match(await page.textContent(".dv-summary"), new RegExp(`${stats.tips} tips and ${stats.internal} internal nodes`));
  const binTotal = await page.locator(".dv-hist title").evaluateAll((es) => es.reduce((s, e) => s + Number(/: ([\d,]+) branches/.exec(e.textContent)[1].replace(/,/g, "")), 0));
  assert.equal(binTotal, stats.present, "the histogram counts every branch with a length once");
  const own = await page.evaluate(() => { const t = window.taijitree.tree; const v = []; for (let i = 0; i < t.N; i++) if (i !== t.root) v.push(window.taijitree.branchLoaded[i]); v.sort((a, b) => a - b); return { min: v[0], max: v.at(-1), median: v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2, sum: v.reduce((a, b) => a + b, 0) }; });
  for (const k of ["min", "max", "median", "sum"]) assert.ok(Math.abs(own[k] - stats.lengths[k]) < 1e-9 * Math.max(1, Math.abs(own[k])), `${k} from the loaded lengths`);
  // A cladogram display mode does not change the file's statistics.
  await page.evaluate(() => window.taijitree.setBranchMode("none"));
  assert.deepEqual(await page.evaluate(() => window.taijitree.treeStats().lengths.max), stats.lengths.max);
  await page.evaluate(() => window.taijitree.setBranchMode("tree"));

  // ---- data manager: paged tables ----
  await page.click('#dvTreeSeg button[data-tree="nodes"]');
  const st = () => page.evaluate(() => window.taijitreeViewer.state());
  let s = await st();
  assert.equal(s.pageSize, 50, "50 rows per page by default");
  assert.equal(s.pages, Math.ceil((stats.tips + stats.internal) / 50));
  assert.equal(await page.textContent("#dvRange"), `Showing 1–50 of ${stats.tips + stats.internal}`);
  assert.ok(s.rendered <= 50);
  for (const size of [25, 100, 200, 50]) {
    await page.selectOption("#dvPageSize", String(size));
    s = await st();
    assert.equal(s.pages, Math.ceil(s.view / size));
    assert.ok(s.rendered <= size);
  }
  await page.fill("#dvPage", String(s.pages));
  await page.press("#dvPage", "Enter");
  s = await st();
  assert.equal(await page.textContent("#dvRange"), `Showing ${(s.pages - 1) * 50 + 1}–${s.view} of ${s.view}`);
  assert.ok(await page.locator("#dvNext").isDisabled());
  await page.click("#dvPrev");
  assert.equal((await st()).page, s.pages - 2);
  await page.screenshot({ path: `${shots}nodes-light-1360.png`, clip: { x: 760, y: 56, width: 600, height: 840 } });
  // Filtering re-counts and returns to a page that exists.
  await page.locator('.dv-filter[data-c="2"]').fill("tip");
  await page.waitForFunction(() => window.taijitreeViewer.state().view < 239);
  s = await st();
  assert.equal(s.view, stats.tips);
  assert.equal(s.page, 0);
  assert.match(await page.textContent("#dvRange"), new RegExp(`of ${stats.tips} \\(filtered from ${stats.tips + stats.internal}\\)`));
  // The CSV is the whole table, not the filtered page.
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#dvCsv")]);
  const csv = readFileSync(await dl.path(), "utf8").trim().split("\n");
  assert.equal(csv.length, stats.tips + stats.internal + 1, "CSV export keeps every row");
  assert.match(await page.getAttribute("#dvCsv", "title"), /all 239 rows/);
  await page.locator('.dv-filter[data-c="2"]').fill("");
  await page.waitForFunction(() => window.taijitreeViewer.state().view === 239);
  // Numeric and text sort.
  await page.locator('.dv-hcell[data-c="3"] .dv-hname').click();
  await page.locator('.dv-hcell[data-c="3"] .dv-hname').click();
  const parents = await page.locator('#dvRows .dv-row .dv-cell[data-j="3"]').evaluateAll((es) => es.slice(0, 5).map((e) => Number(e.textContent)));
  assert.deepEqual(parents, [...parents].sort((a, b) => b - a), "numeric descending");
  await page.locator('.dv-hcell[data-c="1"] .dv-hname').click();
  const labels = await page.locator('#dvRows .dv-row .dv-cell[data-j="1"]').evaluateAll((es) => es.slice(0, 4).map((e) => e.textContent));
  assert.deepEqual(labels, [...labels].sort(), "text ascending");
  // Read-only: no editor opens on tree data.
  await page.locator('#dvRows .dv-row .dv-cell[data-j="1"]').first().dblclick();
  assert.equal(await page.locator("#dvEditor input").count(), 0, "tree data stays read-only");
  await page.click('#dvTreeSeg button[data-tree="branches"]');
  s = await st();
  assert.equal(s.view, stats.branches);
  assert.equal(s.pageSize, 50);
  assert.equal(await page.locator("#dvPager").isVisible(), true, "branches use the same pager");
  const rowH = await page.locator("#dvRows .dv-row").first().evaluate((e) => e.getBoundingClientRect().height);
  await page.click('#dvTreeSeg button[data-tree="nodes"]');
  assert.equal(await page.locator("#dvRows .dv-row").first().evaluate((e) => e.getBoundingClientRect().height), rowH, "same row height");

  // ---- boundary tables ----
  const table = (rows, ncol = 2, opts = {}) => page.evaluate(([rows, ncol, opts]) => {
    const a = window.taijitree;
    const id = `edge-${rows}-${ncol}-${opts.tag ?? ""}`;
    const columns = Array.from({ length: ncol }, (_, j) => ({ name: j === 0 && opts.longName ? "a column name that is much longer than any column could reasonably be, and then some more" : `c${j}`, type: j % 2 ? "num" : "chr", values: Array.from({ length: rows }, (_, i) => (j % 2 ? i * 1.000000000123 + j : opts.longValue ? `value ${i} `.repeat(40) : `r${i}`)) }));
    a.extraData.set(id, { id, name: `${id}.csv`, table: { nrow: rows, columns } });
    a.emitChange();
    window.taijitreeViewer.open(id);
    return id;
  }, [rows, ncol, opts]);
  for (const [rows, pages] of [[0, 1], [24, 1], [50, 1], [51, 2]]) {
    await table(rows);
    s = await st();
    assert.equal(s.pages, pages, `${rows} rows -> ${pages} pages`);
    if (!rows) {
      assert.equal(await page.textContent("#dvRange"), "No records");
      assert.ok(await page.locator("#dvNoRows").isVisible());
    }
    if (rows === 51) {
      await page.click("#dvNext");
      assert.equal(await page.textContent("#dvRange"), "Showing 51–51 of 51");
      assert.equal((await st()).rendered, 1);
    }
  }
  await table(30, 1, { tag: "one" });
  assert.equal((await st()).view, 30);
  await table(60, 60, { tag: "wide", longName: true, longValue: true });
  const scrollW = await page.locator("#dvScroll").evaluate((e) => [e.scrollWidth, e.clientWidth]);
  assert.ok(scrollW[0] > scrollW[1], "many columns scroll sideways inside the table");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "the page itself does not scroll sideways");
  const cell = page.locator('#dvRows .dv-cell[data-j="1"]').nth(3);
  assert.equal(await cell.getAttribute("title"), await cell.textContent(), "full value on hover");
  assert.equal(await cell.textContent(), "4.000000000369", "numbers keep their precision");
  // Editing extra data still works through the pages.
  await page.click("#dvNext");
  const first = page.locator('#dvRows .dv-row .dv-cell[data-j="1"]').first();
  await first.dblclick();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("123.5");
  await page.keyboard.press("Enter");
  s = await st();
  assert.equal(s.edits, 1);
  assert.equal(s.page, 1, "the edit stays on its page");
  await page.click("#dvApply");
  assert.equal((await st()).dirty, false);
  assert.equal(await page.evaluate(() => window.taijitree.extraData.get("edge-60-60-wide").table.columns[1].values[50]), 123.5);

  // ---- large table: paging, filtering and opening stay fast; the DOM holds one page at most ----
  const big = await page.evaluate(() => {
    const a = window.taijitree, n = 100000;
    const v = new Array(n), w = new Array(n);
    for (let i = 0; i < n; i++) { v[i] = `s${i}`; w[i] = (i * 7919) % 1000; }
    a.extraData.set("big", { id: "big", name: "big.csv", table: { nrow: n, columns: [{ name: "id", type: "chr", values: v }, { name: "x", type: "num", values: w }] } });
    a.emitChange();
    const t0 = performance.now();
    window.taijitreeViewer.open("big");
    const open = performance.now() - t0;
    const t1 = performance.now();
    for (let k = 0; k < 20; k++) document.getElementById("dvNext").click();
    const page = (performance.now() - t1) / 20;
    const t2 = performance.now();
    document.getElementById("dvPage").value = "1500";
    document.getElementById("dvPage").dispatchEvent(new Event("change"));
    const jump = performance.now() - t2;
    const ed = window.taijitreeViewer.editor();
    const t3 = performance.now();
    ed.setFilter(1, ">500");
    const filter = performance.now() - t3;
    ed.setFilter(1, "");
    return { open, page, jump, filter, rows: document.querySelectorAll("#dvRows .dv-row").length, state: window.taijitreeViewer.state() };
  });
  report.timings.bigTable = big;
  assert.ok(big.rows <= 50, `DOM rows ${big.rows}`);
  assert.equal(big.state.page, 1499);
  assert.ok(big.page < 50 && big.open < 500, JSON.stringify(big));
  const t0 = Date.now();
  await page.click('#dvTabTree');
  await page.click('#dvTreeSeg button[data-tree="info"]');
  await page.waitForSelector("#dvDash:not([hidden])");
  report.timings.dashboardSwitchMs = Date.now() - t0;

  // ---- missing branch lengths ----
  await page.evaluate(() => window.taijitree.load("((a:1,b:2):0.5,(c,d:3):1);", { name: "partial.nwk" }));
  await page.waitForFunction(() => window.taijitree.tree?.n === 4);
  await page.evaluate(() => window.taijitreeViewer.rerender());
  const partial = await page.evaluate(() => window.taijitree.treeStats());
  assert.equal(partial.present, 5);
  assert.deepEqual([partial.lengths.min, partial.lengths.max, partial.lengths.sum], [0.5, 3, 7.5], "a missing length is not counted as 1");
  assert.match(await page.textContent("#dvDash"), /1 branches have no length in the tree file/);
  await page.evaluate(() => window.taijitree.setLadderize(true));
  assert.equal(await page.evaluate(() => window.taijitree.treeStats().present), 5, "ladderizing keeps which lengths are missing");
  await page.evaluate(() => window.taijitree.load("((a,b),(c,d));", { name: "topology.nwk" }));
  await page.waitForFunction(() => window.taijitree.source?.name === "topology.nwk");
  await page.evaluate(() => window.taijitreeViewer.rerender());
  assert.ok(await page.locator(".dv-emptystate").isVisible(), "no lengths: an empty state, not invented numbers");
  assert.equal(await page.locator(".dv-hist").count(), 0);

  assert.deepEqual(errors, []);
  writeFileSync(`${shots}report.json`, JSON.stringify(report, null, 2));
  console.log("GUI system passed", JSON.stringify(report.timings));
} finally {
  await browser.close();
}
