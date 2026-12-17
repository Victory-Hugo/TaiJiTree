clade_sizes <- function(tr) {
  counts <- descendant_tip_counts(tr)
  n <- length(tr$tip.label)
  ids <- (n + 2L):(n + tr$Nnode)
  setNames(counts[ids], ids)
}

test_that("collapse_nodes collapses exactly the requested clades", {
  set.seed(3)
  tr <- ape::rtree(80)
  sizes <- clade_sizes(tr)
  nodes <- as.integer(names(sizes)[sizes %in% 3:6][1])
  p <- suppressMessages(taijitree(tr) |>
    add_rectangular_tree(collapse_nodes = nodes, ladderize = FALSE))
  expect_equal(p$collapse_state$nodes, nodes)
  expect_equal(unname(p$collapse_state$counts[nodes]),
               length(ape::extract.clade(tr, nodes)$tip.label))
  expect_equal(length(unique(p$collapse_data$group)), 1L)
  tips <- tr$tip.label[!tr$tip.label %in% ape::extract.clade(tr, nodes)$tip.label]
  expect_true(all(tips %in% p$layout_data$label))
  expect_equal(p$layout_params$collapse_nodes, nodes)
})

test_that("collapse_nodes selects the same clades as automatic collapsing", {
  set.seed(4)
  tr <- ape::rtree(300)
  auto <- suppressMessages(taijitree(tr) |>
    add_rectangular_tree(auto_collapse_min_tips = 100, collapse_min = 20,
                         collapse_max = 60))
  skip_if(length(auto$collapse_state$nodes) == 0)
  manual <- suppressMessages(taijitree(tr) |>
    add_rectangular_tree(collapse_nodes = auto$collapse_state$nodes))
  expect_equal(manual$collapse_data, auto$collapse_data)
  expect_equal(manual$layout_data, auto$layout_data)
})

test_that("collapse_nodes rejects invalid node sets", {
  set.seed(5)
  tr <- ape::rtree(30)
  root <- 31L
  expect_error(taijitree(tr) |> add_rectangular_tree(collapse_nodes = 1L),
               "internal, non-root")
  expect_error(taijitree(tr) |> add_rectangular_tree(collapse_nodes = root),
               "internal, non-root")
  expect_error(taijitree(tr) |> add_rectangular_tree(collapse_nodes = 999L),
               "internal, non-root")
  expect_error(taijitree(tr) |> add_rectangular_tree(collapse_nodes = "a"),
               "vector of node numbers")
  inner <- as.integer(names(clade_sizes(tr)))
  parent_of <- tr$edge[match(inner, tr$edge[, 2]), 1]
  i <- which(parent_of %in% inner)[1]
  nested <- c(parent_of[i], inner[i])
  expect_error(taijitree(tr) |> add_rectangular_tree(collapse_nodes = nested),
               "nested")
})

test_that("collapse_shape changes the rectangular polygon and is limited to it", {
  set.seed(6)
  tr <- ape::rtree(40)
  sizes <- clade_sizes(tr)
  nd <- as.integer(names(sizes)[sizes >= 3][1])
  poly <- function(shape) {
    taijitree(tr) |>
      add_rectangular_tree(collapse_nodes = nd, collapse_shape = shape)
  }
  max_p <- poly("max")$collapse_data
  min_p <- poly("min")$collapse_data
  mixed <- poly("mixed")$collapse_data
  expect_equal(max_p$x[2], max_p$x[3])
  expect_equal(min_p$x[2], min_p$x[3])
  expect_lt(min_p$x[2], max_p$x[2])
  expect_equal(mixed$x[2], min_p$x[2])
  expect_equal(mixed$x[3], max_p$x[3])
  expect_error(
    taijitree(tr) |> add_fan_tree(collapse_nodes = nd, collapse_shape = "min"),
    "rectangular-family"
  )
  expect_s3_class(
    taijitree(tr) |> add_fan_tree(collapse_nodes = nd), "taijitree"
  )
})

