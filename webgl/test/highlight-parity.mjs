import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { parseNewick } from "../src/model.js";
import { layoutY } from "../src/layout.js";
import { createScene } from "../src/scene.js";
import { highlightPolygon, HIGHLIGHT_DEFAULTS } from "../src/annotations.js";
const dir = mkdtempSync(join(tmpdir(), "tt-hl-parity-"));
const script = join(dir, "check.R");
const output = join(dir, "geometry.json");
writeFileSync(script, `
devtools::load_all("..", quiet = TRUE)
tree <- ape::read.tree(text = "((A:1,B:2):3,(C:2,D:1):2);")
records <- list()
for (layout in c("rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape")) {
  p <- get(paste0("add_", layout, "_tree"))(taijitree(tree), ladderize = FALSE, show_all_tip = TRUE)
  for (shape in c("auto", "rect")) {
    for (endpoint in list(NULL, -10, 0, 10)) {
      q <- add_highlight(p, node = 6, shape = shape, extendto = endpoint, expand = 0.4)
      d <- tail(q$plot$layers, 1)[[1]]$data
      rect <- "xmin" %in% names(d)
      records[[length(records) + 1L]] <- list(layout = layout, shape = shape, endpoint = endpoint,
        rect = rect, geometry = if (rect) unname(unlist(d[c("xmin", "xmax", "ymin", "ymax")])) else as.list(d[c("x", "y")]))
    }
  }
}
jsonlite::write_json(records, commandArgs(TRUE)[1], auto_unbox = TRUE, digits = 16, null = "null")
`);
execFileSync("Rscript", [script, output], { timeout: 600000, stdio: ["ignore", "pipe", "pipe"] });
const tree = parseNewick("((A:1,B:2):3,(C:2,D:1):2);");
const lay = layoutY(tree, new Uint8Array(tree.N));
const bounds = p => {
  const xs=[],ys=[];
  for(let i=0;i<p.length;i+=2){xs.push(p[i]);ys.push(p[i+1]);}
  return [Math.min(...xs),Math.max(...xs),Math.min(...ys),Math.max(...ys)];
};
const records = JSON.parse(readFileSync(output));
for (const r of records) {
  const scene = createScene(r.layout, tree, lay);
  const actual = highlightPolygon(scene,tree,lay,{...HIGHLIGHT_DEFAULTS,node:5,shape:r.shape,extendto:r.endpoint,expand:0.4},"max");
  let expected;
  let got = bounds(actual.outline);
  if(r.rect){
    const [x0,x1,y0,y1]=r.geometry;
    expected = r.layout === "dendrogram" ? [x0-1,x1-1,5-y1,5-y0] : r.layout === "ape" ? [x0,x1,-y1,-y0] : [x0,x1,y0-1,y1-1];
  } else {
    const ring = r.geometry.x.flatMap((x,i)=>[x,-r.geometry.y[i]]);
    if (r.layout === "ape") expected = bounds(ring);
    else {
      // Arc tessellation can differ by one segment at a floating-point ceil boundary.
      // Compare all four exact radial/angular endpoints, independent of tessellation.
      const corners = (p) => {
        const n = p.length / 4;
        return [0,n-1,n,2*n-1].flatMap(i=>[p[2*i],p[2*i+1]]);
      };
      expected = corners(ring.slice(0,-2));
      got = corners(actual.outline);
    }
  }
  got.forEach((x,i)=>assert.ok(Math.abs(x-expected[i])<1e-5,`${r.layout}/${r.shape}/${r.endpoint} bound ${i}: ${x} vs ${expected[i]}`));
}
console.log(`Highlight geometry matches R: ${records.length} layout/shape/endpoint cases with expansion.`);
