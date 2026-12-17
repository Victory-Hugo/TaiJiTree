test_that("add_highlight() 添加静态 node 高亮并可渲染", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |>
    add_tree() |>
    add_highlight(node = 9, fill_color = "red", alpha = 0.3)

  expect_s3_class(p, "taijitree")
  expect_length(p$plot$layers, 2)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_highlight() 支持 rect、roundrect 和 encircle", {
  tree <- ape::rtree(8)
  for (shape in c("rect", "roundrect", "encircle")) {
    p <- taijitree(tree) |>
      add_tree() |>
      add_highlight(node = 9, shape = shape, fill_color = "#CC6677",
                    border_color = "black")
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
})

test_that("add_highlight() 的 auto 在有根布局用 rect、无根布局用 encircle", {
  tree <- ape::rtree(8)

  rect <- taijitree(tree) |>
    add_tree() |>
    add_highlight(node = 9)
  expect_s3_class(rect$plot$layers[[2]]$geom, "GeomTaijitreeHighlightRect")

  unrooted <- taijitree(tree) |>
    add_daylight_tree(max_iter = 0) |>
    add_highlight(node = 9)
  expect_s3_class(unrooted$plot$layers[[2]]$geom, "GeomPolygon")
  expect_s3_class(ggplot2::ggplot_build(unrooted$plot), "ggplot_built")
})

test_that("add_highlight() 在环形布局下把 rect 高亮投影成扇形", {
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
      add_highlight(node = 9)

    expect_s3_class(p$plot$layers[[length(p$plot$layers)]]$geom,
                    "GeomPolygon")
    built <- ggplot2::ggplot_build(p$plot)
    sector <- built$data[[length(built$data)]]
    expect_gt(nrow(sector), 20)
    expect_gt(length(unique(round(sector$x, 6))), 4)
    expect_gt(length(unique(round(sector$y, 6))), 4)
  }
})

test_that("add_highlight(shape = 'rect') 在 circular 下也画扇形", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |>
    add_circular_tree() |>
    add_highlight(node = 9, shape = "rect")

  expect_s3_class(p$plot$layers[[length(p$plot$layers)]]$geom,
                  "GeomPolygon")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("环形布局下 roundrect 和 gradient 降级为普通扇形并提示", {
  tree <- ape::rtree(8)

  expect_warning(
    p_round <- taijitree(tree) |>
      add_circular_tree() |>
      add_highlight(node = 9, shape = "roundrect"),
    "falls back"
  )
  expect_s3_class(p_round$plot$layers[[length(p_round$plot$layers)]]$geom,
                  "GeomPolygon")

  expect_warning(
    p_gradient <- taijitree(tree) |>
      add_fan_tree() |>
      add_highlight(node = 9, gradient = TRUE),
    "ignored"
  )
  expect_s3_class(p_gradient$plot$layers[[length(p_gradient$plot$layers)]]$geom,
                  "GeomPolygon")
})

test_that("add_highlight(shape = 'encircle') 在 circular 下保持 encircle 行为", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |>
    add_circular_tree() |>
    add_highlight(node = 9, shape = "encircle")

  expect_s3_class(p$plot$layers[[length(p$plot$layers)]]$geom,
                  "GeomPolygon")
  built <- ggplot2::ggplot_build(p$plot)
  encircle <- built$data[[length(built$data)]]
  expect_gt(nrow(encircle), 16)
})

