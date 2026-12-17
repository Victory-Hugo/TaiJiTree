// Visual pass of the GUI design system: light and dark themes at two viewport widths, both languages for the
// settings panel. Writes screenshots to test/reports/gui-system/ and fails on page-level horizontal scrolling, popups
// outside the viewport or clipped by the panel, and controls overflowing their row.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import assert from "node:assert/strict";

const exe = ["1217", "1208"].map((v) => `${homedir()}/.cache/ms-playwright/chromium_headless_shell-${v}/chrome-headless-shell-linux64/chrome-headless-shell`).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const dir = new URL("./reports/gui-system/", import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
let count = 0;
try {
  for (const width of [1360, 900]) {
    for (const theme of ["light", "dark"]) {
      for (const lang of theme === "light" ? ["zh-CN", "en"] : ["zh-CN"]) {
        const page = await browser.newPage({ viewport: { width, height: 900 } });
        const errors = [];
        page.on("pageerror", (e) => errors.push(String(e)));
        await page.addInitScript(([theme, lang]) => {
          localStorage.setItem("taijitree.appearance", theme);
          localStorage.setItem("taijitree.lang", lang);
        }, [theme, lang]);
        await page.goto((new URL("../index.html", import.meta.url).href + "?legacyFixture"));
        await page.waitForFunction(() => window.taijitree?.layers.some((l) => l.type === "node_pie"));
        const tag = `${theme}-${width}-${lang}`;
        const shot = async (name, target = page.locator("#settings")) => {
          await page.waitForTimeout(120);
          await target.screenshot({ path: `${dir}${name}-${tag}.png` });
          count++;
        };
        const audit = async (label) => {
          const bad = await page.evaluate(() => {
            const out = [];
            if (document.documentElement.scrollWidth > innerWidth) out.push("page scrolls sideways");
            for (const m of document.querySelectorAll(".select-menu, .select-tip")) {
              const r = m.getBoundingClientRect();
              if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push(`${m.className} outside the viewport`);
              const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(20, r.height / 2));
              if (hit && !m.contains(hit)) out.push(`${m.className} covered by ${hit.id || hit.className}`);
            }
            const body = document.querySelector("#settings .panel-body");
            for (const row of body.querySelectorAll(".field-row, .switch-row")) {
              if (row.closest("[hidden]") || !row.getClientRects().length) continue;
              const r = row.getBoundingClientRect();
              for (const c of row.children) {
                const b = c.getBoundingClientRect();
                if (b.width && (b.right > r.right + 0.5 || b.left < r.left - 0.5)) out.push(`overflow ${row.textContent.trim().slice(0, 24)}`);
              }
            }
            return out;
          });
          assert.deepEqual(bad, [], `${tag} ${label}`);
        };
        const select = (type) => page.evaluate((type) => { const a = window.taijitree; a.selectLayer(a.layers.find((l) => l.type === type).id); }, type);
        if (width < 960) await page.evaluate(() => document.body.classList.contains("panel-closed") && document.getElementById("togglePanel").click());

        await select("extra_absolute_bar");
        await page.locator("#gh-layers").scrollIntoViewIfNeeded();
        await shot("settings");
        await audit("settings");
        await page.locator("#grp-extraAbsoluteBar").scrollIntoViewIfNeeded();
        await page.locator("#grp-extraAbsoluteBar details.param-group").evaluateAll((es) => es.forEach((e) => (e.open = true)));
        await shot("extra-bar");
        await audit("bar");
        await select("node_pie");
        await page.locator("#grp-nodePie details.param-group").evaluateAll((es) => es.forEach((e) => (e.open = true)));
        await page.locator("#grp-nodePie").scrollIntoViewIfNeeded();
        await shot("node-pie");
        await audit("pie");
        if (lang === "zh-CN") {
          await page.locator("#nodePie-data").click();
          await audit("select open");
          await page.screenshot({ path: `${dir}select-open-${tag}.png` });
          await page.keyboard.press("Escape");
          await page.locator("#nodePie-columns").click();
          await audit("multi open");
          await page.screenshot({ path: `${dir}multiselect-${tag}.png` });
          await page.keyboard.press("Escape");
          await page.locator("#nodePie-palette").click();
          await audit("palette open");
          await page.screenshot({ path: `${dir}palette-${tag}.png` });
          await page.keyboard.press("Escape");
          count += 3;
          await page.click("#toggleData");
          await page.waitForSelector("#dvDash:not([hidden])");
          await shot("dashboard", page.locator("#dataViewer"));
          await page.click('#dvTreeSeg button[data-tree="nodes"]');
          await shot("nodes", page.locator("#dataViewer"));
          await page.click('#dvTreeSeg button[data-tree="branches"]');
          await shot("branches", page.locator("#dataViewer"));
          await page.click("#dvTabExtra");
          await shot("extra-data", page.locator("#dataViewer"));
          const s = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
          assert.ok(s, `${tag}: data viewer makes the page scroll sideways`);
        }
        assert.deepEqual(errors, []);
        await page.close();
      }
    }
  }
  console.log(`GUI visual pass: ${count} screenshots in ${dir}`);
} finally {
  await browser.close();
}
