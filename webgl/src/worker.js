import { parseTree } from "./treeimport.js";
import { layoutY } from "./layout.js";
import { buildGeometry, buildRefGeometry, MAX_REF_NODES } from "./geometry.js";
import { readDelimited } from "./table.js";

function buffersOf(...objs) {
  const out = new Set();
  for (const o of objs) {
    for (const v of Object.values(o)) if (ArrayBuffer.isView(v)) out.add(v.buffer);
  }
  return [...out];
}

self.onmessage = (e) => {
  if (e.data.table) {
    self.postMessage({ table: readDelimited(e.data.text, e.data.ext) });
    return;
  }
  const t0 = performance.now();
  let tree;
  try { tree = parseTree(e.data.text, e.data.options).tree; }
  catch (error) { self.postMessage({ error: error.message }); return; }
  const t1 = performance.now();
  const collapsed = new Uint8Array(tree.N);
  const lay = layoutY(tree, collapsed);
  const t2 = performance.now();
  const geom = e.data.geometry === false ? {} : (tree.N < MAX_REF_NODES ? buildRefGeometry(tree, lay) : buildGeometry(tree, lay));
  const t3 = performance.now();
  self.postMessage(
    { tree, lay, geom, timings: { parse: t1 - t0, layout: t2 - t1, geometry: t3 - t2 } },
    buffersOf(tree, lay, geom, geom.ghost ?? {})
  );
};
