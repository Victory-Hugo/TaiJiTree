decode_ints <- function(b64) {
  raw <- jsonlite::base64_dec(b64)
  readBin(raw, "integer", n = length(raw) %/% 4L, size = 4L, endian = "little")
}

decode_floats <- function(b64) {
  raw <- jsonlite::base64_dec(b64)
  readBin(raw, "numeric", n = length(raw) %/% 4L, size = 4L, endian = "little")
}

test_that("webgl_payload 按先序排列，父节点先于子节点并保留原节点号", {
  skip_if_not_installed("jsonlite")
  set.seed(1)
  tree <- ape::rtree(60)
  p <- webgl_payload(tree)
  parent <- decode_ints(p$parent)
  id <- decode_ints(p$id)
  n_all <- length(tree$tip.label) + tree$Nnode

  expect_equal(p$n, 60)
  expect_length(parent, n_all)
  expect_equal(parent[1], -1L)
  expect_true(all(parent[-1] >= 0 & parent[-1] < seq_len(n_all - 1)))
  expect_setequal(id, seq_len(n_all))
  expect_equal(id[1], 61L)
  expect_length(p$label, n_all)
})

test_that("webgl_payload 的拓扑、分支长度和标签与 phylo 一致", {
  skip_if_not_installed("jsonlite")
  tree <- ape::read.tree(text = "((a:1,b:2)x:3,(c:1,(d:1,e:1):2)y:4)r;")
  p <- webgl_payload(tree)
  id <- decode_ints(p$id)
  parent <- decode_ints(p$parent)
  branch <- decode_floats(p$branch)
  label <- as.character(p$label)

  edge <- tree$edge
  for (i in seq_len(nrow(edge))) {
    pos <- match(edge[i, 2], id)
    expect_equal(id[parent[pos] + 1L], edge[i, 1])
    expect_equal(branch[pos], tree$edge.length[i], tolerance = 1e-6)
  }
  expect_equal(branch[1], 0)
  tips <- id <= 5
  expect_equal(label[tips], tree$tip.label[id[tips]])
  expect_equal(label[!tips], tree$node.label[id[!tips] - 5])
})

test_that("缺失分支长度编码为 NA，由引擎按 1 处理", {
  skip_if_not_installed("jsonlite")
  tree <- ape::read.tree(text = "((a,b),c);")
  branch <- decode_floats(webgl_payload(tree)$branch)
  expect_true(all(is.na(branch[-1])))
})

test_that("无序编号的 phylo 经重排后拓扑不变", {
  skip_if_not_installed("jsonlite")
  set.seed(3)
  tree <- ape::reorder.phylo(ape::rtree(40), "postorder")
  p <- webgl_payload(tree)
  id <- decode_ints(p$id)
  parent <- decode_ints(p$parent)
  got <- cbind(parent = id[parent[-1] + 1L], child = id[-1])
  want <- tree$edge
  key <- function(m) sort(paste(m[, 1], m[, 2]))
  expect_equal(key(got), key(want))
})

test_that("show_webgl 返回 htmlwidget，且接受 taijitree 对象", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  set.seed(2)
  tree <- ape::rtree(30)
  w <- show_webgl(tree, panel = FALSE)
  expect_s3_class(w, "htmlwidget")
  expect_false(w$x$panel)
  expect_equal(w$x$tree$n, 30)

  w2 <- show_webgl(taijitree(tree))
  expect_equal(w2$x$tree$n, 30)
  expect_equal(w2$x$layout, "rectangular")
})

test_that("show_webgl 传递并校验布局", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  tree <- ape::rtree(10)
  for (l in c("fan", "circular", "ape")) {
    expect_equal(show_webgl(tree, layout = l)$x$layout, l)
  }
  expect_error(show_webgl(tree, layout = "star"))
})

