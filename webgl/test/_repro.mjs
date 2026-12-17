import { chromium } from "playwright-core";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const S = process.argv[2];
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const browser = await chromium.launch({ executablePath: exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: "zh-CN" })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push("PAGEERR " + e));
page.on("console", (m) => m.type() === "error" && errors.push("CONSOLE " + m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href);
await page.setInputFiles("#projectFile", join(S, "tb.taijitree.gz"));
await page.waitForFunction(() => window.taijitree?.tree?.n > 1000, null, { timeout: 120000 });
console.log("tips", await page.evaluate(() => window.taijitree.tree.n), "clades", await page.evaluate(() => window.taijitree.clades().length));
for (const f of ["f.tsv", "m.tsv"]) {
  await page.setInputFiles("#cladeImportFile", join(S, f));
  await page.waitForFunction(() => !document.getElementById("cladeDlg").hidden, null, { timeout: 30000 }).catch((e) => console.log("dlg timeout"));
  console.log(f, (await page.$$eval("#cladeReport li", (l) => l.map((x) => x.textContent))).join("\n  "));
  console.log("force visible", await page.isVisible("#cladeForce"), "confirm disabled", await page.$eval("#cladeConfirm", (b) => b.disabled));
  await page.click("#cladeCancel");
}
console.log(errors.join("\n") || "no errors");
await browser.close();
