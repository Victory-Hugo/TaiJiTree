import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixture = execFileSync("Rscript", ["-e", "cat(system.file('extdata',package='treeio'))"], { encoding: "utf8" });
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map(p => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(pathToFileURL(join(root, "index.html")).href);
  await page.waitForFunction(() => window.taijitree?.tree);
  const cases = [
    ["NHX/ADH.nhx", "nhx", 8, 0],
    ["phyloxml/phyloxml_examples.xml", "phyloxml", 3, 2],
    ["sample.jplace", "jplace", 13, 0],
    ["nextstrain.json/minimal_v2.json", "nextstrain", 31, 0],
    ["MrBayes/Gq_nxs.tre", "nexus", 12, 0],
  ];
  for (const [path, format, expected, treeIndex] of cases) {
    const source = readFileSync(join(fixture, path), "utf8");
    const result = await page.evaluate(async ({ source, path, format, treeIndex }) => {
      const app = window.taijitree;
      await app.load(source, { name: path, format, treeIndex, worker: true });
      return { tips: app.tree.n, fields: Object.keys(app.tree.attributes ?? {}), glError: app.renderer.glError() };
    }, { source, path, format, treeIndex });
    assert.equal(result.tips, expected, path);
    assert.equal(result.glError, 0, path);
    assert.ok(result.fields.length > 0, `${path} lost all node metadata`);
    console.log(JSON.stringify({ path, format, ...result }));
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
