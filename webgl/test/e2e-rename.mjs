import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const repo = join(root, "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-rename-"));
const run = (script) => {
  const file = join(dir, `s-${Math.random().toString(36).slice(2)}.R`);
  writeFileSync(file, script);
  return execFileSync("Rscript", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
};
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const NEWICK = "((a:1,b:2)n1:3,(c:1,(d:1,e:2)n3:1)n2:2,f:4)root;";
await page.evaluate((t) => window.taijitree.load(t), NEWICK);
await frames();

writeFileSync(join(dir, "names.csv"), "sample,display,note\na,Alpha,x\nb,Beta,x\nc,,x\nghost,Ghost,x\nd,Delta ★,x\n");
writeFileSync(join(dir, "dup.csv"), "sample,display\na,P\na,Q\n");

await page.click("#toggleData");
await page.click("#dvTabExtra");
await page.setInputFiles("#dvImportFile", join(dir, "names.csv"));
await page.waitForFunction(() => window.taijitree.extraData.size === 1);
await page.click("#toggleData");

// Texts the overlay draws for the tip labels.
await page.evaluate(() => {
  const ctx = window.taijitree.overlay.getContext("2d");
  window.drawn = [];
  for (const fn of ["fillText", "strokeText"]) {
    const orig = ctx[fn].bind(ctx);
    ctx[fn] = (s, ...rest) => (window.drawn.push(String(s)), orig(s, ...rest));
  }
});
const drawn = async () => {
  await page.evaluate(() => { window.drawn.length = 0; window.taijitree.renderNow(true); });
  return page.evaluate(() => [...new Set(window.drawn)].sort());
};
assert.deepEqual(await drawn(), ["a", "b", "c", "d", "e", "f"]);

// ---- column choice and live preview ----
await page.click("#gh-rename");
await page.selectOption("#renameTable", { index: 1 });
await frames();
assert.equal(await page.inputValue("#renameId"), "sample");
assert.equal(await page.inputValue("#renameName"), "display");
assert.deepEqual(await drawn(), ["Alpha", "Beta", "Delta ★", "e", "f", "c"].sort());
const preview = await page.textContent("#renamePreview");
assert.match(preview, /已重命名 3 个末端；2 个末端无对应行，保留原名；1 个新名称为空，保留原名；表中 1 行不对应任何末端/);
assert.match(preview, /a → Alpha/);
assert.equal(await page.isDisabled("#renameReset"), false);

// the original IDs survive: tree, search and tree-file export
assert.deepEqual(await page.evaluate(() => {
  const T = window.taijitree.tree;
  return Array.from({ length: T.n }, (_, t) => T.labelText.slice(T.labelOff[t], T.labelOff[t + 1]));
}), ["a", "b", "c", "d", "e", "f"]);
await page.fill("#searchInput", "b");
await page.waitForFunction(() => window.taijitree.search.hits.length === 1);
assert.equal(await page.evaluate(() => window.taijitree.search.hits[0]), 1, "search finds the original ID of a renamed tip");
await page.fill("#searchInput", "");

// ---- the new names are in every export, in every layout ----
const svgOf = async () => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvg")]);
  const file = join(dir, dl.suggestedFilename());
  await dl.saveAs(file);
  return readFileSync(file, "utf8");
};
for (const layout of ["rectangular", "circular", "fan", "radial", "ape", "dendrogram"]) {
  await page.evaluate((l) => window.taijitree.setLayout(l), layout);
  assert.equal(await page.evaluate(() => window.taijitree.layout), layout);
  await frames();
  const svg = await svgOf();
  const texts = [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
  assert.ok(["Alpha", "Beta", "Delta ★"].every((n) => texts.includes(n)), `${layout}: new names in the SVG (${texts})`);
  assert.ok(!texts.includes("a") && !texts.includes("b") && !texts.includes("d"), `${layout}: original names are gone from the SVG`);
}
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
await page.click("#exportMenu");
const [pdfDownload] = await Promise.all([page.waitForEvent("download"), page.click("#exportPdf")]);
assert.match(pdfDownload.suggestedFilename(), /\.pdf$/);

// ---- the generated R code gives the same labels in R ----
await frames();
const code = await page.textContent("#codeText");
assert.match(code, /extra_data <- readr::read_csv\("names\.csv"/);
assert.match(code, /adjust_rename_label\(extra_data, id = "sample", name = "display"\)/);
const prog = code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(");
const shown = (await drawn()).join("|");
const out = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
setwd("${dir}")
${prog}
d <- g$plot$layers[[length(g$plot$layers)]]$data
cat("LABELS:", paste(sort(d$label), collapse = "|"), "\\n")
cat("TIPS:", paste(g$tree$tip.label, collapse = ","), "\\n")
`);
assert.deepEqual(out.split("\n").find((l) => l.startsWith("LABELS:")).slice(7).trim().split("|").sort(), shown.split("|"), "R and Studio draw the same labels");
assert.equal(out.split("\n").find((l) => l.startsWith("TIPS:")).slice(5).trim(), "a,b,c,d,e,f");

// ---- undo and redo ----
await page.evaluate(() => window.taijitree.undo());
await frames();
assert.equal(await page.evaluate(() => window.taijitree.rename), null);
assert.deepEqual(await drawn(), ["a", "b", "c", "d", "e", "f"]);
assert.doesNotMatch(await page.textContent("#codeText"), /adjust_rename_label/);
assert.equal(await page.inputValue("#renameTable"), "");
await page.evaluate(() => window.taijitree.redo());
await frames();
assert.deepEqual(await drawn(), ["Alpha", "Beta", "Delta ★", "e", "f", "c"].sort());
assert.equal(await page.inputValue("#renameTable"), await page.evaluate(() => window.taijitree.rename.table));

// ---- a project keeps the renaming ----
const projectJson = await page.evaluate(() => window.taijitreeGui.projectJson());
await page.click("#exportMenu");
const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
const file = join(dir, "rename.taijitree.gz");
await download.saveAs(file);
await page.evaluate(() => window.taijitree.loadRandom(30, 2));
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", file);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitree.rename != null);
assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson()), projectJson);
assert.deepEqual(await drawn(), ["Alpha", "Beta", "Delta ★", "e", "f", "c"].sort());

// ---- an ambiguous table is refused and nothing changes ----
await page.click("#toggleData");
await page.click("#dvTabExtra");
await page.setInputFiles("#dvImportFile", join(dir, "dup.csv"));
await page.waitForFunction(() => window.taijitree.extraData.size === 2);
await page.click("#toggleData");
const dupId = await page.evaluate(() => [...window.taijitree.extraData.keys()].at(-1));
await page.selectOption("#renameTable", dupId);
await frames();
assert.match(await page.textContent("#renamePreview"), /原始 ID 列含重复值.*a/);
assert.notEqual(await page.evaluate(() => window.taijitree.rename.table), dupId, "the ambiguous choice is not applied");
assert.deepEqual(await drawn(), ["Alpha", "Beta", "Delta ★", "e", "f", "c"].sort());

// ---- restore the original names ----
await page.click("#renameReset");
await frames();
assert.equal(await page.evaluate(() => window.taijitree.rename), null);
assert.deepEqual(await drawn(), ["a", "b", "c", "d", "e", "f"]);
assert.equal(await page.isDisabled("#renameReset"), true);
await page.evaluate(() => window.taijitree.undo());
await frames();
assert.deepEqual(await drawn(), ["Alpha", "Beta", "Delta ★", "e", "f", "c"].sort(), "restoring can be undone");

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("rename ok");
