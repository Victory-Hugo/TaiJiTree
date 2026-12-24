# All layouts: add_*_tree() family + shared engine + guards
test_that("所有 tree-drawer 都返回可渲染的 taijitree 并记录 layout", {
  tree <- ape::rtree(8)
  drawers <- list(
    rectangular = add_rectangular_tree,
    dendrogram = add_dendrogram_tree,
    slanted = add_slanted_tree,
    ellipse = add_ellipse_tree,
    roundrect = add_roundrect_tree,
    fan = add_fan_tree,
    circular = add_circular_tree,
    inward_circular = add_inward_circular_tree,
    radial = add_radial_tree,
    equal_angle = add_equal_angle_tree,
    ape = add_ape_tree,
    daylight = add_daylight_tree
  )
  for (nm in names(drawers)) {
    p <- drawers[[nm]](taijitree(tree))
    expect_s3_class(p, "taijitree")
    expect_equal(p$layout, nm)
    expect_true(p$has_tree)
    # Tip labels also render in this layout (covers the theta-type label branch).
    built <- ggplot2::ggplot_build(add_tip_labels(p)$plot)
    expect_s3_class(built, "ggplot_built")
  }
})

test_that("equal_angle 与 ape 无根布局坐标一致（同一等角算法）", {
  tree <- ape::rtree(10)
  a <- add_equal_angle_tree(taijitree(tree))
  b <- add_ape_tree(taijitree(tree))
  expect_equal(a$layout_data$x, b$layout_data$x)
  expect_equal(a$layout_data$y, b$layout_data$y)
})

test_that("daylight 布局从 equal_angle 初始化并保持枝长", {
  tree <- ape::rtree(10)
  ea <- add_equal_angle_tree(taijitree(tree))
  dl0 <- add_daylight_tree(taijitree(tree), max_iter = 0)
  expect_equal(dl0$layout_data$x, ea$layout_data$x)
  expect_equal(dl0$layout_data$y, ea$layout_data$y)

  dl <- add_daylight_tree(taijitree(tree))
  expect_true(all(is.finite(dl$layout_data$x)))
  expect_true(all(is.finite(dl$layout_data$y)))
  expect_equal(nrow(dl$segments), nrow(tree$edge))

  branches <- dl$layout_data[dl$segments$node, ]
  len <- sqrt((dl$segments$xend - dl$segments$x)^2 +
                (dl$segments$yend - dl$segments$y)^2)
  expect_equal(len, branches$branch.length, tolerance = 1e-8)
})

test_that("daylight 迭代会在非平衡树上调整 equal_angle 坐标", {
  tree <- ape::read.tree(
    text = "((A:1,B:1):4,(C:1,(D:1,(E:1,F:1):1):1):1);"
  )
  ea <- add_equal_angle_tree(taijitree(tree))
  dl <- add_daylight_tree(taijitree(tree), max_iter = 5)
  delta <- sum(abs(dl$layout_data$x - ea$layout_data$x)) +
    sum(abs(dl$layout_data$y - ea$layout_data$y))
  expect_gt(delta, 1e-8)
})

test_that("ellipse 产生曲线枝表，roundrect 产生圆角路径", {
  tree <- ape::rtree(8)
  el <- add_ellipse_tree(taijitree(tree))
  rr <- add_roundrect_tree(taijitree(tree))
  expect_gt(nrow(el$curves), 0)  # ellipse uses geom_curve
  expect_equal(nrow(el$segments), 0)
  expect_gt(nrow(rr$arcs), 0)  # roundrect uses geom_path with rounded corners
})

test_that("add_tree() 是 rectangular 的别名", {
  tree <- ape::rtree(6)
  a <- taijitree(tree) |> add_tree()
  b <- taijitree(tree) |> add_rectangular_tree()
  expect_equal(a$layout, "rectangular")
  expect_equal(a$segments, b$segments)
})

