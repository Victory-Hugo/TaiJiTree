# Constructor and layers: taijitree object + chained add_* layers
test_that("taijitree() 返回结构正确的 S3 对象且不画任何图层", {
  tree <- ape::rtree(5)
  p <- taijitree(tree)

  expect_s3_class(p, "taijitree")
  expect_named(
    p,
    c("plot", "tree", "layout_data", "segments", "arcs", "curves", "layout",
      "layout_params", "node_data", "node_ids", "node_id_max", "has_tree", "branch_layers",
      "color_scale_count", "current_color_scale", "collapse_data",
      "collapse_state", "tip_label_params", "tip_pos", "branch_length_desc", "branch_length_spec",
      "verbose", "width", "height", "unit", "input", "source_tree"),
    ignore.order = TRUE
  )
  expect_s3_class(p$plot, "ggplot")
  expect_equal(p$layout, "rectangular")
  expect_false(p$has_tree)
  expect_length(p$plot$layers, 0)
  expect_equal(p$branch_layers, integer(0))
  expect_named(p$node_data, "node")
  expect_setequal(colnames(p$tip_pos), c("label", "y"))
  expect_equal(nrow(p$tip_pos), 5)
})

test_that("add_tree() 增加一个 segment 图层", {
  p <- taijitree(ape::rtree(5)) |> add_tree()
  expect_s3_class(p, "taijitree")
  expect_length(p$plot$layers, 1)
  expect_s3_class(p$plot$layers[[1]]$geom, "GeomSegment")
  expect_equal(p$branch_layers, 1L)
})

test_that("add_tip_labels() 与 add_tip_points() 逐层叠加", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    add_tip_labels() |>
    add_tip_points()

  expect_length(p$plot$layers, 3)
  geoms <- vapply(p$plot$layers, function(l) class(l$geom)[1], character(1))
  expect_true("GeomText" %in% geoms)
  expect_true("GeomPoint" %in% geoms)
})

test_that("add_tip_labels() 支持静态颜色、字体族和文字对齐", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    add_tip_labels(font_family = "serif", color = "red",
                   hjust = 0.5, vjust = 1)

  text_layer <- p$plot$layers[[2]]
  expect_equal(text_layer$aes_params$family, "serif")
  expect_equal(text_layer$aes_params$colour, "red")
  expect_equal(text_layer$aes_params$hjust, rep(0.5, 5))
  expect_equal(text_layer$aes_params$vjust, 1)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_tip_labels(align = TRUE) 在线性布局中统一对齐标签", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_labels(align = TRUE, color = "red")
  built <- ggplot2::ggplot_build(p$plot)
  text_data <- built$data[[2]]
  tips <- p$layout_data[p$layout_data$isTip, ]
  x_gap <- diff(range(p$layout_data$x)) * 0.05

  expect_equal(text_data$x, rep(max(tips$x) + x_gap, nrow(tips)))
  expect_equal(text_data$y, tips$y[match(text_data$label, tips$label)])
  expect_equal(p$tip_label_params$color, "red")
  expect_true(p$tip_label_params$align)
})

test_that("add_tip_labels() 自动为 align 标签预留外边距", {
  tree <- ape::rtree(6)
  tree$tip.label <- paste0(
    "very_long_tip_label_",
    seq_along(tree$tip.label),
    "_abcdefghijklmnopqrstuvwxyz"
  )

  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_labels(align = TRUE)
  plot <- taijitree_plot(p)
  margin <- grid::convertUnit(plot$theme$plot.margin, "mm",
                              valueOnly = TRUE)
  built <- ggplot2::ggplot_build(plot)

  # Room on the right, where the labels are; none added above, below or on the left.
  expect_true(margin[2] > 10)
  expect_equal(margin[c(1, 3, 4)], c(0, 0, 0))
  expect_equal(built$layout$coord$clip, "off")
  expect_equal(as.numeric(p$plot$theme$panel.widths), 50)
  expect_equal(as.numeric(p$plot$theme$panel.heights), 50)
})

test_that("add_tip_labels() 的 label_margin 数值严格覆盖四周外边距", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |>
    add_tree() |>
    adjust_tree_theme(plot.margin = ggplot2::margin(20, 20, 20, 20, "mm")) |>
    add_tip_labels(align = FALSE, label_margin = 8)
  margin <- grid::convertUnit(p$plot$theme$plot.margin, "mm",
                              valueOnly = TRUE)

  expect_equal(margin, rep(8, 4))
  expect_equal(ggplot2::ggplot_build(p$plot)$layout$coord$clip, "off")
})

test_that("add_tip_labels() 默认只在 align=TRUE 时自动外边距", {
  tree <- ape::rtree(5)
  tree$tip.label <- paste0(
    "very_long_tip_label_",
    seq_along(tree$tip.label),
    "_abcdefghijklmnopqrstuvwxyz"
  )
  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_labels(align = FALSE)
  margin <- grid::convertUnit(p$plot$theme$plot.margin, "mm",
                              valueOnly = TRUE)

  expect_equal(margin, rep(0, 4), tolerance = 1e-8)
  expect_equal(ggplot2::ggplot_build(p$plot)$layout$coord$clip, "on")
})

