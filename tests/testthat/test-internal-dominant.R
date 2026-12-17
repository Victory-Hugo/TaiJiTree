dominant_tree <- function(tips, seed = 1) {
  set.seed(seed)
  ape::rtree(tips)
}

with_group <- function(tree, group) {
  skip_if_not_installed("treeio")
  data <- tibble::tibble(node = seq_along(tree$tip.label), group = group)
  taijitree(treeio::treedata(phylo = tree, data = data), verbose = FALSE)
}

# Reference implementation that traverses the subtree of every internal node.
reference_dominant <- function(tree, group, lv) {
  n <- length(tree$tip.label)
  out <- rep(NA_character_, n + tree$Nnode)
  for (v in seq.int(n + 1L, n + tree$Nnode)) {
    tips <- ape::extract.clade(tree, v)$tip.label
    g <- group[match(tips, tree$tip.label)]
    counts <- vapply(lv, function(l) sum(g %in% l), numeric(1))
    if (any(counts > 0)) out[v] <- lv[which.max(counts)]
  }
  out
}

test_that("internal nodes take the most frequent tip level, ties by level order", {
  tree <- dominant_tree(60)
  group <- sample(c("B", "A", "C", NA), 60, replace = TRUE, prob = c(.4, .3, .2, .1))
  lv <- sort(unique(group[!is.na(group)]))
  got <- dominant_node_values(tree, group[seq_along(tree$tip.label)], lv)
  expect_equal(got, reference_dominant(tree, group, lv))
})

test_that("single level, all missing and equal proportions", {
  tree <- ape::read.tree(text = "((a,b),(c,d),(e,f));")
  expect_equal(dominant_node_values(tree, rep("X", 6), "X")[7:10], rep("X", 4))
  expect_true(all(is.na(dominant_node_values(tree, rep(NA_character_, 6), "X")[7:10])))
  tie <- dominant_node_values(tree, c("B", "A", "A", "B", "B", "B"), c("A", "B"))
  expect_equal(tie[7:10], c("B", "A", "A", "B"))
})

test_that("internal_dominant_color replaces the internal branch values only", {
  tree <- dominant_tree(40, 3)
  group <- rep(c("x", "y", "z", "y"), 10)
  p0 <- with_group(tree, group) |> add_tree(color = group)
  p1 <- with_group(tree, group) |> add_tree(color = group, internal_dominant_color = TRUE)
  n <- length(tree$tip.label)
  tips <- p1$segments$node <= n
  expect_equal(p1$segments$group[tips], p0$segments$group[tips])
  inner <- !tips
  expect_equal(
    p1$segments$group[inner],
    reference_dominant(tree, group, c("x", "y", "z"))[p1$segments$node[inner]]
  )
  expect_identical(p1$tree, p0$tree)
  expect_equal(p1$segments[c("x", "y", "xend", "yend")], p0$segments[c("x", "y", "xend", "yend")])
  expect_true(isTRUE(p1$branch_color$dominant))
  expect_false(isTRUE(p0$branch_color$dominant))
})

test_that("internal_dominant_color works in every layout family and with collapse", {
  tree <- dominant_tree(50, 5)
  group <- rep(c("a", "b", "c"), length.out = 50)
  for (fn in c(add_tree, add_circular_tree, add_dendrogram_tree, add_roundrect_tree,
               add_ellipse_tree, add_slanted_tree, add_inward_circular_tree)) {
    p <- with_group(tree, group) |> fn(color = group, internal_dominant_color = TRUE)
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
  p <- with_group(tree, group) |>
    add_tree(color = group, internal_dominant_color = TRUE, collapse_nodes = 60)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("internal_dominant_color needs a categorical mapped color", {
  tree <- dominant_tree(10)
  expect_error(taijitree(tree, verbose = FALSE) |> add_tree(internal_dominant_color = TRUE),
               "categorical")
  expect_error(taijitree(tree, verbose = FALSE) |> add_tree(internal_dominant_color = NA),
               "TRUE or FALSE")
  skip_if_not_installed("treeio")
  num <- with_group(tree, seq_len(10))
  expect_error(add_tree(num, color = group, internal_dominant_color = TRUE), "categorical")
})

test_that("local clade colors stay over the dominant colors", {
  tree <- dominant_tree(30, 7)
  group <- rep(c("a", "b"), 15)
  p <- with_group(tree, group) |>
    add_tree(color = group, internal_dominant_color = TRUE) |>
    adjust_clade_color(node = 40, color = "red")
  eff <- clade_color_values(p)
  expect_true(all(eff[!is.na(eff)] == "red"))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})
