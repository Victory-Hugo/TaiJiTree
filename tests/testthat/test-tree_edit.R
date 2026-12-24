edit_tree <- function() {
  ape::read.tree(text = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;")
}

patristic <- function(tree) {
  d <- ape::cophenetic.phylo(tree)
  d[order(rownames(d)), order(colnames(d))]
}

preorder_numbered <- function(tree) {
  n <- length(tree$tip.label)
  edge <- tree$edge
  identical(edge[edge[, 2] <= n, 2], seq_len(n)) &&
    identical(setdiff(edge[, 1], edge[, 2]), n + 1L)
}

# Bipartition of every internal branch (the lexicographically smaller of the tip set and its complement) with the annotation value.
split_values <- function(tree, values) {
  n <- length(tree$tip.label)
  kids <- tree_child_index(tree)
  root <- n + 1L
  out <- list()
  for (nd in seq(n + 1L, n + tree$Nnode)) {
    if (nd == root) next
    members <- descendant_nodes(tree, nd, TRUE, kids)
    set <- sort(tree$tip.label[members[members <= n]])
    comp <- sort(setdiff(tree$tip.label, set))
    key <- paste(if (paste(set, collapse = ",") < paste(comp, collapse = ",")) set else comp,
                 collapse = ",")
    out[[key]] <- c(out[[key]], values[nd])
  }
  out
}

test_that("adjust_reroot at a node keeps tips, distances and the numbering rule", {
  tr <- edit_tree()
  p <- taijitree(tr, verbose = FALSE)
  for (nd in 11:14) {
    r <- adjust_reroot(p, node = nd)
    expect_equal(nrow(r$tree$edge), length(r$tree$tip.label) + r$tree$Nnode - 1L)
    expect_true(preorder_numbered(r$tree))
    expect_setequal(r$tree$tip.label, tr$tip.label)
    expect_equal(patristic(r$tree), patristic(tr))
    expect_equal(nrow(r$layout_data), length(r$tree$tip.label) + r$tree$Nnode)
  }
  r <- adjust_reroot(p, tips = c("d", "e"))
  expect_equal(ape::write.tree(r$tree),
               "(d:1,e:2,(c:1,((a:1,b:2)95:3,i:4)99:2,(f:1,g:1,h:1)70:1)80:1);")
})

test_that("adjust_reroot on a branch splits it at the given share", {
  tr <- edit_tree()
  p <- taijitree(tr, verbose = FALSE)
  for (share in c(0.2, 0.5, 0.9)) {
    r <- adjust_reroot(p, tips = "i", branch = TRUE, position = share)
    expect_equal(patristic(r$tree), patristic(tr))
    n <- length(r$tree$tip.label)
    root_kids <- r$tree$edge[r$tree$edge[, 1] == n + 1L, 2]
    tip_edge <- r$tree$edge.length[r$tree$edge[, 2] == which(r$tree$tip.label == "i")]
    expect_equal(tip_edge, share * 4)
    expect_length(root_kids, 2)
  }
  # the branch of an internal node
  r <- adjust_reroot(p, tips = c("f", "h"), branch = TRUE, position = 0.25)
  expect_equal(patristic(r$tree), patristic(tr))
  expect_true(preorder_numbered(r$tree))
})

test_that("a binary root is dissolved and a polytomous root is kept", {
  bin <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);")
  r <- adjust_reroot(taijitree(bin, verbose = FALSE), node = 7)
  expect_equal(r$tree$Nnode, 2L)
  poly <- ape::read.tree(text = "(a:1,b:1,(c:1,d:1):1,(e:1,f:1):1);")
  r <- adjust_reroot(taijitree(poly, verbose = FALSE), node = 8)
  expect_equal(r$tree$Nnode, poly$Nnode)
  expect_equal(patristic(r$tree), patristic(poly))
})

