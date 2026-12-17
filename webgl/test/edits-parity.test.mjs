import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseNewick, rerootTree, extractSubtree, labelOf, reorderTree } from "../src/model.js";
import { generate } from "../tools/trees.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const TREES = {
  binary: "((a:1,b:2)X:3,(c:1,(d:1,e:2)Y:1)Z:2)R;",
  polytomy: "(a:1,b:1,(c:1,d:1,e:1)P:2,(f:1,g:1)Q:1)Root;",
  support: "(((a:1,b:1)95:1,(c:1,d:1)80:1)99:1,((e:1,f:1)70:2,g:1)88:1);",
  noLengths: "((a,b),(c,(d,e)));",
  random: generate("random", 24, 5),
};

// Canonical form of a tree: tips and internal nodes by id with parent, length and label.
function canonical(tree, loaded = tree.branch) {
  const rows = [];
  for (let v = 0; v < tree.N; v++) {
    const id = tree.nodeId ? tree.nodeId[v] : v + 1;
    const parent = tree.parent[v] < 0 ? 0 : tree.nodeId ? tree.nodeId[tree.parent[v]] : tree.parent[v] + 1;
    rows.push([id, parent, tree.parent[v] < 0 ? null : Math.round(loaded[v] * 1e6) / 1e6, labelOf(tree, v)]);
  }
  return rows.sort((a, b) => a[0] - b[0]);
}

function operations(tree) {
  const out = [];
  for (let v = tree.n; v < tree.N; v++) if (v !== tree.root) out.push({ v, branch: false, position: 0.5 });
  for (let v = 0; v < tree.N; v += Math.max(1, Math.floor(tree.N / 8))) if (v !== tree.root) out.push({ v, branch: true, position: 0.3 });
  for (let v = 0; v < tree.N; v++) if (v !== tree.root && tree.n <= 8) out.push({ v, branch: true, position: 0.5 });
  return out;
}

test("重新定根与提取子树的编号、枝长和标签与 R 一致", () => {
  const dir = mkdtempSync(join(tmpdir(), "tt-edit-"));
  const jobs = [];
  const expected = {};
  for (const [name, text] of Object.entries(TREES)) {
    const tree = parseNewick(text);
    const hasLength = !!tree.hasLength === false;
    for (const op of operations(tree)) {
      const res = rerootTree(tree, tree.branch, op.v, op);
      const key = `${name}|${op.v}|${op.branch}|${op.position}`;
      jobs.push({ key, name, text, node: op.v + 1, branch: op.branch, position: op.position, kind: "reroot" });
      expected[key] = canonical(res.tree, res.loaded);
      void hasLength;
    }
    for (let v = tree.n + 1; v < tree.N; v++) {
      const res = extractSubtree(tree, tree.branch, v);
      const key = `${name}|${v}|prune`;
      jobs.push({ key, name, text, node: v + 1, kind: "prune" });
      expected[key] = canonical(res.tree, res.loaded);
    }
  }
  writeFileSync(join(dir, "jobs.json"), JSON.stringify(jobs));
  writeFileSync(
    join(dir, "run.R"),
    `suppressMessages(devtools::load_all("${repo}", quiet = TRUE))
jobs <- jsonlite::read_json("${join(dir, "jobs.json")}")
out <- list()
for (j in jobs) {
  tr <- ape::read.tree(text = j$text)
  p <- taijitree(tr, verbose = FALSE)
  p <- if (j$kind == "reroot") adjust_reroot(p, node = j$node, branch = j$branch, position = j$position) else adjust_prune(p, node = j$node)
  t <- p$tree
  n <- length(t$tip.label)
  total <- n + t$Nnode
  parent <- integer(total); parent[t$edge[, 2]] <- t$edge[, 1]
  len <- rep(NA_real_, total)
  if (!is.null(t$edge.length)) len[t$edge[, 2]] <- t$edge.length
  lab <- c(t$tip.label, if (is.null(t$node.label)) rep("", t$Nnode) else t$node.label)
  rows <- lapply(seq_len(total), function(i) list(i, parent[i], if (parent[i] == 0) NULL else if (is.na(len[i])) 1 else round(len[i], 6), lab[i]))
  out[[j$key]] <- rows
}
writeLines(jsonlite::toJSON(out, auto_unbox = TRUE, null = "null", digits = NA), "${join(dir, "out.json")}")
`
  );
  execFileSync("Rscript", [join(dir, "run.R")], { stdio: ["ignore", "pipe", "pipe"] });
  const actual = JSON.parse(execFileSync("cat", [join(dir, "out.json")], { encoding: "utf8" }));
  let checked = 0;
  for (const j of jobs) {
    const want = expected[j.key].map((r) => [r[0], r[1], r[2], r[3]]);
    const got = actual[j.key].map((r) => [r[0], r[1], r[2], r[3] ?? ""]);
    assert.deepEqual(got, want, j.key);
    checked++;
  }
  assert.ok(checked > 100);
});