test_that("tree-drawer 默认 ladderize 且可关闭或调整方向", {
  tree <- ape::read.tree(
    text = "(((a:1,b:1):1,c:1):1,(d:1,e:1):1);"
  )
  tip_order <- function(p) {
    tips <- p$layout_data[p$layout_data$isTip, ]
    tips$label[order(tips$y)]
  }

  keep_input <- taijitree(tree) |> add_tree(ladderize = FALSE)
  ladder_left <- taijitree(tree) |> add_tree()
  ladder_right <- taijitree(tree) |> add_tree(right = TRUE)

  expect_equal(tip_order(keep_input), c("a", "b", "c", "d", "e"))
  expect_equal(tip_order(ladder_left), c("d", "e", "c", "a", "b"))
  expect_equal(tip_order(ladder_right), c("a", "b", "c", "d", "e"))
  expect_equal(ladder_left$layout_params$ladderize, TRUE)
  expect_equal(ladder_left$layout_params$right, FALSE)
})

test_that("非矩形 tree-drawer 同样接受 ladderize 参数", {
  tree <- ape::read.tree(
    text = "(((a:1,b:1):1,c:1):1,(d:1,e:1):1);"
  )
  drawers <- list(
    dendrogram = add_dendrogram_tree,
    circular = add_circular_tree,
    fan = add_fan_tree,
    equal_angle = add_equal_angle_tree,
    daylight = add_daylight_tree
  )
  for (drawer in drawers) {
    p <- drawer(taijitree(tree), ladderize = FALSE)
    tips <- p$layout_data[p$layout_data$isTip, ]
    expect_setequal(tips$label, tree$tip.label)
    expect_equal(p$layout_params$ladderize, FALSE)
  }
})

test_that("ladderize 与 right 参数必须是单个逻辑值", {
  tree <- ape::rtree(5)
  expect_error(
    taijitree(tree) |> add_tree(ladderize = NA),
    "`ladderize` must be a single TRUE or FALSE"
  )
  expect_error(
    taijitree(tree) |> add_tree(right = c(TRUE, FALSE)),
    "`right` must be a single TRUE or FALSE"
  )
})

test_that("tree skeleton color 支持 treedata 注释列映射", {
  skip_if_not_installed("treeio")
  mlcfile <- system.file("extdata/PAML_Codeml", "mlc", package = "treeio")
  mlc_tree <- treeio::read.codeml_mlc(mlcfile)
  p <- taijitree(mlc_tree) |> add_tree(color = dN_vs_dS)
  built <- ggplot2::ggplot_build(p$plot)

  expect_true("dN_vs_dS" %in% names(p$segments))
  expect_false(is.null(p$plot$layers[[1]]$mapping$colour))
  expect_true("colour" %in% names(built$data[[1]]))
  expect_equal(p$plot$theme$legend.position, "right")
  expect_s3_class(built, "ggplot_built")
})

test_that("tree skeleton color 保留旧字符串变量映射并支持结构列", {
  tree <- ape::rtree(5)
  p_old <- taijitree(tree) |> add_tree(color = "branch.length")
  p_new <- taijitree(tree) |> add_tree(color = branch.length)

  expect_false(is.null(p_old$plot$layers[[1]]$mapping$colour))
  expect_false(is.null(p_new$plot$layers[[1]]$mapping$colour))
  expect_true("branch.length" %in% names(p_new$segments))
  expect_s3_class(ggplot2::ggplot_build(p_new$plot), "ggplot_built")
})

test_that("tree skeleton color 保持静态颜色优先", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree(color = "red")

  expect_equal(p$plot$layers[[1]]$aes_params$colour, "red")
  expect_null(p$plot$layers[[1]]$mapping$colour)
  expect_error(taijitree(tree) |> add_tree(color = "not_a_color_or_column"),
               "available annotation columns")
})

test_that("tree skeleton color 映射覆盖非矩形布局", {
  skip_if_not_installed("treeio")
  mlcfile <- system.file("extdata/PAML_Codeml", "mlc", package = "treeio")
  mlc_tree <- treeio::read.codeml_mlc(mlcfile)
  p <- taijitree(mlc_tree) |> add_circular_tree(color = "dN_vs_dS")
  built <- ggplot2::ggplot_build(p$plot)

  expect_true("dN_vs_dS" %in% names(p$segments))
  expect_true("dN_vs_dS" %in% names(p$arcs))
  expect_false(is.null(p$plot$layers[[1]]$mapping$colour))
  expect_false(is.null(p$plot$layers[[2]]$mapping$colour))
  expect_true("colour" %in% names(built$data[[1]]))
  expect_true("colour" %in% names(built$data[[2]]))
  expect_s3_class(built, "ggplot_built")
})