test_that("internal annotations follow their branches; tips keep their own", {
  tr <- edit_tree()
  n <- length(tr$tip.label)
  total <- n + tr$Nnode
  data <- data.frame(node = seq_len(total), value = seq_len(total) * 10,
                     label = c(tr$tip.label, tr$node.label), stringsAsFactors = FALSE)
  p <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data[, c("node", "value")], by = "node", quiet = TRUE)
  before <- split_values(tr, p$node_data$value[match(seq_len(total), p$node_data$node)])
  for (spec in list(list(tips = c("d", "e")), list(tips = "i", branch = TRUE),
                    list(tips = c("c", "h"), branch = TRUE, position = 0.3))) {
    r <- do.call(adjust_reroot, c(list(p), spec))
    nd <- r$node_data[match(node_ids_of(r), r$node_data$node), ]
    tips <- r$tree$tip.label
    # tips: the value belongs to the tip label
    expect_equal(nd$value[seq_along(tips)],
                 data$value[match(tips, tr$tip.label)])
    after <- split_values(r$tree, nd$value)
    for (key in names(after)) {
      expect_true(all(is.na(after[[key]]) | after[[key]] %in% before[[key]]), info = key)
    }
    # node.label (support) travels the same way
    lab <- split_values(r$tree, c(rep(NA, length(tips)), r$tree$node.label))
    ref <- split_values(tr, c(rep(NA, n), tr$node.label))
    for (key in names(lab)) expect_true(all(lab[[key]] %in% c(ref[[key]], "")), info = key)
  }
})

test_that("adjust_reroot validates its arguments and the drawing state", {
  p <- taijitree(edit_tree(), verbose = FALSE)
  expect_error(adjust_reroot(p, node = 1), "internal")
  expect_error(adjust_reroot(p, node = 99), "not a node number")
  expect_error(adjust_reroot(p), "exactly one")
  expect_error(adjust_reroot(p, node = 7, tips = "a"), "exactly one")
  expect_error(adjust_reroot(p, tips = "zzz"), "not found")
  expect_error(adjust_reroot(p, node = 7, branch = TRUE, position = 1), "between 0 and 1")
  expect_error(adjust_reroot(p, node = 11, branch = TRUE), NA)
  expect_error(adjust_reroot(p, node = 11, branch = c(TRUE, FALSE)), "TRUE or FALSE")
  root <- length(p$tree$tip.label) + 1L
  expect_equal(root, 10L)
  expect_error(adjust_reroot(p, node = root, branch = TRUE), "no branch")
  expect_identical(adjust_reroot(p, node = root)$tree, p$tree)
  drawn <- p |> add_tree()
  expect_error(adjust_reroot(drawn, node = 12), "before the tree is drawn")
  expect_error(adjust_rotate(drawn, node = 12), "before the tree is drawn")
})

test_that("adjust_reroot(reset = TRUE) restores the original tree", {
  p <- taijitree(edit_tree(), verbose = FALSE)
  r <- p |> adjust_reroot(tips = c("d", "e")) |> adjust_reroot(tips = "a", branch = TRUE)
  expect_false(identical(r$tree, p$tree))
  back <- adjust_reroot(r, reset = TRUE)
  expect_identical(back$tree, p$tree)
  expect_identical(adjust_reroot(p, reset = TRUE)$tree, p$tree)
})

test_that("re-rooting applies the branch-length mode to the new topology", {
  tr <- edit_tree()
  clado <- taijitree(tr, branch.length = "none", verbose = FALSE) |>
    adjust_reroot(tips = c("d", "e"))
  d <- ape::node.depth.edgelength(clado$tree)
  expect_equal(unique(round(d[seq_along(clado$tree$tip.label)], 8)), max(d))
  fixed <- taijitree(tr, branch.length = 2, verbose = FALSE) |>
    adjust_reroot(tips = c("c", "h"), branch = TRUE)
  expect_equal(unique(fixed$tree$edge.length), 2)
})

