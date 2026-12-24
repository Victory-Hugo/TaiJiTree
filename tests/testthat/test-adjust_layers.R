# adjust_tree_theme: switch theme preset + pass through details
test_that("adjust_tree_theme() 返回 taijitree 且可渲染", {
  p <- taijitree(ape::rtree(8)) |> add_tree() |> adjust_tree_theme("tree2")
  expect_s3_class(p, "taijitree")
  built <- ggplot2::ggplot_build(p$plot)
  expect_s3_class(built, "ggplot_built")
})

test_that("换主题后固定 panel 尺寸仍在", {
  p <- taijitree(ape::rtree(5), width = 60, height = 40) |>
    add_tree() |>
    adjust_tree_theme("void")
  th <- p$plot$theme
  # panel.widths/heights are restored and equal the sizes stored in the object.
  expect_equal(as.numeric(th$panel.widths), 60)
  expect_equal(as.numeric(th$panel.heights), 40)
})

test_that("adjust_size() 修改 panel 尺寸并返回 taijitree", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_size(width = 80, height = 40)

  expect_s3_class(p, "taijitree")
  expect_equal(p$width, 80)
  expect_equal(p$height, 40)
  expect_equal(p$unit, "mm")
  expect_equal(as.numeric(p$plot$theme$panel.widths), 80)
  expect_equal(as.numeric(p$plot$theme$panel.heights), 40)
})

test_that("adjust_size() 支持只改部分参数并保留其余设置", {
  p <- taijitree(ape::rtree(5), width = 60, height = 50, unit = "mm") |>
    add_tree() |>
    adjust_size(width = 4, unit = "cm")

  expect_equal(p$width, 4)
  expect_equal(p$height, 50)
  expect_equal(p$unit, "cm")
  expect_equal(as.numeric(p$plot$theme$panel.widths), 4)
  expect_equal(as.numeric(p$plot$theme$panel.heights), 50)
})

test_that("adjust_size(width = NA, height = NA) 取消绝对 panel 尺寸", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_size(width = NA, height = NA)

  expect_true(is.na(p$width))
  expect_true(is.na(p$height))
  expect_null(p$plot$theme$panel.widths)
  expect_null(p$plot$theme$panel.heights)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("adjust_tree_theme() 保留 adjust_size() 的尺寸设置", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_size(width = 70, height = 30, unit = "mm") |>
    adjust_tree_theme("void")

  expect_equal(as.numeric(p$plot$theme$panel.widths), 70)
  expect_equal(as.numeric(p$plot$theme$panel.heights), 30)

  p_free <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_size(width = NA, height = NA) |>
    adjust_tree_theme("void")
  expect_null(p_free$plot$theme$panel.widths)
  expect_null(p_free$plot$theme$panel.heights)
})

test_that("adjust_size() 拒绝非法输入", {
  expect_error(adjust_size(data.frame(a = 1)), "taijitree")
  expect_error(
    taijitree(ape::rtree(5)) |> add_tree() |> adjust_size(width = -1),
    "width"
  )
  expect_error(
    taijitree(ape::rtree(5)) |> add_tree() |> adjust_size(height = c(1, 2)),
    "height"
  )
  expect_error(
    taijitree(ape::rtree(5)) |> add_tree() |> adjust_size(unit = NA_character_),
    "unit"
  )
})

test_that("tree2 预设隐藏 y 轴、保留 x 轴", {
  p <- taijitree(ape::rtree(6)) |> add_tree() |> adjust_tree_theme("tree2")
  th <- p$plot$theme
  expect_s3_class(th$axis.text.y, "element_blank")
  expect_s3_class(th$axis.line.x, "element_line")
})

test_that("... 透传给 theme() 且覆盖预设", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_tree_theme("void", legend.position = "bottom")
  expect_equal(p$plot$theme$legend.position, "bottom")
})

