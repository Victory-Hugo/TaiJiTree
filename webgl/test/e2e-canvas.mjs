import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { inflateSync } from "node:zlib";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

import { openTreeFile } from "./gui.mjs";
// Fixed-size canvas: page size independent of the viewport and the window, panels moved and resized in millimetres,
// links following the panels, text sizes in exports equal to the settings at any viewport scale, paper sizes of PDF,
// SVG and PNG, project and R code round trips, and the free view kept as it was.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const dir = mkdtempSync(join(tmpdir(), "tt-canvas-"));
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const fig = (f, arg) => page.evaluate(f, arg);
const PX = 96 / 25.4;

writeFileSync(join(dir, "tree.nwk"), "((S1:1,S2:1):1,((S3:1,S4:1):1,((S5:1,S6:1):1,(S7:1,S8:1):1):1):1);");
writeFileSync(join(dir, "samples.csv"), ["sample_id,site_id,longitude,latitude,haplogroup", "S1,Beijing,116.4,39.9,A", "S2,Beijing,116.4,39.9,B", "S3,Delhi,77.2,28.6,A", "S4,Nairobi,36.8,-1.3,C", "S5,Nairobi,36.8,-1.3,C", "S6,Lima,-77,-12,B", "S7,Lima,-77,-12,A", "S8,Madrid,-3.7,40.4,B"].join("\n") + "\n");
await openTreeFile(page, join(dir, "tree.nwk"));
await page.waitForFunction(() => window.taijitree.tree?.n === 8);

// ---- Test A: the free view is unchanged until the canvas is switched on ----
const free = await fig(() => ({ canvas: window.taijitreeGui.figure.canvas.enabled, bar: document.getElementById("canvasBar").hidden, group: document.getElementById("canvasPanel").dataset.open !== "true", page: !!document.querySelector(".fig-page"), w: window.taijitree.view.w }));
assert.deepEqual([free.canvas, free.bar, free.group, free.page], [false, true, true, false], "默认自由视图");

// ---- Test B: an A4 landscape canvas keeps its size whatever the viewport and the window ----
await page.click("#canvasMenu");
await page.click("#canvasToggle");
await page.waitForSelector(".fig-page");
await page.click("#canvasMenu");
await page.click("#canvasSettings");
await page.waitForSelector('#canvasPanel[data-open="true"]');
const sizes = () => fig(() => {
  const f = window.taijitreeGui.figure;
  const c = f.canvas;
  return { mm: [c.width, c.height], page: [document.querySelector(".fig-page").offsetWidth, document.querySelector(".fig-page").offsetHeight], panel: [window.taijitree.view.w, window.taijitree.view.h], box: c.layout.tree1 };
});
const b0 = await sizes();
assert.deepEqual(b0.mm, [297, 210]);
assert.ok(Math.abs(b0.page[0] - 297 * PX) < 1 && Math.abs(b0.page[1] - 210 * PX) < 1, "页面元素为 A4 横向的 CSS 尺寸");
assert.deepEqual(b0.box, { x: 10, y: 10, w: 277, h: 190 }, "首次启用时画板放在边距内");
assert.ok(Math.abs(b0.panel[0] - 277 * PX) < 1, "画板引擎尺寸来自毫米尺寸");
for (const z of [0.5, 2]) {
  await fig((z) => window.taijitreeGui.figure.setZoom(z), z);
  await page.waitForTimeout(250);
  assert.deepEqual(await sizes(), b0, `视图 ${z * 100}% 不改变画布与画板`);
}
await page.setViewportSize({ width: 1100, height: 760 });
await page.waitForTimeout(300);
assert.deepEqual(await sizes(), b0, "窗口大小不改变画布");
await page.setViewportSize({ width: 1500, height: 900 });
await page.click("#canvasFit");
assert.equal(await page.textContent("#canvasZoom"), `${Math.round((await fig(() => window.taijitreeGui.figure.viewport.zoom)) * 100)}%`);

