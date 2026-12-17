// Overflow audit of the settings sidebar: for every layer x language x theme x sidebar width, all visible controls must lie within the visible area of the panel with no horizontal scrolling.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { openGroups } from "./gui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const widths = (process.env.WIDTHS || "220,260,288,360,480,640").split(",").map(Number);
const viewports = (process.env.VIEWPORTS || "1360x900,900x700").split(",").map((v) => v.split("x").map(Number));
const TYPES = ["tip_labels", "tip_points", "tip_point_lines", "node_labels", "annotation_text", "node_points", "node_range", "branch_lengths", "root_edge", "root_point", "extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_point"];

const audit = () =>
  document.querySelector("#settings .panel-body") &&
  (() => {
    const body = document.querySelector("#settings .panel-body");
    const box = body.getBoundingClientRect();
    const bad = [];
    const limitR = box.left + body.clientWidth + 0.5;
    if (body.scrollWidth > body.clientWidth + 0.5) bad.push(`panel-body scrollWidth ${body.scrollWidth} > ${body.clientWidth}`);
    for (const el of body.querySelectorAll("*")) {
      if (el.closest("[hidden]") || el.closest("svg") || !el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      const id = el.id || el.className?.baseVal || el.className || el.tagName;
      if (el.type === "file") continue;
      if (r.right > limitR || r.left < box.left - 0.5) bad.push(`${el.tagName}#${id} [${r.left.toFixed(0)},${r.right.toFixed(0)}] limit ${limitR.toFixed(0)}`);
      else if (/^(INPUT|SELECT|BUTTON)$/.test(el.tagName) && r.width < 28 && el.type !== "file" && el.type !== "checkbox" && el.type !== "radio" && !el.closest(".icon-btn,.layer-row")) bad.push(`${el.tagName}#${id} too narrow ${r.width.toFixed(0)}`);
    }
    // Adjacent controls in the same row must not overlap.
    for (const row of body.querySelectorAll(".field-row,.switch-row,.anno-line,.anno-row,.pair,.layer-row,.check-item")) {
      if (row.closest("[hidden]") || !row.getClientRects().length) continue;
      const kids = [...row.children].filter((k) => k.getClientRects().length && !k.hidden);
      for (let i = 0; i < kids.length; i++)
        for (let j = i + 1; j < kids.length; j++) {
          const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 1 && oy > 1) bad.push(`overlap in ${row.className}: ${kids[i].tagName}#${kids[i].id} / ${kids[j].tagName}#${kids[j].id}`);
        }
    }
    return bad;
  })();

const failures = [];
let checked = 0;
for (const [vw, vh] of viewports) {
  for (const locale of (process.env.LOCALES || "zh-CN,en").split(",")) {
    const page = await browser.newPage({ viewport: { width: vw, height: vh }, locale });
    page.on("pageerror", (e) => failures.push(`pageerror ${e}`));
    await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
    await page.waitForFunction(() => window.taijitree?.tree);
    if (locale === "en") await page.click('#lang [data-lang="en"]');
    await page.waitForFunction(() => window.taijitree.layers.some((l) => l.type === "extra_point"), null, { timeout: 60000 });
    await page.evaluate((types) => {
      const a = window.taijitree;
      for (const t of types) if (!a.layers.some((l) => l.type === t)) a.addLayer(t);
    }, TYPES);
    const ids = await page.evaluate(() => window.taijitree.layers.filter((l) => l.type !== "tree").map((l) => [l.id, l.type]));
    await page.evaluate(() => document.body.classList.remove("panel-closed"));
    for (const appearance of (process.env.THEMES || "light,dark").split(",")) {
      await page.evaluate((m) => document.body.closest("html").setAttribute("data-appearance", m), appearance);
      for (const w of widths) {
        if (w > vw - 320 && vw < 1000) continue;
        await page.evaluate((w) => document.body.style.setProperty("--panel-w", `${w}px`), w);
        // All other groups are expanded, covering layout / data / figure / collapse / rendering settings.
        for (const k of ["layout", "layers", "legend", "branches", "figure", "collapse", "nodeTexts", "render", "demo"]) await openGroups(page, k).catch(() => {});
        for (const [id, type] of ids) {
          await page.evaluate((id) => document.querySelector(`.layer-list li[data-id="${id}"] .layer-name`).click(), id);
          const bad = await page.evaluate(audit);
          checked++;
          if (bad.length) failures.push(`${vw}px ${locale} ${appearance} panel=${w} ${type}:\n    ${[...new Set(bad)].slice(0, 8).join("\n    ")}`);
        }
      }
    }
    await page.close();
  }
}
await browser.close();
console.log(`检查 ${checked} 个状态`);
if (failures.length) {
  console.log(failures.slice(0, 60).join("\n"));
  console.log(`共 ${failures.length} 个失败状态`);
  process.exit(1);
}
console.log("panel overflow audit: OK");
