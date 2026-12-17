import { chromium } from "playwright-core";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// R and Studio draw the same figure with geographic layers: the R package writes the figure (static PNG and a project), Studio
// opens the project, is given the data files again, and exports a PNG of the same page. Colours at the same places agree.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const fx = join(root, "test/fixtures/geo");
const dir = mkdtempSync(join(tmpdir(), "tt-geo-r-"));
const DPI = 150;
const probes = [
  ["vector solid", 102, 47],
  ["vector hole (base map only)", 110, 40],
  ["vector + rasters", 115.2, 32.7],
  ["rasters only", 125.2, 27.3],
  ["class NoData: dem over vector", 100.75, 34.25],
  ["dem NoData: class over vector", 102.25, 32.75],
  ["second part of a multipart feature", 131, 22],
  ["raster edge", 118.2, 20.2],
  ["land outside everything", 95.8, 53],
];
const figDef = `
suppressMessages(devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE))
fx <- ${JSON.stringify(fx)}
probes <- data.frame(id = c(${probes.map((_, i) => `"P${i}"`).join(", ")}), lon = c(${probes.map((p) => p[1]).join(", ")}), lat = c(${probes.map((p) => p[2]).join(", ")}))
tree <- taijitree(ape::read.tree(text = "((S1:1,S2:1):1,(S3:1,S4:1):1);"), verbose = FALSE) |> add_rectangular_tree()
fig <- taijifigure(width = 200, height = 100) |>
  add_tree_panel(tree, id = "tree1") |>
  add_map_panel(probes, id = "map1", longitude = "lon", latitude = "lat", site = "id", visible = FALSE, extent = c(95, 15, 135, 55),
                projection = "equirectangular", legend_position = "none") |>
  add_map_vector_layer(file.path(fx, "polys.shp"), color = "#E41A1C", border_color = "#000000", linewidth = 0.3) |>
  add_map_raster_layer(file.path(fx, "class.tif"), mode = "categorical", alpha = 0.8) |>
  add_map_raster_layer(file.path(fx, "dem.tif"), palette = c("#000080", "#FFFF00"), alpha = 0.6) |>
  set_panel_layout("tree1", x = 5, y = 5, width = 90, height = 90) |>
  set_panel_layout("map1", x = 100, y = 5, width = 95, height = 90)
`;
writeFileSync(join(dir, "fig.R"), figDef + `
save_plot(fig, "r.png", view_plot = FALSE, dpi = ${DPI})
save_plot(fig, "r.pdf", view_plot = FALSE)
export_studio_project(fig, "r.taijitree.gz")
grDevices::png(tempfile(fileext = ".png"), width = 200 / 25.4, height = 100 / 25.4, units = "in", res = ${DPI})
anchors <- draw_taijifigure(fig)
grDevices::dev.off()
a <- anchors$map1
cat(jsonlite::toJSON(list(x = a$x, y = a$y), digits = 10), "\\n")
`);
const out = execFileSync("Rscript", ["fig.R"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim().split("\n").pop();
const anchors = JSON.parse(out);
const H_IN = 100 / 25.4;
const at = anchors.x.map((x, i) => ({ x: x * DPI, y: (H_IN - anchors.y[i]) * DPI }));
assert.equal(at.length, probes.length);

const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.goto(pathToFileURL(join(root, "index.html")).href + "?legacyFixture");
await page.waitForFunction(() => window.taijitree?.tree);
await page.setInputFiles("#projectFile", join(dir, "r.taijitree.gz"));
await page.waitForFunction(() => !document.getElementById("projectDlg").hidden || window.taijitreeGui.figure.count === 2, null, { timeout: 15000 });
if (await page.evaluate(() => !document.getElementById("projectDlg").hidden)) await page.click("#projectDlgDiscard");
await page.waitForFunction(() => window.taijitreeGui.figure.count === 2 && window.taijitreeGui.figure.canvas.enabled);
const list = () => page.evaluate(() => window.taijitreeGui.geo.list().map((s) => [s.kind, s.name, s.status, s.path, s.fingerprint]));
assert.deepEqual((await list()).map((s) => s.slice(0, 3)), [["raster", "dem", "missing"], ["raster", "class", "missing"], ["vector", "polys", "missing"]], "R 写出的项目：图层与数据源在，数据待选择");
assert.ok((await list()).every((s) => s[3] && s[4]), "记录了原文件路径与标识");
const layers = await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => [l.type, l.visible]));
assert.deepEqual(layers, [["raster", true], ["raster", true], ["vector", true], ["point", false]], "图层顺序与 R 一致（上层在前），隐藏的采样点图层保持隐藏");
// Choose the files again, in the order of the sources.
await page.waitForFunction(() => !document.body.classList.contains("panel-resizing"), null, { timeout: 10000 });
await page.waitForTimeout(500);
await page.evaluate(() => window.taijitreeGui.figure.setActive(1));
await page.waitForSelector("#mapLayerList li .layer-name", { state: "visible" });
const files = { dem: "dem.tif", class: "class.tif", polys: ["polys.shp", "polys.shx", "polys.dbf", "polys.prj", "polys.cpg"] };
for (let k = 1; k <= 3; k++) {
  if (process.env.DBG) console.log(await page.evaluate(() => JSON.stringify({ html: document.getElementById("mapLayerList").outerHTML.slice(0, 600), vis: [...document.querySelectorAll("#mapLayerList li")].map((li) => [li.offsetWidth, li.offsetHeight]), sec: document.getElementById("mapLayers").hidden, active: window.taijitreeGui.figure.panels.findIndex((p) => p.app === window.taijitreeGui.figure.active) })));
  await page.click(`#mapLayerList li:nth-child(${k}) .layer-name`);
  const name = await page.evaluate((k) => { const m = window.taijitreeGui.figure.panels[1].app; return window.taijitreeGui.geo.get(m.layers[k - 1].geo.source).name; }, k);
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), page.click("#mapGeoBind")]);
  await fc.setFiles([].concat(files[name]).map((f) => join(fx, f)));
  await page.waitForFunction((n) => window.taijitreeGui.geo.list().find((s) => s.name === n)?.status === "ready", name, { timeout: 10000 });
}
await page.waitForFunction(() => {
  const m = window.taijitreeGui.figure.panels[1].app;
  m.renderNow();
  return m.layers.filter((l) => l.type === "raster").every((l) => m.rasters.get(l.id)?.key);
}, null, { timeout: 15000 });
assert.deepEqual(await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.geoIssues()), [], "绑定后没有问题");
// R's styles arrived: palette, alpha, mode.
const style = await page.evaluate(() => window.taijitreeGui.figure.panels[1].app.layers.map((l) => l.style));
assert.deepEqual(style[0].valuePalette, ["#000080", "#FFFF00"]);
assert.equal(style[0].alpha, 0.6);
assert.equal(style[1].mode, "categorical");
assert.equal(style[1].alpha, 0.8);
assert.equal(style[2].color, "#E41A1C");
// Studio's PNG of the same page.
if (await page.isHidden("#exportList")) await page.click("#exportMenu");
await page.selectOption("#exportDpi", String(DPI));
if (await page.isHidden("#exportList")) await page.click("#exportMenu");
const [d] = await Promise.all([page.waitForEvent("download"), page.click("#exportPng")]);
await d.saveAs(join(dir, "s.png"));
async function decode(path) {
  const b64 = readFileSync(path).toString("base64");
  return page.evaluate(async ([data, pts]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, px: pts.map((p) => Array.from(g.getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data)) };
  }, [b64, at]);
}
const r = await decode(join(dir, "r.png"));
const s = await decode(join(dir, "s.png"));
assert.deepEqual([r.w, r.h], [s.w, s.h], `两端的页面像素相同 ${r.w} × ${r.h}`);
let worst = 0;
probes.forEach(([name], i) => {
  const diff = Math.max(...[0, 1, 2].map((k) => Math.abs(r.px[i][k] - s.px[i][k])));
  worst = Math.max(worst, diff);
  console.log(`${name.padEnd(40)} R ${r.px[i].slice(0, 3)}  Studio ${s.px[i].slice(0, 3)}  Δ ${diff}`);
  assert.ok(diff <= 14, `${name}: R ${r.px[i]} / Studio ${s.px[i]}`);
});
// The probes are not all one colour: the figure really drew the layers.
assert.ok(new Set(r.px.map((p) => p.slice(0, 3).join(","))).size >= 6, "探测点颜色各不相同");
// Studio's R code for the same figure, run in R against the original files, draws the same page.
await page.evaluate(() => { const m = window.taijitreeGui.figure.panels[1].app; m.removeLayer(m.layers.find((l) => l.type === "point").id); });
if ((await page.getAttribute("#codePanel", "data-open")) !== "true") await page.click("#codeToggle");
await page.waitForFunction(() => /add_map_raster_layer/.test(document.getElementById("codeText").textContent) && !/add_map_panel\(probes/.test(document.getElementById("codeText").textContent), null, { timeout: 10000 });
const code = await page.textContent("#codeText");
assert.match(code, /add_map_vector_layer\(polys_file, panel = "map1"/);
const paths = { polys_file: join(fx, "polys.shp"), class_file: join(fx, "class.tif"), dem_file: join(fx, "dem.tif") };
let rcode = code.replace(/^library\(taijitree\)$/m, `suppressMessages(devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE))`);
for (const [name, path] of Object.entries(paths)) {
  assert.match(rcode, new RegExp(`^${name} <- "`, "m"), `${name} 是需用户设置的路径变量`);
  rcode = rcode.replace(new RegExp(`^${name} <- ".*"$`, "m"), `${name} <- ${JSON.stringify(path)}`);
}
rcode = rcode.replace(/^taijifigure\(/m, "fig <- taijifigure(");
writeFileSync(join(dir, "studio.R"), `${figDef}
${rcode.replace(/^suppressMessages\(devtools::load_all.*$/m, "")}
probes <- data.frame(id = c(${probes.map((_, i) => `"P${i}"`).join(", ")}), lon = c(${probes.map((p) => p[1]).join(", ")}), lat = c(${probes.map((p) => p[2]).join(", ")}))
fig <- fig |> add_map_layer(probes, panel = "map1", longitude = "lon", latitude = "lat", site = "id", visible = FALSE)
save_plot(fig, "r2.png", view_plot = FALSE, dpi = ${DPI})
grDevices::png(tempfile(fileext = ".png"), width = 200 / 25.4, height = 100 / 25.4, units = "in", res = ${DPI})
anchors <- draw_taijifigure(fig)
grDevices::dev.off()
a <- anchors$map1
cat(jsonlite::toJSON(list(x = a$x, y = a$y), digits = 10), "\\n")
`);
const out2 = JSON.parse(execFileSync("Rscript", ["studio.R"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim().split("\n").pop());
const same = out2.x.every((x, i) => Math.abs(x - anchors.x[i]) < 1e-6 && Math.abs(out2.y[i] - anchors.y[i]) < 1e-6);
assert.ok(same, "Studio 代码在 R 中画出的页面，探测点位置与 R 原图相同");
const r2 = await decode(join(dir, "r2.png"));
probes.forEach(([name], i) => {
  const diff = Math.max(...[0, 1, 2].map((k) => Math.abs(r2.px[i][k] - s.px[i][k])));
  assert.ok(diff <= 14, `Studio 代码在 R 中重画 ${name}: R ${r2.px[i]} / Studio ${s.px[i]}`);
});
// R's PDF: vector paths for the polygons, an image with a soft mask for rasters.
const pdf = readFileSync(join(dir, "r.pdf")).toString("latin1");
assert.match(pdf, /\/Subtype \/Image/, "R 的 PDF 嵌入栅格图像");
assert.deepEqual(errors, [], "页面没有错误");
await browser.close();
console.log(`e2e-geo-r: ok (largest difference ${worst}) ${dir}`);