test_that("tree skeleton color 映射离散列使用离散友好色板", {
  node_data <- data.frame(
    node = 1:5,
    group = c("A", "B", "C", "D", "E"),
    stringsAsFactors = FALSE
  )
  lay <- tree_to_layout(ape::rtree(3))
  lay$segments <- merge_node_data(lay$segments, node_data)
  spec <- resolve_branch_color("group", lay)
  p <- add_branch_color_scale(ggplot2::ggplot(), spec)

  scale <- p$scales$scales[[1]]
  expect_false(spec$continuous)
  expect_equal(scale$palette(5),
               c("#0072B2", "#56B4E9", "#009E73", "#F5C710", "#D55E00"))
})

test_that("circular/fan 生成弧路径层，linear 布局不生成", {
  tree <- ape::rtree(8)
  circ <- taijitree(tree) |> add_circular_tree()
  rect <- taijitree(tree) |> add_tree()
  expect_gt(nrow(circ$arcs), 0)
  expect_equal(nrow(rect$arcs), 0)
  geoms <- vapply(circ$plot$layers, function(l) class(l$geom)[1], character(1))
  expect_true("GeomPath" %in% geoms)
  expect_true("GeomSegment" %in% geoms)
})

test_that("重复调用 tree-drawer 报错守卫", {
  p <- taijitree(ape::rtree(5)) |> add_tree()
  expect_error(add_circular_tree(p), "already been drawn")
  expect_error(add_tree(p), "already been drawn")
})

test_that("circular 布局下 tip 坐标落在半径圆上", {
  tree <- ape::rtree(10)
  p <- taijitree(tree) |> add_circular_tree()
  tips <- p$layout_data[p$layout_data$isTip, ]
  expect_equal(sqrt(tips$x^2 + tips$y^2), tips$r, tolerance = 1e-8)
})

test_that("fan 的 open_angle 收窄角度跨度", {
  tree <- ape::rtree(12)
  wide <- taijitree(tree) |> add_fan_tree(open_angle = 10)
  narrow <- taijitree(tree) |> add_fan_tree(open_angle = 90)
  span_wide <- diff(range(wide$layout_data$theta[wide$layout_data$isTip]))
  span_narrow <- diff(range(narrow$layout_data$theta[narrow$layout_data$isTip]))
  expect_gt(span_wide, span_narrow)
})

test_that("circular 布局下 add_tip_labels 可渲染", {
  p <- taijitree(ape::rtree(8)) |> add_circular_tree() |> add_tip_labels()
  built <- ggplot2::ggplot_build(p$plot)
  expect_s3_class(built, "ggplot_built")
})

test_that("circular align tip 标签自动外边距不破坏等比坐标", {
  tree <- ape::rtree(8)
  tree$tip.label <- paste0(
    "very_long_tip_label_",
    seq_along(tree$tip.label),
    "_abcdefghijklmnopqrstuvwxyz"
  )
  p <- taijitree(tree) |>
    add_circular_tree() |>
    add_tip_labels(align = TRUE)
  plot <- taijitree_plot(p)
  built <- ggplot2::ggplot_build(plot)
  margin <- grid::convertUnit(plot$theme$plot.margin, "mm",
                              valueOnly = TRUE)

  expect_true(all(margin > 10))
  expect_equal(outside(text_boxes(p)), 0)
  expect_equal(built$layout$coord$ratio, 1)
  expect_equal(built$layout$coord$clip, "off")
})

test_that("adjust_tree_theme 在 circular 下回退 void 并提示", {
  p <- taijitree(ape::rtree(6)) |> add_circular_tree()
  expect_message(adjust_tree_theme(p, "tree2"), "void")
})

