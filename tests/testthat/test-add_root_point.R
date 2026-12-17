test_that("add_root_point() draws one point at the root", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,C:2);")
  p <- taijitree(tree) |> add_tree(ladderize = FALSE) |> add_root_point()

  root <- p$layout_data[p$layout_data$node == p$layout_data$parent, ]
  dat <- p$plot$layers[[length(p$plot$layers)]]$data

  expect_equal(nrow(dat), 1L)
  expect_equal(dat$x, root$x)
  expect_equal(dat$y, root$y)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_root_point() accepts static color and named shapes", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |> add_tree() |>
    add_root_point(color = "red", shape = "open_square", size = 3)

  layer <- p$plot$layers[[length(p$plot$layers)]]
  expect_equal(layer$aes_params$colour, "red")
  expect_equal(layer$aes_params$shape, 0)
  expect_equal(layer$aes_params$size, 3)
})

test_that("add_root_point() maps a variable to color", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |> add_tree() |> add_root_point(color = branch.length)

  expect_equal(p$current_color_scale, "branch.length")
  expect_true(p$color_scale_count >= 1L)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_root_point() works in polar and unrooted layouts", {
  tree <- ape::rtree(6)
  for (drawer in list(add_circular_tree, add_fan_tree, add_equal_angle_tree)) {
    p <- drawer(taijitree(tree)) |> add_root_point()
    expect_equal(nrow(p$plot$layers[[length(p$plot$layers)]]$data), 1L)
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
})

test_that("add_root_point() rejects a bad shape", {
  tree <- ape::rtree(6)
  expect_error(
    taijitree(tree) |> add_tree() |> add_root_point(shape = "hexagon"),
    "shape"
  )
})
