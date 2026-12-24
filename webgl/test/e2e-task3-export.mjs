import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map(p => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const dir = mkdtempSync(join(tmpdir(), "taiji-task3-export-"));
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  page.on("dialog", d => /example|示例/.test(d.message()) ? d.accept() : d.dismiss());
  await page.waitForFunction(() => window.taijitree?.tree);
  await page.evaluate(() => { document.querySelector("#scientificExample").value = "life"; document.querySelector("#loadExample").click(); });
  await page.waitForFunction(() => window.taijitree?.tree?.n === 1500);
  const download = async id => {
    await page.click("#exportMenu");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click(`#${id}`)]);
    const path = join(dir, `${id}-${dl.suggestedFilename()}`);
    await dl.saveAs(path);
    return readFileSync(path);
  };
  for (const layout of ["rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular", "ape"]) {
    await page.evaluate(name => window.taijitree.setLayout(name), layout);
    await page.waitForTimeout(80);
    const svg = (await download("exportSvg")).toString();
    assert.ok(svg.includes("major_phylum") || svg.includes("domain"), `${layout}: exported SVG lacks the classification legend`);
    assert.match(svg, /<svg/);
    assert.equal(await page.evaluate(() => window.taijitree.renderer.glError()), 0);
  }
  const png = await download("exportPng");
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  const view = await page.evaluate(() => ({ w: window.taijitree.view.w, h: window.taijitree.view.h }));
  assert.ok(width >= view.w * 2 && height >= view.h * 2);
  await page.evaluate(() => { const app = window.taijitree; app.setLayout("rectangular"); app.setLegend({ position: "right", relative: [0, 0] }); });
  // The legend sits against the right edge, so it is dragged inwards (left and down) from a point on its box.
  const canvas = await page.locator("#gl").boundingBox();
  const lg = await page.evaluate(() => { const app = window.taijitree; const b = app.legendLayout().box; const f = app.view.frame(); return { x: b.x + f.x + b.w / 2, y: b.y + f.y + Math.min(12, b.h / 2), fw: f.w, fh: f.h }; });
  await page.mouse.move(canvas.x + lg.x, canvas.y + lg.y);
  await page.mouse.down();
  await page.mouse.move(canvas.x + lg.x - 30, canvas.y + lg.y + 20, { steps: 3 });
  await page.mouse.up();
  const dragged = await page.evaluate(() => window.taijitree.legend.relative);
  assert.ok(dragged && Math.abs(dragged[0] + 30 / lg.fw) < 1e-6 && Math.abs(dragged[1] + 20 / lg.fh) < 1e-6, `dragging stores a normalized legend offset ${dragged}`);
  const shifted = await page.evaluate(() => {
    const app = window.taijitree;
    app.setLayout("rectangular");
    app.setLegend({ relative: [0.12, -0.08] });
    const cfg = app.exportConfig();
    app.setLegend({ relative: [0, 0] });
    app.importConfig(cfg);
    return app.legend.relative;
  });
  assert.deepEqual(shifted, [0.12, -0.08]);
  assert.match((await download("exportSvg")).toString(), /domain/);
  const pdf = await download("exportPdf");
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.ok(pdf.length > 5000);
  await page.evaluate(() => {
    const app = window.taijitree;
    app.legend = { position: "right", relative: [0, 0] };
    app.legends = [{ kind: "discrete", title: "Long scientific classifications", field: "long", items: Array.from({ length: 65 }, (_, i) => ({ label: `Lineage with a long descriptive name ${i}`, rgba: [60, 130, 180, 255] })) }];
  });
  const longSvg = (await download("exportSvg")).toString();
  assert.match(longSvg, /Lineage with a long descriptive name 64/);
  const longPng = await download("exportPng");
  assert.ok(longPng.readUInt32BE(16) <= 8192 && longPng.readUInt32BE(20) <= 8192);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ layouts: 8, svg: true, png: { width, height }, pdfBytes: pdf.length }));
} finally {
  await browser.close();
}