test_that("渲染引擎随包安装，离线可用", {
  expect_true(nzchar(system.file("htmlwidgets", "taijitree_webgl.js", package = "taijitree")))
  js <- system.file("htmlwidgets", "lib", "taijitree-webgl", "taijitree-webgl.js", package = "taijitree")
  expect_true(nzchar(js))
  src <- paste(readLines(js, warn = FALSE), collapse = "\n")
  # Not network requests: XML namespace identifiers (SVG, xlink, phyloXML and the .xlsx export), the licence and issue
  # links in the messages of bundled libraries, and the OpenStreetMap tiles of the online base map, which is fetched only
  # when chosen (the default base map is offline).
  xml_ns <- paste(
    "http://www\\.w3\\.org/(2000/svg|1999/xlink|2001/XMLSchema-instance)",
    "http://www\\.phyloxml\\.org(/1\\.10/phyloxml\\.xsd)?",
    "http://schemas\\.openxmlformats\\.org/[A-Za-z0-9/.]+",
    "http://www\\.apache\\.org/licenses/LICENSE-2\\.0",
    "https://github\\.com/(geotiffjs/geotiff\\.js/issues|nodeca/pako)",
    "https://tile\\.openstreetmap\\.org/",
    sep = "|"
  )
  expect_false(grepl("https?://", gsub(xml_ns, "", src)))
  expect_match(src, 'basemap:"offline"', fixed = TRUE)
})

test_that("show_webgl 下发 taijitree 对象中的高亮与分支标签参数", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  set.seed(5)
  tree <- ape::rtree(30)
  x <- taijitree(tree) |>
    add_rectangular_tree(show_all_tip = TRUE) |>
    add_highlight(node = c(35, 40), fill_color = "#CC6677", alpha = 0.3,
                  border_color = "black", to_bottom = TRUE) |>
    add_clade_label(node = 45, label = "Clade A", bar_offset = 0.1,
                    color = "red", hjust = 0) |>
    add_clade_label(begin = "t1", end = 3, label = "Span", angle = "auto")

  layers <- show_webgl(x)$x$layers
  expect_equal(vapply(layers, `[[`, "", "type"),
               c("highlight", "highlight", "tree", "clade_label", "clade_label"))
  anno <- lapply(layers, `[[`, "params")
  expect_equal(vapply(anno[1:2], `[[`, integer(1), "node"), c(35L, 40L))
  expect_equal(anno[[1]]$fill, "#CC6677")
  expect_equal(anno[[1]]$fillRgba, c(204L, 102L, 119L, 255L))
  expect_equal(anno[[1]]$border, "black")
  expect_equal(anno[[1]]$alpha, 0.3)
  expect_equal(anno[[1]]$linewidth, 0.5)
  expect_null(anno[[1]]$extendto)

  expect_equal(as.integer(anno[[4]]$nodes), 45L)
  expect_equal(anno[[4]]$label, "Clade A")
  expect_equal(anno[[4]]$color, "red")
  expect_null(anno[[4]]$barColor)
  expect_equal(anno[[4]]$barOffset, 0.1)
  expect_equal(anno[[4]]$hjust, 0)
  expect_equal(anno[[4]]$fontsize, "auto")
  expect_equal(anno[[4]]$angle, 0)
  expect_equal(anno[[5]]$angle, "auto")
  expect_equal(as.integer(anno[[5]]$nodes),
               c(which(x$tree$tip.label == "t1"), 3L))

  json <- jsonlite::fromJSON(htmlwidgets:::toJSON(show_webgl(x)$x),
                             simplifyVector = FALSE)
  expect_length(json$layers[[4]]$params$nodes, 1)
  expect_length(json$layers[[5]]$params$nodes, 2)
})

