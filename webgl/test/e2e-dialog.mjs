import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217", "chromium_headless_shell-1208"]
  .map((p) => join(homedir(), ".cache/ms-playwright", p, "chrome-headless-shell-linux64/chrome-headless-shell"))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const errors = [];
const report = [];

const rect = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const inView = async (page, sel) => {
  const r = await rect(page, sel);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  return r.l >= -0.5 && r.t >= -0.5 && r.r <= w + 0.5 && r.b <= h + 0.5;
};
const overflow = (page, sel) =>
  page.evaluate((s) => {
    const d = document.querySelector(s);
    return [d, ...d.querySelectorAll("*")].filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1).map((e) => `${e.tagName}.${e.className} ${e.scrollWidth}>${e.clientWidth}`);
  }, sel);
const open = async (page) => {
  await page.evaluate(() => { document.getElementById("exportMenu").click(); document.getElementById("exportPdfFull").click(); document.getElementById("exportPdfFullRun").click(); });
  await page.waitForSelector("#pdfDlg", { state: "visible" });
};
const drag = async (page, sel, dx, dy, steps = 8) => {
  const r = await rect(page, `${sel} .panel-head`);
  const x = r.l + 24;
  const y = r.t + r.h / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps });
  await page.mouse.up();
};

for (const [w, h, lang] of [[1300, 800, "zh-CN"], [1300, 800, "en"], [900, 600, "en"], [420, 560, "zh-CN"], [360, 380, "en"], [1100, 300, "zh-CN"]]) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, locale: lang });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
  await page.waitForFunction(() => window.taijitree?.tree);
  await page.evaluate(() => window.taijitree.loadRandom(3000, 2));
  await open(page);
  const tag = `${w}x${h}/${lang}`;
  assert.deepEqual(await overflow(page, "#pdfDlg"), [], `${tag}：无横向溢出`);
  assert.ok(await inView(page, "#pdfDlg"), `${tag}：打开时在可视区域内`);
  const r0 = await rect(page, "#pdfDlg");
  const head = await rect(page, "#pdfDlg .panel-head");
  assert.ok(head.t >= -0.5 && head.b <= h, `${tag}：标题栏可见`);
  if (r0.h > h - 10) {
    const body = await page.evaluate(() => { const b = document.querySelector("#pdfDlg .props-body"); return b.scrollHeight > b.clientHeight && getComputedStyle(b).overflowY === "auto"; });
    assert.ok(body, `${tag}：内容超高时仅内容区纵向滚动`);
  }

  // Dragging follows the pointer and never leaves the window; the tree underneath is untouched.
  const before = await page.evaluate(() => ({ view: JSON.stringify(window.taijitree.view), selected: window.taijitree.selected }));
  await drag(page, "#pdfDlg", -60, 40);
  const r1 = await rect(page, "#pdfDlg");
  const stage = await rect(page, "body");
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  const wantL = clamp(r0.l - 60, stage.l, stage.r - r0.w);
  const wantT = clamp(r0.t + 40, stage.t, stage.b - r0.h);
  assert.ok(Math.abs(r1.l - wantL) <= 1.5 && Math.abs(r1.t - wantT) <= 1.5, `${tag}：跟随指针并限制在舞台内（${r0.l},${r0.t} → ${r1.l},${r1.t}，期望 ${wantL},${wantT}）`);
  for (const [dx, dy] of [[-3000, -3000], [3000, 3000], [-3000, 3000]]) {
    await drag(page, "#pdfDlg", dx, dy);
    assert.ok(await inView(page, "#pdfDlg"), `${tag}：拖向 (${dx},${dy}) 仍在可视区域内`);
    const hd = await rect(page, "#pdfDlg .panel-head");
    assert.ok(hd.t >= -0.5 && hd.b <= h + 0.5, `${tag}：标题栏始终可见`);
  }
  assert.deepEqual(await page.evaluate(() => ({ view: JSON.stringify(window.taijitree.view), selected: window.taijitree.selected })), before, `${tag}：拖动不触发树的平移或选中`);

  // Controls inside do not start a drag; the close button works; reopening restores a valid position.
  await page.locator("#pdfSize").scrollIntoViewIfNeeded();
  const r2 = await rect(page, "#pdfDlg");
  const sel = await rect(page, "#pdfSize");
  await page.mouse.move(sel.l + 10, sel.t + 10);
  await page.mouse.down();
  await page.mouse.move(sel.l + 60, sel.t + 60, { steps: 4 });
  await page.mouse.up();
  const r3 = await rect(page, "#pdfDlg");
  assert.deepEqual([r3.l, r3.t], [r2.l, r2.t], `${tag}：控件区域不触发拖动`);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".select-menu").count(), 0, `${tag}：控件上的按下 / 抬起只打开自绘下拉，Esc 关闭`);
  assert.equal(await page.locator("#pdfDlg").isVisible(), true);
  await page.selectOption("#pdfSize", "A3");
  await page.click('#pdfMode button[data-value="multi"]');
  assert.equal(await page.locator('#pdfMode button.on').getAttribute("data-value"), "multi");
  const closeBox = await rect(page, "#pdfDlgClose");
  await page.mouse.move(closeBox.l + 5, closeBox.t + 5);
  await page.mouse.down();
  await page.mouse.move(closeBox.l - 40, closeBox.t + 30, { steps: 4 });
  await page.mouse.up();
  assert.equal(await page.locator("#pdfDlg").isVisible(), true, `${tag}：关闭按钮上按下拖动不移动、不误关`);
  await page.click("#pdfDlgClose");
  assert.equal(await page.locator("#pdfDlg").isHidden(), true);
  await open(page);
  assert.ok(await inView(page, "#pdfDlg"), `${tag}：重新打开在可视区域内`);
  assert.deepEqual(await overflow(page, "#pdfDlg"), [], `${tag}：重新打开无横向溢出`);

  // Window resize pulls the dialog back in.
  await drag(page, "#pdfDlg", 3000, 3000);
  await page.setViewportSize({ width: Math.max(320, Math.round(w * 0.6)), height: Math.max(260, Math.round(h * 0.6)) });
  await page.waitForTimeout(200);
  assert.ok(await inView(page, "#pdfDlg"), `${tag}：缩小窗口后自动校正位置`);
  assert.deepEqual(await overflow(page, "#pdfDlg"), [], `${tag}：缩小后无横向溢出`);
  report.push(tag);
  await page.close();
}

