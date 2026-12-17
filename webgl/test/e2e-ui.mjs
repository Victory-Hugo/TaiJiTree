import { chromium } from "playwright-core";
import { existsSync, mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { dictionaries } from "../src/i18n.js";
import { openGroups, openTreeFile, storageCommitted } from "./gui.mjs";
import { openProps } from "./propshelp.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const shots = join(root, "screenshots");
mkdirSync(shots, { recursive: true });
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
const url = (pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
const tmp = mkdtempSync(join(tmpdir(), "tt-ui-"));

async function open(locale, size = { width: 1360, height: 820 }) {
  const ctx = await browser.newContext({ locale, viewport: size });
  const page = await ctx.newPage();
  const errors = [];
  const remote = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.route("**/*", (r) => {
    const u = r.request().url();
    if (u.startsWith("file:") || u.startsWith("data:") || u.startsWith("blob:")) return r.continue();
    remote.push(u);
    return r.abort();
  });
  await page.goto(url);
  await page.waitForFunction(() => window.taijitree?.tree);
await openProps(page);
  return { ctx, page, errors, remote };
}

const nodePos = async (page, v) => {
  await page.waitForFunction(() => !window.taijitree.ticking);
  return page.evaluate((id) => {
    const a = window.taijitree;
    const r = a.canvas.getBoundingClientRect();
    return { x: r.left + (a.tree.x[id] - a.view.cx) * a.view.sx + a.view.w / 2, y: r.top + a.view.screenY(a.lay.y[id]) };
  }, v);
};

const snapshot = (page) =>
  page.evaluate(() => {
    const a = window.taijitree;
    return { view: { ...a.view }, selected: a.selected, collapsed: a.collapsed.reduce((s, c) => s + c, 0), rows: a.lay.rows, marker: a.tree.__marker === true, tips: a.tree.n };
  });

async function overflow(page, label) {
  const bad = await page.evaluate(() => {
    const out = [];
    const vw = innerWidth;
    for (const el of document.querySelectorAll("#topbar *, #settings *, #props *, #diag *, #statusbar *, .toast *")) {
      const r = el.getBoundingClientRect();
      if (!r.width || el.closest("[hidden]") || getComputedStyle(el).display === "none") continue;
      if (el.closest("#settings") && document.body.classList.contains("panel-closed")) continue;
      if (["BUTTON", "LABEL", "H2", "H3", "DT", "DD", "B"].includes(el.tagName)) {
        const ellipsis = getComputedStyle(el).textOverflow === "ellipsis" && el.title.includes(el.textContent.trim());
        if (el.id !== "sRenderer" && !ellipsis && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible") out.push(`裁切 ${el.id || el.className || el.tagName}:${el.textContent.trim().slice(0, 20)}`);
      }
      if (r.right > vw + 1 && !el.closest("#statusbar") && !el.closest("#settings")) out.push(`出界 ${el.id || el.className || el.tagName}`);
    }
    const top = document.getElementById("topbar");
    if (top.scrollWidth > top.clientWidth + 1) out.push("顶栏溢出");
    const sb = document.getElementById("statusbar");
    if (sb.scrollWidth > sb.clientWidth + 1 && innerWidth > 960) out.push("状态栏溢出");
    if (document.documentElement.scrollWidth > innerWidth) out.push("页面出现横向滚动");
    return out;
  });
  assert.deepEqual(bad, [], `${label}: ${bad.join("; ")}`);
}

async function dictCheck(page, lang) {
  const bad = await page.evaluate(
    ([dict]) =>
      [...document.querySelectorAll("[data-i18n]")].filter((e) => e.textContent !== dict[e.dataset.i18n]).map((e) => e.dataset.i18n),
    [dictionaries[lang]]
  );
  assert.deepEqual(bad, [], `${lang} 文案未更新`);
  const titles = await page.evaluate(([dict]) => [...document.querySelectorAll("[data-i18n-title]")].filter((e) => e.title !== dict[e.dataset.i18nTitle]).length, [dictionaries[lang]]);
  assert.equal(titles, 0);
  assert.equal(await page.evaluate(() => document.documentElement.lang), lang);
}

// 1. First visit in Chinese
{
  const { ctx, page, errors, remote } = await open("zh-CN");
  await page.evaluate((t) => window.taijitree.load(t), generate("random", 3000, 21));
  await page.evaluate(() => (window.taijitree.tree.__marker = true));
  await dictCheck(page, "zh-CN");
  assert.equal(await page.evaluate(() => localStorage.getItem("taijitree.lang")), null);
  await page.screenshot({ path: join(shots, "zh-full.png") });

  await page.locator("#toggleDiag").click();
  await page.screenshot({ path: join(shots, "zh-diagnostics.png") });
  await page.locator("#diagClose").click();

  const internal = await page.evaluate(() => {
    const a = window.taijitree;
    let best = -1;
    for (let v = a.tree.n; v < a.tree.N; v++) if (!a.lay.hidden[v] && a.tree.tipCount[v] > 20 && a.tree.tipCount[v] < 150) best = v;
    return best;
  });
  assert.ok(internal > 0);
  await page.evaluate((v) => {
    const a = window.taijitree;
    a.view.zoomAt(a.view.w / 2, a.view.h / 2, 2, 2);
    a.view.cx = a.tree.x[v];
    a.view.cy = a.lay.y[v];
    a.renderNow(true);
  }, internal);
  const pos = await nodePos(page, internal);
  await page.mouse.click(pos.x, pos.y);
  const sel = await page.evaluate(() => window.taijitree.selected);
  assert.ok(sel >= 0);
  await page.waitForSelector("#props:not([hidden])");
  await page.screenshot({ path: join(shots, "zh-node.png") });
  await page.locator("#togglePanel").click();
  await page.locator("#togglePanel").click();
  await page.screenshot({ path: join(shots, "zh-settings.png") });

  await page.locator("#propsCollapse").click();
  await page.waitForFunction(() => !window.taijitree.ticking);
  const before = await snapshot(page);
  assert.ok(before.collapsed > 0);
  const frames = await page.evaluate(() => window.taijitree.frames);

  // Switch language: state is kept
  await page.locator('#lang button[data-lang="en"]').click();
  await dictCheck(page, "en");
  const after = await snapshot(page);
  assert.deepEqual(after, before);
  assert.equal(await page.evaluate(() => localStorage.getItem("taijitree.lang")), "en");
  assert.ok((await page.evaluate(() => window.taijitree.frames)) - frames <= 2, "切换语言不应触发额外渲染");
  const text = await page.evaluate(() => [...document.querySelectorAll("#topbar, #settings, #props, #statusbar")].map((e) => e.innerText).join("\n").replace(/中文/, ""));
  assert.ok(!/[一-鿿]/.test(text), `英文界面残留中文: ${text.match(/[^\n]*[一-鿿][^\n]*/)}`);
  await page.screenshot({ path: join(shots, "en-node.png") });
  await page.locator("#toggleDiag").click();
  await page.screenshot({ path: join(shots, "en-full.png") });

  // English is kept after reload
  await storageCommitted(page, "taijitree.lang", "en");
  await page.reload();
  await page.waitForFunction(() => window.taijitree?.tree);
  await dictCheck(page, "en");
  assert.equal(errors.length + remote.length, 0, [...errors, ...remote].join("\n"));
  await ctx.close();
}

// 2. English browser defaults to English; falls back when there is no storage
{
  const { ctx, page, errors } = await open("en-US");
  await dictCheck(page, "en");
  await page.locator('#lang button[data-lang="zh-CN"]').click();
  await dictCheck(page, "zh-CN");
  assert.equal(errors.length, 0, errors.join("\n"));
  await ctx.close();
}

// 3. Existing controls and import
{
  const { ctx, page, errors } = await open("en-US");
  await openGroups(page, "demo", "collapse", "render");
  const rows0 = await page.evaluate(() => window.taijitree.lay.rows);
  await page.fill("#ntips", "2000");
  await page.locator("#random").click();
  await page.waitForFunction(() => window.taijitree.tree.n === 2000);
  await page.fill("#smallN", "10");
  await page.locator("#collapseSmall").click();
  assert.ok((await page.evaluate(() => window.taijitree.wedgeNodes.length)) > 0);
  await page.locator("#expand").click();
  assert.equal(await page.evaluate(() => window.taijitree.wedgeNodes.length), 0);
  await page.locator("#fit").click();
  for (const m of ["min", "mixed", "max"]) {
    await page.locator(`#wedgeMode button[data-value="${m}"]`).click();
    assert.equal(await page.evaluate(() => window.taijitree.wedgeMode), m);
    assert.equal(await page.locator(`#wedgeMode button[data-value="${m}"]`).getAttribute("aria-pressed"), "true");
  }
  await page.locator("#cull").uncheck();
  assert.equal(await page.evaluate(() => window.taijitree.opts.cull), false);
  await page.locator("#lod").uncheck();
  assert.equal(await page.evaluate(() => window.taijitree.opts.lod), false);
  await page.fill("#collapseH", "2");
  await page.locator("#collapseH").dispatchEvent("change");

  const file = join(tmp, "t.nwk");
  writeFileSync(file, "((A:1,B:2)X:1,(C:1,(D:1,E:1):1):2);");
  await openTreeFile(page, file);
  await page.waitForFunction(() => window.taijitree.tree.n === 5);
  assert.match(await page.locator("#sTips").innerText(), /^5$/);
  await page.locator("#worker").check();
  const wfile = join(tmp, "w.nwk");
  writeFileSync(wfile, generate("random", 400, 3));
  await openTreeFile(page, wfile);
  await page.waitForFunction(() => window.taijitree.tree.n === 400);

  const bad = join(tmp, "bad.nwk");
  writeFileSync(bad, "   ");
  await page.setInputFiles("#file", bad);
  await page.waitForSelector("#error:not([hidden])");
  assert.match(await page.locator("#errorText").innerText(), /empty/i);
  await page.locator('#lang button[data-lang="zh-CN"]').click();
  assert.match(await page.locator("#errorText").innerText(), /为空/);
  await page.locator("#errorClose").click();
  assert.equal(await page.locator("#error").isHidden(), true);
  assert.ok(rows0 > 0);
  assert.equal(errors.length, 0, errors.join("\n"));
  await ctx.close();
}

// 4. Top bar, groups and node popup
{
  const { ctx, page, errors } = await open("zh-CN");
  await page.evaluate((t) => window.taijitree.load(t), generate("random", 3000, 21));
  const zh = dictionaries["zh-CN"];
  assert.equal(await page.title(), "TaiJiTree Studio");
  assert.equal(await page.locator(".brand-name").innerText(), "TaiJiTree Studio");
  const top = await page.evaluate(() => [...document.querySelectorAll("#topbar button[id]:not([role=menuitem]), #topbar label.btn")].map((e) => e.id || e.htmlFor));
  assert.deepEqual(top, ["togglePanel", "newProject", "importMenu", "fit", "editUndo", "editRedo", "toggleData", "figAddMenu", "canvasMenu", "canvasZoomOut", "canvasZoomIn", "canvasFit", "exportMenu", "stashBtn", "searchPrev", "searchNext", "searchClear", "toggleDiag", "appearanceButton"]);
  assert.equal(await page.locator("#topbar input[role=combobox]").count(), 1);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#exportList [role=menuitem]")].map((e) => e.id)), ["exportPng", "exportSvg", "exportPdf", "exportSvgFull", "exportPdfFull", "exportTree", "exportClades", "exportProject"]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#importList [role=menuitem]")].map((e) => e.id)), ["importTree", "importProject", "importScript"]);
  assert.equal(await page.locator("#collapse").count(), 0);
  assert.equal(await page.locator("#settings #expand").count(), 1);

  const groups = () =>
    page.evaluate(() =>
      Object.fromEntries([...document.querySelectorAll(".group-head")].map((h) => [h.id.slice(3), h.getAttribute("aria-expanded") === "true" && !document.getElementById(h.getAttribute("aria-controls")).hidden]))
    );
  const g0 = await groups();
  assert.deepEqual(Object.keys(g0), ["panels", "mapBase", "mapLayers", "mapData", "mapSymbol", "mapStyle", "mapGeoData", "mapGeoStyle", "mapLayerLegend", "mapLegend", "layout", "layers", "layerAdd", "wedges", "nodeTexts", "remove", "keep", "tipLabels", "tipLines", "tipSymbols", "nodeSymbols", "nodeLabels", "branchLengths", "rootPoint", "rootEdge", "highlightMore", "cladeLabelMore", "balanceHighlight", "nodeRange", "link", "annotationText", "scaleBar", "scaleGrid", "extraHeatmap", "extraTile", "extraAbsoluteBar", "extraRelativeBar", "extraPoint", "nodePie", "extraLine", "extraBoxplot", "extraViolin", "extraRidge", "nodeTextStyle", "tipTextStyle", "rename", "legend", "branches", "figure", "font", "collapse", "render", "links", "mapHelp", "demo"]);
  assert.deepEqual(Object.entries(g0).filter(([, o]) => o).map(([k]) => k).filter((k) => !/^(panels|canvas|mapBase|mapLayers|mapData|mapSymbol|mapStyle|mapGeoData|mapGeoStyle|mapLayerLegend|links|tipLabels|tipLines|tipSymbols|nodeSymbols|nodeLabels|branchLengths|rootPoint|rootEdge|highlightMore|cladeLabelMore|balanceHighlight|nodeRange|link|annotationText|scaleBar|scaleGrid|extraHeatmap|extraTile|extraAbsoluteBar|extraRelativeBar|extraPoint|nodePie|extraLine|extraBoxplot|extraViolin|extraRidge|nodeTextStyle|tipTextStyle|rename)$/.test(k)), ["layout", "layers", "layerAdd"], "默认展开布局、图层与添加图层；各图层的参数区只在选中该图层时出现");
  assert.equal(await page.locator("#openAngleField").isHidden(), true, "非扇形布局不显示开口角度");

  await page.evaluate(() => window.taijitree.select(window.taijitree.tree.n + 3));
  const keep = () => page.evaluate(() => ({ selected: window.taijitree.selected, collapsed: [...window.taijitree.collapsed].join(""), view: { ...window.taijitree.view }, layout: window.taijitree.layout, marker: window.taijitree.tree.__marker }));
  await page.evaluate(() => (window.taijitree.tree.__marker = true));
  const s0 = await keep();
  await page.waitForFunction(() => !window.taijitree.ticking);
  const f0 = await page.evaluate(() => window.taijitree.frames);
  await page.locator("#gh-legend").focus();
  await page.keyboard.press("Enter");
  await page.locator("#gh-collapse").focus();
  await page.keyboard.press("Space");
  let g = await groups();
  assert.ok(g.layout && g.legend && g.collapse, "可同时展开多个分组（键盘）");
  await page.locator("#gh-layout").click();
  g = await groups();
  assert.ok(!g.layout && g.legend);
  assert.deepEqual(await keep(), s0, "展开收起分组不改变树状态");
  assert.equal(await page.evaluate(() => window.taijitree.frames), f0, "展开收起分组不触发重绘");
  await page.locator("#togglePanel").click();
  await page.waitForTimeout(250);
  await page.locator("#togglePanel").click();
  await page.waitForTimeout(250);
  const s1 = await keep();
  assert.deepEqual([s1.selected, s1.collapsed, s1.layout, s1.marker], [s0.selected, s0.collapsed, s0.layout, s0.marker], "收起侧栏不重置树状态");
  await page.locator("#gh-layout").click();
  await page.locator('#layoutMode button[data-value="fan"]').click();
  assert.equal(await page.locator("#openAngleField").isVisible(), true, "扇形布局显示开口角度");
  await page.locator('#layoutMode button[data-value="rectangular"]').click();
  // The parameter area belongs to the selected layer: it appears after selecting the tip label layer and collapses after selecting the tree layer
  const labelsId = await page.evaluate(() => window.taijitree.layers.find((l) => l.type === "tip_labels").id);
  assert.equal(await page.locator("#grp-tipLabels").isHidden(), true);
  await page.click(`#layerList li[data-id="${labelsId}"] .layer-name`);
  assert.equal(await page.locator("#grp-tipLabels").isVisible(), true);
  await page.click('#layerList li[data-id="tree"] .layer-name');
  assert.equal(await page.locator("#grp-tipLabels").isHidden(), true);

  const internal = await page.evaluate(() => {
    const a = window.taijitree;
    a.select(-1);
    for (let v = a.tree.n + 1; v < a.tree.N; v++) if (!a.lay.hidden[v] && a.tree.tipCount[v] > 20 && a.tree.tipCount[v] < 150) return v;
    return -1;
  });
  await page.evaluate((v) => {
    const a = window.taijitree;
    a.view.zoomAt(a.view.w / 2, a.view.h / 2, 2, 2);
    a.view.cx = a.tree.x[v] + 300 / a.view.sx;
    a.view.cy = a.lay.y[v] - 200 / a.view.sy;
    a.renderNow(true);
  }, internal);
  const geometry = (v) =>
    page.evaluate((v) => {
      const a = window.taijitree;
      const st = document.getElementById("stage").getBoundingClientRect();
      const p = document.getElementById("props").getBoundingClientRect();
      const c = a.canvas.getBoundingClientRect();
      const [x, y] = a.scene.point(v);
      return { st: [st.left, st.top, st.right, st.bottom], p: [p.left, p.top, p.right, p.bottom], node: [c.left + (x - a.view.cx) * a.view.sx + a.view.w / 2, c.top + a.view.screenY(y)] };
    }, v);
  const checkPlacement = async (v, label) => {
    const { st, p, node } = await geometry(v);
    assert.ok(p[0] >= st[0] && p[1] >= st[1] && p[2] <= st[2] && p[3] <= st[3], `${label}: 浮窗超出画布 ${p} / ${st}`);
    assert.ok(!(node[0] > p[0] - 4 && node[0] < p[2] + 4 && node[1] > p[1] - 4 && node[1] < p[3] + 4), `${label}: 浮窗遮挡节点`);
  };
  let pos = await nodePos(page, internal);
  await page.mouse.click(pos.x, pos.y);
  await page.waitForSelector("#props:not([hidden])");
  assert.equal(await page.evaluate(() => window.taijitree.selected), internal);
  await checkPlacement(internal, "画布中部节点");
  assert.equal(await page.locator("#propsActions").isVisible(), true);
  assert.equal(await page.locator("#propsCollapseText").innerText(), zh["props.collapseClade"]);
  const f1 = await page.evaluate(() => window.taijitree.frames);
  await page.locator("#propsCollapse").click();
  assert.ok((await page.evaluate(() => window.taijitree.frames)) > f1, "浮窗折叠立即重绘");
  assert.equal(await page.evaluate((v) => window.taijitree.collapsed[v], internal), 1);
  await page.waitForFunction((t) => document.getElementById("propsCollapseText").textContent === t, zh["props.expandClade"]);
  await checkPlacement(internal, "折叠后");
  const f2 = await page.evaluate(() => window.taijitree.frames);
  await page.locator("#propsHighlight").click();
  assert.ok((await page.evaluate(() => window.taijitree.frames)) > f2, "浮窗高亮立即重绘");
  assert.equal(await page.evaluate(() => window.taijitree.layers.filter((l) => l.type === "highlight").length), 1);
  await page.locator("#propsHlRemove").click();
  await page.locator("#propsCollapse").click();
  assert.equal(await page.evaluate((v) => window.taijitree.collapsed[v], internal), 0);

  const edge = await page.evaluate(() => {
    const a = window.taijitree;
    const out = [];
    for (let v = a.tree.n + 1; v < a.tree.N && out.length < 4; v++) {
      if (a.lay.hidden[v]) continue;
      const [x, y] = a.scene.point(v);
      const px = (x - a.view.cx) * a.view.sx + a.view.w / 2;
      const py = a.view.screenY(y);
      if (px > 20 && px < a.view.w - 20 && py > 20 && py < a.view.h - 20 && (px > a.view.w - 150 || py > a.view.h - 150) && !out.some((u) => Math.abs(a.lay.y[u] - a.lay.y[v]) < 5)) out.push(v);
    }
    return out;
  });
  assert.ok(edge.length >= 2, "应测试靠近画布边缘的节点");
  for (const v of edge) {
    if (await page.locator("#props").isVisible()) await page.click("#propsClose");
    pos = await nodePos(page, v);
    await page.mouse.click(pos.x, pos.y);
    await page.waitForFunction((v) => window.taijitree.selected === v, v);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    await checkPlacement(v, `边缘节点 ${v}`);
  }
  assert.equal(await page.locator(".props").count(), 1, "只有一个浮窗");

  await page.evaluate(() => window.taijitree.select(5));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  assert.equal(await page.locator("#propsCollapse").isHidden(), true, "Tip 不显示折叠");
  assert.equal(await page.locator("#propsRotate").isHidden(), true, "Tip 不能旋转");
  assert.equal(await page.locator("#propsRerootBranchRow").isVisible(), true, "Tip 可在入枝上定根");
  assert.match(await page.locator("#propsList").innerText(), new RegExp(zh["props.tip"]));
  await page.evaluate(() => window.taijitree.select(window.taijitree.tree.root));
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  assert.equal(await page.locator("#propsCollapse").isHidden(), true, "根节点不显示折叠");
  assert.equal(await page.locator("#propsRerootNode").isHidden(), true, "根节点不能再定根");
  await page.locator("#propsClose").click();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  assert.equal(await page.locator("#props").isHidden(), true);
  assert.equal(await page.evaluate(() => window.taijitree.selected), -1);
  assert.equal(errors.length, 0, errors.join("\n"));
  await ctx.close();
}

// 5. Several window sizes
for (const locale of ["zh-CN", "en-US"]) {
  for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 800], [1024, 700], [900, 640], [720, 560]]) {
    const { ctx, page } = await open(locale, { width: w, height: h });
    await page.evaluate(() => window.taijitree.select(window.taijitree.tree.n + 1));
    await page.locator("#toggleDiag").click();
    await page.waitForTimeout(250);
    await overflow(page, `${locale} ${w}x${h}`);
    const canvas = await page.evaluate(() => {
      const r = document.getElementById("stage").getBoundingClientRect();
      return r.width;
    });
    if (w >= 1024) assert.ok(canvas >= w - 660, `${locale} ${w}: 画布宽度 ${canvas}`);
    if (locale === "zh-CN" && (w === 1024 || w === 720)) await page.screenshot({ path: join(shots, `zh-${w}.png`) });
    if (locale === "en-US" && (w === 1024 || w === 720)) await page.screenshot({ path: join(shots, `en-${w}.png`) });
    await ctx.close();
  }
}

await browser.close();
console.log("UI e2e 通过：双语文案、语言保持、状态保持、导入与错误、控件、顶栏与分组、节点浮窗定位与操作、6 种窗口尺寸");
