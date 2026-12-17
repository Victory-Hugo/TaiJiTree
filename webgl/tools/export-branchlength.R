# Reference node depths of taijitree(branch.length = "none") (cladogram) for the random reference tree.
suppressMessages(devtools::load_all(quiet = TRUE))
tr <- ape::read.tree("webgl/data/ref-random.nwk")
clado <- set_cladogram_branch_length(tr)
n <- length(tr$tip.label)
depth <- ape::node.depth.edgelength(clado)
parts <- ape::prop.part(clado)
out <- list(
  tips = tr$tip.label, tipDepth = depth[seq_len(n)],
  internal = lapply(seq_along(parts), function(i) list(tips = sort(tr$tip.label[parts[[i]]]), depth = depth[n + i]))
)
jsonlite::write_json(out, "webgl/data/branchlength-none.json", digits = NA, auto_unbox = TRUE)