test_that("图层按添加顺序下发，to_bottom 图层位于树之下，同类型多实例各自成层", {
  set.seed(5)
  x <- taijitree(ape::rtree(30), verbose = FALSE) |>
    add_rectangular_tree(show_all_tip = TRUE) |>
    add_tip_points(size = 1) |>
    add_highlight(node = 40) |>
    add_tip_points(size = 3, shape = "square") |>
    add_highlight(node = 45, to_bottom = TRUE) |>
    add_tip_labels()
  layers <- show_webgl(x)$x$layers
  expect_equal(vapply(layers, `[[`, "", "type"),
               c("highlight", "tree", "tip_points", "highlight", "tip_points", "tip_labels"))
  expect_equal(vapply(layers[c(3, 5)], function(l) l$params$size, numeric(1)), c(1, 3))
  expect_equal(length(unique(vapply(layers, `[[`, "", "id"))), length(layers))
  expect_null(show_webgl(x)$x$styles)
  expect_null(show_webgl(x)$x$annotations)
})

test_that("未带注释或未绘制的树不下发注释", {
  skip_if_not_installed("htmlwidgets")
  set.seed(6)
  tree <- ape::rtree(10)
  expect_null(show_webgl(tree)$x$layers)
  expect_null(show_webgl(taijitree(tree))$x$layers)
  expect_equal(vapply(show_webgl(add_tree(taijitree(tree)))$x$layers, `[[`, "", "type"), "tree")
})

test_that("show_webgl 下发 tip 标签与点图层参数，映射颜色与 ggplot2 构建结果一致", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  set.seed(7)
  tree <- ape::rtree(40)
  n_node <- 40 + tree$Nnode
  groups <- data.frame(node = seq_len(n_node),
                       grp = rep(c("a", "b", "c"), length.out = n_node))
  x <- taijitree(tree) |>
    add_extra_data(groups) |>
    add_rectangular_tree(color = grp, show_all_tip = TRUE) |>
    add_tip_points(color = grp, size = 1.5, shape = "triangle") |>
    add_node_points(color = "#CC6677", shape = "open_square") |>
    add_tip_labels(fontsize = 5, color = "navy", align = TRUE)

  w <- show_webgl(x)$x
  param <- function(type) Filter(function(l) identical(l$type, type), w$layers)[[1]]$params
  labels <- param("tip_labels")
  expect_equal(labels$fontsize, 5)
  expect_true(labels$align)
  expect_equal(labels$color, "navy")
  expect_equal(labels$colorRgba, c(0L, 0L, 128L, 255L))
  nodes <- param("node_points")
  expect_equal(nodes$shape, 0)
  expect_equal(nodes$size, "auto")
  expect_equal(nodes$color, "#CC6677")
  expect_false(nodes$mapped)
  tips <- param("tip_points")
  expect_equal(tips$size, 1.5)
  expect_equal(tips$shape, 17)
  expect_true(tips$mapped)
  expect_equal(tips$color, "grp")
  expect_equal(w$data_expr, "x$node_data")

  rgba <- matrix(as.integer(jsonlite::base64_dec(tips$rgba)), nrow = 4)
  layer <- x$point_params$tip$layer
  i <- which(vapply(x$plot$layers, identical, logical(1), layer))
  built <- ggplot2::ggplot_build(x$plot)$data[[i]]
  col <- grep("^colour", names(built), value = TRUE)[1]
  expected <- grDevices::col2rgb(built[[col]], alpha = TRUE)
  expect_equal(rgba[, layer$data$node], unname(expected), ignore_attr = TRUE)
  expect_gte(length(unique(built[[col]])), 3)
})

test_that("未添加 tip 标签的绘制对象关闭标签，未绘制的输入使用默认样式", {
  skip_if_not_installed("htmlwidgets")
  set.seed(8)
  tree <- ape::rtree(12)
  layers <- show_webgl(add_tree(taijitree(tree)))$x$layers
  expect_equal(vapply(layers, `[[`, "", "type"), "tree")
  expect_null(show_webgl(tree)$x$layers)
  expect_null(show_webgl(taijitree(tree))$x$layers)
})