test_that("trees without branch lengths and with polytomies can be re-rooted", {
  tr <- ape::read.tree(text = "((a,b),(c,(d,e)),(f,g,h));")
  p <- taijitree(tr, verbose = FALSE)
  r <- adjust_reroot(p, tips = c("d", "e"))
  # unit lengths as drawn: distances between tips are preserved
  expect_equal(patristic(r$tree), patristic(ape::compute.brlen(tr, 1)))
  expect_setequal(r$tree$tip.label, tr$tip.label)
  r2 <- adjust_reroot(p, tips = "a", branch = TRUE)
  expect_true(preorder_numbered(r2$tree))
  expect_equal(patristic(r2$tree), patristic(ape::compute.brlen(tr, 1)))
  drawn <- r2 |> add_tree(ladderize = FALSE)
  expect_s3_class(ggplot2::ggplot_build(drawn$plot), "ggplot2::ggplot_built")
})

test_that("adjust_rotate cycles the children and leaves topology and lengths alone", {
  tr <- edit_tree()
  p <- taijitree(tr, verbose = FALSE)
  order_of <- function(x) {
    d <- x$layout_data
    d <- d[d$isTip, ]
    d$label[order(d$y)]
  }
  draw <- function(x) suppressMessages(add_tree(x, ladderize = FALSE))
  expect_equal(order_of(draw(p)), c("a", "b", "c", "d", "e", "f", "g", "h", "i"))
  one <- draw(adjust_rotate(p, tips = c("f", "h")))
  expect_equal(order_of(one), c("a", "b", "c", "d", "e", "g", "h", "f", "i"))
  two <- draw(adjust_rotate(p, tips = c("f", "h"), times = 2))
  expect_equal(order_of(two), c("a", "b", "c", "d", "e", "h", "f", "g", "i"))
  three <- draw(adjust_rotate(adjust_rotate(adjust_rotate(p, tips = c("f", "h")),
                                            tips = c("f", "h")), tips = c("f", "h")))
  expect_equal(order_of(three), order_of(draw(p)))
  back <- draw(adjust_rotate(adjust_rotate(p, tips = c("f", "h")), tips = c("f", "h"), times = -1))
  expect_equal(order_of(back), order_of(draw(p)))
  # two children: a swap
  swap <- draw(adjust_rotate(p, tips = c("a", "b")))
  expect_equal(order_of(swap)[1:2], c("b", "a"))
  # the tree itself is untouched
  expect_identical(adjust_rotate(p, tips = c("f", "h"))$tree, p$tree)
  expect_equal(patristic(one$tree), patristic(tr))
  expect_equal(sort(one$layout_data$x[one$layout_data$isTip]),
               sort(draw(p)$layout_data$x[draw(p)$layout_data$isTip]))
  # reset
  expect_length(adjust_rotate(adjust_rotate(p, node = 10), node = 10, reset = TRUE)$rotations, 0L)
  expect_length(adjust_rotate(adjust_rotate(p, node = 10), reset = TRUE)$rotations, 0L)
  expect_length(adjust_rotate(adjust_rotate(p, node = 10), node = 10, times = 0)$rotations, 0L)
})

test_that("rotation is applied after ladderize and is not ladderize", {
  tr <- edit_tree()
  p <- taijitree(tr, verbose = FALSE)
  order_of <- function(x) {
    d <- x$layout_data
    d <- d[d$isTip, ]
    d$label[order(d$y)]
  }
  ladder <- suppressMessages(add_tree(p))
  rotated <- suppressMessages(add_tree(adjust_rotate(p, node = 10)))
  expect_false(identical(order_of(ladder), order_of(rotated)))
  expect_equal(sort(order_of(ladder)), sort(order_of(rotated)))
  base <- suppressMessages(add_tree(p, ladderize = FALSE))
  expect_false(identical(order_of(ladder), order_of(base)))
  # the same rotation on the same base gives the ladderized order shifted for that node only
  expect_equal(order_of(ladder)[1:3], c("i", "a", "b"))
  expect_equal(order_of(suppressMessages(add_tree(adjust_rotate(p, tips = c("a", "b")))))[1:3],
               c("i", "b", "a"))
})

test_that("adjust_rotate validates its arguments", {
  p <- taijitree(edit_tree(), verbose = FALSE)
  expect_error(adjust_rotate(p, node = 1), "internal")
  expect_error(adjust_rotate(p), "exactly one")
  expect_error(adjust_rotate(p, node = 10, times = 1.5), "whole number")
  expect_error(adjust_rotate(p, node = 10, reset = NA), "TRUE or FALSE")
})