test_that("等距布局数据范围为等跨度方形，非等距布局保持自然范围", {
  tree <- ape::rtree(8)
  # Equal-aspect layouts (circular family + unrooted): x and y are forced to a square range of equal span (square panel + square data).
  # Assert directly that the built x/y ranges have equal span (the actual guarantee against distortion).
  iso <- list(add_circular_tree, add_fan_tree, add_radial_tree,
              add_inward_circular_tree, add_equal_angle_tree, add_ape_tree,
              add_daylight_tree)
  for (drawer in iso) {
    p <- drawer(taijitree(tree))
    pp <- ggplot2::ggplot_build(p$plot)$layout$panel_params[[1]]
    expect_equal(diff(pp$x.range), diff(pp$y.range), tolerance = 1e-6)
    # Still carries coord_fixed(ratio = 1) as a safeguard (only fixed-ratio coordinates have $ratio).
    expect_equal(ggplot2::ggplot_build(p$plot)$layout$coord$ratio, 1)
  }
  # Other layouts: x (branch length) and y (tip index) differ in scale, so no equal span and no fixed ratio.
  noniso <- list(add_rectangular_tree, add_dendrogram_tree, add_slanted_tree,
                 add_ellipse_tree, add_roundrect_tree)
  for (drawer in noniso) {
    p <- drawer(taijitree(tree))
    coord <- ggplot2::ggplot_build(p$plot)$layout$coord
    expect_null(coord$ratio)
  }
})

test_that("dendrogram tip 标签默认放在 tip 下方竖排且可覆盖", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |> add_dendrogram_tree() |> add_tip_labels()
  built <- ggplot2::ggplot_build(p$plot)
  text_layer <- built$data[[length(built$data)]]
  tips <- p$layout_data[p$layout_data$isTip, ]
  tips <- tips[match(text_layer$label, tips$label), ]
  y_gap <- diff(range(p$layout_data$y)) * 0.10

  expect_true(all(text_layer$y < tips$y))
  expect_equal(tips$y - text_layer$y, rep(y_gap, nrow(tips)))
  expect_true(all(text_layer$angle == -90))
  expect_true(all(text_layer$hjust == 1))

  p2 <- taijitree(tree) |>
    add_dendrogram_tree() |>
    add_tip_labels(hjust = 0.5, angle = 0)
  text_layer2 <- ggplot2::ggplot_build(p2$plot)$data[[2]]
  expect_true(all(text_layer2$angle == 0))
  expect_true(all(text_layer2$hjust == 0.5))
})

test_that("dendrogram tip 标签 align=TRUE 时统一到底部", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |>
    add_dendrogram_tree() |>
    add_tip_labels(align = TRUE) |>
    add_tip_point_lines()
  built <- ggplot2::ggplot_build(p$plot)
  text_layer <- built$data[[2]]
  line_layer <- built$data[[3]]
  tips <- p$layout_data[p$layout_data$isTip, ]
  y_gap <- diff(range(p$layout_data$y)) * 0.10

  expect_equal(unique(text_layer$y), min(tips$y) - y_gap)
  expect_equal(unique(line_layer$yend), min(tips$y) - y_gap)
  expect_true(all(text_layer$angle == -90))
  expect_s3_class(built, "ggplot_built")
})

test_that("dendrogram 旧 nudge_y 参数隐藏后仍兼容", {
  tree <- ape::rtree(6)
  expect_warning(
    p <- taijitree(tree) |>
      add_dendrogram_tree() |>
      add_tip_labels(align = TRUE, nudge_y = 0.4),
    "deprecated"
  )
  expect_warning(
    p <- p |>
      add_tip_point_lines(nudge_y = 0.4),
    "deprecated"
  )
  built <- ggplot2::ggplot_build(p$plot)
  text_layer <- built$data[[2]]
  line_layer <- built$data[[3]]
  tips <- p$layout_data[p$layout_data$isTip, ]

  expect_equal(unique(text_layer$y), min(tips$y) - 0.4)
  expect_equal(unique(line_layer$yend), min(tips$y) - 0.4)
})

