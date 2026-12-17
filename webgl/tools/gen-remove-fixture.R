# Reference results of remove_clade() and remove_tip(): input tree, operation, the tree after removal (Newick, 15 significant digits) and
# the mapping from new to old numbers `from` (tips 1..n, root n+1, preorder). Development only:
# Rscript webgl/tools/gen-remove-fixture.R
devtools::load_all(quiet = TRUE)

newick <- function(tree) sub("\n$", "", ape::write.tree(tree, digits = 15))

set.seed(52)
rand <- function(n, lengths = TRUE, multi = 0) {
  tr <- ape::rtree(n)
  tr$tip.label <- paste0("s", seq_len(n))
  if (multi > 0) tr <- ape::di2multi(tr, tol = quantile(tr$edge.length, multi))
  tr$node.label <- paste0("N", seq_len(tr$Nnode))
  if (!lengths) tr$edge.length <- NULL
  tr
}
trees <- list(
  hand = ape::read.tree(text = "((a:1,b:2)N1:3,(c:1,(d:1,e:2)N3:1,(f:1,g:1,h:1)N4:1)N2:2,i:4)R;"),
  nolen = ape::read.tree(text = "((a,b)X,((c,d)Y,(e,f)Z)W,g);"),
  r12 = rand(12), r25 = rand(25), multi = rand(30, multi = 0.3), nolen20 = rand(20, FALSE)
)

cases <- list()
add <- function(name, op, ...) {
  tr <- trees[[name]]
  p <- taijitree(tr, verbose = FALSE)
  args <- list(...)
  if (!is.null(args$tips) && !is.list(args$tips) && op == "remove_clade") args$tips <- list(args$tips)
  edited <- if (op == "remove_tip") remove_tip(p, args$tips) else
    do.call(remove_clade, c(list(p), args))
  n <- length(tr$tip.label)
  drop <- if (op == "remove_tip") match(args$tips, p$tree$tip.label) else {
    nodes <- resolve_edit_nodes(p$tree, args$node, args$tips, caller = "remove_clade()")
    kids <- tree_child_index(p$tree)
    sort(unique(unlist(lapply(nodes, function(nd) {
      d <- descendant_nodes(p$tree, nd, FALSE, kids)
      d[d <= n]
    }))))
  }
  core <- remove_tips_tree(p$tree, drop)
  stopifnot(identical(newick(core$tree), newick(edited$tree)))
  cases[[length(cases) + 1L]] <<- list(
    name = name, op = op, node = if (!is.null(args$node)) I(as.integer(args$node)),
    tips = if (!is.null(args$tips)) if (op == "remove_tip") I(args$tips) else lapply(args$tips, I),
    input = newick(p$tree), expected = newick(edited$tree),
    from = I(as.integer(core$from))
  )
}
tip_sets <- function(tr, k) sample(tr$tip.label, k)

add("hand", "remove_tip", tips = c("a", "e"))
add("hand", "remove_tip", tips = c("a", "b", "c"))
add("hand", "remove_tip", tips = c("f", "g", "h", "d"))
add("hand", "remove_clade", node = c(12, 12, 13, 14))
add("hand", "remove_clade", node = c(11, 13))
add("hand", "remove_clade", tips = list(c("d", "e"), c("c", "d", "e", "f")))
add("nolen", "remove_tip", tips = c("a", "c"))
add("nolen", "remove_clade", node = c(9))
add("nolen", "remove_clade", tips = list(c("a", "b")))
for (nm in c("r12", "r25", "multi", "nolen20")) {
  tr <- trees[[nm]]
  n <- length(tr$tip.label)
  for (k in c(1, 3, floor(n / 2))) add(nm, "remove_tip", tips = tip_sets(tr, k))
  inner <- setdiff(seq(n + 2L, n + tr$Nnode), integer(0))
  for (rep in 1:3) {
    pick <- sample(inner, min(length(inner), 2))
    kids <- tree_child_index(tr)
    gone <- unique(unlist(lapply(pick, function(nd) {
      d <- descendant_nodes(tr, nd, FALSE, kids); d[d <= n]
    })))
    if (n - length(gone) >= 2) add(nm, "remove_clade", node = c(pick, pick[1]))
  }
}

dir <- file.path("webgl", "test", "fixtures")
writeLines(jsonlite::toJSON(cases, auto_unbox = TRUE, null = "null", digits = NA),
           file.path(dir, "remove.json"))
cat("cases:", length(cases), "\n")