test_that("add_tip_point_lines() 支持线型、宽度和继承标签颜色", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_labels(align = TRUE, color = "#3366AA") |>
    add_tip_point_lines(type = "dash", linewidth = 0.7)
  built <- ggplot2::ggplot_build(p$plot)
  line_layer <- p$plot$layers[[3]]
  line_data <- built$data[[3]]
  tips <- p$layout_data[p$layout_data$isTip, ]
  x_gap <- diff(range(p$layout_data$x)) * 0.05

  expect_s3_class(line_layer$geom, "GeomSegment")
  expect_equal(line_layer$aes_params$linetype, "dashed")
  expect_equal(line_layer$aes_params$linewidth, 0.7)
  expect_equal(line_layer$aes_params$colour, "#3366AA")
  expect_equal(line_data$x, tips$x[match(line_layer$data$label, tips$label)])
  expect_equal(line_data$xend, rep(max(tips$x) + x_gap, nrow(tips)))
  expect_s3_class(built, "ggplot_built")
})

test_that("旧 tip label nudge 参数隐藏后仍兼容并提示", {
  tree <- ape::rtree(6)
  expect_warning(
    p <- taijitree(tree) |>
      add_tree() |>
      add_tip_labels(align = TRUE, nudge_x = 0.2),
    "deprecated"
  )
  text_data <- ggplot2::ggplot_build(p$plot)$data[[2]]
  tips <- p$layout_data[p$layout_data$isTip, ]

  expect_equal(text_data$x, rep(max(tips$x) + 0.2, nrow(tips)))
  expect_equal(p$tip_label_params$nudge_x, 0.2)
})

test_that("旧 tip point line 位置参数隐藏后仍兼容并提示", {
  tree <- ape::rtree(6)
  expect_warning(
    p <- taijitree(tree) |>
      add_tree() |>
      add_tip_point_lines(align = FALSE, nudge_x = 0.3),
    "deprecated"
  )
  line_data <- ggplot2::ggplot_build(p$plot)$data[[2]]
  tips <- p$layout_data[p$layout_data$isTip, ]

  expect_equal(line_data$xend, tips$x[match(p$plot$layers[[2]]$data$label,
                                            tips$label)] + 0.3)
})

test_that("add_tip_point_lines() 可关闭线层并校验参数", {
  p <- taijitree(ape::rtree(5)) |> add_tree()

  expect_length(add_tip_point_lines(p, linewidth = 0)$plot$layers, 1)
  expect_length(add_tip_point_lines(p, linewidth = "none")$plot$layers, 1)
  expect_error(add_tip_point_lines(p, linewidth = -1), "linewidth")
  expect_error(add_tip_point_lines(p, type = "bad"), "type")
  expect_error(add_tip_point_lines(p, color = "not-a-color"), "color")
  expect_error(add_tip_labels(p, align = NA), "align")
  expect_error(add_tip_labels(p, label_margin = "bad"), "label_margin")
  expect_error(add_tip_labels(p, label_margin = -1), "label_margin")
})

test_that("add_tip_points() 支持静态颜色和 shape 别名", {
  p <- taijitree(ape::rtree(5)) |>
    add_tree() |>
    add_tip_points(color = "#3366AA", shape = "triangle")

  point_layer <- p$plot$layers[[2]]
  expect_equal(point_layer$aes_params$colour, "#3366AA")
  expect_equal(point_layer$aes_params$shape, 17)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("tip 图层 color 支持裸变量映射和继承", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |>
    add_tree() |>
    add_tip_labels(color = branch.length, align = TRUE) |>
    add_tip_point_lines() |>
    add_tip_points(color = branch.length)
  built <- ggplot2::ggplot_build(p$plot)

  expect_false(is.null(p$plot$layers[[2]]$mapping$colour))
  expect_false(is.null(p$plot$layers[[3]]$mapping$colour))
  expect_false(is.null(p$plot$layers[[4]]$mapping$colour))
  expect_equal(p$tip_label_params$color, "branch.length")
  expect_equal(p$plot$theme$legend.position, "right")
  expect_equal(p$color_scale_count, 1)
  expect_s3_class(built, "ggplot_built")
})

test_that("add_node_points() / add_node_labels() 只画内部节点", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree() |> add_node_points() |> add_node_labels()

  expect_length(p$plot$layers, 3)
  pt <- p$plot$layers[[2]]
  txt <- p$plot$layers[[3]]
  expect_s3_class(pt$geom, "GeomPoint")
  expect_s3_class(txt$geom, "GeomText")
  expect_equal(nrow(pt$data), 4)
  expect_equal(nrow(txt$data), 4)
})