test_that("无根 tip 标签默认间距更宽而 fan 保持原间距", {
  tree <- ape::rtree(8)

  ape_plot <- taijitree(tree) |> add_ape_tree() |> add_tip_labels()
  ape_text <- ggplot2::ggplot_build(ape_plot$plot)$data[[2]]
  ape_tips <- ape_plot$layout_data[ape_plot$layout_data$isTip, ]
  ape_tips <- ape_tips[match(ape_text$label, ape_tips$label), ]
  ape_gap <- sqrt((ape_text$x - ape_tips$x)^2 + (ape_text$y - ape_tips$y)^2)
  expect_equal(ape_gap, rep(max(ape_tips$r) * 0.10, nrow(ape_tips)))

  fan_plot <- taijitree(tree) |> add_fan_tree() |> add_tip_labels()
  fan_text <- ggplot2::ggplot_build(fan_plot$plot)$data[[3]]
  fan_tips <- fan_plot$layout_data[fan_plot$layout_data$isTip, ]
  fan_tips <- fan_tips[match(fan_text$label, fan_tips$label), ]
  fan_gap <- sqrt((fan_text$x - fan_tips$x)^2 + (fan_text$y - fan_tips$y)^2)
  expect_equal(fan_gap, rep(max(fan_tips$r) * 0.05, nrow(fan_tips)))
})

test_that("所有布局支持 tip label 对齐线", {
  tree <- ape::rtree(8)
  drawers <- list(
    rectangular = add_rectangular_tree,
    dendrogram = add_dendrogram_tree,
    slanted = add_slanted_tree,
    ellipse = add_ellipse_tree,
    roundrect = add_roundrect_tree,
    fan = add_fan_tree,
    circular = add_circular_tree,
    inward_circular = add_inward_circular_tree,
    radial = add_radial_tree,
    equal_angle = add_equal_angle_tree,
    ape = add_ape_tree,
    daylight = add_daylight_tree
  )

  for (drawer in drawers) {
    p <- drawer(taijitree(tree)) |>
      add_tip_labels(align = TRUE) |>
      add_tip_point_lines(type = 3, color = "red")
    built <- ggplot2::ggplot_build(p$plot)
    geoms <- vapply(p$plot$layers, function(l) class(l$geom)[1], character(1))

    expect_true("GeomText" %in% geoms)
    expect_true("GeomSegment" %in% geoms)
    expect_s3_class(built, "ggplot_built")
  }
})

large_collapse_tree <- function() {
  star <- function(prefix, n) {
    paste0("(", paste0(prefix, seq_len(n), collapse = ","), ")")
  }
  ape::read.tree(text = paste0(
    "((",
    star("a", 250), ",",
    star("b", 260), "),",
    star("c", 100), ");"
  ))
}

test_that("大树默认自动折叠 200-500 leaves 的 clade", {
  tree <- large_collapse_tree()

  p_small <- taijitree(tree) |> add_tree()
  expect_equal(nrow(p_small$collapse_data), 0)
  expect_equal(sum(p_small$layout_data$isTip), length(tree$tip.label))

  expect_message(
    p <- taijitree(tree) |> add_tree(auto_collapse_min_tips = 1),
    "nodes with 200-500 leaves"
  )

  expect_lt(sum(p$layout_data$.original_isTip), length(tree$tip.label))
  expect_gt(nrow(p$collapse_data), 0)
  expect_true(all(p$layout_data$.collapsed_n_tips[p$layout_data$.is_collapsed] >= 200))
  expect_true(all(p$layout_data$.collapsed_n_tips[p$layout_data$.is_collapsed] <= 500))
  expect_s3_class(ggplot2::ggplot_build(add_tip_points(p)$plot),
                  "ggplot_built")
})

test_that("自动折叠后的 tip 图层默认隐藏折叠簇聚合标签", {
  tree <- large_collapse_tree()
  p <- taijitree(tree) |> add_tree(auto_collapse_min_tips = 1)

  visible_tips <- p$layout_data[p$layout_data$isTip &
                                  p$layout_data$.original_isTip, ]
  p2 <- p |>
    add_tip_labels(align = TRUE) |>
    add_tip_points() |>
    add_tip_point_lines()

  label_data <- p2$plot$layers[[length(p$plot$layers) + 1L]]$data
  point_data <- p2$plot$layers[[length(p$plot$layers) + 2L]]$data
  line_data <- p2$plot$layers[[length(p$plot$layers) + 3L]]$data

  expect_equal(nrow(label_data), nrow(visible_tips))
  expect_equal(nrow(point_data), nrow(visible_tips))
  expect_equal(nrow(line_data), nrow(visible_tips))
  expect_false(any(grepl("\\([0-9]+ tips\\)", label_data$label)))
})

