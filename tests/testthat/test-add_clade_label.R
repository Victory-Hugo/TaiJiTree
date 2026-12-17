simple_tree <- function() {
  ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
}

last_layers <- function(p) {
  n <- length(p$plot$layers)
  list(bar = p$plot$layers[[n - 1]], text = p$plot$layers[[n]])
}

test_that("add_clade_label() spans the clade by node", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE)
  clade <- 8L  # ancestor of (A,B)
  tips <- p$layout_data[p$layout_data$label %in% c("A", "B"), ]

  p <- p |> add_clade_label(node = clade, label = "AB")
  ly <- last_layers(p)

  expect_equal(ly$bar$data$y, min(tips$y))
  expect_equal(ly$bar$data$yend, max(tips$y))
  expect_equal(ly$bar$data$x, max(tips$x))
  expect_equal(ly$text$data$.clade_label, "AB")
  expect_equal(ly$text$data$y, mean(range(tips$y)))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_clade_label() spans a tip range by begin/end", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE)
  tips <- p$layout_data[p$layout_data$label %in% c("A", "C"), ]

  p <- p |> add_clade_label(begin = "A", end = "C", label = "AC")
  ly <- last_layers(p)

  expect_equal(ly$bar$data$y, min(tips$y))
  expect_equal(ly$bar$data$yend, max(tips$y))
})

test_that("add_clade_label() accepts node numbers as endpoints", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE)
  a <- p$layout_data$node[which(p$layout_data$label == "A")]
  c_ <- p$layout_data$node[which(p$layout_data$label == "C")]

  by_label <- p |> add_clade_label(begin = "A", end = "C", label = "x")
  by_node <- p |> add_clade_label(begin = a, end = c_, label = "x")

  expect_equal(last_layers(by_label)$bar$data, last_layers(by_node)$bar$data)
})

test_that("add_clade_label() honors bar_offset, label_offset and extend", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE)
  tips <- p$layout_data[p$layout_data$label %in% c("A", "B"), ]

  p <- p |> add_clade_label(node = 8L, label = "AB", bar_offset = 0.5,
                            label_offset = 0.25, extend = 0.3)
  ly <- last_layers(p)

  expect_equal(ly$bar$data$x, max(tips$x) + 0.5)
  expect_equal(ly$bar$data$y, min(tips$y) - 0.3)
  expect_equal(ly$bar$data$yend, max(tips$y) + 0.3)
  expect_equal(ly$text$data$x, max(tips$x) + 0.5 + 0.25)
})

test_that("add_clade_label(align = TRUE) pushes the bar to the farthest tip", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE)
  far <- max(p$layout_data$x[p$layout_data$isTip])

  aligned <- p |> add_clade_label(node = 8L, label = "AB", align = TRUE)
  expect_equal(last_layers(aligned)$bar$data$x, far)

  loose <- p |> add_clade_label(node = 8L, label = "AB", align = FALSE)
  expect_lt(last_layers(loose)$bar$data$x, far)
})

test_that("add_clade_label() splits bar_color from text color", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree() |>
    add_clade_label(node = 8L, label = "AB", color = "black",
                    bar_color = "red", linewidth = 2, fontsize = 9)
  ly <- last_layers(p)

  expect_equal(ly$bar$aes_params$colour, "red")
  expect_equal(ly$bar$aes_params$linewidth, 2)
  expect_equal(ly$text$aes_params$colour, "black")
  expect_equal(ly$text$aes_params$size, 9 / ggplot2::.pt)
})

test_that("add_clade_label() defaults bar_color to color", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree() |>
    add_clade_label(node = 8L, label = "AB", color = "blue")
  ly <- last_layers(p)

  expect_equal(ly$bar$aes_params$colour, "blue")
  expect_equal(ly$text$aes_params$colour, "blue")
})

test_that("add_clade_label(label_box = TRUE) uses geom_label", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree() |>
    add_clade_label(node = 8L, label = "AB", label_box = TRUE,
                    fill_color = "grey90")
  ly <- last_layers(p)

  expect_s3_class(ly$text$geom, "GeomLabel")
  expect_equal(ly$text$aes_params$fill, "grey90")
})