test_that("add_node_points() / add_node_labels() 支持静态外观参数", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |>
    add_tree() |>
    add_node_points(color = "#CC6677", shape = "square") |>
    add_node_labels(font_family = "serif", color = "green")

  point_layer <- p$plot$layers[[2]]
  text_layer <- p$plot$layers[[3]]
  expect_equal(point_layer$aes_params$colour, "#CC6677")
  expect_equal(point_layer$aes_params$shape, 15)
  expect_equal(text_layer$aes_params$family, "serif")
  expect_equal(text_layer$aes_params$colour, "green")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("node 图层和支长标签 color 支持裸变量映射", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |>
    add_tree() |>
    add_node_points(color = branch.length) |>
    add_node_labels(color = branch.length) |>
    add_branch_lengths(color = branch.length)
  built <- ggplot2::ggplot_build(p$plot)

  expect_false(is.null(p$plot$layers[[2]]$mapping$colour))
  expect_false(is.null(p$plot$layers[[3]]$mapping$colour))
  expect_false(is.null(p$plot$layers[[4]]$mapping$colour))
  expect_equal(p$plot$theme$legend.position, "right")
  expect_s3_class(built, "ggplot_built")
})

test_that("add_node_labels() 缺失 node.label 时回退节点编号", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_node_labels()
  txt_data <- p$plot$layers[[1]]$data
  expect_true(".node_label" %in% colnames(txt_data))
  expect_setequal(txt_data$.node_label, as.character(6:9))
})

test_that("add_branch_lengths() 排除根、标在横枝中点且四舍五入", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree() |> add_branch_lengths()
  bl_data <- p$plot$layers[[2]]$data
  expect_equal(nrow(bl_data), 8)
  expect_true(all(c(".mid_x", ".bl_label") %in% colnames(bl_data)))
  expect_match(bl_data$.bl_label, "^-?[0-9]+(\\.[0-9]{1,3})?$")
})

test_that("print.taijitree() 返回对象（不可见）", {
  p <- taijitree(ape::rtree(5)) |> add_tree()
  expect_invisible(print(p))
  expect_identical(print(p), p)
})

test_that("add_* 对非 taijitree 输入报错", {
  expect_error(add_tree(data.frame(a = 1)), "taijitree")
  expect_error(add_tip_labels(1), "taijitree")
})

test_that("整条链路能构建出可渲染的 ggplot", {
  p <- taijitree(ape::rtree(8)) |>
    add_tree() |>
    add_tip_labels() |>
    add_tip_points()
  built <- ggplot2::ggplot_build(p$plot)
  expect_s3_class(built, "ggplot_built")
})

test_that("add_extra_data() 自动按 tip label 连接并报告 key", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    label = tree$tip.label,
    group = rep(c("A", "B"), length.out = 5),
    stringsAsFactors = FALSE
  )

  expect_message(
    p <- taijitree(tree) |> add_extra_data(meta),
    'tree_by = "label", data_by = "label"'
  )

  expect_true("group" %in% names(p$layout_data))
  expect_equal(
    p$layout_data$group[p$layout_data$isTip],
    meta$group[match(p$layout_data$label[p$layout_data$isTip], meta$label)]
  )
})

test_that("add_extra_data() 支持显式异名 key 和 branch color 映射", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    sample_id = tree$tip.label,
    group = rep(c("A", "B"), length.out = 5),
    stringsAsFactors = FALSE
  )

  p <- taijitree(tree) |>
    add_extra_data(meta, tree_by = "label", data_by = "sample_id") |>
    add_tree(color = "group")
  built <- ggplot2::ggplot_build(p$plot)

  expect_true("group" %in% names(p$segments))
  expect_false(is.null(p$plot$layers[[1]]$mapping$colour))
  expect_true("colour" %in% names(built$data[[1]]))
})

test_that("add_extra_data() 支持 by 简写和 node 键连接内部节点", {
  tree <- ape::rtree(5)
  node_meta <- data.frame(
    node = seq_len(5 + tree$Nnode),
    support = seq_len(5 + tree$Nnode),
    stringsAsFactors = FALSE
  )

  p <- taijitree(tree) |> add_extra_data(node_meta, by = "node")

  expect_true("support" %in% names(p$layout_data))
  expect_equal(p$layout_data$support, node_meta$support)
})

test_that("add_extra_data() 支持 by 命名向量", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    sample_id = tree$tip.label,
    value = seq_along(tree$tip.label),
    stringsAsFactors = FALSE
  )

  p <- taijitree(tree) |> add_extra_data(meta, by = c(label = "sample_id"))

  expect_true("value" %in% names(p$layout_data))
  expect_equal(
    p$layout_data$value[p$layout_data$isTip],
    meta$value[match(p$layout_data$label[p$layout_data$isTip],
                     meta$sample_id)]
  )
})

