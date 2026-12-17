import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { buildWorkspace } from "./project-fixture.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "tt-project-"));
const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const browser = await chromium.launch({
  executablePath: process.env.CHROME || exe,
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1300, height: 900 }, locale: "zh-CN", acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);


await buildWorkspace(page, dir);
const before = await page.evaluate(() => window.taijitreeGui.projectJson());
const viewBefore = await page.evaluate(() => ({ ...window.taijitree.view }));
const summary = await page.evaluate(() => {
  const a = window.taijitree;
  return { layers: a.layers.map((l) => l.type), collapsed: [...a.collapsed].reduce((s, x, i) => (x ? [...s, i] : s), []), selected: a.selected, n: a.tree.n, N: a.tree.N, layout: a.layout };
});
assert.ok(summary.layers.length >= 8, "多个图层");

// ---- Export ----
async function exportFile(name) {
  await page.click("#exportMenu");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#exportProject")]);
  assert.match(download.suggestedFilename(), /\.taijitree\.gz$/);
  const path = join(dir, name);
  await download.saveAs(path);
  return path;
}
const file1 = await exportFile("a.taijitree.gz");
const raw1 = readFileSync(file1);
assert.equal(raw1[0], 0x1f);
assert.equal(raw1[1], 0x8b);
const doc1 = JSON.parse(gunzipSync(raw1).toString("utf8"));
assert.equal(doc1.format, "taijitree-studio-project");
assert.equal(doc1.version, 2);
assert.equal(doc1.summary.nodes, summary.N);
assert.equal(await page.locator("#exportR").count(), 0, "导出菜单不再有 R 脚本");
assert.equal(await page.isVisible("#codeDownload"), true, "R 代码区下载保留");

// ---- Switch to another tree, then import: a prompt first, cancelling changes nothing ----
await page.evaluate(() => window.taijitree.loadRandom(300, 5));
const other = await page.evaluate(() => window.taijitreeGui.projectJson());
await page.click("#importMenu");
await page.click("#importProject");
await page.setInputFiles("#projectFile", file1);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgCancel");
assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson()), other, "取消后工作区不变");

await page.setInputFiles("#projectFile", file1);
await page.waitForSelector("#projectDlg:not([hidden])");
await page.click("#projectDlgDiscard");
await page.waitForFunction((N) => window.taijitree.tree.N === N, summary.N);
await page.waitForTimeout(300);
const after = await page.evaluate(() => window.taijitreeGui.projectJson());
const compact = (json) => {
  const d = JSON.parse(json);
  return d;
};
const A = compact(before);
const B = compact(after);
for (const key of Object.keys(A)) {
  if (key === "state" || key === "ui") continue;
  assert.deepEqual(B[key], A[key], `恢复前后一致：${key}`);
}
assert.deepEqual(B.ui, A.ui, "界面状态一致");
assert.equal(B.state.selected, A.state.selected, "节点选择一致");
assert.equal(B.state.activeLayer, A.state.activeLayer, "当前图层一致");
for (const k of ["cx", "cy", "sx", "sy"]) assert.ok(Math.abs(B.state.view[k] - A.state.view[k]) <= 1e-4 * Math.max(1, Math.abs(A.state.view[k])), `缩放平移 ${k}`);
const restored = await page.evaluate(() => {
  const a = window.taijitree;
  return { layers: a.layers.map((l) => l.type), collapsed: [...a.collapsed].reduce((s, x, i) => (x ? [...s, i] : s), []), selected: a.selected, layout: a.layout, lang: document.documentElement.lang, appearance: document.documentElement.getAttribute("data-appearance"), panelWidth: document.body.style.getPropertyValue("--panel-w") };
});
assert.deepEqual(restored.layers, summary.layers);
assert.deepEqual(restored.collapsed, summary.collapsed);
assert.equal(restored.selected, summary.selected);
assert.equal(restored.layout, "circular");
assert.equal(restored.lang, "en");
assert.equal(restored.appearance, "dark");
assert.equal(restored.panelWidth, "333px");

// ---- Export again: same content ----
const file2 = await exportFile("b.taijitree.gz");
const doc2 = JSON.parse(gunzipSync(readFileSync(file2)).toString("utf8"));
for (const d of [doc1, doc2]) delete d.created;
for (const key of ["tree", "meta", "datasets", "config", "summary"]) assert.deepEqual(doc2[key], doc1[key], `二次导出一致：${key}`);