// ---- Test C: tree and map on the canvas, moved and resized with the pointer and by numbers ----
await page.click("#figAddMenu");
await page.click("#figAddMap");
await page.waitForFunction(() => window.taijitreeGui.figure.panels[1]?.app.layerData().result);
await page.setInputFiles("#dvImportFile", join(dir, "samples.csv"));
await page.waitForFunction(() => window.taijitreeGui.hub.list().some((d) => d.fileName === "samples.csv"));
const ds = await fig(() => window.taijitreeGui.hub.list().find((d) => d.fileName === "samples.csv").id);
await page.selectOption("#mapDataset", ds);
await page.click('#canvasTemplates button[data-template="lr"]');
const lr = await fig(() => window.taijitreeGui.figure.canvas.layout);
assert.deepEqual(lr, { tree1: { x: 10, y: 10, w: 133.5, h: 190 }, map1: { x: 153.5, y: 10, w: 133.5, h: 190 } }, "左右平分模板");
// Move the map 20 mm left and 10 mm down by dragging its frame (snapping off for an exact distance).
await page.uncheck("#canvasSnap");
const zoom = await fig(() => window.taijitreeGui.figure.viewport.zoom);
const frameBox = async (i) => (await page.$$(".fig-frame"))[i].boundingBox();
let fb = await frameBox(1);
await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
await page.mouse.down();
await page.mouse.move(fb.x + fb.width / 2 - 20 * PX * zoom, fb.y + fb.height / 2 + 10 * PX * zoom, { steps: 8 });
await page.mouse.up();
await frames();
let m = await fig(() => window.taijitreeGui.figure.canvas.layout.map1);
assert.ok(Math.abs(m.x - 133.5) < 0.2 && Math.abs(m.y - 20) < 0.2 && m.w === 133.5 && m.h === 190, `拖动移动画板 ${JSON.stringify(m)}`);
// Resize from the bottom right handle; the map engine follows the box.
const handle = await page.$(".fig-frame.on .fig-handle.se");
const hb = await handle.boundingBox();
await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
await page.mouse.down();
await page.mouse.move(hb.x + hb.width / 2 - 30 * PX * zoom, hb.y + hb.height / 2 - 50 * PX * zoom, { steps: 8 });
await page.mouse.up();
await frames();
const resized = await fig(() => ({ box: window.taijitreeGui.figure.canvas.layout.map1, size: window.taijitreeGui.figure.panels[1].app.size }));
assert.ok(Math.abs(resized.box.w - 103.5) < 0.2 && Math.abs(resized.box.h - 140) < 0.2, `拖动手柄改变尺寸 ${JSON.stringify(resized.box)}`);
assert.ok(Math.abs(resized.size.w - resized.box.w * PX) < 1 && Math.abs(resized.size.h - resized.box.h * PX) < 1, "地图按新尺寸重新适配");
// Exact numbers.
for (const [id, v] of [["#canvasX", "150"], ["#canvasY", "10"], ["#canvasW", "130"], ["#canvasH", "190"]]) {
  await page.fill(id, v);
  await page.dispatchEvent(id, "change");
}
assert.deepEqual(await fig(() => window.taijitreeGui.figure.canvas.layout.map1), { x: 150, y: 10, w: 130, h: 190 }, "输入精确位置与尺寸");
// Snapping: dragged close to the right margin the box edge lands on it, with a guide shown during the drag.
await page.check("#canvasSnap");
fb = await frameBox(1);
await page.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
await page.mouse.down();
await page.mouse.move(fb.x + fb.width / 2 + 8 * PX * zoom, fb.y + fb.height / 2, { steps: 6 });
const guided = await page.$$eval(".fig-guide", (g) => g.length);
await page.mouse.up();
m = await fig(() => window.taijitreeGui.figure.canvas.layout.map1);
assert.ok(guided > 0, "拖动时显示参考线");
assert.ok(Math.abs(m.x + m.w - 287) < 1e-6, `右边吸附到右边距 ${m.x + m.w}`);
// Outside the page: a warning, and "fit to canvas" brings it back only when asked.
await fig(() => window.taijitreeGui.figure.setPanelBox("map1", { x: 250, y: 10, w: 130, h: 190 }));
assert.equal(await page.isVisible("#canvasOutside"), true, "超出画布有提示");
assert.equal(await fig(() => document.querySelectorAll(".fig-frame.outside").length), 1);
await page.click("#canvasFitPanels");
assert.deepEqual(await fig(() => window.taijitreeGui.figure.canvas.layout.map1), { x: 167, y: 10, w: 130, h: 190 });
await fig(() => window.taijitreeGui.figure.setPanelBox("map1", { x: 150, y: 10, w: 130, h: 190 }));
// Layout editing and content editing: the wheel scales the page in one and zooms the tree in the other.
const treeBefore = await fig(() => window.taijitree.view.sx);
const vpBefore = await fig(() => window.taijitreeGui.figure.viewport.zoom);
const tb = await frameBox(0);
await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
await page.mouse.wheel(0, -200);
await frames();
assert.equal(await fig(() => window.taijitree.view.sx), treeBefore, "排版模式下滚轮不缩放树");
assert.notEqual(await fig(() => window.taijitreeGui.figure.viewport.zoom), vpBefore, "排版模式下滚轮缩放视图");
await page.click('#canvasMode button[data-value="content"]');
const vpContent = await fig(() => window.taijitreeGui.figure.viewport.zoom);
await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
await page.mouse.wheel(0, -200);
await page.waitForTimeout(200);
assert.notEqual(await fig(() => window.taijitree.view.sx), treeBefore, "内容模式下滚轮缩放树");
assert.equal(await fig(() => window.taijitreeGui.figure.viewport.zoom), vpContent, "内容模式下视图不变");
await fig(() => window.taijitree.fit());
await page.click('#canvasMode button[data-value="layout"]');
await page.click("#canvasFit");

