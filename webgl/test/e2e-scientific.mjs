import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map(p => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const dir = mkdtempSync(join(tmpdir(), "taiji-scientific-"));
try {
  const page = await browser.newPage({ acceptDownloads: true });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
  page.on("dialog", d => /example|示例/.test(d.message()) ? d.accept() : d.dismiss());
  for (const [key, n, layout, annotation] of [["codeml", 15, "rectangular", "root_point"], ["life", 1500, "dendrogram", "extra_tile"], ["bacteria", 1200, "inward_circular", "extra_heatmap"], ["virus", 1610, "slanted", "extra_heatmap"]]) {
    await page.evaluate(k => { document.querySelector("#scientificExample").value = k; document.querySelector("#loadExample").click(); }, key);
    await page.waitForFunction(([count, kind, type]) => window.taijitree?.tree?.n === count && window.taijitree?.layout === kind && window.taijitree?.layers.some(l => l.type === type), [n, layout, annotation], { timeout: 120000 });
    const result = await page.evaluate(() => {
      const a = window.taijitree;
      return { n: a.tree.n, layout: a.layout, errors: a.layers.filter(l => l.visible && a.built.get(l.id)?.error).map(l => [l.type, a.built.get(l.id).error]), legends: a.legends.map(l => l.title), glError: a.renderer.glError(), tables: a.dataTables().length };
    });
    if (result.errors.length || result.glError || result.tables !== 1 || !result.legends.length) throw new Error(JSON.stringify({ key, result, pageErrors: errors }));
    const script = await page.textContent("#codeText");
    writeFileSync(join(dir, `${key}.R`), script);
    const check = execFileSync("Rscript", ["-e", `suppressMessages(devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE)); x <- readLines(${JSON.stringify(join(dir, `${key}.R`))}); x <- x[x != "library(taijitree)"]; p <- suppressWarnings(eval(parse(text = paste(x, collapse = "\\n")))); stopifnot(inherits(p, "taijitree"), length(p$tree$tip.label) == ${n})`], { timeout: 600000, encoding: "utf8" });
    void check;
    await page.click("#exportMenu");
    const [svg] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
    const path = join(dir, `${key}.svg`);
    await svg.saveAs(path);
    const field = { codeml: "dN", life: "domain", bacteria: "major_phylum", virus: "country" }[key];
    if (!readFileSync(path, "utf8").includes(field)) throw new Error(`${key}: exported SVG lacks the ${field} legend`);
    console.log(JSON.stringify({ key, ...result }));
  }
  await page.evaluate(() => window.taijitree.load("(a:1,b:2);", { name: "own.nwk" }));
  const own = await page.evaluate(() => ({ layout: window.taijitree.layout, labels: window.taijitree.layers.find(l => l.type === "tip_labels")?.visible }));
  if (own.layout !== "rectangular" || !own.labels) throw new Error(`User tree did not restore normal presentation: ${JSON.stringify(own)}`);
  if (errors.length) throw new Error(errors.join("\n"));
} finally { await browser.close(); }
