// Tree files written by Studio (original tree and the current tree after rerooting), used by the R read tests.
// Usage: node tools/export-treefiles.mjs
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseNewick, rerootTree, labelOf } from "../src/model.js";
import { treeToText, exactLength, TREE_EXPORT_EXTENSION } from "../src/treeexport.js";

const out = join(dirname(fileURLToPath(import.meta.url)), "../../tests/testthat/fixtures/treefiles");
const tree = parseNewick("((a:1.5,b:2.25)n1:0.5,(c:1,d:1,e:0.75)95:2,(g:1,h:0.3):1)R:0.2;");
const loaded = Float64Array.from(tree.branch);
const node = [...Array(tree.N).keys()].find((v) => v >= tree.n && labelOf(tree, v) === "95");
const edited = rerootTree(tree, loaded, node, { branch: true, position: 0.25 });
for (const format of Object.keys(TREE_EXPORT_EXTENSION)) {
  const ext = TREE_EXPORT_EXTENSION[format];
  writeFileSync(join(out, `studio-original.${ext}`), treeToText(tree, format, { length: exactLength(tree) }));
  writeFileSync(join(out, `studio-current.${ext}`), treeToText(edited.tree, format, { length: (v) => edited.loaded[v], single: true }));
}