// ---- Test D: links follow the panels ----
await page.selectOption("#figLinkData", ds);
await page.waitForFunction(() => window.taijitreeGui.figure.link?.match);
await page.selectOption("#figLinkFrom", "sample_id");
await page.selectOption("#figLinkTo", "site_id");
const ends = () => fig(() => {
  const f = window.taijitreeGui.figure;
  const [T, M] = f.panels;
  const want = Array.from(f.link.match.from, (v, k) => {
    const [x, y] = T.app.scene.point(v);
    const [mx, my] = M.app.anchor(f.link.match.to[k]);
    return [T.app.view.screenX(x) + f.rects[0].x, T.app.view.screenY(y) + f.rects[0].y, mx + f.rects[1].x, my + f.rects[1].y];
  });
  const got = f.cubics().cubics.map((c) => [c[0], c[1], c[6], c[7]]);
  return { want, got, n: f.link.match.from.length };
});
for (const step of ["start", "moved"]) {
  const e = await ends();
  assert.equal(e.n, 8);
  for (const w of e.want) assert.ok(e.got.some((g) => g.every((v, i) => Math.abs(v - w[i]) < 0.01)), `${step}: 连线端点落在 tip 与地点上`);
  await fig(() => window.taijitreeGui.figure.setPanelBox("map1", { x: 160, y: 40, w: 120, h: 150 }));
}
const cubicsPage = await fig(() => window.taijitreeGui.figure.cubics().cubics[0]);
assert.ok(cubicsPage.every((v) => v >= -1 && v <= 297 * PX + 1), "连线以画布坐标计算");

// ---- Test E: text sizes in SVG and PDF equal the settings at any viewport scale ----
const openExport = async () => {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
};
async function exportFile(button, name) {
  if (await page.isHidden("#exportList")) await page.click("#exportMenu");
  const [dl] = await Promise.all([page.waitForEvent("download").catch((e) => { throw new Error(`${e.message}\n${errors.join("\n")}\n${page.isClosed() ? "" : ""}`); }), page.click(button)]);
  const path = join(dir, name);
  await dl.saveAs(path);
  return path;
}
const pdfTf = (path) => {
  const buf = readFileSync(path);
  const text = buf.toString("latin1");
  const sizes = new Set();
  let scale = null;
  for (const m of text.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body = m[1];
    try {
      body = inflateSync(Buffer.from(body, "latin1")).toString("latin1");
    } catch {}
    scale ??= Number(/^([\d.]+) 0 0 -[\d.]+ 0 [\d.]+ cm/m.exec(body)?.[1] ?? NaN);
    for (const t of body.matchAll(/\/[\w]+ ([\d.]+) Tf/g)) sizes.add(Math.round(Number(t[1]) * (Number.isFinite(scale) ? scale : 1) * 100) / 100);
  }
  return sizes;
};
for (const pt of [6, 8, 12, 20]) {
  await fig((pt) => {
    const a = window.taijitree;
    const l = a.layers.find((x) => x.type === "tip_labels");
    a.setLayerParams(l.id, { fontsize: pt });
  }, pt);
  for (const z of [0.5, 2]) {
    await fig((z) => window.taijitreeGui.figure.setZoom(z), z);
    await page.waitForTimeout(200);
    const svg = readFileSync(await exportFile("#exportSvg", `t${pt}-${z}.svg`), "utf8");
    assert.match(svg, /width="297mm" height="210mm" viewBox="0 0 1122\.52 793\.7"/);
    const sizesSvg = [...svg.matchAll(/font-size="([\d.]+)"[^>]*>S\d<\/text>/g)].map((x) => Number(x[1]));
    assert.ok(sizesSvg.length === 8 && sizesSvg.every((s) => Math.abs((s * 72) / 96 - pt) < 0.01), `SVG tip 标签 ${pt} pt @ ${z * 100}%: ${sizesSvg}`);
    const pdf = await exportFile("#exportPdf", `t${pt}-${z}.pdf`);
    assert.ok(pdfTf(pdf).has(pt), `PDF 字号含 ${pt} pt @ ${z * 100}%: ${[...pdfTf(pdf)]}`);
  }
}
await fig(() => {
  const a = window.taijitree;
  a.setLayerParams(a.layers.find((x) => x.type === "tip_labels").id, { fontsize: 8 });
});