test_that("add_extra_data() 冲突列自动 suffix 并 warning", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    label = tree$tip.label,
    x = seq_along(tree$tip.label),
    stringsAsFactors = FALSE
  )

  expect_warning(
    p <- taijitree(tree) |> add_extra_data(meta, suffix = c(".tree", ".meta")),
    "renamed"
  )

  expect_true("x.meta" %in% names(p$layout_data))
  expect_true("x" %in% names(p$layout_data))
})

test_that("add_extra_data() 支持 csv/tsv 文件路径", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    label = tree$tip.label,
    group = rep(c("A", "B"), length.out = 5),
    stringsAsFactors = FALSE
  )
  csv <- tempfile(fileext = ".csv")
  tsv <- tempfile(fileext = ".tsv")
  utils::write.csv(meta, csv, row.names = FALSE, quote = TRUE)
  utils::write.table(meta, tsv, sep = "\t", row.names = FALSE, quote = TRUE)

  p_csv <- taijitree(tree) |> add_extra_data(csv, quiet = TRUE)
  p_tsv <- taijitree(tree) |> add_extra_data(tsv, quiet = TRUE)

  expect_equal(p_csv$layout_data$group, p_tsv$layout_data$group)
})

test_that("add_extra_data() 解析 join 参数并校验错误输入", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    label = tree$tip.label[1:3],
    group = c("A", "B", "C"),
    stringsAsFactors = FALSE
  )

  p_left <- taijitree(tree) |> add_extra_data(meta, join = "left", quiet = TRUE)
  p_inner <- taijitree(tree) |> add_extra_data(meta, join = "inner", quiet = TRUE)

  expect_equal(nrow(p_left$layout_data), 5 + tree$Nnode)
  expect_equal(nrow(p_inner$layout_data), 5 + tree$Nnode)
  expect_equal(sum(!is.na(p_left$layout_data$group)), 3)
  expect_equal(sum(!is.na(p_inner$node_data$group)), 3)
  expect_error(taijitree(tree) |> add_extra_data(meta, by = "label",
                                                 tree_by = "label"),
               "either `by`")
  expect_error(taijitree(tree) |> add_extra_data(
    rbind(meta, meta[1, , drop = FALSE]), quiet = TRUE
  ), "duplicated keys")
})

test_that("add_extra_data() 内容兜底：任意列名也能自动猜到 key", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    strain = tree$tip.label,
    group = rep(c("A", "B"), length.out = 5),
    stringsAsFactors = FALSE
  )
  expect_message(
    p <- taijitree(tree, verbose = FALSE) |> add_extra_data(meta),
    'data_by = "strain"'
  )
  expect_equal(
    p$layout_data$group[p$layout_data$isTip],
    meta$group[match(p$layout_data$label[p$layout_data$isTip], meta$strain)]
  )
})

test_that("add_extra_data() 内容兜底：key 落在行名里也能命中并警告", {
  tree <- ape::rtree(5)
  meta <- data.frame(
    group = rep(c("A", "B"), length.out = 5),
    row.names = tree$tip.label,
    stringsAsFactors = FALSE
  )
  expect_warning(
    p <- suppressMessages(
      taijitree(tree, verbose = FALSE) |> add_extra_data(meta)
    ),
    "row names"
  )
  expect_true("group" %in% names(p$layout_data))
  expect_false(".taijitree_rowname" %in% names(p$layout_data))
})

test_that("add_extra_data() 低匹配率警告，猜键失败给诊断", {
  tree <- ape::rtree(5)
  low <- data.frame(
    label = c(tree$tip.label[1:2], "x", "y", "z"),
    group = letters[1:5], stringsAsFactors = FALSE
  )
  expect_warning(
    suppressMessages(taijitree(tree, verbose = FALSE) |> add_extra_data(low)),
    "matched join key"
  )
  none <- data.frame(
    foo = paste0("no_match_", 1:5), bar = 1:5, stringsAsFactors = FALSE
  )
  expect_error(
    taijitree(tree, verbose = FALSE) |> add_extra_data(none),
    "Could not guess a join key"
  )
})

test_that("add_extra_data() 对 Excel 缺少 readxl 时给出明确提示", {
  xlsx <- tempfile(fileext = ".xlsx")
  file.create(xlsx)
  if (!requireNamespace("readxl", quietly = TRUE)) {
    expect_error(add_extra_data(taijitree(ape::rtree(3)), xlsx),
                 "readxl")
  } else {
    skip("readxl is installed; Excel parsing is covered by readxl itself.")
  }
})

test_that("taijitree(branch.length = 数值) 可设置所有支长为同一数值", {
  tree <- ape::read.tree(text = "((a:1,b:2):3,c:4);")
  p <- taijitree(tree, branch.length = 1)

  expect_false(p$has_tree)
  expect_equal(p$tree$edge.length, rep(1, nrow(tree$edge)))
  expect_equal(
    p$layout_data$branch.length[p$layout_data$node != p$layout_data$parent],
    rep(1, nrow(tree$edge))
  )
})

