# Tree files written by R (original tree and the current tree after rerooting), used by the Studio parse tests.
# Usage: Rscript webgl/tools/export-treefiles.R
suppressMessages(devtools::load_all(quiet = TRUE))
out <- "webgl/test/fixtures/treefiles"
tree <- ape::read.tree(text = "((a:1.5,b:2.25)n1:0.5,(c:1,d:1,e:0.75)95:2,(g:1,h:0.3):1)R;")
tree$root.edge <- 0.2
p <- adjust_reroot(taijitree(tree, verbose = FALSE), tips = c("c", "d"), branch = TRUE, position = 0.25)
for (f in c("newick", "nexus", "phyloxml")) {
  ext <- c(newick = "nwk", nexus = "nex", phyloxml = "xml")[[f]]
  taijiwrite_tree(p, file.path(out, paste0("r-original.", ext)), format = f, scope = "original")
  taijiwrite_tree(p, file.path(out, paste0("r-current.", ext)), format = f, scope = "current")
}