// ---- Test F: paper sizes of PDF, SVG and PNG ----
const pdfSize = (path) => /Page size:\s+([\d.]+) x ([\d.]+) pts/.exec(execFileSync("pdfinfo", [path], { encoding: "utf8" })).slice(1).map(Number);
const pngSize = (path) => {
  const b = readFileSync(path);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};
const pngDpi = (path) => {
  const b = readFileSync(path);
  const i = b.indexOf("pHYs");
  return i < 0 ? null : Math.round(b.readUInt32BE(i + 4) * 0.0254);
};
for (const [preset, orientation, w, h] of [["A4", "portrait", 210, 297], ["A3", "landscape", 420, 297], ["Letter", "portrait", 215.9, 279.4], ["custom", null, 183.5, 96.25]]) {
  if (preset === "custom") {
    await page.selectOption("#canvasPreset", "custom");
    await page.fill("#canvasWidth", String(w));
    await page.dispatchEvent("#canvasWidth", "change");
    await page.fill("#canvasHeight", String(h));
    await page.dispatchEvent("#canvasHeight", "change");
  } else {
    await page.selectOption("#canvasPreset", preset);
    await page.click(`#canvasOrient button[data-value="${orientation}"]`);
  }
  await page.click('#canvasTemplates button[data-template="lr"]');
  const c = await fig(() => window.taijitreeGui.figure.canvas);
  assert.deepEqual([c.width, c.height], [w, h], `${preset} 尺寸`);
  const [pw, ph] = pdfSize(await exportFile("#exportPdf", `${preset}.pdf`));
  assert.ok(Math.abs(pw - (w * 72) / 25.4) < 0.01 && Math.abs(ph - (h * 72) / 25.4) < 0.01, `${preset} PDF ${pw} × ${ph} pt`);
  const svg = readFileSync(await exportFile("#exportSvg", `${preset}.svg`), "utf8");
  assert.ok(svg.includes(`width="${w}mm" height="${h}mm"`), `${preset} SVG 物理尺寸`);
  for (const dpi of preset === "A4" ? ["150", "300", "600"] : ["300"]) {
    await openExport();
    await page.selectOption("#exportDpi", dpi);
    const png = await exportFile("#exportPng", `${preset}-${dpi}.png`);
    assert.deepEqual(pngSize(png), [Math.round((w / 25.4) * dpi), Math.round((h / 25.4) * dpi)], `${preset} PNG @ ${dpi} DPI`);
    assert.equal(pngDpi(png), Number(dpi), "PNG 记录 DPI");
  }
}
// A size beyond the browser is refused with a message, never written smaller.
await page.selectOption("#canvasPreset", "A0");
await openExport();
await page.selectOption("#exportDpi", "custom");
await page.fill("#exportDpiCustom", "1200");
await page.click("#exportPng");
await page.waitForFunction(() => /超出浏览器能力/.test(document.getElementById("errorText").textContent));
await page.keyboard.press("Escape");
await openExport();
await page.selectOption("#exportDpi", "300");
// The open export menu covers the canvas controls below it.
await page.click("#exportMenu");
await page.waitForSelector("#exportList", { state: "hidden" });
await page.selectOption("#canvasPreset", "A4");
await page.click('#canvasOrient button[data-value="landscape"]');
await page.click('#canvasTemplates button[data-template="lr"]');
await page.click("#canvasFit");
await page.waitForTimeout(200);
await page.screenshot({ path: join(dir, "canvas.png") });
// The PDF of the page shows the map where the page shows it.
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", await exportFile("#exportPdf", "page.pdf"), join(dir, "page-pdf")]);

