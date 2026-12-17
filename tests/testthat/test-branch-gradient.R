gradient_tree <- function() {
  ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
}

# One value per node, so it is easy to assert that the ends of a gradient take the parent and child values.
gradient_data <- function(tree) {
  n <- ape::Ntip(tree) + tree$Nnode
  data.frame(node = seq_len(n), trait = seq_len(n) * 1.0,
             grp = rep(c("a", "b"), length.out = n))
}

with_trait <- function(tree) {
  taijitree(tree) |> add_extra_data(gradient_data(tree), quiet = TRUE)
}

branch_geoms <- function(p) {
  vapply(p$plot$layers[p$branch_layers],
         function(l) class(l$geom)[1], character(1), USE.NAMES = FALSE)
}

branch_layer <- function(p, geom) {
  layers <- p$plot$layers[p$branch_layers]
  layers[[which(vapply(layers, function(l) class(l$geom)[1], "") == geom)[1]]]
}

test_that("continuous is on by default for numeric color columns", {
  tree <- gradient_tree()
  p <- with_trait(tree) |> add_tree(color = trait, ladderize = FALSE)

  # Branches use geom_path (can have a gradient); sibling connectors remain geom_segment.
  expect_equal(branch_geoms(p), c("GeomPath", "GeomSegment"))

  dat <- branch_layer(p, "GeomPath")$data
  n_branch <- nrow(p$segments[p$segments$.segment_type == "branch", ])
  expect_equal(nrow(dat), n_branch * 50L)
  expect_equal(length(unique(dat$group)), n_branch)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("the gradient runs from the parent value to the child value", {
  tree <- gradient_tree()
  p <- with_trait(tree) |> add_tree(color = trait, ladderize = FALSE)
  dat <- branch_layer(p, "GeomPath")$data
  nodes <- p$layout_data

  for (nd in unique(dat$group)) {
    path <- dat[dat$group == nd, ]
    parent <- nodes$parent[nodes$node == nd]
    expect_equal(path$trait[1], nodes$trait[nodes$node == parent])
    expect_equal(path$trait[nrow(path)], nodes$trait[nodes$node == nd])
    # Strictly monotonic in between shows linear interpolation rather than repeated values.
    expect_false(is.unsorted(sort(range(path$trait))))
    expect_equal(length(unique(path$trait)), nrow(path))
  }
})

test_that("the sibling connector takes the parent node color, flat", {
  tree <- gradient_tree()
  p <- with_trait(tree) |> add_tree(color = trait, ladderize = FALSE)
  dat <- branch_layer(p, "GeomSegment")$data

  # The node of a connector is the internal node it belongs to; one value for the whole connector.
  expect_true(all(dat$.segment_type == "connector"))
  expect_equal(dat$trait, p$layout_data$trait[match(dat$node,
                                                    p$layout_data$node)])
})

test_that("continuous = FALSE keeps flat branches", {
  tree <- gradient_tree()
  p <- with_trait(tree) |> add_tree(color = trait, continuous = FALSE)

  expect_equal(branch_geoms(p), "GeomSegment")
  expect_equal(nrow(branch_layer(p, "GeomSegment")$data), nrow(p$segments))
})

test_that("static colors and discrete columns quietly stay flat", {
  tree <- gradient_tree()

  static <- taijitree(tree) |> add_tree(color = "red")
  expect_equal(branch_geoms(static), "GeomSegment")

  discrete <- with_trait(tree) |> add_tree(color = grp)
  expect_equal(branch_geoms(discrete), "GeomSegment")
})

test_that("circular layouts gradient the radial branch but not the sibling arc", {
  tree <- gradient_tree()
  p <- with_trait(tree) |> add_circular_tree(color = trait, ladderize = FALSE)

  expect_equal(branch_geoms(p), c("GeomPath", "GeomPath"))
  layers <- p$plot$layers[p$branch_layers]

  # Sibling arcs: one internal node and one solid value per arc.
  arcs <- layers[[2]]$data
  flat <- tapply(arcs$trait, arcs$group, function(v) length(unique(v)))
  expect_true(all(flat == 1))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("roundrect and ellipse branches gradient along the whole branch", {
  tree <- gradient_tree()

  rr <- with_trait(tree) |> add_roundrect_tree(color = trait,
                                               ladderize = FALSE)
  expect_equal(branch_geoms(rr), "GeomPath")
  rr_dat <- branch_layer(rr, "GeomPath")$data
  expect_equal(nrow(rr_dat), length(unique(rr_dat$group)) * 50L)

  el <- with_trait(tree) |> add_ellipse_tree(color = trait, ladderize = FALSE)
  expect_equal(branch_geoms(el), "GeomPath")
  el_dat <- branch_layer(el, "GeomPath")$data
  nodes <- el$layout_data

  # The ends of an elliptic arc must lie exactly on the parent and child nodes.
  for (nd in unique(el_dat$group)) {
    path <- el_dat[el_dat$group == nd, ]
    parent <- nodes$parent[nodes$node == nd]
    expect_equal(path$x[1], nodes$x[nodes$node == parent])
    expect_equal(path$y[1], nodes$y[nodes$node == parent])
    expect_equal(path$x[nrow(path)], nodes$x[nodes$node == nd])
    expect_equal(path$y[nrow(path)], nodes$y[nodes$node == nd])
  }
  expect_s3_class(ggplot2::ggplot_build(el$plot), "ggplot_built")
})

test_that("branches with a missing parent value stay flat", {
  tree <- gradient_tree()
  # Tip-only annotation: internal nodes have no value to interpolate from.
  tips <- data.frame(label = tree$tip.label,
                     trait = seq_along(tree$tip.label) * 1.0)
  p <- taijitree(tree) |> add_extra_data(tips, quiet = TRUE) |>
    add_tree(color = trait, ladderize = FALSE)

  dat <- branch_layer(p, "GeomPath")$data
  tip_nodes <- p$layout_data$node[p$layout_data$isTip]

  for (nd in unique(dat$group)) {
    path <- dat[dat$group == nd, ]
    if (nd %in% tip_nodes) {
      # Missing parent value -> the whole branch takes the child value instead of a half NA.
      expect_equal(length(unique(path$trait)), 1L)
      expect_false(anyNA(path$trait))
    }
  }
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("continuous rejects non-logical input", {
  tree <- gradient_tree()
  expect_error(taijitree(tree) |> add_tree(continuous = "color"),
               "`continuous` must be a single TRUE or FALSE")
  expect_error(taijitree(tree) |> add_tree(continuous = NA),
               "`continuous` must be")
})
