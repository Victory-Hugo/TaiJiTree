// Property panels, popup menus and dialogs: in both languages, at several window widths (which also stand in for browser
// zoom: 100% at 1360 px is 200% at 680 px and 300% at 453 px), every control must stay inside its panel, no text may be
// clipped, no sibling controls may overlap, no horizontal scrollbar may appear, and every control must receive clicks.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const viewports = (process.env.VIEWPORTS || "1360x900,1024x768,900x700,680x700,453x700").split(",").map((v) => v.split("x").map(Number));

const audit = (sel) => {
  const box = document.querySelector(sel);
  if (!box || box.hidden || !box.getClientRects().length) return [`${sel} is not visible`];
  const bad = [];
  const b = box.getBoundingClientRect();
  if (b.left < -0.5 || b.right > innerWidth + 0.5) bad.push(`${sel} leaves the window horizontally [${b.left.toFixed(0)},${b.right.toFixed(0)}] of ${innerWidth}`);
  if (b.bottom > innerHeight + 0.5 && box.scrollHeight <= box.clientHeight + 1) bad.push(`${sel} leaves the window at the bottom (${b.bottom.toFixed(0)} of ${innerHeight})`);
  const name = (el) => `${el.tagName}#${el.id || ""}.${String(el.className?.baseVal ?? el.className).split(" ")[0]}`;
  const visible = (el) => !el.closest("[hidden],[inert]") && !el.closest("svg") && el.getClientRects().length;
  for (const el of [box, ...box.querySelectorAll("*")]) {
    if (!visible(el) && el !== box) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (el !== box && (r.right > b.right + 0.5 || r.left < b.left - 0.5)) bad.push(`${name(el)} leaves the panel [${r.left.toFixed(0)},${r.right.toFixed(0)}] in [${b.left.toFixed(0)},${b.right.toFixed(0)}]`);
    if (cs.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1 && !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !el.closest(".multi-select")) bad.push(`${name(el)} scrolls or clips horizontally ${el.scrollWidth} > ${el.clientWidth}`);
    if (/^(BUTTON|LABEL)$/.test(el.tagName) && el.scrollWidth > el.clientWidth + 1) bad.push(`${name(el)} text is clipped ${el.scrollWidth} > ${el.clientWidth}`);
    // Select-like controls show their value in a fixed-size field and may truncate it, as a native select does.
    if (/^(BUTTON|SPAN|H2|H3|H4|DT|DD|LABEL)$/.test(el.tagName) && !el.closest(".multi-select") && cs.overflowX !== "visible" && cs.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) bad.push(`${name(el)} is truncated with an ellipsis`);
    if (/^(BUTTON|INPUT|SELECT|SUMMARY)$/.test(el.tagName) && el.type !== "file" && !el.disabled && !el.closest(".visually-hidden")) {
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx >= 0 && cy >= 0 && cx <= innerWidth && cy <= innerHeight) {
        const top = document.elementFromPoint(cx, cy);
        const scroller = el.closest(".props-body,.panel-body,.menu,.modal-box");
        const inView = !scroller || (cy >= scroller.getBoundingClientRect().top && cy <= scroller.getBoundingClientRect().bottom);
        if (inView && top && top !== el && !el.contains(top) && !top.contains(el) && !(el.closest("label") && el.closest("label").contains(top))) bad.push(`${name(el)} is covered by ${name(top)}`);
      }
    }
  }
  for (const row of box.querySelectorAll(".field-row,.switch-row,.anno-line,.anno-row,.pair,.anno-pair,.modal-actions,.menu button,.kv,.segmented")) {
    if (!visible(row)) continue;
    const kids = [...row.children].filter((k) => k.getClientRects().length && !k.hidden && getComputedStyle(k).position !== "absolute");
    for (let i = 0; i < kids.length; i++)
      for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect();
        const c = kids[j].getBoundingClientRect();
        const ox = Math.min(a.right, c.right) - Math.max(a.left, c.left);
        const oy = Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top);
        if (ox > 1 && oy > 1) bad.push(`overlap in ${name(row)}: ${name(kids[i])} / ${name(kids[j])}`);
      }
  }
  return bad;
};

const failures = [];
let checked = 0;
const report = async (page, label, sel) => {
  const bad = await page.evaluate(audit, sel);
  checked++;
  if (bad.length) failures.push(`${label}:\n    ${[...new Set(bad)].slice(0, 8).join("\n    ")}`);
};
const TYPES = ["tip_labels", "tip_points", "tip_point_lines", "node_labels", "annotation_text", "node_points", "node_range", "branch_lengths", "root_edge", "root_point", "extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_point"];
const tag = (vw, vh, locale, theme) => `${vw}x${vh} ${locale} ${theme}`;

