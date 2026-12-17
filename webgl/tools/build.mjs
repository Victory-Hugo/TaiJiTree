import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const worker = await build({
  entryPoints: [join(root, "src/worker.js")],
  bundle: true,
  minify: true,
  format: "iife",
  write: false,
});

const geoWorker = await build({
  entryPoints: [join(root, "src/geoworker.js")],
  bundle: true,
  minify: true,
  format: "iife",
  write: false,
});
const geoDefine = { __GEO_WORKER_SRC__: JSON.stringify(geoWorker.outputFiles[0].text) };

await build({
  entryPoints: [join(root, "src/main.js")],
  outfile: join(root, "dist/app.js"),
  bundle: true,
  minify: true,
  format: "iife",
  define: { __WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text), ...geoDefine },
});

const page = readFileSync(join(root, "index.html"), "utf8");
const logo = `data:image/svg+xml;base64,${readFileSync(join(root, "../img/taijitree.svg")).toString("base64")}`;
const guiHtml = page
  .slice(page.indexOf(">", page.indexOf("<body")) + 1, page.indexOf("</body>"))
  .replace(/<script[^>]*><\/script>/g, "")
  .replace(/<footer id="icp">[\s\S]*?<\/footer>/, "")
  .replaceAll("../img/taijitree.svg", logo)
  .trim();
const guiCss =
  readFileSync(join(root, "ui.css"), "utf8")
    .replace(/:root\b/g, ":host")
    .replace(/^html, body \{/m, ".tt-body {")
    .replace(/^body \{/m, ".tt-body {")
    .replace(/body\.panel-closed/g, ".tt-body.panel-closed")
    .replace(/html\[lang="zh-CN"\]/g, '.tt-body[lang="zh-CN"]') + "\n:host { display: block; position: absolute; inset: 0; }\n";

await build({
  entryPoints: [join(root, "src/widget.js")],
  outfile: join(root, "..", "inst/htmlwidgets/lib/taijitree-webgl/taijitree-webgl.js"),
  bundle: true,
  minify: true,
  format: "iife",
  define: { __WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text), ...geoDefine, __GUI_HTML__: JSON.stringify(guiHtml), __GUI_CSS__: JSON.stringify(guiCss) },
});
