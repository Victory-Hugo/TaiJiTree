// Writes the map example tables to inst/extdata (run after changing src/mapexamples.js): node tools/make-map-examples.mjs
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { MAP_EXAMPLES, PHYLOGEO } from "../src/mapexamples.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../../inst/extdata");
for (const ex of Object.values(MAP_EXAMPLES)) writeFileSync(join(dir, ex.file), ex.text);
for (const ex of Object.values(PHYLOGEO)) writeFileSync(join(dir, ex.file), ex.text);
