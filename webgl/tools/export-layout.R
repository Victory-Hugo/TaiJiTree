suppressMessages(devtools::load_all(quiet = TRUE))
dir <- file.path("webgl", "data")
dir.create(dir, showWarnings = FALSE, recursive = TRUE)

set.seed(7)
multi <- ape::di2multi(ape::rtree(300), tol = 0.35)
multi$node.label <- paste0("n", seq_len(multi$Nnode))
trees <- list(
  random = ape::rtree(200),
  coalescent = ape::rcoal(150),
  left = ape::stree(120, "left"),
  balanced = ape::stree(128, "balanced"),
  multifurcating = multi,
  example = ape::read.tree(file.path("inst", "example", "4-ggtreeExtra.nwk"))
)
trees$left$edge.length <- rep(1, nrow(trees$left$edge))
trees$balanced$edge.length <- rep(1, nrow(trees$balanced$edge))

for (name in names(trees)) {
  tr <- trees[[name]]
  nwk <- file.path(dir, sprintf("ref-%s.nwk", name))
  ape::write.tree(tr, nwk)
  nodes <- tree_to_layout(ape::read.tree(nwk))$nodes
  utils::write.csv(nodes[, c("node", "parent", "x", "y", "isTip", "label", "branch.length")],
                   file.path(dir, sprintf("ref-%s.csv", name)), row.names = FALSE)
}

for (name in c("random", "multifurcating", "left", "balanced")) {
  tr <- ape::read.tree(file.path(dir, sprintf("ref-%s.nwk", name)))
  for (layout in c("circular", "fan", "ape", "radial", "inward_circular", "slanted", "dendrogram")) {
    nodes <- tree_to_layout(tr, layout = layout)$nodes
    utils::write.csv(nodes[, c("node", "x", "y")],
                     file.path(dir, sprintf("layout-%s-%s.csv", layout, name)), row.names = FALSE)
  }
}

for (name in c("random", "multifurcating")) {
  tr <- ape::read.tree(file.path(dir, sprintf("ref-%s.nwk", name)))
  nodes <- tree_to_layout(tr, layout = "fan", open_angle = 30)$nodes
  utils::write.csv(nodes[, c("node", "x", "y")],
                   file.path(dir, sprintf("layout-fan30-%s.csv", name)), row.names = FALSE)
}