test_that("show_webgl 继承并校验分支线宽", {
  set.seed(4)
  tree <- ape::rtree(20)
  expect_identical(show_webgl(tree)$x$linewidth, "auto")
  expect_identical(show_webgl(add_tree(taijitree(tree)))$x$linewidth, "auto")
  expect_identical(show_webgl(add_fan_tree(taijitree(tree), linewidth = 0.8))$x$linewidth, 0.8)
  expect_identical(show_webgl(tree, linewidth = 1.2)$x$linewidth, 1.2)
  expect_error(show_webgl(tree, linewidth = -1), "linewidth")
})

test_that("映射字段、色板与缺失值颜色随 widget 传给 Studio", {
  skip_if_not_installed("htmlwidgets")
  set.seed(5)
  tree <- ape::rtree(20)
  n_node <- 20 + tree$Nnode
  dat <- data.frame(node = seq_len(n_node), dnds = runif(n_node),
                    grp = rep(c("a", "b"), length.out = n_node))
  dat$dnds[2] <- NA
  x <- taijitree(tree) |>
    add_extra_data(dat, quiet = TRUE) |>
    add_tree(color = dnds, palette = "viridis", na_color = "#FF00FF") |>
    add_tip_points(color = grp, palette = c("#111111", "#222222")) |>
    adjust_legend_position("bottom")

  w <- show_webgl(x)$x
  expect_equal(w$branch_spec$field, "dnds")
  expect_equal(w$branch_spec$palette, "viridis")
  expect_equal(w$branch_spec$naColor, "#FF00FF")
  tip_spec <- Filter(function(l) identical(l$type, "tip_points"), w$layers)[[1]]$params$colorBy
  expect_equal(tip_spec$field, "grp")
  expect_equal(tip_spec$palette, c("#111111", "#222222"))
  expect_equal(w$legend$position, "bottom")
  expect_setequal(names(w$meta), c("dnds", "grp"))
  expect_equal(w$meta$dnds$kind, "num")
  expect_equal(w$meta$grp$kind, "cat")
  expect_length(w$meta$dnds$values, n_node)
  expect_true(is.na(w$meta$dnds$values[2]))
})

test_that("分支与点图层映射不同字段时，Studio 分支颜色取自分支色标", {
  skip_if_not_installed("htmlwidgets")
  set.seed(6)
  tree <- ape::rtree(25)
  n_node <- 25 + tree$Nnode
  dat <- data.frame(node = seq_len(n_node), v = runif(n_node),
                    g = rep(c("a", "b", "c"), length.out = n_node))
  x <- taijitree(tree) |>
    add_extra_data(dat, quiet = TRUE) |>
    add_tree(color = v, continuous = FALSE, show_all_tip = TRUE) |>
    add_tip_points(color = g, na_color = "#FF00FF") |>
    add_node_points(color = g)
  w <- show_webgl(x)$x
  expect_equal(w$branch_spec$field, "v")
  expect_equal(Filter(function(l) identical(l$type, "tip_points"), w$layers)[[1]]$params$colorBy$naColor, "#FF00FF")
  rgba <- matrix(as.integer(jsonlite::base64_dec(w$tree$color_rgba)), nrow = 4)
  expect_false(any(rgba[1, ] == 255L & rgba[2, ] == 0L & rgba[3, ] == 255L))
})

test_that("show_webgl passes continuous of the drawn branch mapping", {
  set.seed(6)
  tr <- ape::rtree(10)
  n_node <- 10 + tr$Nnode
  x <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data.frame(node = seq_len(n_node), v = runif(n_node)), quiet = TRUE)
  on <- show_webgl(add_tree(x, color = v))$x$branch_spec
  off <- show_webgl(add_tree(x, color = v, continuous = FALSE))$x$branch_spec
  expect_true(on$continuous)
  expect_false(off$continuous)
  expect_true(show_webgl(x, color = v)$x$branch_spec$continuous)
})

