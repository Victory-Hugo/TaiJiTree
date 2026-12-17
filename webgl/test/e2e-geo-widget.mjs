import { chromium } from "playwright-core";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// Local mode: a figure with geographic layers shown by show_webgl() carries the data of the layers with it (the files, or a
// reduced copy made by terra), so the page, opened on the user's own computer, draws them with no file chosen and no network.
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const exe = ["chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell", "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell"].map((p) => join(homedir(), ".cache/ms-playwright", p)).find(existsSync);
const fx = join(root, "test/fixtures/geo");
const dir = mkdtempSync(join(tmpdir(), "tt-geo-widget-"));
writeR();
function writeR() {
  const script = `
suppressMessages(devtools::load_all(${JSON.stringify(join(root, ".."))}, quiet = TRUE))
fx <- ${JSON.stringify(fx)}
tree <- taijitree(ape::read.tree(text = "((S1:1,S2:1):1,(S3:1,S4:1):1);"), verbose = FALSE) |> add_rectangular_tree()
big <- file.path(tempdir(), "big.tif")
r <- terra::rast(nrows = 600, ncols = 1200, xmin = 100, xmax = 130, ymin = 20, ymax = 35, crs = "EPSG:4326")
set.seed(2); terra::values(r) <- stats::runif(terra::ncell(r)) * 1000
terra::writeRaster(r, big, datatype = "FLT4S", overwrite = TRUE)
fig <- taijifigure() |> add_tree_panel(tree, id = "tree1") |>
  add_map_panel(id = "map1", extent = c(95, 15, 135, 55), projection = "equirectangular") |>
  add_map_vector_layer(file.path(fx, "polys.shp"), color = "#E41A1C") |>
  add_map_raster_layer(file.path(fx, "dem.tif"), name = "dem") |>
  add_map_raster_layer(big, name = "big", alpha = 0.5)
w <- show_webgl(fig, geo_embed = 0.5)
htmlwidgets::saveWidget(w, "w.html", selfcontained = FALSE, libdir = "lib")
w0 <- show_webgl(fig, geo_embed = 0)
htmlwidgets::saveWidget(w0, "w0.html", selfcontained = FALSE, libdir = "lib0")
`;
  execFileSync("Rscript", ["-e", script], { cwd: dir, stdio: ["ignore", "inherit", "inherit"] });
  // The saved page takes the widget's files from the installed package; use the ones of this checkout.
  for (const lib of ["lib", "lib0"]) {
    for (const d of readdirSync(join(dir, lib))) {
      if (d.startsWith("taijitree-webgl")) copyFileSync(join(root, "../inst/htmlwidgets/lib/taijitree-webgl/taijitree-webgl.js"), join(dir, lib, d, "taijitree-webgl.js"));
      if (d.startsWith("taijitree_webgl-binding")) copyFileSync(join(root, "../inst/htmlwidgets/taijitree_webgl.js"), join(dir, lib, d, "taijitree_webgl.js"));
    }
  }
}
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const errors = [];
const requests = [];
async function open(file) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, locale: "zh-CN", acceptDownloads: true, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("request", (r) => { if (!r.url().startsWith("file:") && !r.url().startsWith("blob:") && !r.url().startsWith("data:")) requests.push(r.url()); });
  await page.goto(pathToFileURL(join(dir, file)).href);
  await page.waitForFunction(() => document.querySelector(".html-widget > div")?.shadowRoot?.querySelector("#mapLayerList"), null, { timeout: 20000 });
  return page;
}
const shadow = (page, f, arg) => page.evaluate(([src, arg]) => new Function("root", "arg", `return (${src})(root, arg)`)(document.querySelector(".html-widget > div").shadowRoot, arg), [f.toString(), arg]);

// With the data sent: the layers draw as they are.
const activateMap = async (p) => {
  await p.mouse.click(1150, 520);
  await p.waitForFunction(() => document.querySelector(".html-widget > div").shadowRoot.querySelectorAll("#mapLayerList li").length > 0, null, { timeout: 10000 });
};
const page = await open("w.html");
const text = (sel) => shadow(page, (root, sel) => root.querySelector(sel)?.textContent ?? "", sel);
await page.waitForTimeout(2500);
await activateMap(page);
const names = await shadow(page, (root) => [...root.querySelectorAll("#mapLayerList .layer-name")].map((b) => b.textContent));
assert.deepEqual(names, ["big", "dem", "polys"], "R 的图层顺序与名称");
await shadow(page, (root) => root.querySelector('#mapLayerList li:nth-child(1) .layer-name').click());
const info = await text("#mapGeoInfo");
assert.match(info, /缩减|reduced|1200|像素|pixels/, "大栅格以缩减副本发送并标明");
assert.match(await text("#mapGeoNote"), /缩减副本|reduced copy/, "提示这是缩减副本，原文件需重新选择");
assert.equal(await shadow(page, (root) => root.querySelector("#mapGeoBind").hidden), true, "数据已随图到达，不需要选择文件");
await shadow(page, (root) => root.querySelector('#mapLayerList li:nth-child(2) .layer-name').click());
assert.doesNotMatch(await text("#mapGeoNote"), /缩减副本|reduced copy|未载入|not loaded/, "较小的栅格原样发送");
await shadow(page, (root) => root.querySelector('#mapLayerList li:nth-child(3) .layer-name').click());
assert.match(await text("#mapGeoInfo"), /polys/);
// Pixels of the map: the polygon is drawn red where it should be, the rasters above it elsewhere.
const px = await shadow(page, (root) => {
  const canvases = [...root.querySelectorAll("canvas")].filter((c) => c.width > 100);
  const map = canvases.find((c) => c.getBoundingClientRect().left > 400) ?? canvases.at(-1);
  const g = map.getContext("2d");
  const data = g.getImageData(0, 0, map.width, map.height).data;
  let red = 0, other = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) red++;
    else if (data[i + 3] && (data[i] !== data[i + 1] || data[i + 1] !== data[i + 2])) other++;
  }
  return { red, other, w: map.width, h: map.height };
});
assert.ok(px.red > 200, `矢量多边形画出（红色像素 ${px.red}）`);
assert.ok(px.other > 500, `栅格画出（彩色像素 ${px.other}）`);
// Exports from a reduced copy say so.
await shadow(page, (root) => { root.querySelector("#exportMenu").click(); });
const [dl] = await Promise.all([page.waitForEvent("download"), shadow(page, (root) => root.querySelector("#exportSvg").click())]);
assert.ok((await dl.path()) != null);
await page.waitForFunction(() => /缩减副本|reduced copy/.test(document.querySelector(".html-widget > div").shadowRoot.querySelector("#errorText").textContent), null, { timeout: 10000 });
assert.match(await text("#errorText"), /big/, "导出提示指出是哪个图层用了缩减副本");
await page.close();

// Without the data: the layers wait for their files, as for a project.
const page0 = await open("w0.html");
await page0.waitForTimeout(1500);
await activateMap(page0);
const st = await shadow(page0, (root) => [...root.querySelectorAll("#mapLayerList li")].length);
assert.equal(st, 3);
await shadow(page0, (root) => root.querySelector('#mapLayerList li:nth-child(2) .layer-name').click());
assert.equal(await shadow(page0, (root) => root.querySelector("#mapGeoBind").hidden), false, "没有随图发送数据时提示重新选择文件");
await page0.close();

assert.deepEqual(requests, [], "页面不访问网络");
assert.deepEqual(errors, [], "页面没有错误");
await browser.close();
console.log("e2e-geo-widget: ok", dir);