test_that("taijitree(branch.length = 'none') 使用 cladogram 支长", {
  tree <- ape::read.tree(text = "((a:1,b:2):3,c:4);")
  p <- taijitree(tree, branch.length = "none")
  nodes <- p$layout_data

  expect_equal(p$tree$edge.length, c(1, 1, 1, 2))
  expect_equal(nodes$x[nodes$label == "a" & !is.na(nodes$label)], 2)
  expect_equal(nodes$x[nodes$label == "b" & !is.na(nodes$label)], 2)
  expect_equal(nodes$x[nodes$label == "c" & !is.na(nodes$label)], 2)
})

test_that("cladogram 支长按最深子节点逐级退后，大树耗时可忽略", {
  tree <- ape::read.tree(text = "((a,b),(c,(d,(e,f))));")
  len <- set_cladogram_branch_length(tree)$edge.length
  depth <- ape::node.depth.edgelength(`$<-`(tree, "edge.length", len))
  expect_equal(unname(depth[seq_along(tree$tip.label)]), rep(max(depth), 6))
  expect_equal(len[tree$edge[, 2] == which(tree$tip.label == "f")], 1)

  big <- ape::rtree(20000)
  expect_lt(system.time(set_cladogram_branch_length(big))[["elapsed"]], 5)
})

test_that("taijitree(branch.length = 'branch.length') 保留原始支长", {
  tree <- ape::read.tree(text = "((a:1,b:2):3,c:4);")
  p <- taijitree(tree, branch.length = "branch.length")
  nodes <- p$layout_data

  expect_equal(p$tree$edge.length, tree$edge.length)
  expect_equal(nodes$branch.length[match(tree$edge[, 2], nodes$node)],
               tree$edge.length)
})

test_that("taijitree(branch_length = ...) 兼容旧参数名", {
  tree <- ape::read.tree(text = "((a:1,b:2):3,c:4);")
  p_none <- taijitree(tree, branch_length = "none")
  p_number <- taijitree(tree, branch_length = 1)

  expect_equal(p_none$tree$edge.length, c(1, 1, 1, 2))
  expect_equal(p_number$tree$edge.length, rep(1, nrow(tree$edge)))
})

test_that("taijitree() 拒绝非法 branch.length 或冲突别名", {
  tree <- ape::rtree(5)

  expect_error(taijitree(tree, branch.length = "bad"), "branch.length")
  expect_error(taijitree(tree, branch.length = -1), "branch.length")
  expect_error(taijitree(tree, branch.length = c(1, 2)), "branch.length")
  expect_error(taijitree(tree, branch.length = NA_real_), "branch.length")
  expect_error(
    taijitree(tree, branch.length = "none", branch_length = "branch.length"),
    "only one"
  )
})

test_that("taijitree(branch.length = 注释列) 支持 treeio::treedata", {
  skip_if_not_installed("treeio")
  mlcfile <- system.file("extdata/PAML_Codeml", "mlc", package = "treeio")
  mlc_tree <- treeio::read.codeml_mlc(mlcfile)
  p <- taijitree(mlc_tree, branch.length = "dN_vs_dS")

  set_branch_length <- utils::getFromNamespace("set_branch_length", "treeio")
  expected <- treeio::as.phylo(set_branch_length(mlc_tree, "dN_vs_dS"))
  nodes <- p$layout_data

  expect_s3_class(p$tree, "phylo")
  expect_equal(p$tree$edge.length, expected$edge.length)
  expect_equal(nodes$branch.length[match(expected$edge[, 2], nodes$node)],
               expected$edge.length)
  expect_true(all(c("t", "N", "S", "dN_vs_dS", "dN", "dS",
                    "N_x_dN", "S_x_dS") %in% names(p$node_data)))
  expect_true(all(c("t", "N", "S", "dN_vs_dS", "dN", "dS",
                    "N_x_dN", "S_x_dS") %in% names(p$layout_data)))
})

test_that("taijitree() 拒绝不存在或非数值的 treedata branch.length 列", {
  skip_if_not_installed("treeio")
  mlcfile <- system.file("extdata/PAML_Codeml", "mlc", package = "treeio")
  mlc_tree <- treeio::read.codeml_mlc(mlcfile)

  expect_error(taijitree(mlc_tree, branch.length = "not_a_column"),
               "branch.length")
  expect_error(taijitree(data.frame(a = 1), branch.length = "branch.length"),
               "tree")
})

test_that("tip 标签和点拒绝非法静态外观参数", {
  tree <- ape::rtree(5)

  expect_error(
    taijitree(tree) |> add_tree() |> add_tip_labels(color = "not-a-color"),
    "color"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_tip_points(shape = "star"),
    "shape"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_tip_points(color = NA_character_),
    "color"
  )
})

