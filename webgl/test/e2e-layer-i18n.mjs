// Visible text of the layer panel in the Chinese interface: add every layer type in turn, expand its parameter area and collect the visible text, options, group names,
// titles and placeholders of the sidebar; after switching English -> Chinese collect again; both must agree (dynamically generated options update with the language).
// Data-derived text (column names, table names, palette names as option values, the data part of a layer name after the middle dot) is not translated and not counted.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: "zh-CN" });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.layers?.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
await page.click('#lang button[data-lang="zh-CN"]');

// Terms kept in English in the Chinese dictionary on purpose: file formats, product names, and R argument / function
// / value names given in parentheses so the GUI maps onto the R API.
const KEEP = /\b(R|MIT|PNG|SVG|PDF|CSV|TSV|TXT|XLSX|xlsx|Newick|NEXUS|NHX|BEAST|PhyloXML|PHYLIP|Nextstrain|jplace|JSON|WebGL2?|Web Worker|TaiJiTree|Studio|taijitree|taijiread_tree|taijiwrite_tree|NA|ID|label|node|tip|Clade|ape|hjust|vjust|linewidth|dendrogram|void|tree2|TRUE|continuous|adjust_size|add_extra_data|ladderize|mm|pt|LOD|save_plot|MetBrewer|lisa|nrd0|nrd|Codeml|dN|dS|txt|MRCA|ICP|Ctrl|Alt)\b/g;

const collect = (scope = ".panel") =>
  page.evaluate((scope) => {
    const panel = document.querySelector(scope);
    const shown = (el) => !!el && el.getClientRects().length > 0 && !el.closest("[hidden]");
    const out = new Set();
    const add = (where, s) => {
      s = (s ?? "").replace(/\s+/g, " ").trim();
      if (s) out.add(`${where}\t${s}`);
    };
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      // The language buttons name each language in itself; the renderer string comes from the GPU driver.
      if (!shown(el) || el.closest("select, #layerList .layer-name, #codeText, #sRenderer, #lang")) continue;
      add("text", n.textContent);
    }
    for (const name of panel.querySelectorAll("#layerList .layer-name")) add("layer", name.textContent.split(" · ")[0]);
    for (const sel of panel.querySelectorAll("select")) {
      if (!shown(sel)) continue;
      for (const o of sel.options) if (!o.hidden && o.textContent !== o.value) add("option", o.textContent);
      for (const g of sel.querySelectorAll("optgroup")) add("optgroup", g.label);
    }
    for (const el of panel.querySelectorAll("[title], [placeholder], [aria-label]")) {
      if (!shown(el)) continue;
      add("title", el.getAttribute("title"));
      add("placeholder", el.getAttribute("placeholder"));
      add("aria", el.getAttribute("aria-label"));
    }
    return [...out];
  }, scope);

// User data shown as is: column names, table and file names (also inside legend titles and summaries).
const dataNames = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const names = [...(a.meta?.columns.keys() ?? []), a.meta?.name, "value", "category"];
    for (const d of a.extraData.values()) names.push(d.name, d.title, ...d.table.columns.map((c) => c.name));
    return names.filter(Boolean);
  });
let DATA = null;
const english = (list) =>
  list.filter((s) => {
    let text = s.split("\t")[1];
    for (const n of DATA) text = text.split(n).join("");
    return /[A-Za-z]{2,}/.test(text.replace(KEEP, ""));
  });

assert.equal(await page.innerText('[data-page="mit"]'), "MIT 许可证");
const types = await page.evaluate(() => [...document.querySelectorAll("#layerAdd option")].map((o) => o.value).filter(Boolean));
const found = new Map();
DATA = (await dataNames()).sort((a, b) => b.length - a.length);
for (const type of types) {
  await page.evaluate(() => window.taijitree.select(5));
  await page.selectOption("#layerAdd", type);
  await page.evaluate(() => {
    for (const head of document.querySelectorAll(".panel .group-head[aria-expanded=false]")) head.click();
  });
  const zh = await collect();
  await page.click('#lang button[data-lang="en"]');
  await page.click('#lang button[data-lang="zh-CN"]');
  const again = await collect();
  assert.deepEqual(again.sort(), zh.sort(), `${type}: text differs after en → zh`);
  for (const s of english(zh)) found.set(s, [...(found.get(s) ?? []), type]);
}
// The whole page once more (top bar, status bar, code panel head, node popover), the generated R code excluded.
await page.evaluate(() => window.taijitree.select(5));
for (const s of english(await collect("body"))) found.set(s, ["page"]);
for (const [s, where] of found) console.log(`${s}\t(${where.length === types.length ? "all" : where.join(",")})`);
assert.deepEqual(errors, []);
assert.equal(found.size, 0, "untranslated text in the Chinese interface");
console.log(`e2e-layer-i18n: ${types.length} layer types, no untranslated text`);
await browser.close();