test_that("rotations survive a re-rooting for nodes whose children are unchanged", {
  p <- taijitree(edit_tree(), verbose = FALSE) |>
    adjust_rotate(tips = c("f", "h")) |>
    adjust_rotate(tips = c("a", "b"))
  r <- adjust_reroot(p, tips = c("a", "b"))
  expect_length(r$rotations, 1L)
  tr <- r$tree
  kids <- tree_child_index(tr)
  node <- as.integer(names(r$rotations))
  members <- descendant_nodes(tr, node, TRUE, kids)
  expect_setequal(tr$tip.label[members[members <= length(tr$tip.label)]], c("f", "g", "h"))
})

test_that("adjust_prune extracts an independent, complete subtree", {
  tr <- edit_tree()
  n <- length(tr$tip.label)
  data <- data.frame(label = tr$tip.label, grp = rep(c("x", "y", "z"), length.out = n),
                     stringsAsFactors = FALSE)
  p <- taijitree(tr, verbose = FALSE) |> add_extra_data(data, by = "label", quiet = TRUE)
  sub <- adjust_prune(p, tips = c("c", "h"))
  expect_s3_class(sub, "taijitree")
  expect_setequal(sub$tree$tip.label, c("c", "d", "e", "f", "g", "h"))
  expect_true(preorder_numbered(sub$tree))
  expect_equal(patristic(sub$tree), patristic(ape::keep.tip(tr, sub$tree$tip.label)))
  # the original is unchanged
  expect_identical(p$tree, edit_tree() |> taijitree(verbose = FALSE) |> getElement("tree"))
  expect_equal(sub$layout_data$grp[match(sub$tree$tip.label, sub$layout_data$label)],
               data$grp[match(sub$tree$tip.label, data$label)])
  expect_equal(sub$tree$node.label[1], "99")
  expect_true(all(c("80", "70") %in% sub$tree$node.label))
  expect_null(sub$tree$root.edge)
  # it continues like any other object
  drawn <- sub |> add_tree(color = grp) |> add_tip_labels()
  expect_s3_class(ggplot2::ggplot_build(drawn$plot), "ggplot2::ggplot_built")
  expect_equal(nrow(drawn$layout_data), length(sub$tree$tip.label) + sub$tree$Nnode)
  # pruning a drawn object, and pruning again
  again <- adjust_prune(drawn, node = node_id(sub, length(sub$tree$tip.label) + 2L))
  expect_s3_class(again, "taijitree")
  expect_false(isTRUE(again$has_tree))
  expect_error(adjust_prune(p, node = 1), "internal")
  expect_error(adjust_prune(p, node = 7, tips = "a"), "exactly one")
})

test_that("pruning keeps unit branch lengths of trees without lengths", {
  tr <- ape::read.tree(text = "((a,b),(c,(d,e)));")
  sub <- adjust_prune(taijitree(tr, verbose = FALSE), tips = c("d", "e"))
  expect_setequal(sub$tree$tip.label, c("d", "e"))
  expect_null(sub$tree$edge.length)
})

test_that("topology edits are checked on larger random trees", {
  set.seed(11)
  tr <- ape::rtree(60)
  tr$node.label <- as.character(seq_len(tr$Nnode))
  p <- taijitree(tr, verbose = FALSE)
  for (nd in sample(62:119, 6)) {
    r <- adjust_reroot(p, node = nd)
    expect_equal(patristic(r$tree), patristic(tr))
    expect_true(preorder_numbered(r$tree))
    b <- adjust_reroot(p, node = nd, branch = TRUE, position = 0.4)
    expect_equal(patristic(b$tree), patristic(tr))
  }
  sub <- adjust_prune(p, node = 70)
  expect_equal(patristic(sub$tree), patristic(ape::keep.tip(tr, sub$tree$tip.label)))
})

# ---- remove_clade() / remove_tip() ------------------------------------------

remove_tree <- function() {
  ape::read.tree(text = "((a:1,b:2)N1:3,(c:1,(d:1,e:2)N3:1,(f:1,g:1,h:1)N4:1)N2:2,i:4)R;")
}

