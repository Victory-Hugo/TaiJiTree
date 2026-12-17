test_that("add_balance_highlight() 添加两个直接子 clade 高亮并可渲染", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |>
    add_tree() |>
    add_balance_highlight(node = 9, fill_color = "red", alpha = 0.3)

  expect_s3_class(p, "taijitree")
  expect_length(p$plot$layers, 2)
  expect_s3_class(p$plot$layers[[2]]$geom, "GeomTaijitreeHighlightRect")
  expect_equal(nrow(p$plot$layers[[2]]$data), 2)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_balance_highlight() 支持颜色、线型和外延参数", {
  tree <- ape::rtree(8)
  p_base <- taijitree(tree) |>
    add_tree() |>
    add_balance_highlight(node = 9)
  xmax_base <- p_base$plot$layers[[2]]$data$xmax

  p_extend <- taijitree(tree) |>
    add_tree() |>
    add_balance_highlight(
      node = 9,
      fill_color = "#CC6677",
      border_color = "black",
      alpha = 0.2,
      linewidth = 1.2,
      linetype = 2,
      extend = 0.5
    )
  expect_true(all(p_extend$plot$layers[[2]]$data$xmax > xmax_base))
  expect_s3_class(ggplot2::ggplot_build(p_extend$plot), "ggplot_built")

  p_extendto <- taijitree(tree) |>
    add_tree() |>
    add_balance_highlight(node = 9, extendto = 10)
  expect_equal(p_extendto$plot$layers[[2]]$data$xmax, c(10, 10))
})

test_that("add_balance_highlight() 在线性布局族使用两个矩形", {
  tree <- ape::rtree(8)
  drawers <- list(
    add_tree,
    add_dendrogram_tree,
    add_slanted_tree,
    add_ellipse_tree,
    add_roundrect_tree
  )

  for (drawer in drawers) {
    p <- taijitree(tree) |>
      drawer() |>
      add_balance_highlight(node = 9)

    expect_s3_class(p$plot$layers[[length(p$plot$layers)]]$geom,
                    "GeomTaijitreeHighlightRect")
    expect_equal(nrow(p$plot$layers[[length(p$plot$layers)]]$data), 2)
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
})

test_that("add_balance_highlight() 在环形布局族使用两个扇形", {
  tree <- ape::rtree(8)
  drawers <- list(
    add_circular_tree,
    add_fan_tree,
    add_radial_tree,
    add_inward_circular_tree
  )

  for (drawer in drawers) {
    p <- taijitree(tree) |>
      drawer() |>
      add_balance_highlight(node = 9)

    expect_s3_class(p$plot$layers[[length(p$plot$layers)]]$geom,
                    "GeomPolygon")
    built <- ggplot2::ggplot_build(p$plot)
    sector <- built$data[[length(built$data)]]
    expect_equal(length(unique(sector$group)), 2)
    expect_gt(nrow(sector), 40)
    expect_gt(length(unique(round(sector$x, 6))), 4)
    expect_gt(length(unique(round(sector$y, 6))), 4)
  }
})

test_that("add_balance_highlight() 在无根布局族使用两个 encircle", {
  tree <- ape::rtree(8)
  drawers <- list(
    add_equal_angle_tree,
    add_ape_tree,
    function(x) add_daylight_tree(x, max_iter = 0)
  )

  for (drawer in drawers) {
    p <- taijitree(tree) |>
      drawer() |>
      add_balance_highlight(node = 9)

    expect_s3_class(p$plot$layers[[length(p$plot$layers)]]$geom,
                    "GeomPolygon")
    built <- ggplot2::ggplot_build(p$plot)
    encircle <- built$data[[length(built$data)]]
    expect_equal(length(unique(encircle$group)), 2)
    expect_gt(nrow(encircle), 32)
  }
})

test_that("add_balance_highlight(to_bottom = TRUE) 把高亮层移到最底部", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_points() |>
    add_balance_highlight(node = 9, to_bottom = TRUE)

  expect_s3_class(p$plot$layers[[1]]$geom, "GeomTaijitreeHighlightRect")
  expect_s3_class(p$plot$layers[[2]]$geom, "GeomSegment")
  expect_s3_class(p$plot$layers[[3]]$geom, "GeomPoint")
})

test_that("add_balance_highlight() 拒绝非法输入", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |> add_tree()

  expect_error(add_balance_highlight(p, node = 999), "node")
  expect_error(add_balance_highlight(p, node = 1), "tip")
  expect_error(add_balance_highlight(p, node = c(9, 10)), "single")
  expect_error(add_balance_highlight(p, node = 9, fill_color = "not-a-color"),
               "fill_color")
  expect_error(add_balance_highlight(p, node = 9,
                                     border_color = "not-a-color"),
               "border_color")
  expect_error(add_balance_highlight(p, node = 9, alpha = 2), "alpha")

  multi <- ape::stree(5, type = "star")
  p_multi <- taijitree(multi) |> add_tree()
  expect_error(add_balance_highlight(p_multi, node = 6), "binary")
})