test_that("add_highlight() 支持矩形渐变方向和别名", {
  tree <- ape::rtree(8)
  for (direction in c("right", "left", "top", "bottom", "rt", "tr")) {
    p <- taijitree(tree) |>
      add_tree() |>
      add_highlight(node = 9, gradient = TRUE,
                    gradient_direction = direction)
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
})

test_that("add_highlight() 的 encircle 忽略 gradient 并提示", {
  tree <- ape::rtree(8)
  expect_warning(
    p <- taijitree(tree) |>
      add_tree() |>
      add_highlight(node = 9, shape = "encircle", gradient = TRUE),
    "ignored"
  )
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_highlight(to_bottom = TRUE) 把高亮层移到最底部", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_points() |>
    add_highlight(node = 9, to_bottom = TRUE)

  expect_s3_class(p$plot$layers[[1]]$geom, "GeomTaijitreeHighlightRect")
  expect_s3_class(p$plot$layers[[2]]$geom, "GeomSegment")
  expect_s3_class(p$plot$layers[[3]]$geom, "GeomPoint")
})

test_that("add_highlight() 对自动折叠隐藏的 node 高亮折叠簇", {
  star <- function(prefix, n) {
    paste0("(", paste0(prefix, seq_len(n), collapse = ","), ")")
  }
  tree <- ape::read.tree(text = paste0(
    "((",
    star("a", 250), ",",
    star("b", 260), "),",
    star("c", 100), ");"
  ))
  p <- taijitree(tree) |> add_tree(auto_collapse_min_tips = 1)
  hidden_node <- as.integer(names(p$collapse_state$hidden_to_collapsed)[1])

  expect_warning(
    p2 <- add_highlight(p, node = hidden_node, fill_color = "#7CB342"),
    NA
  )
  expect_s3_class(p2$plot$layers[[length(p2$plot$layers)]]$geom,
                  "GeomPolygon")
  expect_s3_class(ggplot2::ggplot_build(p2$plot), "ggplot_built")
})

test_that("add_highlight() 拒绝非法输入", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |> add_tree()

  expect_error(add_highlight(p, node = 999), "node")
  expect_error(add_highlight(p, node = 9, shape = "bad"), "shape")
  expect_error(add_highlight(p, node = 9, fill_color = "not-a-color"),
               "fill_color")
  expect_error(add_highlight(p, node = 9, border_color = "not-a-color"),
               "border_color")
  expect_error(add_highlight(p, node = 9, gradient_direction = "diagonal"),
               "gradient_direction")
})

test_that("highlight endpoints never reverse and expansion reaches rectangle edges", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,(C:2,D:1):2);")
  for (layout in c("rectangular", "slanted", "dendrogram")) {
    p <- get(paste0("add_", layout, "_tree"))(
      taijitree(tree), show_all_tip = TRUE
    )
    base <- add_highlight(p, node = 6)$plot$layers[[2]]$data
    grown <- add_highlight(p, node = 6, expand = 0.4)$plot$layers[[2]]$data
    expect_equal(grown$xmin, base$xmin - 0.4)
    expect_equal(grown$xmax, base$xmax + 0.4)
    expect_equal(grown$ymin, base$ymin - 0.4)
    expect_equal(grown$ymax, base$ymax + 0.4)
    clipped <- add_highlight(p, node = 6, extendto = -10)$plot$layers[[2]]$data
    expect_equal(clipped$xmax, clipped$xmin)
    balance <- add_balance_highlight(p, node = 5, extendto = -10)$plot$layers[[2]]$data
    expect_equal(balance$xmax, balance$xmin)
  }
})

test_that("sector expansion changes radii and absolute endpoints do not reverse", {
  tree <- ape::read.tree(text = "((A:1,B:2):3,(C:2,D:1):2);")
  for (layout in c("fan", "circular", "inward_circular", "radial")) {
    p <- get(paste0("add_", layout, "_tree"))(taijitree(tree))
    radius <- function(q) {
      dat <- tail(q$plot$layers, 1)[[1]]$data
      sqrt(dat$x^2 + dat$y^2)
    }
    base <- radius(add_highlight(p, node = 6))
    grown <- radius(add_highlight(p, node = 6, expand = 0.4))
    expect_equal(max(grown), max(base) + 0.4)
    expect_equal(min(grown), max(0, min(base) - 0.4))
    clipped <- radius(add_highlight(p, node = 6, extendto = -10))
    expect_equal(max(clipped), min(clipped))
  }
})
