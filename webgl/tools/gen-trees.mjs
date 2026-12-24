import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { generate, treeTypes } from "./trees.mjs";

const out = process.env.TREE_DIR || join(dirname(fileURLToPath(import.meta.url)), "..", "data");
mkdirSync(out, { recursive: true });

const plan = {
  random: [1000, 10000, 50000, 100000, 500000, 1000000],
  balanced: [10000, 100000, 500000, 1000000],
  polytomy: [10000, 100000, 500000, 1000000],
  caterpillar: [10000, 100000, 500000, 1000000],
};
const only = process.env.TYPES ? process.env.TYPES.split(",") : treeTypes;
for (const type of only) {
  for (const n of plan[type]) {
    const t0 = performance.now();
    const text = generate(type, n, n);
    writeFileSync(join(out, `${type}-${n}.nwk`), text, { flag: "wx" });
    console.log(`${type}-${n}.nwk  ${(text.length / 1048576).toFixed(1)} MB  ${(performance.now() - t0).toFixed(0)} ms`);
  }
}