test_that("文字图层误传 size 时给出指向 fontsize 的明确报错", {
  tree <- ape::rtree(5)
  expect_error(
    taijitree(tree) |> add_tree() |> add_tip_labels(size = 1),
    "fontsize"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_node_labels(size = 2),
    "fontsize"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_branch_lengths(size = 3),
    "fontsize"
  )
})

test_that("node 标签和点拒绝非法静态外观参数", {
  tree <- ape::rtree(5)

  expect_error(
    taijitree(tree) |> add_tree() |> add_node_labels(color = "not-a-color"),
    "color"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_node_points(shape = "star"),
    "shape"
  )
  expect_error(
    taijitree(tree) |> add_tree() |> add_node_points(color = NA_character_),
    "color"
  )
})

test_that("taijitree() autoprint 打印概览卡片，verbose=FALSE 可静音", {
  tree <- ape::rtree(5)
  # Construction itself does not print; the card is shown by autoprint (print.taijitree) before a layout is added,
  # so a pipeline prints only once at its end.
  expect_silent(taijitree(tree))
  expect_message(print(taijitree(tree)), "join keys: node, label")
  expect_message(print(taijitree(tree)), "taijitree")
  expect_message(print(taijitree(tree)), "no annotation columns yet")
  expect_silent(print(taijitree(tree, verbose = FALSE)))
})

test_that("加了布局后 autoprint 渲染树图而非卡片", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree()
  # With a layout, print no longer shows the overview card (no "join keys" message) but renders the ggplot.
  msgs <- character()
  tmp <- tempfile(fileext = ".pdf")
  grDevices::pdf(tmp)
  withCallingHandlers(
    print(p),
    message = function(m) {
      msgs <<- c(msgs, conditionMessage(m))
      invokeRestart("muffleMessage")
    }
  )
  grDevices::dev.off()
  unlink(tmp)
  expect_false(any(grepl("join keys", msgs)))
})

test_that("summary.taijitree() 复用概览卡片并含 join 键与列名", {
  tree <- ape::rtree(5)
  p <- taijitree(tree, verbose = FALSE)
  out <- utils::capture.output(msg <- suppressMessages(summary(p)))
  txt <- paste(
    utils::capture.output(
      withCallingHandlers(
        summary(p),
        message = function(m) {
          cat(conditionMessage(m))
          invokeRestart("muffleMessage")
        }
      )
    ),
    collapse = "\n"
  )
  expect_match(txt, "internal nodes")
  expect_match(txt, "label")
  expect_match(txt, "branch.length")
  expect_identical(msg, p)
})

test_that("概览卡片显示已挂上的外部列", {
  tree <- ape::rtree(5)
  meta <- data.frame(label = tree$tip.label,
                     region = rep(c("X", "Y"), length.out = 5),
                     stringsAsFactors = FALSE)
  p <- suppressMessages(taijitree(tree, verbose = FALSE) |> add_extra_data(meta))
  txt <- paste(
    utils::capture.output(
      withCallingHandlers(
        summary(p),
        message = function(m) {
          cat(conditionMessage(m))
          invokeRestart("muffleMessage")
        }
      )
    ),
    collapse = "\n"
  )
  expect_match(txt, "annotation columns \\(1\\): region")
})

test_that("taijitree() 对无法转换的 S4 输入报错", {
  skip_if_not_installed("treeio")
  setClass("taijitreeDummyS4", representation(x = "numeric"))
  on.exit(removeClass("taijitreeDummyS4"), add = TRUE)
  obj <- new("taijitreeDummyS4", x = 1)
  expect_error(taijitree(obj, verbose = FALSE), "could not be converted")
})

test_that("add_extra_data() 把整数值的数字键写成定点整数，缺失键不参与匹配", {
  expect_identical(extra_key_chr(c(1e5, 2.5, -0, NA, 3e5, 1e15)),
                   c("100000", "2.5", "0", NA, "300000", "1e+15"))
  expect_identical(extra_key_chr(c(100000L, 3L)), c("100000", "3"))

  set.seed(2)
  big_tree <- ape::rtree(50001)
  big <- data.frame(node = c(3, 100000), v = c(30, 1e5))
  x <- taijitree(big_tree, verbose = FALSE) |>
    add_extra_data(big, by = "node", quiet = TRUE)
  expect_equal(x$layout_data$v[match(c(3, 100000), x$layout_data$node)], c(30, 1e5))

  tree <- ape::rtree(6)

  meta <- data.frame(label = c(tree$tip.label[1:2], NA), v = 1:3)
  x <- taijitree(tree, verbose = FALSE) |>
    add_extra_data(meta, by = "label", quiet = TRUE)
  expect_equal(sum(!is.na(x$layout_data$v)), 2)
  expect_true(all(is.na(x$layout_data$v[!x$layout_data$isTip])))
})

