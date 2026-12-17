# Tip order of ape::ladderize() for random trees, and the trees in Newick form.
suppressMessages(library(ape))
set.seed(3)
out <- list()
for (n in c(12, 40, 150)) {
  tr <- rtree(n)
  tr$edge.length <- round(tr$edge.length, 4)
  tipord <- function(x) x$tip.label[x$edge[x$edge[, 2] <= n, 2]]
  out[[length(out) + 1L]] <- list(newick = write.tree(tr), original = tipord(tr),
                                  right = tipord(ladderize(tr, right = TRUE)),
                                  left = tipord(ladderize(tr, right = FALSE)))
}
jsonlite::write_json(out, "webgl/data/ladderize.json", digits = NA, auto_unbox = TRUE)