test_that("collapse_isosceles centres the apex on the tips of the clade", {
  set.seed(6)
  tr <- ape::rtree(60)
  sizes <- clade_sizes(tr)
  nd <- as.integer(names(sizes)[sizes >= 4][1])
  for (layout in c("rectangular", "dendrogram", "slanted", "circular")) {
    draw <- switch(layout, rectangular = add_rectangular_tree,
                   dendrogram = add_dendrogram_tree, slanted = add_slanted_tree,
                   circular = add_circular_tree)
    plain <- taijitree(tr) |> draw(collapse_nodes = nd)
    iso <- taijitree(tr) |> draw(collapse_nodes = nd, collapse_isosceles = TRUE)
    expect_true(iso$layout_params$collapse_isosceles)
    expect_false(isTRUE(plain$layout_params$collapse_isosceles))
    expect_equal(nrow(plain$layout_data), nrow(iso$layout_data))
    if (layout == "circular") next
    cross <- if (layout == "dendrogram") "x" else "y"
    for (n in nd) {
      p <- iso$collapse_data[iso$collapse_data$node == n, ]
      expect_equal(p[[cross]][1], mean(range(p[[cross]][2:3])))
    }
  }
  tips <- taijitree(tr) |> add_rectangular_tree(collapse_nodes = nd)
  iso <- taijitree(tr) |> add_rectangular_tree(collapse_nodes = nd, collapse_isosceles = TRUE)
  expect_equal(sort(tips$layout_data$node), sort(iso$layout_data$node))
  expect_error(taijitree(tr) |> add_ape_tree(collapse_nodes = nd, collapse_isosceles = TRUE),
               "unrooted")
  expect_error(taijitree(tr) |> add_rectangular_tree(collapse_isosceles = NA),
               "TRUE or FALSE")
  w <- show_webgl(iso)
  expect_true(w$x$collapse_isosceles)
})

test_that("show_webgl passes the initial collapse state to the widget", {
  skip_if_not_installed("htmlwidgets")
  set.seed(7)
  tr <- ape::rtree(30)
  w <- show_webgl(tr, collapse_nodes = c(40L, 50L), collapse_shape = "min")
  expect_equal(unlist(w$x$collapse_nodes), c(40L, 50L))
  expect_equal(w$x$collapse_shape, "min")
  expect_error(show_webgl(tr, collapse_nodes = 1L), "internal, non-root")
  expect_length(show_webgl(tr)$x$collapse_nodes, 0)
})

test_that("show_webgl inherits the drawing parameters of a taijitree object", {
  skip_if_not_installed("htmlwidgets")
  set.seed(8)
  tr <- ape::rtree(60)
  x <- suppressMessages(
    taijitree(tr) |> add_fan_tree(open_angle = 30, ladderize = TRUE, right = TRUE)
  )
  w <- show_webgl(x)
  expect_equal(w$x$layout, "fan")
  expect_equal(w$x$open_angle, 30)
  expect_true(w$x$ladderize)
  expect_true(w$x$right)
  expect_equal(w$x$tree_expr, "x$tree")

  p <- w$x$tree
  decoded <- unclass(p$label)[readBin(jsonlite::base64_dec(p$id), "integer", n = length(p$label), endian = "little") <= p$n]
  # the tree is sent in its own order; the viewer applies ladderize (and rotations) on it
  ref <- ape::reorder.phylo(tr, "cladewise")
  expect_equal(decoded, ref$tip.label[ref$edge[ref$edge[, 2] <= 60, 2]])

  w2 <- show_webgl(x, layout = "circular", ladderize = FALSE)
  expect_equal(w2$x$layout, "circular")
  expect_false(w2$x$ladderize)
  expect_equal(w2$x$open_angle, 30)
})