test_that("adjust_legend_position() 和 adjust_legend_title() 控制图例", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree(color = branch.length) |>
    adjust_legend_title("Branch length", fontsize = 9,
                        face = "bold", color = "red") |>
    adjust_legend_position("right", hjust = 5, vjust = 3)

  expect_equal(p$plot$theme$legend.position, "right")
  expect_equal(as.numeric(p$plot$theme$legend.box.margin), c(0, 0, 3, 5))
  expect_equal(p$plot$labels$colour, "Branch length")
  expect_equal(p$plot$theme$legend.title$size, 9)
  expect_equal(p$plot$theme$legend.title$face, "bold")
  expect_equal(p$plot$theme$legend.title$colour, "red")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("adjust_legend_title(field =) 只改对应图例的标题", {
  set.seed(1)
  tr <- ape::rtree(12)
  d <- data.frame(label = tr$tip.label, a = runif(12), g = rep(c("x", "y"), 6))
  p <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(d, by = "label", quiet = TRUE) |>
    add_rectangular_tree(color = a) |>
    add_tip_points(color = g) |>
    adjust_legend_title("Rate", field = "a")
  nm <- vapply(p$plot$scales$scales, function(s) format(s$name), "")
  expect_setequal(nm[nzchar(nm)], c("Rate", "g"))
  expect_error(adjust_legend_title(p, "T", field = "none"), "No legend")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("adjust_legend_position() 支持 legend 整体负向平移", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree(color = branch.length) |>
    adjust_legend_position("bottom", hjust = -4, vjust = -2)

  expect_equal(p$plot$theme$legend.position, "bottom")
  expect_equal(as.numeric(p$plot$theme$legend.box.margin), c(2, 4, 0, 0))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("mapped legend 默认右侧 + taijitree 原生紧凑外观", {
  p <- taijitree(ape::rtree(6)) |> add_tree(color = branch.length)
  expect_equal(p$plot$theme$legend.position, "right")
  key <- grid::convertUnit(p$plot$theme$legend.key.size, "mm", valueOnly = TRUE)
  expect_equal(key, 4)
})

test_that("adjust_legend_position() 记录选择，后续图层不覆盖", {
  # With bottom set first and a mapped layer added afterwards, the position stays bottom instead of being overridden by automatic right.
  p <- taijitree(ape::rtree(6)) |>
    adjust_legend_position("bottom", hjust = 2, vjust = 1) |>
    add_tree(color = branch.length)
  expect_equal(p$legend_position, "bottom")
  expect_equal(p$plot$theme$legend.position, "bottom")
  expect_equal(as.numeric(p$plot$theme$legend.box.margin), c(0, 0, 1, 2))
})

test_that("对齐 tip label 时 legend 间距顶到标签预留宽度（不重叠）", {
  tree <- ape::rtree(6)
  tree$tip.label <- paste0("very_long_tip_", seq_along(tree$tip.label),
                           "_abcdefghijklmnop")
  p <- taijitree(tree) |>
    add_tree(color = branch.length) |>
    add_tip_labels(align = TRUE)
  plot <- taijitree_plot(p)
  spacing <- grid::convertUnit(plot$theme$legend.box.spacing, "mm",
                               valueOnly = TRUE)
  margin <- grid::convertUnit(plot$theme$plot.margin, "mm",
                              valueOnly = TRUE)[2]
  # The labels' room lies between the panel and the legend, not again outside the legend.
  expect_true(spacing > 10)
  expect_equal(margin, 0)
  m <- text_boxes(p)
  expect_equal(outside(m), 0)
  # The panel remains an absolute-size square and is not distorted by the legend.
  expect_equal(as.numeric(p$plot$theme$panel.widths), 50)
  expect_equal(as.numeric(p$plot$theme$panel.heights), 50)
})

test_that("adjust_legend_position() 校验输入", {
  expect_error(
    taijitree(ape::rtree(5)) |>
      add_tree(color = branch.length) |>
      adjust_legend_position("middle"),
    "position"
  )
  expect_error(
    taijitree(ape::rtree(5)) |>
      add_tree(color = branch.length) |>
      adjust_legend_position(hjust = c(1, 2)),
    "hjust"
  )
  expect_error(
    taijitree(ape::rtree(5)) |>
      add_tree(color = branch.length) |>
      adjust_legend_position(vjust = NA_real_),
    "vjust"
  )
  expect_error(adjust_legend_position(data.frame(a = 1)), "taijitree")
})

test_that("非法 preset 与非 taijitree 输入报错", {
  expect_error(
    taijitree(ape::rtree(5)) |> adjust_tree_theme("nope"),
    "should be one of"
  )
  expect_error(adjust_tree_theme(data.frame(a = 1)), "taijitree")
})

test_that("adjust_branch_line() 要求先添加树骨架", {
  expect_error(
    taijitree(ape::rtree(5)) |> adjust_branch_line("dash"),
    "add_tree"
  )
  expect_error(adjust_branch_line(data.frame(a = 1)), "taijitree")
})

test_that("adjust_branch_line() 修改已有树枝线型", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_branch_line(type = 2)

  expect_equal(p$plot$layers[[1]]$aes_params$linetype, 2)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")

  p_default <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    adjust_branch_line()
  expect_equal(p_default$plot$layers[[1]]$aes_params$linetype, "solid")
})

test_that("adjust_branch_line() 支持英文别名并只改树枝图层", {
  p <- taijitree(ape::rtree(8)) |>
    add_circular_tree() |>
    add_tip_labels(color = "red") |>
    add_tip_points(color = "blue") |>
    adjust_branch_line(type = "dot")

  for (idx in p$branch_layers) {
    expect_equal(p$plot$layers[[idx]]$aes_params$linetype, "dotted")
  }
  expect_null(p$plot$layers[[length(p$branch_layers) + 1]]$aes_params$linetype)
  expect_null(p$plot$layers[[length(p$branch_layers) + 2]]$aes_params$linetype)
})

test_that("adjust_branch_line() 覆盖曲线枝并拒绝非法 type", {
  p <- taijitree(ape::rtree(8)) |>
    add_ellipse_tree() |>
    adjust_branch_line(type = "dash")

  for (idx in p$branch_layers) {
    expect_equal(p$plot$layers[[idx]]$aes_params$linetype, "dashed")
  }
  expect_error(
    taijitree(ape::rtree(5)) |> add_tree() |> adjust_branch_line("bad"),
    "type"
  )
})
