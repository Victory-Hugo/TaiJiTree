test_that("add_root_edge() uses tree root.edge by default", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2):1;")
  p <- taijitree(tree) |> add_tree(ladderize = FALSE) |> add_root_edge()

  root <- p$layout_data[p$layout_data$node == p$layout_data$parent, ]
  dat <- p$plot$layers[[length(p$plot$layers)]]$data

  expect_equal(dat$x, root$x)
  expect_equal(dat$y, root$y)
  expect_equal(dat$xend, root$x - 1)
  expect_equal(dat$yend, root$y)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_root_edge() rootedge argument overrides tree root.edge", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2):1;")
  p <- taijitree(tree) |> add_tree(ladderize = FALSE) |>
    add_root_edge(rootedge = 3)

  root <- p$layout_data[p$layout_data$node == p$layout_data$parent, ]
  dat <- p$plot$layers[[length(p$plot$layers)]]$data

  expect_equal(dat$xend, root$x - 3)
})

test_that("add_root_edge() says so when no root edge is available", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2);")
  p <- taijitree(tree) |> add_tree()
  n_layers <- length(p$plot$layers)

  expect_message(p2 <- p |> add_root_edge(), "no root edge")

  expect_equal(length(p2$plot$layers), n_layers)

  quiet <- p
  quiet$verbose <- FALSE
  expect_no_message(quiet |> add_root_edge())
})

test_that("add_root_edge() supports rooted non-rectangular layouts", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2):1;")

  dendro <- taijitree(tree) |> add_dendrogram_tree(ladderize = FALSE) |>
    add_root_edge()
  dendro_root <- dendro$layout_data[
    dendro$layout_data$node == dendro$layout_data$parent, ]
  dendro_dat <- dendro$plot$layers[[length(dendro$plot$layers)]]$data
  expect_equal(dendro_dat$xend, dendro_root$x)
  expect_equal(dendro_dat$yend, dendro_root$y + 1)

  circular_drawers <- list(
    add_circular_tree,
    add_fan_tree,
    add_radial_tree,
    add_inward_circular_tree
  )
  for (drawer in circular_drawers) {
    p <- drawer(taijitree(tree), ladderize = FALSE) |> add_root_edge()
    dat <- p$plot$layers[[length(p$plot$layers)]]$data
    expect_true(all(is.finite(unlist(dat))))
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
    expect_equal(ggplot2::ggplot_build(p$plot)$layout$coord$ratio, 1)
  }
})

test_that("add_root_edge() rejects unrooted layouts and missing tree skeleton", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2):1;")

  expect_error(
    taijitree(tree) |> add_root_edge(),
    "requires an existing tree skeleton"
  )
  expect_error(
    taijitree(tree) |> add_equal_angle_tree() |> add_root_edge(),
    "does not support unrooted layouts"
  )
  expect_error(
    taijitree(tree) |> add_ape_tree() |> add_root_edge(),
    "does not support unrooted layouts"
  )
  expect_error(
    taijitree(tree) |> add_daylight_tree() |> add_root_edge(),
    "does not support unrooted layouts"
  )
})

test_that("add_root_edge() validates styling and supports aliases", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2):1;")

  p <- taijitree(tree) |> add_tree() |>
    add_root_edge(colour = "red", size = 1.2, linetype = "dash",
                  alpha = 0.5)
  layer <- p$plot$layers[[length(p$plot$layers)]]

  expect_equal(layer$aes_params$colour, "red")
  expect_equal(layer$aes_params$linewidth, 1.2)
  expect_equal(layer$aes_params$linetype, "dashed")
  expect_equal(layer$aes_params$alpha, 0.5)

  expect_error(
    taijitree(tree) |> add_tree() |> add_root_edge(color = "red",
                                                   colour = "blue"),
    "Use only one of `color` or `colour`"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_root_edge(rootedge = -1),
    "`rootedge`"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_root_edge(alpha = 2),
    "`alpha`"
  )
})
