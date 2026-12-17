# Reference clades chosen by R's automatic collapsing for the random reference tree.
suppressMessages(devtools::load_all(quiet = TRUE))
tr <- ape::read.tree("webgl/data/ref-random.nwk")
out <- list()
for (range in list(c(3, 8), c(10, 30), c(2, 200), c(40, 60), c(1, 5))) {
  nodes <- select_auto_collapse_nodes(tr, range[1], range[2])
  out[[length(out) + 1L]] <- list(min = range[1], max = range[2], nodes = nodes)
}
jsonlite::write_json(out, "webgl/data/autocollapse.json", digits = NA, auto_unbox = FALSE)
