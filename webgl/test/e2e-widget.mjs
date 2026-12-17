import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-widget-"));
const html = join(dir, "widget.html");

execFileSync(
  "Rscript",
  [
    "-e",
    `suppressMessages(devtools::load_all("${repo}", quiet = TRUE)); set.seed(1); tr <- ape::rtree(5000); cherry <- as.integer(names(which(table(tr$edge[tr$edge[, 2] <= 5000L, 1]) == 2))); ` +
      `htmlwidgets::saveWidget(show_webgl(tr, elementId = "tt", layout = "circular", collapse_nodes = head(cherry, 20), collapse_shape = "min", code = TRUE), "${html}", selfcontained = FALSE)`,
  ],
  { stdio: "inherit" }
);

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
const page = await browser.newPage({ locale: "en-US", viewport: { width: 1000, height: 700 } });
const remote = [];
await page.route("**/*", (route) => {
  const u = route.request().url();
  if (u.startsWith("file:") || u.startsWith("data:") || u.startsWith("blob:")) return route.continue();
  remote.push(u);
  return route.abort();
});
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript(() => {
  let api;
  Object.defineProperty(window, "TaijitreeWebGL", {
    configurable: true,
    get: () => api,
    set: (x) => {
      api = { ...x, mount: (...a) => ((window.__tt = x.mount(...a).app), { app: window.__tt }) };
    },
  });
});
await page.goto(pathToFileURL(html).href);
await page.waitForSelector("#tt canvas");
await page.waitForFunction(() => document.querySelector("#tt pre:first-of-type").textContent.includes("tips 5000"));

const initial = await page.evaluate(() => {
  const a = window.__tt;
  const ids = [];
  for (let v = a.tree.n; v < a.tree.N; v++) if (a.collapsed[v]) ids.push(a.tree.nodeId[v]);
  return { ids, shape: a.wedgeMode };
});
assert.ok(initial.ids.length === 20 && initial.ids.every((id) => id > 5000), "初始折叠节点应按 R 节点号还原");
assert.equal(initial.shape, "min");

const shown = await page.textContent("#tt .tt-code");
assert.match(shown, /taijitree\(tr\) \|>\n\s+add_circular_tree\(ladderize = FALSE, collapse_nodes = collapse_nodes\)/);
assert.ok((await page.locator("#tt .tt-code .tok-f").count()) > 0);

await page.addStyleTag({ content: "#tt pre { display: none }" });
const drawn = (await page.locator("#tt").screenshot()).length;
const hide = await page.addStyleTag({ content: "#tt canvas { visibility: hidden }" });
const empty = (await page.locator("#tt").screenshot()).length;
await hide.evaluate((n) => n.remove());
assert.ok(drawn > empty * 3, `画布应有内容（${drawn} 对 ${empty} 字节）`);
await page.addStyleTag({ content: "#tt pre:first-of-type { display: block }" });

const box = await page.locator("#tt canvas").first().boundingBox();
let selected = "";
for (let i = 0; i < 40 && !selected.includes("Node id"); i++) {
  await page.mouse.click(box.x + 60 + i * 20, box.y + 40 + i * 14);
  selected = await page.locator("#tt pre:first-of-type").textContent();
}
assert.ok(selected.includes("Node id"), "点击应选中节点");

await page.mouse.move(box.x + 400, box.y + 300);
await page.mouse.wheel(0, -400);
await page.mouse.move(box.x + 500, box.y + 300);
await page.mouse.down();
await page.mouse.move(box.x + 560, box.y + 340, { steps: 4 });
await page.mouse.up();

assert.deepEqual(remote, [], "不应有网络请求");
assert.deepEqual(errors, []);
await browser.close();
console.log("widget e2e 通过：离线渲染、点击选中、缩放平移无错误");