// The node popup keeps its drag, now through the shared handler, and stays inside the window.
{
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 }, locale: "zh-CN" });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto((pathToFileURL(join(root, "index.html")).href + "?legacyFixture"));
  await page.waitForFunction(() => window.taijitree?.tree);
  await page.evaluate(() => { window.taijitree.loadRandom(3000, 2); });
  await page.waitForFunction(() => window.taijitree.tree.n === 3000);
  await page.evaluate(() => window.taijitree.select(window.taijitree.tree.n + 40));
  await page.waitForSelector("#props", { state: "visible" });
  const a = await rect(page, "#props");
  const view = await page.evaluate(() => JSON.stringify(window.taijitree.view));
  await drag(page, "#props", -120, 5);
  const b = await rect(page, "#props");
  assert.ok(Math.abs(b.l - (a.l - 120)) <= 1 && Math.abs(b.t - (a.t + 5)) <= 1, `节点浮窗可拖动 ${JSON.stringify([a, b])}`);
  await drag(page, "#props", 4000, 4000);
  assert.ok(await inView(page, "#props"), "节点浮窗不超出窗口");
  assert.equal(await page.evaluate(() => JSON.stringify(window.taijitree.view)), view, "拖动浮窗不平移树");
  assert.deepEqual(await overflow(page, "#props"), [], "节点浮窗无横向溢出");
  await page.click("#toggleDiag");
  assert.deepEqual(await overflow(page, "#diag"), [], "诊断面板无横向溢出");
  await page.close();
}

assert.deepEqual(errors, []);
await browser.close();
console.log(`弹窗 e2e 通过：${report.join("、")} 下拖动跟随指针且限制在窗口内、标题栏与关闭按钮可用、控件不触发拖动、无横向溢出、缩放窗口自动校正、拖动不触发树交互；节点浮窗复用同一拖动逻辑`);
