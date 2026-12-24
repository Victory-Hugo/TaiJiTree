// Cross-browser: a project exported by Chromium is imported and re-exported by Firefox, then imported again in Chromium; the workspace content is the same at every step.
import { chromium, firefox } from "playwright-core";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { buildWorkspace } from "./project-fixture.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-browsers-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const url = pathToFileURL(join(root, "index.html")).href + "?legacyFixture";
const chrome = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
let ff;
try {
  ff = await firefox.launch({ firefoxUserPrefs: { "webgl.force-enabled": true, "webgl.disabled": false } });
} catch (e) {
  if (!String(e).includes("Executable doesn't exist")) throw e;
  console.log("跳过：未安装 Firefox", String(e).split("\n")[0]);
  await chrome.close();
  process.exit(77);
}
const open = async (browser) => {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => window.taijitree?.tree, null, { timeout: 120000 });
  return { page, errors };
};
const exportTo = async (page, path) => {
  await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
  await dl.saveAs(path);
};
const importFrom = async (page, path, N) => {
  await page.evaluate(() => window.taijitree.loadRandom(40, 3));
  await page.setInputFiles("#projectFile", path);
  await page.waitForSelector("#projectDlg:not([hidden])");
  await page.click("#projectDlgDiscard");
  await page.waitForFunction((n) => window.taijitree.tree.N === n, N, { timeout: 120000 });
  await page.waitForTimeout(400);
};
const content = async (page) => {
  const d = JSON.parse(await page.evaluate(() => window.taijitreeGui.projectJson()));
  return d;
};
const same = (a, b, what) => {
  for (const key of ["tree", "meta", "datasets", "config", "summary"]) assert.deepEqual(b[key], a[key], `${what}：${key}`);
  assert.deepEqual(b.ui, a.ui, `${what}：ui`);
  assert.equal(b.state.selected, a.state.selected, `${what}：选择`);
  // Different window sizes: the centre agrees and the zoom agrees when converted by the shorter side (circular layouts keep the aspect ratio).
  const va = a.state.view;
  const vb = b.state.view;
  for (const k of ["cx", "cy"]) assert.ok(Math.abs(vb[k] - va[k]) <= 1e-3 * Math.max(1, Math.abs(va[k])), `${what}：视图 ${k}`);
  const scale = (v) => v.sx * Math.min(v.w, v.h);
  assert.ok(Math.abs(scale(vb) - scale(va)) <= 0.02 * scale(va), `${what}：缩放 ${scale(vb)} 对 ${scale(va)}`);
};

const c = await open(chrome);
await buildWorkspace(c.page, dir);
const original = await content(c.page);
const N = original.summary.nodes;
await exportTo(c.page, join(dir, "from-chromium.taijitree.gz"));

const f = await open(ff);
await importFrom(f.page, join(dir, "from-chromium.taijitree.gz"), N);
same(original, await content(f.page), "Chromium → Firefox");
await exportTo(f.page, join(dir, "from-firefox.taijitree.gz"));

await importFrom(c.page, join(dir, "from-firefox.taijitree.gz"), N);
same(original, await content(c.page), "Firefox → Chromium");
assert.deepEqual(c.errors, [], c.errors.join("\n"));
assert.deepEqual(f.errors, [], f.errors.join("\n"));
console.log("e2e-project-browsers 通过：Chromium ↔ Firefox 往返一致，节点 %d", N);
await chrome.close();
await ff.close();