test_that("show_webgl 下发引导线、节点标签、分支长度、根点与根枝图层参数", {
  set.seed(7)
  tr <- ape::rtree(10)
  x <- taijitree(tr, verbose = FALSE) |>
    add_rectangular_tree() |>
    add_tip_labels(hjust = 0.3, vjust = 1) |>
    add_tip_point_lines(type = "dash", linewidth = 0.4) |>
    add_node_labels(fontsize = 5, color = "red", hjust = 0) |>
    add_branch_lengths(digits = 2, vjust = -0.5) |>
    add_root_point(size = 3, shape = "square") |>
    add_root_edge(rootedge = 0.25, color = "blue", linewidth = 1, type = 3, alpha = 0.5)
  s <- webgl_styles(x)
  expect_identical(s$tipLabels$hjust, 0.3)
  expect_identical(s$tipLabels$vjust, 1)
  expect_identical(s$tipPointLines[c("on", "linetype", "linewidth", "inherit")],
                   list(on = TRUE, linetype = "dashed", linewidth = 0.4, inherit = TRUE))
  expect_identical(s$nodeLabels[c("fontsize", "hjust", "color")], list(fontsize = 5, hjust = 0, color = "red"))
  expect_identical(s$branchLengths[c("digits", "vjust")], list(digits = 2, vjust = -0.5))
  expect_identical(s$rootPoint[c("size", "shape")], list(size = 3, shape = 15))
  expect_identical(s$rootEdge[c("rootedge", "color", "linewidth", "linetype", "alpha", "lineend")],
                   list(rootedge = 0.25, color = "blue", linewidth = 1, linetype = "dotted",
                        alpha = 0.5, lineend = "round"))
  expect_identical(s$rootEdge$colorRgba, c(0L, 0L, 255L, 255L))

  plain <- webgl_styles(taijitree(tr, verbose = FALSE) |> add_rectangular_tree())
  for (key in c("tipPointLines", "nodeLabels", "branchLengths", "rootPoint", "rootEdge")) {
    expect_identical(plain[[key]], list(on = FALSE))
  }
})

test_that("引导线独立着色时按 ggplot2 构建结果下发映射颜色", {
  set.seed(8)
  tr <- ape::rtree(8)
  n_node <- 8 + tr$Nnode
  x <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data.frame(node = seq_len(n_node), g = rep(c("a", "b"), length.out = n_node)), quiet = TRUE) |>
    add_rectangular_tree() |>
    add_tip_labels() |>
    add_tip_point_lines(color = g)
  s <- webgl_styles(x)$tipPointLines
  expect_false(s$inherit)
  expect_true(s$mapped)
  expect_identical(s$colorBy$field, "g")
  expect_equal(length(jsonlite::base64_dec(s$rgba)), 4L * n_node)
})

test_that("均衡高亮、节点文字、连线与节点区间作为图层下发，保持添加顺序", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("treeio")
  skip_if_not_installed("dplyr")
  set.seed(9)
  tr <- ape::rtree(20)
  n_node <- 20 + tr$Nnode
  d <- dplyr::tibble(node = 21:n_node)
  d$height_0.95_HPD <- lapply(seq_along(d$node), function(i) c(0.1 * i, 0.1 * i + 0.4))
  d$support <- seq_along(d$node)
  td <- treeio::treedata(phylo = tr, data = d)
  x <- taijitree(td, verbose = FALSE) |>
    add_rectangular_tree(show_all_tip = TRUE) |>
    add_balance_highlight(node = 25, fill_color = "red", linetype = "dashed", to_bottom = TRUE) |>
    add_annotation_text(label = support, data = filter_rows(support > 5), fontsize = 4) |>
    add_link(begin = "t1", end = "t7", curve = -0.3, type = "dotted") |>
    add_node_range(range = height_0.95_HPD, linewidth = 2)
  w <- show_webgl(x)$x
  types <- vapply(w$layers, `[[`, "", "type")
  expect_equal(types, c("balance_highlight", "tree", "annotation_text", "link", "node_range"))
  param <- function(type) Filter(function(l) identical(l$type, type), w$layers)[[1]]$params
  expect_equal(param("balance_highlight")$node, 25L)
  expect_equal(param("balance_highlight")$linetype, "dashed")
  expect_equal(param("annotation_text")$codeData, "filter_rows(support > 5)")
  expect_equal(param("annotation_text")$codeLabel, "support")
  expect_equal(as.integer(param("annotation_text")$nodes), as.integer(x$layers[[3]]$params$nodes))
  expect_equal(param("link")$pairs[[1]], c(which(tr$tip.label == "t1"), which(tr$tip.label == "t7")))
  expect_equal(param("link")$linetype, "dotted")
  expect_equal(param("node_range")$range, "height_0.95_HPD")
  expect_equal(w$meta$height_0.95_HPD$kind, "range")
  expect_true(is.na(w$meta$height_0.95_HPD$lower[1]))
  expect_equal(w$meta$height_0.95_HPD$upper[21], 0.4 + 0.1 * 1)
})