test_that("remove_tip drops tips, joins branches and renumbers in preorder", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  r <- remove_tip(p, c("a", "e"))
  tr <- r$tree
  expect_setequal(tr$tip.label, c("b", "c", "d", "f", "g", "h", "i"))
  expect_true(preorder_numbered(tr))
  d <- ape::cophenetic.phylo(ape::drop.tip(remove_tree(), c("a", "e"), collapse.singles = TRUE))
  expect_equal(patristic(tr), d[rownames(patristic(tr)), colnames(patristic(tr))])
  # The branch of b merges with the branch of N1: 2 + 3.
  expect_equal(tr$edge.length[tr$edge[, 2] == match("b", tr$tip.label)], 5)
  expect_equal(r$layout_data$label[r$layout_data$isTip][1], "b")
})

test_that("remove_tip matches ape::drop.tip on the same tips", {
  set.seed(4)
  tr <- ape::rtree(30)
  drop <- sample(tr$tip.label, 11)
  r <- remove_tip(taijitree(tr, verbose = FALSE), drop)
  ref <- ape::drop.tip(tr, drop)
  expect_equal(ape::cophenetic.phylo(r$tree)[sort(ref$tip.label), sort(ref$tip.label)],
               ape::cophenetic.phylo(ref)[sort(ref$tip.label), sort(ref$tip.label)])
  expect_equal(r$tree$Nnode, ref$Nnode)
})

test_that("remove_tip_except is the complement of remove_tip and checks its input", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  keep <- c("b", "d", "e", "g", "i")
  k <- remove_tip_except(p, keep)
  r <- remove_tip(p, setdiff(letters[1:9], keep))
  expect_identical(k$tree$tip.label, r$tree$tip.label)
  expect_identical(k$tree$edge, r$tree$edge)
  expect_equal(k$tree$edge.length, r$tree$edge.length)
  expect_true(preorder_numbered(k$tree))
  expect_error(remove_tip_except(p, "a"), "at least two")
  expect_error(remove_tip_except(p, c("a", "zz")), "not found")
  expect_error(remove_tip_except(p, c("a", "a", "b")), "duplicated")
  expect_error(remove_tip_except(p, letters[1:9]), "every tip")
})

test_that("remove_clade deletes node, descendants, and handles nesting and duplicates", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  a <- remove_clade(p, node = c(12, 12, 13, 14))
  expect_setequal(a$tree$tip.label, c("a", "b", "i"))
  b <- remove_clade(p, tips = list(c("d", "e"), c("c", "d", "e", "f"), c("d", "e")))
  expect_setequal(b$tree$tip.label, c("a", "b", "i"))
  expect_true(preorder_numbered(b$tree))
  one <- remove_clade(p, tips = c("a", "b"))
  expect_setequal(one$tree$tip.label, setdiff(letters[1:9], c("a", "b")))
  expect_equal(patristic(one$tree),
               patristic(ape::drop.tip(remove_tree(), c("a", "b"), collapse.singles = TRUE)))
  expect_equal(remove_clade(p, node = 11)$tree$Nnode, one$tree$Nnode)
})

test_that("removal gives the same result whatever the order of the targets", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  x <- remove_clade(p, node = c(14, 11))$tree
  y <- remove_clade(p, node = c(11, 14))$tree
  expect_identical(x$tip.label, y$tip.label)
  expect_equal(x$edge.length, y$edge.length)
})

test_that("a root left with one child is replaced by that child", {
  tr <- ape::read.tree(text = "((a:1,b:1)X:2,(c:1,d:1)Y:3)R;")
  r <- remove_clade(taijitree(tr, verbose = FALSE), node = 6)
  expect_identical(ape::write.tree(r$tree), "(c:1,d:1)Y;")
})