test_that("add_extra_data() 的四种 join 绘图结果相同", {
  set.seed(4)
  tree <- ape::rtree(12)
  meta <- data.frame(label = c(tree$tip.label[1:6], "ghost"),
                     v = c(1, 5, 2, 8, NA, 3, 9), g = c(letters[1:6], "z"))
  colors <- lapply(c("left", "inner", "right", "full"), function(j) {
    p <- taijitree(tree, verbose = FALSE) |>
      add_extra_data(meta, by = "label", join = j, quiet = TRUE) |>
      add_tree(color = v) |>
      add_tip_points(color = g)
    b <- ggplot2::ggplot_build(p$plot)
    lapply(b$data, function(d) d$colour)
  })
  for (k in 2:4) expect_identical(colors[[k]], colors[[1]])
})

test_that("node_info() 返回全部节点、注释列并去掉坐标", {
  tree <- ape::rtree(6)
  meta <- data.frame(label = tree$tip.label, region = letters[1:6],
                     stringsAsFactors = FALSE)
  p <- suppressMessages(taijitree(tree, verbose = FALSE) |> add_extra_data(meta))
  df <- node_info(p)
  n <- ape::Ntip(tree) + ape::Nnode(tree)
  expect_s3_class(df, "data.frame")
  expect_identical(nrow(df), as.integer(n))
  expect_identical(df$node, seq_len(n))
  expect_identical(names(df)[1:5], c("node", "parent", "label", "branch.length", "isTip"))
  expect_false(any(c("x", "y", "r", "theta") %in% names(df)))
  expect_identical(df$label[df$isTip], tree$tip.label)
  expect_identical(df$region[match(tree$tip.label, df$label)], letters[1:6])
  tip_edge <- match(seq_len(6), tree$edge[, 2])
  expect_equal(df$branch.length[1:6], tree$edge.length[tip_edge])
  expect_identical(df$parent[1:6], tree$edge[tip_edge, 1])
  expect_identical(names(node_info(taijitree(tree, branch.length = "none", verbose = FALSE)))[1:5],
                   names(df)[1:5])
})

test_that("node_info() 保留 treedata 注释并跟随剪枝", {
  p <- taijitree(taiji_example_codeml_tree, verbose = FALSE)
  df <- node_info(p)
  expect_true(all(c("dN", "dS", "dN_vs_dS") %in% names(df)))
  expect_identical(nrow(df), 28L)
  pruned <- remove_tip(p, "K")
  dfp <- node_info(pruned)
  expect_false("K" %in% dfp$label)
  expect_identical(nrow(dfp), nrow(pruned$layout_data))
  expect_equal(dfp$dN[match("N", dfp$label)], df$dN[match("N", df$label)])
})

test_that("node_info() 在折叠后仍返回全部节点及原始标签", {
  set.seed(1)
  tr <- ape::rtree(30)
  p <- taijitree(tr, verbose = FALSE)
  expect_identical(node_info(add_tree(p, collapse_nodes = 35)), node_info(p))
  edited <- remove_tip(p, "t3")
  expect_identical(node_info(add_tree(edited, collapse_nodes = 40)), node_info(edited))
})

test_that("node_info() 无参数时用最近打印的概览，name 写入变量且不覆盖用户变量", {
  tree <- ape::rtree(4)
  p <- taijitree(tree)
  suppressMessages(print(p))
  expect_identical(node_info(), node_info(p))
  env <- new.env()
  expect_message(out <- withVisible(node_info(name = "taiji_nodes", envir = env)),
                 "`taiji_nodes`: 7 nodes")
  expect_false(out$visible)
  expect_identical(env$taiji_nodes, node_info(p))
  p2 <- taijitree(ape::rtree(3))
  suppressMessages(node_info(p2, name = "taiji_nodes", envir = env))
  expect_identical(env$taiji_nodes, node_info(p2))
  env$taiji_nodes$label <- "edited"
  suppressMessages(node_info(p, name = "taiji_nodes", envir = env))
  expect_identical(unique(env$taiji_nodes$label), "edited")
  expect_identical(env$taiji_nodes_2, node_info(p))
  env$mine <- 1
  suppressMessages(node_info(p, name = "mine", envir = env))
  expect_identical(env$mine, 1)
  expect_identical(env$mine_2, node_info(p))
  expect_error(node_info(p, name = "1bad", envir = env), "syntactic")
  local({
    old <- .taiji_state$cards
    on.exit(.taiji_state$cards <- old)
    .taiji_state$cards <- NULL
    expect_error(node_info(), "No `taijitree` overview")
  })
  expect_error(node_info(tree), "must be a `taijitree`")
})