test_that("show_webgl() sends rotations, clade colors, tip label colors and curvature", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  tr <- ape::read.tree(text = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;")
  p <- taijitree(tr, verbose = FALSE) |>
    adjust_rotate(node = 14) |>
    add_tree(ladderize = FALSE) |>
    adjust_branch_curvature(0.4) |>
    adjust_clade_color(node = 12, color = "red") |>
    adjust_tip_label_color(label = c("a", "b"), color = "blue")
  w <- show_webgl(p)
  ls <- w$x$local_styles
  expect_equal(ls$rotations[[1]], list(ref = 14L, times = 1L))
  expect_equal(ls$cladeColors[[1]]$ref, 12L)
  expect_match(ls$cladeColors[[1]]$color, "^#FF0000$", ignore.case = TRUE)
  expect_equal(as.character(unlist(ls$tipLabelColors[[1]]$labels)), c("a", "b"))
  expect_equal(ls$curvature, 0.4)
  # the tree is sent in its own order: ladderize and rotations are applied by the viewer
  expect_null(show_webgl(taijitree(tr, verbose = FALSE) |> add_tree())$x$local_styles)
})

test_that("show_webgl() passes the dominant internal branch color to Studio", {
  skip_if_not_installed("htmlwidgets")
  set.seed(6)
  tr <- ape::rtree(30)
  n_node <- 30 + tr$Nnode
  dat <- data.frame(node = seq_len(n_node), g = sample(c("a", "b", "c"), n_node, TRUE))
  x <- taijitree(tr) |> add_extra_data(dat, quiet = TRUE)
  plain <- x |> add_tree(color = g, show_all_tip = TRUE)
  dominant <- x |> add_tree(color = g, show_all_tip = TRUE, internal_dominant_color = TRUE)
  expect_null(webgl_branch_color(plain, NULL)$spec$dominant)
  got <- webgl_branch_color(dominant, NULL)
  expect_true(got$spec$dominant)
  inner <- seq_len(n_node) > 30
  expect_false(identical(got$colors$rgba[, inner], webgl_branch_color(plain, NULL)$colors$rgba[, inner]))
  expect_identical(got$colors$rgba[, !inner], webgl_branch_color(plain, NULL)$colors$rgba[, !inner])
})

test_that("show_webgl() passes the annotation format to the generated R code", {
  skip_if_not_installed("treeio")
  tree <- taijiread_tree(testthat::test_path("fixtures", "annotation", "beast.nwk"))
  x <- taijitree(tree, verbose = FALSE) |>
    add_tree() |>
    add_annotation_text(label = height_0.95_HPD, data = filter_rows(!isTip), digits = 1, left = "(", right = ")")
  p <- Filter(function(l) identical(l$type, "annotation_text"), show_webgl(x)$x$layers)[[1]]$params
  expect_identical(p$codeFormat, 'digits = 1, left = "(", right = ")"')
  expect_identical(as.character(p$values[order(p$nodes)]), c("(1800.1, 2100.9)", "(1000.1, 1500.7)"))
})