test_that("node labels and node data follow the kept nodes", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  p$node_data <- data.frame(node = seq_len(14), id = paste0("n", 1:14))
  p <- refresh_layout_state(p)
  r <- remove_tip(p, "e")
  tr <- r$tree
  n <- length(tr$tip.label)
  ids <- r$node_data$id[match(node_ids_of(r), r$node_data$node)]
  labs <- tr$node.label
  expect_false("N3" %in% labs)
  expect_identical(ids[n + which(labs == "N1")], "n11")
  expect_identical(ids[n + which(labs == "N2")], "n12")
  expect_identical(ids[n + which(labs == "N4")], "n14")
  expect_identical(ids[match("d", tr$tip.label)], "n4")
})

test_that("clade colors follow surviving clades and are dropped with a warning", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  p <- adjust_clade_color(p, node = c(11, 13), color = c("red", "blue"))
  expect_warning(r <- remove_tip(p, "d"), "dropped")
  expect_equal(nrow(r$clade_colors), 1L)
  expect_identical(r$tree$node.label[r$clade_colors$node - length(r$tree$tip.label)], "N1")
})

test_that("each branch length mode survives removal", {
  tr <- remove_tree()
  p <- taijitree(tr, branch_length = "none", verbose = FALSE)
  r <- remove_tip(p, c("a", "g"))
  depth <- ape::node.depth.edgelength(r$tree)[seq_along(r$tree$tip.label)]
  expect_equal(depth, rep(depth[1], length(depth)))
  p <- taijitree(tr, branch_length = 2, verbose = FALSE)
  expect_equal(remove_tip(p, "a")$tree$edge.length, rep(2, nrow(remove_tip(p, "a")$tree$edge)))
  nl <- ape::read.tree(text = "((a,b)N1,(c,d)N2);")
  r <- remove_tip(taijitree(nl, verbose = FALSE), "a")
  expect_null(r$tree$edge.length)
  expect_setequal(r$tree$tip.label, c("b", "c", "d"))
})

test_that("a missing length only joins with a present one", {
  tr <- ape::read.tree(text = "((a:1,b:1):2,(c:1,d:1):3,e:1);")
  tr$edge.length[tr$edge[, 2] == 7] <- NA
  r <- remove_tips_tree(tr, 1L)$tree
  expect_equal(r$edge.length[r$edge[, 2] == match("b", r$tip.label)], 1)
  expect_equal(r$edge.length[r$edge[, 2] == match("c", r$tip.label)], 1)
})

test_that("the source tree is edited in step", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  if (is.null(p$source_tree)) p$source_tree <- p$tree
  r <- remove_clade(p, tips = c("d", "e"))
  expect_identical(sort(r$source_tree$tip.label), sort(r$tree$tip.label))
})

test_that("removal errors are explicit", {
  p <- taijitree(remove_tree(), verbose = FALSE)
  expect_error(remove_clade(p, node = 10), "root")
  expect_error(remove_clade(p, tips = letters[1:9]), "root")
  expect_error(remove_clade(p, node = 3), "internal")
  expect_error(remove_clade(p, node = 99), "not a node number")
  expect_error(remove_clade(p), "exactly one")
  expect_error(remove_clade(p, node = 11, tips = c("a", "b")), "exactly one")
  expect_error(remove_clade(p, tips = "a"), "remove_tip")
  expect_error(remove_clade(p, tips = c("a", "zz")), "not found")
  expect_error(remove_clade(p, node = c(11, 12)), "at least 2")
  expect_error(remove_tip(p, "zz"), "not found")
  expect_error(remove_tip(p, c("a", "a")), "duplicated")
  expect_error(remove_tip(p, character(0)), "character vector")
  expect_error(remove_tip(p, NA_character_), "character vector")
  expect_error(remove_tip(p, letters[1:8]), "at least 2")
  expect_error(remove_tip(p, letters[1:9]), "at least 2")
  drawn <- add_tree(p)
  expect_error(remove_tip(drawn, "a"), "must come before")
  expect_error(remove_clade(drawn, node = 11), "must come before")
})

test_that("removal drawn through the plot keeps the remaining tips", {
  p <- taijitree(remove_tree(), verbose = FALSE) |> remove_tip(c("a", "b")) |> add_tree()
  expect_s3_class(p$plot, "ggplot")
  expect_equal(sum(p$layout_data$isTip), 7)
})
