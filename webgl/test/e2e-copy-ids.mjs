import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const ctx = await browser.newContext({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", permissions: ["clipboard-read", "clipboard-write"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);

const newick = "(((a:1,b:1)n1:1,(c:1,d:1,(e:1,f:1)n3:1)n2:1)n4:1,(g:1,'大肠杆菌 & x':1)n5:1,h:1)root;";
await openTreeFile(page, { name: "ids.nwk", mimeType: "text/plain", buffer: Buffer.from(newick) });
await page.waitForFunction(() => window.taijitree.source.name === "ids.nwk");

const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
const nodeAt = (label) => page.evaluate((l) => {
  const t = window.taijitree.tree;
  for (let v = 0; v < t.N; v++) if (t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === l) return v;
  return -1;
}, label);
const clickNode = async (v) => {
  const p = await page.evaluate((v) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(v);
    const view = a.view;
    const r = document.getElementById("gl").getBoundingClientRect();
    return [r.left + (x - view.cx) * view.sx + view.w / 2, r.top + view.screenY(y)];
  }, v);
  await page.mouse.click(p[0], p[1]);
  await page.waitForFunction((v) => window.taijitree.selected === v && !document.getElementById("props").hidden, v);
};
const copy = async () => {
  await page.click("#propsCopy");
  await page.waitForFunction(() => /已复制|Copied/.test(document.getElementById("propsCopyText").textContent));
  return clipboard();
};

// Internal node: every tip of the clade, one per line, in tree order.
await clickNode(await nodeAt("n2"));
assert.match(await page.textContent("#propsCopyText"), /复制 4 个末端标签/);
assert.equal(await copy(), "c\nd\ne\nf");
assert.equal(await page.textContent("#propsCopyText"), "已复制（每行一个）");
await page.waitForFunction(() => /复制 4/.test(document.getElementById("propsCopyText").textContent));

// Tip label, with spaces, CJK and symbols untouched.
await clickNode(await nodeAt("大肠杆菌 & x"));
assert.match(await page.textContent("#propsCopyText"), /复制末端节点标签/);
assert.equal(await copy(), "大肠杆菌 & x");

// Collapsed clades still copy all of their tips; the root copies everything.
await page.evaluate((v) => window.taijitree.toggleCollapse(v), await nodeAt("n4"));
await page.waitForFunction(() => window.taijitree.collapsed.some((c) => c));
await clickNode(await nodeAt("n4"));
assert.equal(await copy(), "a\nb\nc\nd\ne\nf");
await page.evaluate((v) => window.taijitree.select(v), await nodeAt("root"));
assert.equal(await copy(), "a\nb\nc\nd\ne\nf\ng\n大肠杆菌 & x\nh");

// Text pasted into a spreadsheet splits into one row per line.
assert.equal((await clipboard()).split("\n").length, 9);

// English labels and no stale "copied" text after selecting another node.
await page.evaluate(() => window.taijitree.expandAll());
await page.click('#lang button[data-lang="en"]');
await page.evaluate((v) => window.taijitree.select(v), await nodeAt("n3"));
await page.waitForFunction(() => document.getElementById("propsCopyText").textContent === "Copy 2 tip labels");
assert.equal(await copy(), "e\nf");
assert.equal(await page.textContent("#propsCopyText"), "Copied (one per line)");
await page.evaluate((v) => window.taijitree.select(v), await nodeAt("g"));
await page.waitForFunction(() => document.getElementById("propsCopyText").textContent === "Copy tip label");

// Logo and favicon come from img/taijitree.svg.
const logo = await page.evaluate(() => {
  const img = document.querySelector(".brand-ic");
  return { src: img.getAttribute("src"), ok: img.complete && img.naturalWidth > 0, icon: document.querySelector('link[rel="icon"]').getAttribute("href") };
});
assert.deepEqual(logo, { src: "../img/taijitree.svg", ok: true, icon: "../img/taijitree.svg" });

assert.deepEqual(errors, []);
await browser.close();
console.log("复制 tip 标签 e2e 通过：内部节点、tip、折叠 Clade 与根节点按行复制，中英文按钮与状态正确；logo 与 favicon 使用 img/taijitree.svg");
