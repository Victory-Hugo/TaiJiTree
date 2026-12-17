import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map(p => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const dir = mkdtempSync(join(tmpdir(), "taiji-boxplot-legend-"));
try {
  const page = await browser.newPage({ acceptDownloads: true });
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  await page.waitForFunction(() => window.taijitree?.layers?.some(l => l.type === "extra_boxplot"), null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const boxLegend = () => page.evaluate(() => window.taijitree.legends.filter(l => l.extra && l.kind === "boxplot" || l.title === "measure").map(l => ({ title: l.title, hidden: !!l.hidden })));
  const shown = await boxLegend();
  assert.equal(shown.length, 1, JSON.stringify(shown));
  assert.equal(shown[0].hidden, false);
  const svgOf = async () => {
    await page.click("#exportMenu");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
    const path = join(dir, "figure.svg");
    await dl.saveAs(path);
    return readFileSync(path, "utf8");
  };
  assert.ok((await svgOf()).includes(shown[0].title), "exported SVG contains the boxplot legend title");
  await page.evaluate(title => window.taijitree.setLegend({ hidden: [window.taijitree.legends.find(l => l.title === title).field] }), shown[0].title);
  assert.equal((await boxLegend())[0].hidden, true);
  assert.ok(!(await svgOf()).includes(`>${shown[0].title}<`), "hidden boxplot legend is not exported");
  console.log(JSON.stringify({ boxplotLegend: shown[0].title }));
} finally { await browser.close(); }