test_that("show_webgl carries auto and explicit collapse state of a taijitree object", {
  skip_if_not_installed("htmlwidgets")
  set.seed(9)
  tr <- ape::rtree(300)
  x <- suppressMessages(taijitree(tr) |> add_rectangular_tree(
    auto_collapse_min_tips = 100, collapse_min = 20, collapse_max = 60
  ))
  skip_if(length(x$collapse_state$nodes) == 0)
  w <- show_webgl(x)
  expect_equal(unlist(w$x$collapse_nodes), x$collapse_state$nodes)
  expect_length(show_webgl(x, collapse_nodes = integer(0))$x$collapse_nodes, 0)
})

test_that("show_webgl rejects layouts the WebGL renderer does not provide", {
  set.seed(10)
  x <- taijitree(ape::rtree(20)) |> add_ellipse_tree()
  expect_error(show_webgl(x), "not available in the WebGL renderer")
  for (fn in c("add_slanted_tree", "add_dendrogram_tree", "add_inward_circular_tree")) {
    y <- do.call(fn, list(taijitree(ape::rtree(20))))
    expect_equal(show_webgl(y)$x$layout, y$layout)
  }
  expect_equal(show_webgl(x, layout = "circular")$x$layout, "circular")
})

test_that("show_webgl sends the branch colors that the static plot draws", {
  skip_if_not_installed("htmlwidgets")
  set.seed(12)
  tr <- ape::rtree(40)
  nodes <- data.frame(node = seq_len(40 + tr$Nnode),
                      grp = rep(c("a", "b", "c"), length.out = 40 + tr$Nnode),
                      val = seq_len(40 + tr$Nnode) / 100)
  for (mapped in c("grp", "val")) {
    x <- suppressMessages(eval(bquote(
      taijitree(tr) |> add_extra_data(nodes) |>
        add_rectangular_tree(color = .(as.name(mapped)), continuous = FALSE)
    )))
    w <- show_webgl(x)
    expect_equal(w$x$color_expr, mapped)
    expect_equal(w$x$data_expr, "x$node_data")
    p <- w$x$tree
    n <- length(unlist(p$label))
    ids <- readBin(jsonlite::base64_dec(p$id), "integer", n = n, endian = "little")
    rgba <- matrix(as.integer(jsonlite::base64_dec(p$color_rgba)), nrow = 4L)
    sent <- grDevices::rgb(rgba[1, ], rgba[2, ], rgba[3, ], maxColorValue = 255)
    names(sent) <- ids

    built <- ggplot2::ggplot_build(x$plot)$data[[1]]
    seg <- x$segments
    expect_equal(nrow(built), nrow(seg))
    branch <- seg$.segment_type == "branch"
    drawn <- toupper(built$colour[branch])
    expect_equal(unname(drawn), unname(toupper(sent[as.character(seg$node[branch])])))
  }
})

test_that("show_webgl color accepts a static color or a node-data column", {
  skip_if_not_installed("htmlwidgets")
  set.seed(13)
  tr <- ape::rtree(20)
  expect_equal(show_webgl(tr, color = "red")$x$tree$color_static, c(255, 0, 0, 255))
  expect_null(show_webgl(tr)$x$tree$color_static)
  expect_null(show_webgl(tr)$x$tree$color_rgba)
  nodes <- data.frame(node = seq_len(20 + tr$Nnode), grp = "a")
  w <- show_webgl(taijitree(tr) |> add_extra_data(nodes), color = grp)
  expect_equal(w$x$color_expr, "grp")
  expect_error(show_webgl(tr, color = missing_col), "missing_col")
  x <- suppressMessages(taijitree(tr) |> add_rectangular_tree())
  expect_error(show_webgl(x, color = "red"), "drawn taijitree")
})

test_that("折叠映射 hidden_to_collapsed 覆盖每个被隐藏节点", {
  set.seed(11)
  tree <- ape::rtree(300)
  state <- auto_collapse_state(tree, FALSE, 10, 20, 40)
  expect_true(length(state$nodes) > 1)
  expect_setequal(names(state$hidden_to_collapsed), as.character(state$hidden))
  for (nd in state$nodes) {
    ids <- descendant_nodes(tree, nd, self_include = FALSE)
    expect_true(all(state$hidden_to_collapsed[as.character(ids)] == nd))
  }
})