// ---- A failure does not change the workspace ----
const unchanged = await page.evaluate(() => window.taijitreeGui.projectJson());
const mutate = (fn) => {
  const d = JSON.parse(gunzipSync(raw1).toString("utf8"));
  fn(d);
  return gzipSync(Buffer.from(JSON.stringify(d)));
};
const bad = {
  "garbage.gz": Buffer.from("not a project at all"),
  "truncated.gz": raw1.subarray(0, Math.floor(raw1.length / 2)),
  "empty.gz": Buffer.alloc(0),
  "flipped.gz": (() => { const b = Buffer.from(raw1); b[Math.floor(b.length / 2)] ^= 0xff; return b; })(),
  "plain-json.gz": gzipSync(Buffer.from('{"hello":1}')),
  "newer.gz": mutate((d) => { d.version = 99; }),
  "oldformat.gz": mutate((d) => { d.version = 0; }),
  "nofield.gz": mutate((d) => { delete d.tree; }),
  "nolayers.gz": mutate((d) => { delete d.config.layers; }),
  "dupid.gz": mutate((d) => { const ids = Buffer.from(d.tree.id.b, "base64"); ids.writeInt32LE(ids.readInt32LE(0), 4); d.tree.id.b = ids.toString("base64"); }),
  "badref.gz": mutate((d) => { const l = d.config.layers.find((x) => x.type === "highlight"); l.params.node = 987654; }),
  "badlength.gz": mutate((d) => { d.tree.label.pop(); }),
  "badparent.gz": mutate((d) => { const p = Buffer.from(d.tree.parent.b, "base64"); p.writeInt32LE(p.readInt32LE(4 * 5) + 100, 4 * 5); d.tree.parent.b = p.toString("base64"); }),
  "badsummary.gz": mutate((d) => { d.summary.nodes += 1; }),
  "badtag.gz": mutate((d) => { d.tree.branch = { $a: "zz", b: "AAAA" }; }),
};
for (const [name, bytes] of Object.entries(bad)) {
  writeFileSync(join(dir, name), bytes);
  await page.evaluate(() => { document.getElementById("error").hidden = true; });
  await page.setInputFiles("#projectFile", join(dir, name));
  await page.waitForSelector("#error:not([hidden])", { timeout: 15000 });
  const text = await page.textContent("#errorText");
  assert.ok(text.length > 10, `${name} 有错误提示`);
  assert.equal(await page.isHidden("#projectDlg"), true, `${name} 未触发替换确认`);
  assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson()), unchanged, `${name} 失败后工作区不变`);
}

// An archive exceeding the limit after decompression (zip bomb) is rejected and the workspace is unchanged.
{
  const { createGzip } = await import("node:zlib");
  const { createWriteStream } = await import("node:fs");
  const { pipeline } = await import("node:stream/promises");
  const { Readable } = await import("node:stream");
  const chunk = Buffer.alloc(1 << 20);
  let left = 540;
  await pipeline(Readable.from((function* () { while (left-- > 0) yield chunk; })()), createGzip({ level: 1 }), createWriteStream(join(dir, "bomb.gz")));
  await page.evaluate(() => { document.getElementById("error").hidden = true; });
  await page.setInputFiles("#projectFile", join(dir, "bomb.gz"));
  await page.waitForSelector("#error:not([hidden])", { timeout: 120000 });
  assert.match(await page.textContent("#errorText"), /大小|size/);
  assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson()), unchanged, "压缩炸弹被拒绝，工作区不变");
}

// An error during the apply stage returns to the original workspace.
{
  await page.evaluate(() => {
    const a = window.taijitree;
    const original = a.applyCollapse.bind(a);
    a.applyCollapse = () => { a.applyCollapse = original; throw new Error("模拟失败"); };
  });
  await page.evaluate(() => { document.getElementById("error").hidden = true; });
  await page.setInputFiles("#projectFile", join(dir, "a.taijitree.gz"));
  await page.waitForSelector("#projectDlg:not([hidden])");
  await page.click("#projectDlgDiscard");
  await page.waitForSelector("#error:not([hidden])");
  assert.match(await page.textContent("#errorText"), /模拟失败/);
  assert.equal(await page.evaluate(() => window.taijitreeGui.projectJson()), unchanged, "应用失败后回到原工作区");
}

// ---- Continue importing after saving ----
await page.evaluate(() => window.taijitree.loadRandom(200, 2));
const [dl] = await Promise.all([page.waitForEvent("download"), (async () => {
  await page.setInputFiles("#projectFile", file1);
  await page.waitForSelector("#projectDlg:not([hidden])");
  await page.click("#projectDlgSave");
})()]);
assert.match(dl.suggestedFilename(), /\.taijitree\.gz$/);
await page.waitForFunction((N) => window.taijitree.tree.N === N, summary.N);

assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-project 通过：导出 %d 字节，层 %d，节点 %d", raw1.length, summary.layers.length, summary.N);
await browser.close();
