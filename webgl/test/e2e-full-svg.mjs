import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { generate } from "../tools/trees.mjs";
import { LAYOUTS } from "../src/scene.js";
import { parseNewick, labelOf } from "../src/model.js";

import { openTreeFile } from "./gui.mjs";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
await page.waitForFunction(() => window.taijitree?.tree);
const dir = mkdtempSync(join(tmpdir(), "tt-full-svg-"));

const load = async (n, name) => {
  const newick = generate("random", n, 7);
  await openTreeFile(page, { name, mimeType: "text/plain", buffer: Buffer.from(newick) });
  await page.waitForFunction((name) => window.taijitree.source.name === name, name);
  return parseNewick(newick);
};
const shownLabels = async (tree) => {
  const hidden = await page.evaluate(() => Array.from(window.taijitree.lay.hidden));
  const out = [];
  for (let v = 0; v < tree.n; v++) if (!hidden[v]) out.push(labelOf(tree, v));
  return out;
};

const exportFull = async (labels) => {
  await page.click("#exportMenu");
  await page.click("#exportSvgFull");
  await page.selectOption("#exportLabels", labels);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportSvgFullRun")]);
  const file = join(dir, `${labels}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  await page.waitForFunction(() => document.getElementById("sBusy").hidden);
  return readFileSync(file, "utf8");
};

const state = () =>
  page.evaluate(() => {
    const a = window.taijitree;
    const { cx, cy, sx, sy, w, h, flip } = a.view;
    return {
      view: { cx, cy, sx, sy, w, h, flip },
      layout: a.layout,
      collapsed: Array.from(a.collapsed).join(""),
      layers: JSON.stringify(a.layers, (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)),
      selected: a.selected,
      code: document.getElementById("codeText").textContent,
      overlay: document.getElementById("labels").toDataURL(),
    };
  });

const parse = (svg, tips) =>
  page.evaluate(
    ([svg, tips]) => {
      const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      if (doc.querySelector("parsererror")) return { error: true };
      const names = new Set(tips);
      const texts = [...doc.querySelectorAll("text")].map((t) => t.textContent);
      const segments = [...doc.querySelectorAll("path[stroke]")].reduce((s, p) => s + (p.getAttribute("d").match(/M/g) || []).length, 0);
      return { tipLabels: texts.filter((t) => names.has(t)).length, segments, width: +doc.documentElement.getAttribute("width") };
    },
    [svg, tips]
  );

const small = await load(300, "full.nwk");
await page.evaluate(() => {
  const a = window.taijitree;
  const t = a.tree;
  let cv = -1;
  for (let v = t.n + 1; v < t.N && cv < 0; v++) if (t.tipCount[v] >= 6 && t.tipCount[v] <= 12) cv = v;
  a.toggleCollapse(cv);
  a.addHighlight(t.root + 1 < t.N ? t.N - 1 : cv);
  a.select(cv);
  a.view.zoomAt(200, 200, 9, 9);
  a.renderNow(true);
});
const info = { tips: await shownLabels(small) };

const report = [];
for (const layout of LAYOUTS) {
  await page.evaluate((l) => {
    const a = window.taijitree;
    a.setLayout(l);
    a.view.zoomAt(300, 250, 6, 6);
    a.view.pan(-150, 80);
    a.renderNow(true);
  }, layout);
  const before = await state();
  const svg = await exportFull("all");
  const after = await state();
  assert.deepEqual(after, before, `${layout}：导出前后屏幕视角与 GUI 配置不变`);
  const segments = await page.evaluate(() => window.taijitree.geom.seg.length / 4);
  const p = await parse(svg, info.tips);
  assert.ok(!p.error, `${layout}：SVG 可解析`);
  assert.equal(p.tipLabels, info.tips.length, `${layout}：全部可见 tip 标签`);
  assert.ok(p.segments >= segments, `${layout}：全部分支线段 ${p.segments} ≥ ${segments}`);
  assert.equal(await page.locator("#error").isHidden(), true);
  report.push(`${layout}: ${p.tipLabels} 个标签，${p.segments} 条线段，宽 ${p.width}px`);
}

const off = await parse(await exportFull("off"), info.tips);
assert.equal(off.tipLabels, 0);
assert.equal(await page.locator("#error").isHidden(), true);

// Default export keeps the proportions of the fitted window, whatever the number of tips (tip labels off, so
// only the tree decides the page).
const screenRatio = () => page.evaluate(() => { const a = window.taijitree; a.setLayout("rectangular"); a.fit(); return (a.view.w - 200) / (a.view.h - 80); });
const pageRatio = (svg) => { const m = /width="([\d.]+)" height="([\d.]+)"/.exec(svg); return (m[1] - 40) / (m[2] - 40); };
const ratios = [];
for (const [n, name] of [[300, "r300.nwk"], [20000, "r20000.nwk"]]) {
  await load(n, name);
  const want = await screenRatio();
  const got = pageRatio(await exportFull("off"));
  assert.ok(Math.abs(got / want - 1) < 0.015, `${n} tips：导出宽高比 ${got.toFixed(3)} 与适应窗口 ${want.toFixed(3)} 一致`);
  ratios.push(`${n} tips ${got.toFixed(2)} / ${want.toFixed(2)}`);
}
report.push(`导出与适应窗口的宽高比：${ratios.join("，")}`);

const big = await load(20000, "big.nwk");
await page.evaluate(() => window.taijitree.setLayout("rectangular"));
const bigTips = await shownLabels(big);
const auto = await parse(await exportFull("auto"), bigTips);
assert.ok(auto.tipLabels > 0 && auto.tipLabels < bigTips.length);
assert.equal(await page.locator("#error").isHidden(), false, "自动抽稀时提示");
const notice = await page.textContent("#errorText");
assert.match(notice, new RegExp(`${auto.tipLabels.toLocaleString("en-US")} / 20,000`));
const all = await parse(await exportFull("all"), bigTips);
assert.equal(all.tipLabels, bigTips.length);
assert.equal(await page.locator("#error").isHidden(), false, "全部标签使画布极大时明确提示");
assert.match(await page.textContent("#errorText"), /画布达到 [\d,]+ × [\d,]+ px/);
await page.click("#errorClose");

// Large trees stream to the file chosen in the save dialog; the picker and writable are stubbed with the
// FileSystemWritableFileStream contract (write copies the bytes, close commits, abort discards).
await load(260000, "huge.nwk");
await page.evaluate(() => {
  window.taijitree.setLayout("rectangular");
  window.__fs = {};
  window.showSaveFilePicker = async (opts) => {
    const fs = window.__fs;
    fs.calls++;
    fs.name = opts.suggestedName;
    if (fs.mode === "cancel") throw new DOMException("cancelled", "AbortError");
    if (fs.mode === "denied") throw new DOMException("not allowed", "SecurityError");
    return {
      createWritable: async () => ({
        write: async (bytes) => {
          if (!(bytes instanceof Uint8Array)) throw new TypeError("expected bytes");
          if (fs.mode === "full" && fs.writes.length >= 3) throw new DOMException("disk full", "QuotaExceededError");
          fs.writes.push(bytes.slice());
        },
        close: async () => (fs.closed = true),
        abort: async () => (fs.aborted = true),
      }),
    };
  };
});
let downloads = 0;
page.on("download", () => downloads++);
const streamed = async (mode, done) => {
  await page.evaluate((m) => (window.__fs = { mode: m, calls: 0, writes: [], closed: false, aborted: false }), mode);
  const before = await state();
  const count = downloads;
  await page.click("#exportMenu");
  await page.click("#exportSvgFull");
  await page.selectOption("#exportLabels", "auto");
  await page.click("#exportSvgFullRun");
  await page.waitForFunction(done);
  await page.waitForFunction(() => document.getElementById("sBusy").hidden);
  assert.deepEqual(await state(), before, `${mode}：视图与 GUI 配置不变`);
  const fs = await page.evaluate(async () => {
    const f = window.__fs;
    const buf = new Uint8Array(await new Blob(f.writes).arrayBuffer());
    const sha = [...new Uint8Array(await crypto.subtle.digest("SHA-256", buf))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return { calls: f.calls, name: f.name, writes: f.writes.length, closed: f.closed, aborted: f.aborted, bytes: buf.length, sha };
  });
  return { ...fs, downloads: downloads - count, error: (await page.locator("#error").isHidden()) ? null : await page.textContent("#errorText") };
};

const ok = await streamed("ok", () => window.__fs.closed);
assert.equal(ok.calls, 1);
assert.equal(ok.name, "huge-full.svg");
assert.ok(ok.closed && !ok.aborted && ok.downloads === 0 && ok.writes > 3, "流式写入完成且不触发下载");
assert.match(ok.error, /260,000/, "自动策略省略标签时仍有提示");

const cancel = await streamed("cancel", () => window.__fs.calls === 1);
await page.waitForTimeout(500);
assert.equal(downloads, ok.downloads + cancel.downloads, "取消后不下载");
assert.deepEqual([cancel.writes, cancel.downloads, cancel.error], [0, 0, null], "取消保存不写文件、不报错");

const full = await streamed("full", () => window.__fs.aborted);
assert.ok(full.aborted && !full.closed && full.downloads === 0, "写入失败时中止且不提交文件");
assert.match(full.error, /导出失败.*disk full/);

const [dl] = await Promise.all([page.waitForEvent("download"), streamed("denied", () => window.__fs.calls === 1)]);
const fallback = join(dir, "fallback.svg");
await dl.saveAs(fallback);
const bytes = readFileSync(fallback);
assert.equal(dl.suggestedFilename(), "huge-full.svg");
assert.deepEqual([bytes.length, createHash("sha256").update(bytes).digest("hex")], [ok.bytes, ok.sha], "对话框不可用时回退为 Blob 下载，内容与流式写入逐字节一致");
report.push(`26 万 tips 流式写入 ${ok.writes} 块共 ${(ok.bytes / 1048576).toFixed(1)} MB，与 Blob 回退结果一致`);

assert.deepEqual(errors, []);
await browser.close();
console.log(`完整树 SVG e2e 通过：8 种布局导出全部分支与标签，导出前后视图、选中、折叠、样式、注释、R 代码与标签层不变；自动抽稀有提示（${notice}）；大树流式保存、取消、写入失败中止与回退下载均正确\n${report.join("\n")}`);
