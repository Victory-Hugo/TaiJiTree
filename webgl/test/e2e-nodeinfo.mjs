// Node information: hover panel -> "View details" -> data centre "Node properties"; live update, search, copy, locate, collapse, tree switching.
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
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: "zh-CN", permissions: ["clipboard-read", "clipboard-write"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);

const beast = `#NEXUS
Begin trees;
Tree t = [&R] (((A[&rate=0.5,flag=true]:1.0,B[&rate=0.25,note="two words, one comma"]:2.0)[&posterior=0.98,height=1.5,height_95%_HPD={1.2,1.9},height_set={a,b,c},region=EU]:0.5,C[&rate=0.1]:3.0)[&posterior=0.5,height=2.5,height_95%_HPD={2.0,3.1}]:0.2,(D:1,E:1)[&height=1.0]:1)[&height=3.25,height_95%_HPD={3.0,3.6}];
End;`;
await openTreeFile(page, { name: "beast.tree", mimeType: "text/plain", buffer: Buffer.from(beast) });
await page.waitForFunction(() => window.taijitree.source.name === "beast.tree");
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

const nodeBy = (fn) => page.evaluate((src) => {
  const t = window.taijitree.tree;
  const f = new Function("t", "v", `return ${src}`);
  for (let v = 0; v < t.N; v++) if (f(t, v)) return v;
  return -1;
}, fn);
const clickNode = async (v) => {
  const p = await page.evaluate((v) => {
    const a = window.taijitree;
    const [x, y] = a.scene.point(v);
    const r = document.getElementById("gl").getBoundingClientRect();
    return [r.left + a.view.screenX(x), r.top + a.view.screenY(y)];
  }, v);
  await page.mouse.click(p[0], p[1]);
  await page.waitForFunction((v) => window.taijitree.selected === v && !document.getElementById("props").hidden, v);
};
const tip = (label) => nodeBy(`v < t.n && t.labelText.slice(t.labelOff[v], t.labelOff[v + 1]) === "${label}"`);
const rows = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#dvNodeBody .dv-nrow")].map((r) => [r.querySelector(".dv-nkey").textContent, (r.querySelector(".dv-ntext") ?? r.querySelector(".dv-nval")).innerText.replace(/\s+/g, " ").trim()])));
const origins = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#dvNodeBody .dv-nrow")].map((r) => [r.querySelector(".dv-nkey").textContent, r.querySelector(".dv-origin")?.dataset.origin ?? null])));

// Hover panel stays light, has the "View details" entry, and the data centre is not opened by selecting.
const B = await tip("B");
await clickNode(B);
assert.equal(await page.locator("#dataViewer").getAttribute("data-open"), "false");
assert.equal(await page.textContent("#propsTitle"), "节点信息");
assert.ok(await page.locator("#propsDetails").isVisible());

// Details opens the data centre on "Node properties" with the tip B.
await page.click("#propsDetails");
await frames();
assert.equal(await page.locator("#dataViewer").getAttribute("data-open"), "true");
assert.deepEqual(await page.evaluate(() => window.taijitreeViewer.state()), { id: "tree:node", tab: "tree", node: B });
let r = await rows();
assert.equal(r["节点标签"], "B");
assert.equal(r["节点类型"], "末端节点");
assert.equal(r["分支长度"], "2");
assert.equal(r["rate"], "0.25");
assert.ok(!("note" in r) && !("newick_comments" in r));
assert.equal(r["根距离"], "2.7");
assert.equal(r["节点深度（到根的分支数）"], "3");
const o = await origins();
assert.equal(o["分支长度"], null);
assert.equal(o["根距离"], "derived");
assert.equal(o["rate"], null);
assert.ok(!("posterior" in r));
assert.match(await page.textContent("#dvNodeBody"), /posterior/); // listed under "not available at this node"

// Selecting another node while the data centre is open updates it at once; Range shows lower and upper limits.
const parentOfAB = await page.evaluate((v) => window.taijitree.tree.parent[v], B);
await clickNode(parentOfAB);
await page.waitForFunction(() => /posterior/.test(document.querySelector("#dvNodeBody .dv-nkey:not(:empty)") ? [...document.querySelectorAll("#dvNodeBody .dv-nkey")].map((e) => e.textContent).join() : ""));
r = await rows();
assert.equal(r["posterior"], "0.98");
assert.equal(r["height"], "1.5");
assert.equal(r["height_95%_HPD"], "[1.2, 1.9]");
assert.ok(!("height_set" in r) && !("region" in r));
assert.equal(r["后代末端节点数"], "2");
assert.equal(r["直接子节点数"], "2");
assert.equal(r["后代内部节点数"], "0");
assert.equal(r["分支长度"], "0.5");
assert.match(await page.textContent("#dvNodeBody"), /范围|95% HPD/);
const groups = await page.locator("#dvNodeBody .dv-nsub h5").allTextContents();
assert.ok(groups.some((g) => g.startsWith("数值（Numeric）")) && groups.some((g) => g.startsWith("区间（Range）")) && !groups.some((g) => /^(集合|文本)/.test(g)));