// ---- Test G: project round trip ----
const state = () => fig(() => {
  const f = window.taijitreeGui.figure;
  return { canvas: f.canvas, viewport: f.viewport, panels: f.panels.map((p) => [p.id, p.type]), link: [f.link?.dataset, f.link?.fromCol, f.link?.toCol], engines: f.panels.map((p) => (p.type === "map" ? [Math.round(p.app.size.w), Math.round(p.app.size.h)] : [Math.round(p.app.view.w), Math.round(p.app.view.h)])) };
});
const saved = await state();
const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.taijitreeGui.exportProject())]);
await dl.saveAs(join(dir, "canvas.taijitree.gz"));
await fig(() => window.taijitreeGui.figure.setCanvas({ enabled: false }));
assert.equal(await fig(() => !!document.querySelector(".fig-page")), false, "返回自由视图");
assert.deepEqual(await fig(() => window.taijitreeGui.figure.canvas.layout), saved.canvas.layout, "返回自由视图保留画布排版");
await fig(() => window.taijitreeGui.figure.removePanel());
await page.setInputFiles("#projectFile", join(dir, "canvas.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.canvas.enabled && window.taijitreeGui.figure.link?.match);
assert.deepEqual(await state(), saved, "项目恢复画布、排版、视图与连线");

// ---- Test H: R code round trip ----
await page.click("#codeToggle");
await page.waitForFunction(() => document.getElementById("codeText").textContent.includes("set_panel_layout"));
const code = await fig(() => document.getElementById("codeText").textContent);
assert.match(code, /taijifigure\(width = 297, height = 210\)/);
assert.match(code, /set_panel_layout\("tree1", x = 10, y = 10, width = 133\.5, height = 190\)/);
assert.match(code, /set_panel_layout\("map1", x = 153\.5, y = 10, width = 133\.5, height = 190\)/);
writeFileSync(join(dir, "fig.R"), code.replace(/^library\(taijitree\)$/m, `devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE)`).replace(/^taijifigure\(/m, "fig <- taijifigure(") + `\nsave_plot(fig, "r.pdf", view_plot = FALSE)\nsave_plot(fig, "r.png", view_plot = FALSE, dpi = 150)\nexport_studio_project(fig, "r.taijitree.gz")\ncat(jsonlite::toJSON(list(layout = canvas_layout(fig), size = figure_size(fig)), auto_unbox = TRUE))\n`);
const rOut = JSON.parse(execFileSync("Rscript", ["fig.R"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n").pop());
assert.deepEqual(rOut.layout, { tree1: { x: 10, y: 10, w: 133.5, h: 190 }, map1: { x: 153.5, y: 10, w: 133.5, h: 190 } }, "R 读到相同的画板框");
const [rw, rh] = pdfSize(join(dir, "r.pdf"));
assert.ok(Math.abs(rw - 841.89) <= 1 && Math.abs(rh - 595.28) <= 1, `R 的 PDF 为 A4 横向（R 的 PDF 设备取整到 pt）${rw} × ${rh}`);
assert.deepEqual(pngSize(join(dir, "r.png")), [Math.round((297 / 25.4) * 150), Math.round((210 / 25.4) * 150)], "R 的 PNG 像素与 Studio 相同");
execFileSync("pdftoppm", ["-png", "-r", "96", "-singlefile", join(dir, "r.pdf"), join(dir, "r-pdf")]);
// Both pages draw the panels in their boxes: the share of non-white pixels in each box is alike in R and in Studio.
const inked = (pdf, name) => {
  execFileSync("pdftoppm", ["-r", "96", "-singlefile", pdf, join(dir, name)]);
  const ppm = readFileSync(join(dir, `${name}.ppm`));
  const [, w, h] = ppm.toString("latin1", 0, 30).split(/\s+/).map(Number);
  const off = ppm.indexOf("\n255\n") + 5;
  return (box) => {
    let n = 0;
    let all = 0;
    for (let y = Math.round(box.y * PX); y < Math.min(h, (box.y + box.h) * PX); y += 2) {
      for (let x = Math.round(box.x * PX); x < Math.min(w, (box.x + box.w) * PX); x += 2) {
        const i = off + (y * w + x) * 3;
        all++;
        if (ppm[i] + ppm[i + 1] + ppm[i + 2] < 720) n++;
      }
    }
    return n / all;
  };
};
const rInk = inked(join(dir, "r.pdf"), "r-ink");
const sInk = inked(join(dir, "page.pdf"), "s-ink");
for (const id of ["tree1", "map1"]) {
  const box = saved.canvas.layout[id];
  assert.ok(rInk(box) > 0.01 && sInk(box) > 0.01, `${id}: R 与 Studio 的页面都在画板框内绘制 ${rInk(box).toFixed(3)} / ${sInk(box).toFixed(3)}`);
}
// R → Studio (project) and Studio code → Studio (script).
await page.setInputFiles("#projectFile", join(dir, "r.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden, null, { timeout: 10000 });
await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.canvas.enabled && window.taijitreeGui.figure.link?.match);
const fromR = await fig(() => window.taijitreeGui.figure.canvas);
assert.deepEqual([fromR.preset, fromR.orientation, fromR.width, fromR.height, fromR.layout], ["A4", "landscape", 297, 210, saved.canvas.layout], "R 的画布在 Studio 中恢复");
await fig(() => window.taijitreeGui.figure.setCanvas({ enabled: false }));
await fig((code) => window.taijitreeGui.editCode(code), code);
await page.click("#codeApply");
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.canvas.enabled, null, { timeout: 10000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.canvas.enabled && window.taijitreeGui.figure.count === 2, null, { timeout: 15000 });
assert.deepEqual((await fig(() => window.taijitreeGui.figure.canvas)).layout, saved.canvas.layout, "导入 R 代码恢复画布排版");

// ---- Test I: dragging a panel with a large tree does not rebuild the tree ----
await fig(async () => {
  const a = window.taijitreeGui.figure.panels[0].app;
  await a.loadRandom(100000, 1);
});
await page.waitForFunction(() => window.taijitreeGui.figure.panels[0].app.tree?.n === 100000, null, { timeout: 120000 });
await page.click("#canvasFit");
const perf = await fig(async () => {
  const f = window.taijitreeGui.figure;
  const a = f.panels[0].app;
  const tree = a.tree;
  const lay = a.lay;
  const b = f.canvas.layout.tree1;
  const t = [];
  for (let k = 0; k < 20; k++) {
    const t0 = performance.now();
    f.setPanelBox("tree1", { ...b, x: b.x + (k % 2), y: b.y }, { fit: false, notify: false });
    a.renderNow(true);
    t.push(performance.now() - t0);
  }
  const r = [];
  for (let k = 0; k < 10; k++) {
    const t0 = performance.now();
    f.setPanelBox("tree1", { ...b, w: b.w - (k % 2) * 10 }, { fit: false, notify: false });
    a.renderNow(true);
    r.push(performance.now() - t0);
  }
  const z = [];
  for (let k = 0; k < 20; k++) {
    const t0 = performance.now();
    f.setZoom(f.viewport.zoom * (k % 2 ? 1.1 : 1 / 1.1));
    z.push(performance.now() - t0);
  }
  f.setPanelBox("tree1", b, { notify: false });
  const med = (x) => x.sort((p, q) => p - q)[Math.floor(x.length / 2)];
  return { same: a.tree === tree && a.lay === lay, move: med(t), resize: med(r), zoom: med(z) };
});
assert.ok(perf.same, "拖动与缩放不重新解析或布局树");
console.log(`100,000 tips: move+render ${perf.move.toFixed(1)} ms, resize+render ${perf.resize.toFixed(1)} ms, viewport zoom ${perf.zoom.toFixed(2)} ms (median)`);

assert.deepEqual(errors, [], errors.join("\n"));
console.log("e2e-canvas: ok", dir);
await browser.close();
