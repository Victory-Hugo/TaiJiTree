import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-keep-"));
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "en-US", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree && window.taijitree.layers.some((l) => l.type === "extra_boxplot"));
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const labelsNow = () => page.evaluate(() => {
  const t = window.taijitree.tree;
  return Array.from({ length: t.n }, (_, v) => t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]));
});
const tabs = () => page.evaluate(() => [...document.querySelectorAll("#viewTabs .view-tab")].map((t) => t.textContent.trim()));
const all = await labelsNow();
const n0 = all.length;
const pick = all.slice(5, 11);

// ---- keep by typed IDs ----
await page.click("#gh-keep");
await page.fill("#keepIds", `${pick.slice(0, 3).join("\n")}\n${pick.slice(3).join(", ")}; nope`);
assert.match(await page.textContent("#keepPreview"), /6 tips will be kept, \d+ removed.*1 IDs? (is|are) not in the tree.*nope/);
await page.fill("#keepIds", all.join("\n"));
assert.equal(await page.isDisabled("#keepConfirm"), true);
assert.match(await page.textContent("#keepPreview"), /all the tips/);
await page.fill("#keepIds", pick[0]);
assert.equal(await page.isDisabled("#keepConfirm"), true);
assert.match(await page.textContent("#keepPreview"), /at least 2/i);

// ---- keep from a text file with one ID per line ----
const file = join(dir, "tips.txt");
writeFileSync(file, `\uFEFF${pick.join("\r\n")}\r\n\r\n`);
await page.fill("#keepIds", "");
await page.setInputFiles("#keepFile", file);
await page.waitForFunction(() => document.querySelector("#keepIds").value.length > 0);
assert.deepEqual((await page.inputValue("#keepIds")).split("\n"), pick);
await page.click("#keepConfirm");
await frames();
assert.deepEqual((await labelsNow()).sort(), [...pick].sort());
assert.deepEqual(await page.evaluate(() => window.taijitree.source.removal), { remove: "keep", tips: pick });
assert.equal(await page.inputValue("#keepIds"), "");
const bar = await tabs();
assert.equal(bar.length, 2);
assert.match(bar[1], /After extraction/);
await page.click('#lang button[data-lang="zh-CN"]');
assert.match((await tabs())[1], /提取后/);
await page.click('#lang button[data-lang="en"]');

// The original tree is untouched in its tab.
await page.click("#viewTabs .view-tab:nth-child(1) > button:first-child");
await frames();
assert.equal((await labelsNow()).length, n0);
await page.click("#viewTabs .view-tab:nth-child(2) > button:first-child");
await frames();

// ---- R code ----
await page.waitForTimeout(300);
const code = await page.evaluate(() => document.querySelector("#codeText").textContent);
assert.match(code, /sub <- parent \|>\n  remove_tip_except\(tips = c\(/);
assert.ok(code.indexOf("remove_tip_except(") < code.indexOf("add_circular_tree("));

// ---- removal reads a text file too ----
await page.click("#gh-remove");
const rest = await labelsNow();
writeFileSync(file, `${rest[0]}\n${rest[1]}\n`);
await page.setInputFiles("#removeFile", file);
await page.waitForFunction(() => document.querySelector("#removeIds").value.length > 0);
assert.match(await page.textContent("#removePreview"), /2 tips will be removed/);
writeFileSync(file, "\n\n");
await page.setInputFiles("#removeFile", file);
await page.waitForTimeout(200);
assert.match(await page.textContent("#removePreview"), /no tip IDs/);

// ---- the exported config replays the extraction ----
const cfg = await page.evaluate(() => window.taijitree.source);
assert.equal(cfg.kind, "subtree");

// ---- stash: Ctrl+S writes a time-stamped project file ----
await page.evaluate(() => { window.__picks = 0; window.showDirectoryPicker = undefined; });
const stashed = page.waitForEvent("download");
await page.keyboard.press("Control+s");
const dl = await stashed;
assert.match(dl.suggestedFilename(), /^\d{8}-\d{6}\.taijitree\.gz$/);
await page.waitForFunction(() => document.querySelector("#stashText").textContent === "Stashed");
const saved = join(dir, dl.suggestedFilename());
await dl.saveAs(saved);
assert.equal(readFileSync(saved).subarray(0, 2).toString("hex"), "1f8b");
// With directory access the first use asks for a directory once and every stash adds a file there.
await page.evaluate(() => {
  window.__files = [];
  window.showDirectoryPicker = async () => {
    window.__picks++;
    return { getFileHandle: async (name) => ({ createWritable: async () => { const chunks = []; return { write: async (b) => chunks.push(b), close: async () => window.__files.push({ name, size: chunks[0].length, head: [...chunks[0].slice(0, 2)] }) }; } }) };
  };
});
await page.click("#stashBtn");
await page.waitForFunction(() => window.__files.length === 1);
await page.keyboard.press("Control+s");
await page.waitForFunction(() => window.__files.length === 2);
const out = await page.evaluate(() => ({ picks: window.__picks, files: window.__files }));
assert.equal(out.picks, 1);
assert.equal(new Set(out.files.map((f) => f.name)).size, 1, "one file per session is overwritten");
assert.ok(out.files.every((f) => /^\d{8}-\d{6}\.taijitree\.gz$/.test(f.name) && f.head[0] === 0x1f && f.head[1] === 0x8b));
await page.screenshot({ path: join(dir, "panel.png") });
console.log("shot", join(dir, "panel.png"));
assert.deepEqual(errors, []);
await browser.close();
console.log("keep ok");