for (const [vw, vh] of viewports) {
  for (const locale of (process.env.LOCALES || "zh-CN,en").split(",")) {
    const page = await browser.newPage({ viewport: { width: vw, height: vh }, locale });
    page.on("pageerror", (e) => failures.push(`pageerror ${e}`));
    await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
    await page.waitForFunction(() => window.taijitree?.tree);
    if (locale === "en") await page.click('#lang [data-lang="en"]');
    await page.waitForTimeout(200);
    for (const theme of (process.env.THEMES || "light,dark").split(",")) {
      await page.evaluate((m) => document.documentElement.setAttribute("data-appearance", m), theme);
      const where = tag(vw, vh, locale, theme);

      // Node properties for a tip, an internal node, the root and a collapsed clade; then every hidden row forced on.
      const nodes = await page.evaluate(() => {
        const a = window.taijitree;
        const t = a.tree;
        const internal = [...Array(t.N - t.n).keys()].map((i) => i + t.n).filter((v) => v !== t.root && t.tipCount[v] > 8);
        return { tip: 3, internal: internal[2], root: t.root, collapsed: internal[0] };
      });
      for (const [kind, v] of Object.entries(nodes)) {
        await page.evaluate(([u, k]) => {
          const a = window.taijitree;
          a.applyCollapse(() => {
            a.collapsed.fill(0);
            if (k === "collapsed") a.collapsed[u] = 1;
          });
          a.select(u);
        }, [v, kind]);
        await page.waitForSelector("#props:not([hidden])", { timeout: 5000 }).catch((e) => { throw new Error(`${where} ${kind}: ${e.message.split("\n")[0]}`); });
        await page.waitForTimeout(150);
        await report(page, `${where} node properties (${kind})`, "#props");
      }
      await page.evaluate(() => {
        for (const el of document.querySelectorAll("#props [hidden]")) el.hidden = false;
      });
      await report(page, `${where} node properties (all rows)`, "#props");
      await page.evaluate(() => window.taijitree.select(-1));

      // Settings sidebar: every layer's parameters, groups all open, at the narrowest and the usual sidebar widths
      if (vw >= 900) {
        await page.evaluate(() => {
          const a = window.taijitree;
          for (const t of ["tip_labels", "tip_points", "node_labels", "annotation_text", "node_points", "node_range", "branch_lengths", "root_edge", "root_point", "extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_point"]) if (!a.layers.some((l) => l.type === t)) a.addLayer(t);
          document.body.classList.remove("panel-closed");
          document.body.classList.add("panel-resizing");
        });
        for (const k of ["layout", "layers", "legend", "branches", "figure", "collapse", "nodeTexts", "render", "demo"]) await openGroups(page, k).catch(() => {});
        const ids = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type !== "tree").map((l) => [l.id, l.type]));
        for (const w of [220, 288, 400]) {
          await page.evaluate((x) => document.body.style.setProperty("--panel-w", `${x}px`), w);
          for (const [id, type] of ids) {
            await page.evaluate((i) => document.querySelector(`.layer-list li[data-id="${i}"] .layer-name`).click(), id);
            await report(page, `${where} settings ${w}px ${type}`, "#settings");
          }
        }
        await page.evaluate(() => {
          document.body.style.removeProperty("--panel-w");
          document.body.classList.remove("panel-resizing");
          document.body.classList.add("panel-closed");
        });
      }

      // Popup menus
      for (const [button, menu] of [["#importMenu", "#importList"], ["#exportMenu", "#exportList"], ["#appearanceButton", "#appearanceMenu"]]) {
        if (!(await page.isVisible(button))) continue;
        await page.click(button);
        await page.waitForSelector(`${menu}:not([hidden])`);
        await report(page, `${where} menu ${menu}`, menu);
        await page.keyboard.press("Escape");
        if (await page.isVisible(`${menu}:not([hidden])`)) await page.click(button);
      }
      if (await page.isVisible("#searchInput")) {
        await page.fill("#searchInput", "t1");
        await page.waitForTimeout(250);
        if (await page.isVisible("#searchList:not([hidden])")) await report(page, `${where} search list`, "#searchList");
        await page.evaluate(() => {
          const input = document.querySelector("#searchInput");
          input.value = "";
          input.dispatchEvent(new Event("input", { bubbles: true }));
        });
        await page.keyboard.press("Escape");
      }

      // Diagnostics and PDF dialog as the user opens them, then the project dialog
      await page.click("#toggleDiag");
      await report(page, `${where} #diag`, "#diag");
      await page.click("#toggleDiag");
      await page.click("#exportMenu");
      await page.click("#exportPdfFull");
      await page.click("#exportPdfFullRun");
      await page.waitForSelector("#pdfDlg:not([hidden])");
      await report(page, `${where} #pdfDlg`, "#pdfDlg");
      await page.click("#pdfDlgClose");
      await page.evaluate(() => (document.querySelector("#projectDlg").hidden = false));
      await report(page, `${where} #projectDlg`, "#projectDlg .modal-box");
      await page.evaluate(() => (document.querySelector("#projectDlg").hidden = true));
    }
    await page.close();
  }
}
await browser.close();
console.log(`checked ${checked} states`);
if (failures.length) {
  console.log(failures.slice(0, 80).join("\n"));
  console.log(`${failures.length} failing states`);
  process.exit(1);
}
console.log("popup layout audit: OK");