test_that("每张概览卡片绑定自己的树，只保留最近 10 张", {
  old <- options(cli.hyperlink = FALSE, cli.hyperlink_run = NULL)
  on.exit(options(old), add = TRUE)
  card_of <- function(p) {
    msg <- tryCatch(print(p), message = function(m) conditionMessage(m))
    as.integer(sub('(?s).*card = ([0-9]+)\\).*', "\\1", msg, perl = TRUE))
  }
  a <- taijitree(ape::rtree(4))
  b <- taijitree(ape::rtree(6))
  ca <- card_of(a)
  cb <- card_of(b)
  expect_identical(cb, ca + 1L)
  expect_identical(node_info(card = ca), node_info(a))
  expect_identical(node_info(card = cb), node_info(b))
  expect_identical(node_info(), node_info(b))
  env <- new.env()
  suppressMessages(node_info(name = "taiji_nodes", envir = env, card = ca))
  expect_identical(env$taiji_nodes, node_info(a))
  for (i in 1:9) suppressMessages(print(a))
  expect_error(node_info(card = ca), "Overview .* is no longer kept")
  expect_identical(node_info(card = cb), node_info(b))
  expect_length(.taiji_state$cards, 10L)
  expect_error(node_info(card = "x"), "single overview number")
})

test_that("概览卡片给出把全部节点存为变量的入口", {
  tree <- ape::rtree(5)
  old <- options(cli.hyperlink = FALSE, cli.hyperlink_run = NULL)
  on.exit(options(old), add = TRUE)
  expect_message(print(taijitree(tree)),
                 'Show all 9 nodes as taiji_nodes: node_info(name = "taiji_nodes", card = ', fixed = TRUE)
  options(cli.hyperlink = TRUE, cli.hyperlink_run = TRUE)
  expect_message(print(taijitree(tree)),
                 'x-r-run:taijitree::node_info(name = "taiji_nodes", card = ', fixed = TRUE)
})

test_that("taijitree() 把 parent/node 树表还原为 treedata，保留标签、枝长与注释", {
  skip_if_not_installed("treeio")
  orig <- taiji_example_codeml_tree
  tbl <- treeio::as_tibble(orig)
  ref <- node_info(taijitree(orig, verbose = FALSE))
  expect_identical(node_info(taijitree(tbl, verbose = FALSE)), ref)
  csv <- tempfile(fileext = ".csv")
  on.exit(unlink(csv), add = TRUE)
  utils::write.csv(as.data.frame(tbl), csv, row.names = FALSE)
  back <- utils::read.csv(csv, stringsAsFactors = FALSE)
  expect_false(inherits(back, "tbl_tree"))
  p <- expect_silent(taijitree(back, verbose = FALSE))
  expect_equal(node_info(p), ref)
  expect_true(all.equal(treeio::as.phylo(orig), p$tree))
  edited <- as.data.frame(tbl)
  edited$label[edited$label %in% "K"] <- "K_new"
  edited$branch.length[edited$node == 2] <- 0.5
  q <- node_info(taijitree(edited, verbose = FALSE))
  expect_identical(q$label[1], "K_new")
  expect_identical(q$branch.length[2], 0.5)
  expect_equal(q$dN, ref$dN)
  topo <- as.data.frame(tbl)[, c("parent", "node", "label")]
  expect_identical(taijitree(topo, verbose = FALSE)$tree$tip.label, treeio::as.phylo(orig)$tip.label)
})

test_that("taijitree() 接受没有 label 列的 parent/node 表", {
  p <- taijitree(data.frame(parent = c(5, 5, 6, 6, 5, 5), node = 1:6), verbose = FALSE)
  expect_identical(length(p$tree$tip.label), 4L)
  expect_identical(p$tree$Nnode, 2L)
  expect_true(all(is.na(node_info(p)$label)))
})

test_that("taijitree() 拒绝不成树的 parent/node 表", {
  skip_if_not_installed("treeio")
  tbl <- as.data.frame(treeio::as_tibble(taiji_example_codeml_tree))
  two_roots <- tbl
  two_roots$parent[two_roots$node == 17] <- 17L
  expect_error(taijitree(two_roots, verbose = FALSE), "exactly one root")
  dup <- tbl
  dup$node[2] <- 1L
  expect_error(taijitree(dup, verbose = FALSE), "duplicated")
  orphan <- tbl
  orphan$parent[1] <- 99L
  expect_error(taijitree(orphan, verbose = FALSE), "not in `node`")
  na_node <- tbl
  na_node$node[3] <- NA
  expect_error(taijitree(na_node, verbose = FALSE), "whole numbers")
  bad_bl <- tbl
  bad_bl$branch.length <- "a"
  expect_error(taijitree(bad_bl, verbose = FALSE), "must be numeric")
  shuffled <- tbl
  tip <- shuffled$node == 1
  root <- shuffled$parent == shuffled$node
  shuffled$node[tip] <- 16L
  shuffled$node[root] <- 1L
  shuffled$parent[shuffled$parent == 16L & !root] <- 1L
  shuffled$parent[root] <- 1L
  expect_error(taijitree(shuffled, verbose = FALSE), "tips must be numbered")
})