test_that("show_all_tip = TRUE 绘制所有 tip 且不生成折叠图元", {
  tree <- large_collapse_tree()
  p <- taijitree(tree) |>
    add_tree(show_all_tip = TRUE, auto_collapse_min_tips = 1)

  expect_equal(sum(p$layout_data$isTip), length(tree$tip.label))
  expect_equal(nrow(p$collapse_data), 0)
  expect_equal(nrow(p$segments), nrow(tree$edge) + tree$Nnode)
})

test_that("自动折叠阈值可调且外层候选优先", {
  tree <- large_collapse_tree()
  p <- taijitree(tree) |>
    add_tree(auto_collapse_min_tips = 1, collapse_min = 500,
             collapse_max = 520)

  collapsed <- p$layout_data[p$layout_data$.is_collapsed, ]
  expect_equal(nrow(collapsed), 1)
  expect_equal(collapsed$.collapsed_n_tips, 510)

  p2 <- taijitree(tree) |>
    add_tree(auto_collapse_min_tips = 1, collapse_min = 90,
             collapse_max = 520)
  counts <- p2$layout_data$.collapsed_n_tips[p2$layout_data$.is_collapsed]
  expect_true(510 %in% counts)
  expect_false(any(counts %in% c(250, 260)))
})

test_that("自动折叠 glyph 使用 collapse_* 颜色参数", {
  tree <- large_collapse_tree()
  expect_warning(
    suppressMessages(
      p <- taijitree(tree) |>
        add_tree(
          auto_collapse_min_tips = 1,
          collapse_fill_color = "#DDEFEA",
          collapse_border_color = "#54b9b0"
        )
    ),
    NA
  )

  expect_equal(unique(collapse_fill_layer(p)$data$.fill), "#DDEFEA")
  expect_equal(collapse_border_layers(p)[[1]]$aes_params$colour, "#54b9b0")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("自动折叠覆盖所有 tree layout 并生成自适应 glyph", {
  tree <- large_collapse_tree()
  drawers <- list(
    rectangular = add_rectangular_tree,
    dendrogram = add_dendrogram_tree,
    slanted = add_slanted_tree,
    ellipse = add_ellipse_tree,
    roundrect = add_roundrect_tree,
    fan = add_fan_tree,
    circular = add_circular_tree,
    inward_circular = add_inward_circular_tree,
    radial = add_radial_tree,
    equal_angle = add_equal_angle_tree,
    ape = add_ape_tree,
    daylight = function(x, ...) add_daylight_tree(x, max_iter = 0, ...)
  )

  for (nm in names(drawers)) {
    expect_message(
      p <- drawers[[nm]](taijitree(tree), auto_collapse_min_tips = 1),
      "automatically collapsed"
    )
    expect_equal(p$layout, nm)
    expect_gt(nrow(p$collapse_data), 0)
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
})

test_that("自动折叠参数校验", {
  tree <- ape::rtree(20)
  expect_error(taijitree(tree) |> add_tree(show_all_tip = NA), "show_all_tip")
  expect_error(
    taijitree(tree) |> add_tree(auto_collapse_min_tips = 0),
    "auto_collapse_min_tips"
  )
  expect_error(taijitree(tree) |> add_tree(collapse_min = 0), "collapse_min")
  expect_error(
    taijitree(tree) |> add_tree(collapse_min = 10, collapse_max = 5),
    "collapse_max"
  )
  expect_error(taijitree(tree) |> add_tree(collapse_alpha = 2),
               "collapse_alpha")
  expect_error(taijitree(tree) |> add_tree(fill_color = "grey85"),
               "collapse_fill_color")
  expect_error(taijitree(tree) |> add_tree(border_color = "grey50"),
               "collapse_border_color")
  expect_error(taijitree(tree) |> add_tree(collapse_color = "#54b9b0"),
               "collapse_border_color")
  expect_error(taijitree(tree) |> add_tree(collapse_colour = "#54b9b0"),
               "collapse_border_color")
})
