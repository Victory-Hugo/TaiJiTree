test_that("两点弧转为线段，多点弧保持路径", {
  arcs <- data.frame(
    x = c(0, 1, 5, 6, 7, 2, 3), y = c(0, 1, 5, 6, 7, 2, 3),
    group = c(10L, 10L, 11L, 11L, 11L, 12L, 12L), extra = letters[1:7]
  )
  parts <- split_two_point_arcs(arcs)
  expect_identical(parts$segments$group, c(10L, 12L))
  expect_equal(parts$segments$xend, c(1, 3))
  expect_equal(parts$segments$yend, c(1, 3))
  expect_identical(parts$segments$extra, c("a", "f"))
  expect_identical(parts$paths$group, c(11L, 11L, 11L))
  expect_null(split_two_point_arcs(arcs[3:5, ])$segments)
})

test_that("圆形布局的弧在图层中完整保留", {
  set.seed(2)
  tree <- ape::rtree(60)
  obj <- taijitree(tree, verbose = FALSE) |> add_circular_tree(show_all_tip = TRUE)
  layers <- obj$plot$layers[obj$branch_layers]
  geoms <- vapply(layers, function(l) class(l$geom)[1], character(1))
  expect_true(all(geoms %in% c("GeomSegment", "GeomPath")))
  segment_rows <- sum(vapply(layers[geoms == "GeomSegment"], function(l) nrow(l$data), integer(1)))
  path_rows <- sum(vapply(layers[geoms == "GeomPath"], function(l) nrow(l$data), integer(1)))
  arcs <- obj$arcs
  size <- as.integer(table(factor(arcs$group, levels = unique(arcs$group))))
  expect_identical(segment_rows, nrow(obj$segments) + sum(size == 2L))
  expect_identical(path_rows, sum(size[size != 2L]))
})

test_that("圆形布局着色时两点弧沿用节点着色", {
  set.seed(4)
  tree <- ape::rtree(40)
  meta <- data.frame(label = tree$tip.label, grp = rep(c("a", "b"), 20))
  obj <- taijitree(tree, verbose = FALSE) |>
    add_extra_data(meta, by = "label") |>
    add_circular_tree(color = "grp", show_all_tip = TRUE)
  layers <- obj$plot$layers[obj$branch_layers]
  seg <- layers[vapply(layers, function(l) inherits(l$geom, "GeomSegment"), logical(1))]
  expect_true(all(vapply(seg, function(l) "grp" %in% names(l$data), logical(1))))
  expect_no_error(ggplot2::ggplot_build(obj$plot))
})
