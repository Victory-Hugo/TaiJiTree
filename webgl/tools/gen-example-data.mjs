// Generate the example data shipped with the R package (inst/extdata/); same as the Studio default demo and reproducible.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXAMPLES, EXAMPLE_TREE_FILE } from "../src/examples.js";
import { exampleText, exampleTree } from "../src/demo.js";

const out = join(dirname(fileURLToPath(import.meta.url)), "../../inst/extdata");
mkdirSync(out, { recursive: true });
writeFileSync(join(out, EXAMPLE_TREE_FILE), exampleTree() + "\n");
for (const e of EXAMPLES) writeFileSync(join(out, e.file), exampleText(e.key));
console.log(`wrote ${EXAMPLES.length + 1} files to ${out}`);