// Boolean values.
await clickNode(await tip("A"));
await page.waitForFunction(() => document.querySelector("#dvNodeBody .dv-nhead strong")?.textContent.includes("末端节点"));
assert.equal((await rows())["flag"], "true");
assert.ok((await page.locator("#dvNodeBody .dv-nsub h5").allTextContents()).some((g) => g.startsWith("布尔（Boolean）")));

// Root: no parent, no branch length; height and its HPD are the original annotation.
const root_ = await page.evaluate(() => window.taijitree.tree.root);
await clickNode(root_);
await page.waitForFunction(() => /内部节点/.test(document.querySelector("#dvNodeBody .dv-nhead strong")?.textContent));
r = await rows();
assert.equal(r["父节点 ID"], "无（根节点）");
assert.equal(r["height"], "3.25");
assert.equal(r["height_95%_HPD"], "[3, 3.6]");
assert.equal(r["节点深度（到根的分支数）"], "0");
assert.equal(r["后代末端节点数"], "5");

// Search by attribute name.
await page.fill("#dvNodeSearch", "hpd");
await frames();
r = await rows();
assert.deepEqual(Object.keys(r), ["height_95%_HPD"]);
await page.fill("#dvNodeSearch", "zzz");
await frames();
assert.match(await page.textContent("#dvNodeBody"), /没有匹配的属性/);
await page.fill("#dvNodeSearch", "");
await frames();

// Copy one value and all values.
await clickNode(parentOfAB);
await page.waitForFunction(() => /posterior/.test(document.getElementById("dvNodeBody").textContent));
const hpdRow = page.locator("#dvNodeBody .dv-nrow").filter({ has: page.locator(".dv-nkey", { hasText: /^height_95%_HPD$/ }) });
await hpdRow.hover();
await hpdRow.locator(".dv-ncopy").click();
assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "1.2, 1.9");
await page.click("#dvNodeCopy");
const all = await page.evaluate(() => navigator.clipboard.readText());
assert.match(all, /^节点 ID\t/);
assert.match(all, /\nposterior\t0\.98/);
assert.match(all, /\nheight_95%_HPD\t1\.2, 1\.9/);
assert.match(all, /\nregion\tEU/);
assert.ok(!all.includes("flag"));

// Collapse and expand keep node ids and attributes paired.
const beforeId = (await rows())["节点 ID"];
await page.evaluate((v) => window.taijitree.toggleCollapse(v), parentOfAB);
await frames();
assert.equal(await page.evaluate((v) => window.taijitree.collapsed[v], parentOfAB), 1);
assert.equal((await rows())["节点 ID"], beforeId);
assert.equal((await rows())["posterior"], "0.98");
await page.evaluate((v) => window.taijitree.toggleCollapse(v), parentOfAB);
await frames();

// Hiding the selected node under a collapsed clade clears the selection and the panel with it.
const grand = await page.evaluate((v) => window.taijitree.tree.parent[v], parentOfAB);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), grand);
await frames();
assert.match(await page.textContent("#dvNodeBody"), /尚未选择节点/);
await page.evaluate((v) => window.taijitree.toggleCollapse(v), grand);
await frames();

// Locate brings a node scrolled out of view back to the canvas centre.
await clickNode(parentOfAB);
await page.waitForFunction(() => /posterior/.test(document.getElementById("dvNodeBody").textContent));
await page.evaluate(() => { const a = window.taijitree; a.view.cx += 1e4; a.requestRender(); });
const onScreen = (v) => page.evaluate((v) => { const a = window.taijitree; const [x] = a.scene.point(v); const px = a.view.screenX(x); return px >= 0 && px <= a.view.w; }, parentOfAB);
assert.equal(await onScreen(), false);
await page.click("#dvNodeLocate");
await page.waitForFunction((v) => { const a = window.taijitree; const [x] = a.scene.point(v); const px = a.view.screenX(x); return px >= 0 && px <= a.view.w; }, parentOfAB);

// Switching the tree clears the stale selection.
await openTreeFile(page, { name: "plain.nwk", mimeType: "text/plain", buffer: Buffer.from("((a:1,b:1):1,c:2);") });
await page.waitForFunction(() => window.taijitree.source.name === "plain.nwk");
await frames();
assert.equal(await page.evaluate(() => window.taijitree.selected), -1);
assert.equal((await page.evaluate(() => window.taijitreeViewer.state())).node, -1);
assert.match(await page.textContent("#dvNodeBody"), /尚未选择节点/);
await page.evaluate((v) => window.taijitree.select(v), await tip("a"));
await page.waitForFunction(() => document.querySelector("#dvNodeBody .dv-nhead strong")?.textContent.includes("末端节点"));
assert.match(await page.textContent("#dvNodeBody"), /没有节点注释/);
assert.equal((await rows())["节点标签"], "a");

// English interface.
await page.click("#langEn").catch(async () => page.evaluate(() => document.querySelector('[lang="en"]')?.click()));
await frames();
assert.match(await page.textContent("#dvNodeBody"), /Node ID/);

assert.deepEqual(errors, []);
await browser.close();
console.log("e2e-nodeinfo ok");