test_that("add_clade_label() draws an arc in polar layouts", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_circular_tree(ladderize = FALSE) |>
    add_clade_label(node = 8L, label = "AB")
  ly <- last_layers(p)

  expect_s3_class(ly$bar$geom, "GeomPath")
  expect_gt(nrow(ly$bar$data), 2)
  radius <- sqrt(ly$bar$data$x^2 + ly$bar$data$y^2)
  expect_equal(radius, rep(radius[1], length(radius)))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_clade_label(angle = 'auto') rotates text in polar layouts", {
  tree <- simple_tree()
  auto <- taijitree(tree) |> add_circular_tree(ladderize = FALSE) |>
    add_clade_label(node = 8L, label = "AB", angle = "auto")
  flat <- taijitree(tree) |> add_tree(ladderize = FALSE) |>
    add_clade_label(node = 8L, label = "AB", angle = "auto")

  expect_true(is.numeric(last_layers(auto)$text$aes_params$angle))
  expect_equal(last_layers(flat)$text$aes_params$angle, 0)
})

test_that("add_clade_label() transposes the bar in dendrogram layouts", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_dendrogram_tree(ladderize = FALSE)
  tips <- p$layout_data[p$layout_data$label %in% c("A", "B"), ]

  p <- p |> add_clade_label(node = 8L, label = "AB", bar_offset = 0.5)
  bar <- last_layers(p)$bar$data

  expect_equal(bar$y, bar$yend)  # horizontal bar
  expect_equal(bar$y, min(tips$y) - 0.5)
  expect_equal(bar$x, min(tips$x))
  expect_equal(bar$xend, max(tips$x))
})

test_that("add_clade_label() rejects bad arguments", {
  tree <- simple_tree()
  p <- taijitree(tree) |> add_tree()

  expect_error(add_clade_label(p, label = "x"), "Supply `node`")
  expect_error(add_clade_label(p, node = 8, begin = "A", end = "B",
                               label = "x"), "not both")
  expect_error(add_clade_label(p, begin = "A", label = "x"),
               "both `begin` and `end`")
  expect_error(add_clade_label(p, node = 8), "`label` is required")
  expect_error(add_clade_label(p, node = 8, label = c("a", "b")),
               "`label` must be")
  expect_error(add_clade_label(p, node = 999, label = "x"), "not a visible")
  expect_error(add_clade_label(p, begin = "ZZZ", end = "A", label = "x"),
               "does not match any visible tip")
  expect_error(add_clade_label(p, node = 8, label = "x", angle = "sideways"),
               "angle")
  expect_error(add_clade_label(p, node = 8, label = "x", bar_offset = "far"),
               "bar_offset")
  expect_error(add_clade_label(p, node = 8, label = "x", size = 3), "size")

  expect_error(
    taijitree(tree) |> add_equal_angle_tree() |>
      add_clade_label(node = 8, label = "x"),
    "unrooted"
  )
  expect_error(taijitree(tree) |> add_clade_label(node = 8, label = "x"),
               "tree skeleton")
})

test_that("a clade bar outside the tips widens the polar coordinate range", {
  tree <- ape::rtree(16)
  base <- taijitree(tree, verbose = FALSE) |> add_fan_tree()
  lim <- function(p) ggplot2::ggplot_build(taijitree_plot(p))$layout$panel_params[[1]]$x.range
  near <- add_clade_label(base, node = 18, label = "A", bar_offset = 0)
  far  <- add_clade_label(base, node = 18, label = "A", bar_offset = 2, align = TRUE)
  expect_gt(diff(lim(far)), diff(lim(near)))
  # an outer track added afterwards keeps the room the clade bar needs
  meta <- data.frame(label = tree$tip.label, grp = rep(c("x", "y"), 8))
  with_track <- add_extra_tile(far, data = meta, by = "label", value = grp)
  expect_gte(diff(lim(with_track)), diff(lim(far)))
})
