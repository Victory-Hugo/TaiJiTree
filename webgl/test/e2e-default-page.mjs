// Default Studio page (the demo tree with all its layers): no page errors, no layer build errors, no WebGL errors, non-empty picture; the same holds after collapse / expand / layout switching.
// Browsers: MODE=gpu uses a real GPU (ANGLE / D3D12), default is Chromium software rendering and Firefox (when available).
import { chromium, firefox } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { SHOWCASE_TIPS } from "../src/showcase.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"].map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell")).find(existsSync);
const gpu = process.env.MODE === "gpu";

async function check(browser, label) {
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(pathToFileURL(join(root, "index.html")).href);
  await page.waitForFunction((n) => window.taijitree?.tree?.n === n && window.taijitree.layers.some((l) => l.type === "extra_heatmap"), SHOWCASE_TIPS, { timeout: 120000 });
  const state = (tag) => page.evaluate(async (tag) => {
    const a = window.taijitree;
    const f = () => new Promise((r) => requestAnimationFrame(r));
    await f();
    while (a.ticking) await f();
    a.renderNow(true);
    const c = document.createElement("canvas");
    c.width = a.canvas.width; c.height = a.canvas.height;
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(a.canvas, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 235 || d[i + 1] < 235 || d[i + 2] < 235) ink++;
    return { tag, tips: a.tree.n, layout: a.layout, ink, glError: a.renderer.glError(), layerErrors: a.layers.filter((l) => l.visible && a.built.get(l.id)?.error).map((l) => [l.type, a.built.get(l.id).error.code]), renderer: a.renderer.info() };
  }, tag);
  const ok = (s) => {
    assert.equal(s.glError, 0, `${label} ${s.tag}: WebGL 错误`);
    assert.deepEqual(s.layerErrors, [], `${label} ${s.tag}: 图层构建错误`);
    assert.ok(s.ink > 2000, `${label} ${s.tag}: 画面几乎为空（${s.ink}）`);
  };
  const first = await state("初始");
  ok(first);
  const nodes = await page.evaluate(() => { const a = window.taijitree; const t = a.tree; const out = []; for (const size of [6, 30, 150]) for (let v = t.n + 1; v < t.N; v++) if (v !== t.root && t.tipCount[v] >= size && !a.lay.hidden[v]) { out.push(v); break; } return out; });
  for (const layout of ["rectangular", "circular", "dendrogram", "fan"]) {
    await page.evaluate((l) => { window.taijitree.setLayout(l); window.taijitree.fit(); }, layout);
    ok(await state(`${layout} 布局`));
    for (const v of nodes) await page.evaluate((v) => window.taijitree.toggleCollapse(v), v);
    ok(await state(`${layout} 折叠`));
    for (const v of nodes.slice().reverse()) await page.evaluate((v) => window.taijitree.toggleCollapse(v), v);
    ok(await state(`${layout} 展开`));
  }
  assert.deepEqual(errors, [], `${label}: 页面错误`);
  await page.close();
  return first.renderer;
}

const args = gpu ? ["--use-gl=angle", "--use-angle=gl-egl", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
const chrome = await chromium.launch({ executablePath: process.env.CHROME || exe, args, env: gpu ? { ...process.env, GALLIUM_DRIVER: "d3d12", MESA_D3D12_DEFAULT_ADAPTER_NAME: "NVIDIA", LD_LIBRARY_PATH: "/usr/lib/wsl/lib" } : process.env });
const r1 = await check(chrome, "Chromium");
await chrome.close();
if (gpu) assert.match(r1, /NVIDIA/, `未使用真实 GPU：${r1}`);
if (!gpu) {
  try {
    const ff = await firefox.launch({ firefoxUserPrefs: { "webgl.force-enabled": true, "webgl.disabled": false } });
    await check(ff, "Firefox");
    await ff.close();
  } catch (e) {
    if (!/Executable doesn't exist|browserType\.launch/.test(String(e))) throw e;
    console.log("跳过 Firefox：未安装");
  }
}
console.log(`default-page OK（${r1}${gpu ? "" : "，另含 Firefox"}）`);
