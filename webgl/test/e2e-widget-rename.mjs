import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = mkdtempSync(join(tmpdir(), "tt-widget-rename-"));
const html = join(dir, "widget.html");
const run = (script) => execFileSync("Rscript", ["-e", script], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

run(
  `suppressMessages(devtools::load_all("${repo}", quiet = TRUE)); tr <- ape::read.tree(text = "((a:1,b:2)n1:3,(c:1,(d:1,e:2)n3:1)n2:2,f:4)root;"); ` +
    `p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels() |> adjust_rename_label(data.frame(id = c("a", "d", "zz"), new = c("Alpha", "Delta", "Ghost")), "id", "new"); ` +
    `htmlwidgets::saveWidget(show_webgl(p, elementId = "tt", code = TRUE), "${html}", selfcontained = FALSE)`
);

const exe = [
  "chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell",
  "chromium_headless_shell-1208/chrome-headless-shell-linux64/chrome-headless-shell",
]
  .map((p) => join(homedir(), ".cache/ms-playwright", p))
  .find(existsSync);
const browser = await chromium.launch({ executablePath: process.env.CHROME || exe, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ locale: "en-US", viewport: { width: 1000, height: 700 } });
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
await page.waitForFunction(() => window.__tt?.tree && document.querySelector("#tt pre.tt-code")?.textContent.length > 0);


const shown = await page.evaluate(() => {
  const a = window.__tt;
  const ctx = a.overlay.getContext("2d");
  const seen = [];
  for (const fn of ["fillText", "strokeText"]) {
    const orig = ctx[fn].bind(ctx);
    ctx[fn] = (s, ...rest) => (seen.push(String(s)), orig(s, ...rest));
  }
  a.renderNow(true);
  return [...new Set(seen)].sort();
});
assert.deepEqual(shown, ["Alpha", "Delta", "b", "c", "e", "f"]);

// The widget code reproduces the labels in R.
const code = await page.textContent("#tt pre.tt-code");
assert.match(code, /adjust_rename_label\(extra_data, id = "id", name = "name"\)/);
const prog = code.replace(/^library\(taijitree\)\n/, "").replace(/^taijitree\(/m, "g <- taijitree(");
const out = run(`suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
p <- list(tree = ape::read.tree(text = "((a:1,b:2)n1:3,(c:1,(d:1,e:2)n3:1)n2:2,f:4)root;"))
${prog}
d <- g$plot$layers[[length(g$plot$layers)]]$data
cat("LABELS:", paste(sort(d$label), collapse = "|"), "\\n")`);
assert.deepEqual(out.split("\n").find((l) => l.startsWith("LABELS:")).slice(7).trim().split("|").sort(), shown);

assert.deepEqual(errors, [], errors.join("\n"));
await browser.close();
console.log("widget rename ok");
