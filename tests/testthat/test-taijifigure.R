fig_trees <- function() {
  list(
    t1 = ape::read.tree(text = "((A:1,B:1):1,((C:1,D:1):1,(E:1,(F:1,(G:1,H:1):1):1):1):1);"),
    t2 = ape::read.tree(text = "(((H:1,G:1):1,X:2):1,((Z:1,Z:1):1,((F:1,E:1):1,(D:1,(C:1,(B:1,(A:1,Y:1):1):1):1):1):1):1);")
  )
}

fig_relations <- function() {
  data.frame(left = c("A", "B", "B", "C", "D", "E", "E", "Q", "H", "G"),
             right = c("A", "B", "Y", "C", NA, "E", "E", "H", "Z", "G"))
}

test_that("taijifigure() 与 add_tree_panel() 校验参数并分配画板 id", {
  tr <- fig_trees()
  p <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree()
  fig <- taijifigure()
  expect_s3_class(fig, "taijifigure")
  expect_equal(fig$arrange, "horizontal")
  expect_equal(taijifigure(split = 0.01)$split, 0.15)
  expect_error(taijifigure(split = "a"), "split")
  fig <- fig |> add_tree_panel(p) |> add_tree_panel(p, id = "right")
  expect_equal(vapply(fig$panels, `[[`, "", "id"), c("tree1", "right"))
  expect_error(add_tree_panel(fig, p), "at most 2")
  expect_error(taijifigure() |> add_tree_panel(p, id = "a") |> add_tree_panel(p, id = "a"), "already exists")
  expect_error(taijifigure() |> add_tree_panel(taijitree(tr$t1, verbose = FALSE)), "no tree layer")
  expect_error(add_tree_panel(list(), p), "taijifigure")
})

test_that("add_panel_links() 按标识符连接并报告缺失、重复、未匹配与重名", {
  tr <- fig_trees()
  p1 <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree()
  p2 <- taijitree(tr$t2, verbose = FALSE) |> add_circular_tree()
  fig <- taijifigure() |> add_tree_panel(p1) |> add_tree_panel(p2)
  expect_warning(fig2 <- add_panel_links(fig, fig_relations(), from = "tree1", from_id = "left", to = "tree2", to_id = "right"),
                 "6 of 8 relations linked")
  r <- fig2$links[[1]]$report
  expect_equal(r$missing, 5L)
  expect_equal(r$repeated, 7L)
  expect_equal(r$unmatched_from, "Q")
  expect_equal(r$ambiguous_to, "Z")
  expect_equal(paste(p1$tree$tip.label[r$from_tip], p2$tree$tip.label[r$to_tip]),
               c("A A", "B B", "B Y", "C C", "E E", "G G"))
  expect_equal(fig2$links[[1]]$data_expr, "fig_relations()")
  clean <- data.frame(a = c("A", "C"), b = c("A", "C"))
  expect_no_warning(add_panel_links(fig, clean, "tree1", "a", "tree2", "b"))
  expect_error(add_panel_links(fig, clean, "tree1", "a", "tree1", "b"), "different panels")
  expect_error(add_panel_links(fig, clean, "tree1", "a", "nope", "b"), "id of a panel")
  expect_error(add_panel_links(fig, clean, "tree1", "a", "tree2", "zz"), "column")
  expect_error(add_panel_links(fig, clean, "tree1", "a", "tree2", "a"), "different columns")
})

test_that("连线端点落在两个画板中对应 tip 的位置", {
  tr <- fig_trees()
  p <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree() |> add_tip_labels()
  rel <- data.frame(a = c("A", "D", "H"), b = c("A", "D", "H"))
  fig <- taijifigure() |> add_tree_panel(p) |> add_tree_panel(p) |> add_panel_links(rel, "tree1", "a", "tree2", "b")
  grDevices::pdf(NULL, width = 8, height = 4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  an <- draw_taijifigure(fig)
  # The same plot in both halves: tips sit at the same height, half the device width apart.
  expect_equal(an$tree1$y, an$tree2$y, tolerance = 1e-9)
  expect_equal(an$tree2$x - an$tree1$x, rep(4, 8), tolerance = 1e-9)
  expect_true(all(an$tree1$x < 4 & an$tree2$x > 4))
  # Tip order along y follows the layout table.
  ld <- p$layout_data[p$layout_data$isTip, ]
  expect_equal(order(an$tree1$y), order(ld$y[match(1:8, ld$node)]))
  fig$arrange <- "vertical"
  grid::grid.newpage()
  an <- draw_taijifigure(fig)
  expect_equal(an$tree1$x, an$tree2$x, tolerance = 1e-9)
  expect_equal(an$tree1$y - an$tree2$y, rep(2, 8), tolerance = 1e-9)
})

test_that("tip 在折叠 clade 内时连到折叠节点，旋转后随视图旋转", {
  tr <- fig_trees()
  node <- ape::getMRCA(tr$t1, c("G", "H"))
  p <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree(collapse_nodes = node)
  xy <- figure_tip_xy(p)
  ld <- p$layout_data
  g <- match(c("G", "H"), p$tree$tip.label)
  expect_equal(xy$x[g], rep(ld$x[ld$node == node], 2))
  expect_equal(xy$y[g], rep(ld$y[ld$node == node], 2))
  q <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree() |> adjust_tree_rotation(angle = 90)
  m <- orient_matrix(q)
  raw <- q$layout_data[match(1:8, q$layout_data$node), ]
  xy <- figure_tip_xy(q)
  expect_equal(rbind(xy$x, xy$y), m %*% rbind(raw$x, raw$y), ignore_attr = TRUE)
})

test_that("figure 的尺寸、save_plot() 输出与 Studio 项目", {
  tr <- fig_trees()
  p1 <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree() |> add_tip_labels()
  p2 <- taijitree(tr$t2, width = 80, verbose = FALSE) |> add_rectangular_tree()
  fig <- suppressWarnings(taijifigure(split = 0.4) |> add_tree_panel(p1) |> add_tree_panel(p2) |>
    add_panel_links(fig_relations(), "tree1", "left", "tree2", "right", shape = "straight", alpha = 0.5))
  w1 <- get_layout_size(list(taijitree_plot(p1)))$max
  w2 <- get_layout_size(list(taijitree_plot(p2)))$max
  sz <- figure_size(fig)
  expect_equal(sz[["width"]], max(w1[["width"]] / 0.4, w2[["width"]] / 0.6))
  expect_equal(sz[["height"]], max(w1[["height"]], w2[["height"]]))
  for (ext in c("pdf", "png", "svg")) {
    f <- tempfile(fileext = paste0(".", ext))
    expect_message(save_plot(fig, f, view_plot = FALSE), "saved")
    expect_gt(file.size(f), 1000)
  }
  f <- tempfile(fileext = ".taijitree.gz")
  export_studio_project(fig, f)
  doc <- jsonlite::fromJSON(paste(readLines(gzfile(f), warn = FALSE), collapse = ""), simplifyVector = FALSE)
  expect_equal(doc$version, 5L)
  expect_equal(doc$kind, "figure")
  expect_equal(doc$figure, list(arrange = "horizontal", split = 0.4, legend = "panels", mergeLegends = FALSE))
  expect_equal(vapply(doc$panels, `[[`, "", "id"), c("tree1", "tree2"))
  expect_equal(doc$panels[[1]]$project$kind, "r-plot")
  expect_match(doc$panels[[2]]$project$plot$tree_expr, "fig\\$panels\\[\\[2\\]\\]\\$plot\\$tree")
  l <- doc$links[[1]]
  expect_equal(c(l$from, l$to, l$fromCol, l$toCol, l$dataset), c("tree1", "tree2", "left", "right", "relations"))
  expect_equal(l$style$shape, "straight")
  expect_equal(l$style$alpha, 0.5)
  d <- doc$datasets[[1]]
  expect_equal(c(d$id, d$expr), c("relations", "fig_relations()"))
  expect_equal(d$table$nrow, 10L)
  expect_null(d$table$columns[[2]]$values[[5]])
  w <- show_webgl(fig)
  expect_s3_class(w, "htmlwidget")
  expect_equal(w$x$figure$kind, "figure")
  expect_true(w$x$gui)
})

map_samples <- function() {
  data.frame(
    sample_id = c("S1", "S2", "S2", "S3", "S4", "S5", "S6", NA),
    site_id = c("P", "P", "P", "Q", "Q", "R", "P", "Q"),
    lon = c(116.4, 116.4, 116.4, NA, 190, 36.8, 117, 36.8),
    lat = c(39.9, 39.9, 39.9, 20, 20, -1.3, 39.9, -1.3),
    g = c("A", "B", "B", "A", "A", NA, "A", "A")
  )
}

test_that("add_map_panel() 按与 Studio 相同的规则统计地点", {
  expect_warning(fig <- taijifigure() |> add_map_panel(map_samples(), longitude = "lon", latitude = "lat", site = "site_id",
                                                        sample = "sample_id", category = "g", glyph = "pie"),
                 "repeated sample ids")
  s <- fig$panels[[1]]$layers[[1]]$sites
  expect_equal(vapply(s$sites, `[[`, "", "id"), c("P", "R", "Q"))
  expect_equal(vapply(s$sites, `[[`, 0, "n"), c(3, 1, 1))
  expect_equal(s$sites[[1]]$counts, list(A = 2, B = 1))
  expect_equal(s$sites[[2]]$counts, list("NA" = 1))
  expect_equal(s$issues$duplicateSample, 3L)
  expect_equal(s$issues$badCoord, 4L)
  expect_equal(s$issues$outOfRange, 5L)
  expect_equal(s$issues$coordConflict, "P")
  long <- data.frame(site = c("P", "P", "P", "Q"), x = c(1, 1, 1, 3), y = c(2, 2, 2, 4), g = c("A", "B", "A", "B"), n = c(3, 1, 9, 2))
  fig <- suppressWarnings(taijifigure() |> add_map_panel(long, longitude = "x", latitude = "y", site = "site", category = "g", count = "n", mode = "long"))
  expect_equal(vapply(fig$panels[[1]]$layers[[1]]$sites$sites, `[[`, 0, "n"), c(13, 2))
  expect_equal(fig$panels[[1]]$layers[[1]]$sites$sites[[1]]$counts, list(A = 12, B = 1))
  expect_equal(fig$panels[[1]]$layers[[1]]$sites$issues$summed, 3L)
  wide <- data.frame(site = c("P", "Q"), x = c(1, 3), y = c(2, 4), A = c(3, 0), B = c(1, 2))
  fig <- taijifigure() |> add_map_panel(wide, longitude = "x", latitude = "y", site = "site", categories = c("A", "B"), mode = "wide")
  expect_equal(fig$panels[[1]]$layers[[1]]$sites$sites[[2]]$counts, list(A = 0, B = 2))
  expect_error(taijifigure() |> add_map_panel(wide, longitude = "x", latitude = "zz", site = "site"), "Columns not in")
  expect_error(taijifigure() |> add_map_panel(wide, longitude = "x", latitude = "y", site = "site", extent = "Atlantis"), "Unknown `extent`")
  expect_error(taijifigure() |> add_map_panel(wide, longitude = "x", latitude = "y", site = "site", extent = c(10, 0, 5, 1)), "numeric `extent`")
  expect_equal(map_extent("CHN"), list(kind = "country", value = "CHN"))
  expect_equal(map_extent("Africa"), list(kind = "continent", value = "Africa"))
})

test_that("地图投影与 Studio 的公式一致", {
  expect_equal(map_project(180, 90, "equirectangular"), list(x = pi, y = pi / 2))
  expect_equal(map_project(0, 45, "mercator")$y, log(tan(3 * pi / 8)))
  expect_equal(map_project(180, 0, "natural_earth")$x, pi * 0.8707)
  b <- map_country_box("CHN")
  expect_true(b[1] > 73 && b[3] < 136 && b[2] > 3 && b[2] < 4 && b[4] < 54)
  expect_true(all(map_country_box("FRA")[c(1, 3)] > -10 & map_country_box("FRA")[c(1, 3)] < 15))
})

test_that("底图中的中国：全国轮廓、省界、十段线与未定国界线，与 Studio 同一份数据", {
  cn <- map_china()
  expect_length(cn$tenDash, 10L)
  expect_true(length(cn$undetermined) >= 1L)
  doc <- jsonlite::fromJSON(system.file("extdata", "china_admin.json", package = utils::packageName(environment(map_china))), simplifyVector = FALSE)
  expect_length(doc$provinces, 34L)
  expect_setequal(vapply(doc$provinces, `[[`, "", "code")[32:34], c("710000", "810000", "820000"))
  expect_false(any(vapply(map_countries(), function(c) c$iso == "TWN" || grepl("taiwan", c$name, ignore.case = TRUE), logical(1))))
  expect_equal(map_extent("TWN"), list(kind = "country", value = "CHN"))
  ten <- do.call(rbind, cn$tenDash)
  expect_true(min(ten[, 2]) > 3 && max(ten[, 2]) < 25 && min(ten[, 1]) > 108 && max(ten[, 1]) < 123)
  # Drawn on every projection, also with the edge of the map cutting through China.
  tr <- ape::read.tree(text = "(S1,S2);")
  sites <- data.frame(site = c("P", "Q"), lon = c(100, 120), lat = c(30, 10))
  grDevices::pdf(NULL, width = 6, height = 4)
  on.exit(grDevices::dev.off())
  for (pr in c("natural_earth", "mercator", "equal_earth", "equirectangular")) {
    for (cm in c(0, -70)) {
      fig <- taijifigure() |> add_map_panel(sites, longitude = "lon", latitude = "lat", site = "site", extent = "CHN", projection = pr, central_meridian = cm)
      grid::grid.newpage()
      expect_no_error(draw_taijifigure(fig))
    }
  }
})

test_that("树与地图连线、绘制、尺寸与 Studio 项目", {
  tr <- ape::read.tree(text = "((S1,S2),(S3,(S5,S6)));")
  p <- taijitree(tr, verbose = FALSE) |> add_rectangular_tree()
  fig <- suppressWarnings(taijifigure() |> add_tree_panel(p) |>
    add_map_panel(map_samples(), longitude = "lon", latitude = "lat", site = "site_id", sample = "sample_id", category = "g",
                  glyph = "bubble", extent = "Asia", width = 120, height = 70) |>
    add_panel_links(map_samples(), "tree1", "sample_id", "map1", "site_id"))
  r <- fig$links[[1]]$report
  expect_equal(paste(tr$tip.label[r$from_tip], c("P", "R", "Q")[r$to_tip]), c("S1 P", "S2 P", "S3 Q", "S5 R", "S6 P"))
  grDevices::pdf(NULL, width = 10, height = 4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  an <- draw_taijifigure(fig)
  expect_true(all(an$map1$x > 5))
  expect_equal(figure_size(fig)[["width"]], max(get_layout_size(list(taijitree_plot(p)))$max[["width"]] / 0.5, 120 / 0.5))
  f <- tempfile(fileext = ".pdf")
  expect_message(save_plot(fig, f, view_plot = FALSE), "saved")
  f <- tempfile(fileext = ".taijitree.gz")
  export_studio_project(fig, f)
  doc <- jsonlite::fromJSON(paste(readLines(gzfile(f), warn = FALSE), collapse = ""), simplifyVector = FALSE)
  m <- doc$panels[[2]]$project
  expect_equal(m$kind, "map")
  expect_equal(m$map$extent, list(kind = "continent", value = "Asia"))
  expect_equal(m$map$layers[[1]]$type, "bubble")
  expect_equal(m$map$layers[[1]]$source$spec$site, "site_id")
  expect_equal(m$map$layers[[1]]$source$spec$categories, list())
  expect_equal(m$map$layers[[1]]$source$dataset, "map1_data")
  expect_equal(doc$links[[1]]$dataset, "map1_data")
  expect_equal(length(doc$datasets), 1L)
  expect_equal(doc$datasets[[1]]$table$nrow, 8L)
  expect_error(figure_project(taijifigure() |> add_map_panel(map_samples(), longitude = "lon", latitude = "lat", site = "site_id") |> suppressWarnings(), "x"),
               "must be a tree")
})

test_that("中央纬线、在线底图参数与示例数据", {
  d <- utils::read.csv(system.file("extdata", "map_pies.csv", package = environmentName(environment(taijifigure))))
  expect_equal(length(unique(d$site_id)), 24L)
  fig <- taijifigure() |> add_map_panel(d, longitude = "longitude", latitude = "latitude", site = "site_id", sample = "sample_id",
                                        category = "haplogroup", glyph = "pie", basemap = "osm", projection = "equal_earth", central_parallel = 30)
  p <- fig$panels[[1]]
  expect_equal(p$projection, "mercator")
  expect_equal(p$central_parallel, 30)
  expect_equal(map_panel_project(p, function(...) "d")$map[c("basemap", "centralParallel")], list(basemap = "osm", centralParallel = 30))
  expect_error(taijifigure() |> add_map_panel(d, longitude = "longitude", latitude = "latitude", site = "site_id", central_parallel = "x"), "central_parallel")
  grDevices::pdf(NULL, width = 6, height = 4)
  on.exit(grDevices::dev.off())
  q <- (taijifigure() |> add_map_panel(d, longitude = "longitude", latitude = "latitude", site = "site_id", projection = "mercator",
                                       extent = "world", central_parallel = 30))$panels[[1]]
  grid::grid.newpage()
  a <- figure_draw_map(q)
  # Mercator y of 30°N sits at the vertical centre of the 4-inch device; Chengdu (30.67°N) just above it.
  i <- which(vapply(q$layers[[1]]$sites$sites, `[[`, "", "id") == "Chengdu")
  expect_gt(a$y[i], 2)
  expect_lt(a$y[i], 2.1)
})

test_that("地图符号：分类配色、面积映射、数值统计与图例与 Studio 一致", {
  d <- data.frame(site = c("P", "P", "P", "Q", "R", "S"), x = c(1, 1, 1, 20, 40, 60), y = c(2, 2, 2, 4, 6, 8),
                  g = factor(c("b", "a", "b", "a", "c", "a"), levels = c("c", "b", "a")), v = c(1, 3, NA, -2, 0, 4))
  fig <- taijifigure() |> add_map_panel(d, longitude = "x", latitude = "y", site = "site", category = "g", value = "v",
                                        glyph = "pie", palette = c(a = "#111111", b = "#222222"), size_by = "value", max_size = 8)
  p <- fig$panels[[1]]
  expect_equal(p$layers[[1]]$sites$categories, c("c", "b", "a"))
  expect_equal(vapply(p$layers[[1]]$sites$sites, `[[`, 0, "value"), c(2, -2, 0, 4))
  m <- map_layer_marks(p$layers[[1]])
  expect_equal(m$fills[[1]]$slices[[1]][[3]], "#222222")
  expect_equal(vapply(m$fills[[1]]$slices, `[[`, "", 1), c("b", "a"))
  expect_equal(m$sizes, c(8 * sqrt(2 / 4), 0, 0, 8))
  expect_equal(m$skipped$negative, "Q")
  expect_equal(m$skipped$zero, "R")
  expect_equal(m$legends[[2]]$values, c(1, 2, 4))
  cols <- map_category_colors(c("x", "y", "NA"), NULL, "#7F7F7F")
  expect_equal(unname(cols), c("#0072B2", "#D55E00", "#7F7F7F"))
  fig2 <- taijifigure() |> add_map_panel(d, longitude = "x", latitude = "y", site = "site", category = "g", value = "v", value_stat = "sum",
                                         glyph = "point", color_by = "value", size_by = "count", min_size = 2, max_size = 6)
  q <- fig2$panels[[1]]
  expect_equal(q$layers[[1]]$sites$sites[[1]]$value, 4)
  mq <- map_layer_marks(q$layers[[1]])
  expect_equal(mq$sizes, c(6, 2, 2, 2))
  expect_equal(mq$legends[[1]]$kind, "continuous")
  expect_error(taijifigure() |> add_map_panel(d, longitude = "x", latitude = "y", site = "site", glyph = "bubble", size_by = "none"), "size_by")
  expect_error(taijifigure() |> add_map_panel(d, longitude = "x", latitude = "y", site = "site", color_by = "value"), "needs `value`")
  grDevices::pdf(NULL, width = 6, height = 4)
  on.exit(grDevices::dev.off())
  for (pos in c("topleft", "right", "bottom")) {
    r <- taijifigure() |> add_map_panel(d, longitude = "x", latitude = "y", site = "site", category = "g", glyph = "pie", legend_position = pos,
                                        legend_ncol = 2, legend_text_size = 12)
    grid::grid.newpage()
    expect_silent(figure_draw_map(r$panels[[1]]))
  }
})

test_that("图的统一图例区域与合并", {
  d <- data.frame(site = c("P", "Q"), x = c(1, 20), y = c(2, 4), g = c("a", "b"))
  tr <- ape::read.tree(text = "((P,Q),R);")
  p <- taijitree(tr, verbose = FALSE) |> add_rectangular_tree()
  fig <- taijifigure(legend = "right", merge_legends = TRUE, legend_text_size = 9) |> add_tree_panel(p) |>
    add_map_panel(d, longitude = "x", latitude = "y", site = "site", category = "g", glyph = "pie")
  expect_equal(fig$legend, "right")
  l <- figure_merge_legends(list(list(kind = "discrete", title = "g", labels = c("a", "b"), colors = c("#1", "#2")),
                                 list(kind = "discrete", title = "g", labels = c("b", "c"), colors = c("#2", "#3")),
                                 list(kind = "discrete", title = "g", labels = "a", colors = "#9")))
  expect_equal(length(l), 2L)
  expect_equal(l[[1]]$labels, c("a", "b", "c"))
  grDevices::pdf(NULL, width = 8, height = 4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  an <- draw_taijifigure(fig)
  expect_true(all(an$map1$x < 8 - 0.3))
  doc <- figure_project(fig, "fig")
  expect_equal(doc$figure$legend, "right")
  expect_true(doc$figure$mergeLegends)
  expect_equal(doc$figure$legendStyle$textSize, 9)
})

test_that("画布：尺寸、画板框、保存尺寸与 Studio 项目", {
  tr <- ape::read.tree(text = "((A,B),(C,D));")
  p <- taijitree(tr, verbose = FALSE) |> add_rectangular_tree() |> add_tip_labels()
  d <- data.frame(site = c("P", "Q"), x = c(1, 20), y = c(2, 4), g = c("a", "b"))
  fig <- taijifigure(width = 297, height = 210) |> add_tree_panel(p) |>
    add_map_panel(d, longitude = "x", latitude = "y", site = "site", category = "g", glyph = "pie") |>
    set_panel_layout("map1", x = 160, y = 20, width = 120, height = 80)
  l <- canvas_layout(fig)
  expect_equal(l$map1, list(x = 160, y = 20, w = 120, h = 80))
  expect_equal(l$tree1, list(x = 10, y = 10, w = 133.5, h = 190), info = "未设置的画板取 Studio 的初始排版")
  expect_equal(figure_size(fig, "mm"), c(width = 297, height = 210))
  expect_equal(figure_size(fig, "in")[["width"]], 297 / 25.4)
  cm <- taijifigure(width = 18, height = 12, units = "cm") |> add_tree_panel(p) |> set_panel_layout("tree1", 1, 1, 10, 5)
  expect_equal(cm$canvas$layout$tree1, list(x = 10, y = 10, w = 100, h = 50))
  expect_equal(cm$canvas$margin, 10)
  expect_equal(canvas_preset(297, 210), list(preset = "A4", orientation = "landscape"))
  expect_equal(canvas_preset(215.9, 279.4), list(preset = "Letter", orientation = "portrait"))
  expect_equal(canvas_preset(180, 120)$preset, "custom")
  doc <- figure_project(fig, "fig")
  expect_equal(doc$version, 5L)
  cv <- doc$figure$canvas
  expect_equal(c(cv$preset, cv$orientation, cv$background), c("A4", "landscape", "#FFFFFF"))
  expect_equal(cv$layout$map1, list(x = 160, y = 20, w = 120, h = 80))
  expect_error(taijifigure() |> add_tree_panel(p) |> set_panel_layout("tree1", 1, 1, 10, 10), "no canvas")
  expect_error(taijifigure(width = 5, height = 100), "between 10 and 5000")
  expect_error(fig |> set_panel_layout("nope", 1, 1, 10, 10), "must be the id")
  f <- tempfile(fileext = ".png")
  suppressMessages(save_plot(fig, f, view_plot = FALSE, dpi = 150))
  expect_equal(dim(png::readPNG(f))[1:2], c(round(210 / 25.4 * 150), round(297 / 25.4 * 150)))
  grDevices::pdf(NULL, width = 297 / 25.4, height = 210 / 25.4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  an <- draw_taijifigure(fig)
  expect_true(all(an$map1$x > 160 / 25.4 & an$map1$x < 280 / 25.4))
  expect_true(all(an$map1$y > (210 - 100) / 25.4 & an$map1$y < (210 - 20) / 25.4), info = "地点落在地图画板框内")
})

test_that("地图图层：多个图层、叠加顺序、各自的图例、跨图层地点与 Studio 项目", {
  d1 <- data.frame(site = c("P", "Q", "R"), x = c(1, 20, 40), y = c(2, 4, 6), g = c("a", "b", "a"), v = c(1, 0, 3))
  d2 <- data.frame(site = c("P", "S", "R"), x = c(1, 60, 41), y = c(2, 8, 6), h = c("u", "v", "u"))
  fig <- taijifigure() |>
    add_map_panel(d1, longitude = "x", latitude = "y", site = "site", category = "g", glyph = "pie", name = "groups") |>
    add_map_layer(d2, longitude = "x", latitude = "y", site = "site", category = "h", shape_by = "category", color = "#FF0000") |>
    add_map_layer(d1, longitude = "x", latitude = "y", site = "site", value = "v", glyph = "bubble", size_by = "value", visible = FALSE)
  p <- fig$panels[[1]]
  expect_equal(vapply(p$layers, `[[`, "", "id"), c("layer3", "layer2", "layer1"), info = "新图层在最上")
  expect_equal(vapply(p$layers, `[[`, "", "glyph"), c("bubble", "point", "pie"))
  expect_false(p$layers[[1]]$visible)
  expect_equal(p$layers[[3]]$name, "groups")
  m <- map_layer_marks(p$layers[[2]])
  expect_equal(m$shapes, c("circle", "triangle", "circle"))
  expect_equal(vapply(map_legends(p), `[[`, "", "field"), c("shape", "color", "size"), info = "隐藏图层不出图例，上层图例在前")
  sites <- map_panel_sites(p)
  expect_equal(vapply(sites, `[[`, "", "id"), c("P", "Q", "R", "S", "R"), info = "R 在两个图层中坐标不同，各列一次")
  expect_equal(figure_tip_labels(p), c("P", "Q", "R", "S", "R"))
  tr <- ape::read.tree(text = "((P,Q),(R,S));")
  tp <- taijitree(tr, verbose = FALSE) |> add_rectangular_tree()
  rel <- data.frame(tip = c("P", "Q", "R", "S"), site = c("P", "Q", "R", "S"))
  fig2 <- taijifigure() |> add_tree_panel(tp) |>
    add_map_panel(d1, longitude = "x", latitude = "y", site = "site") |>
    add_map_layer(d2, longitude = "x", latitude = "y", site = "site")
  expect_warning(fig2 <- add_panel_links(fig2, rel, "tree1", "tip", "map1", "site"), "several tips share the name")
  expect_equal(fig2$links[[1]]$report$ambiguous_to, "R", info = "坐标不一致的地点不连线并报告")
  expect_equal(length(fig2$links[[1]]$report$linked), 3L)
  doc <- figure_project(taijifigure() |> add_tree_panel(tp) |> (\(f) { f$panels[[2]] <- p; f })(), "fig")
  ml <- doc$panels[[2]]$project$map$layers
  expect_equal(vapply(ml, `[[`, "", "id"), c("layer3", "layer2", "layer1"))
  expect_equal(ml[[2]]$symbol$shapeBy, "category")
  expect_false(ml[[1]]$visible)
  expect_equal(length(doc$datasets), 2L, info = "同一数据框只写一个数据集")
  expect_equal(ml[[1]]$source$dataset, ml[[3]]$source$dataset)
  empty <- taijifigure() |> add_map_panel()
  expect_equal(length(empty$panels[[1]]$layers), 0L)
  expect_error(taijifigure() |> add_map_layer(d1, longitude = "x", latitude = "y", site = "site"), "no map panel")
  expect_error(fig |> add_map_layer(d1, panel = "nope", longitude = "x", latitude = "y", site = "site"), "must be the id of a map panel")
  grDevices::pdf(NULL, width = 6, height = 4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  expect_silent(figure_draw_map(p))
})

test_that("add_panel_links() 的线型与按数据映射颜色", {
  tr <- fig_trees()
  p1 <- taijitree(tr$t1, verbose = FALSE) |> add_rectangular_tree()
  p2 <- taijitree(tr$t2, verbose = FALSE) |> add_rectangular_tree()
  base <- taijifigure() |> add_tree_panel(p1) |> add_tree_panel(p2)
  rel <- data.frame(a = c("A", "B", "C", "D"), b = c("A", "B", "C", "D"),
                    grp = c("x", "y", "x", NA), val = c(1, 3, NA, 5))
  link <- function(...) add_panel_links(base, rel, "tree1", "a", "tree2", "b", ...)$links[[1]]
  expect_error(link(linetype = "wavy"), "should be one of")
  expect_error(link(color_by = "nope"), "color_by")
  expect_equal(link()$style$linetype, "solid")
  expect_equal(link()$style$colorBy, "")

  l <- link(color_by = "grp", palette = c("#FF0000", "#0000FF"), na_color = "#111111")
  cols <- figure_link_colors(l)
  expect_equal(cols[1], cols[3])
  expect_equal(cols[[4]], "#111111")
  expect_equal(length(unique(cols)), 3L)
  expect_equal(l$style$colorBy, "grp")

  l <- link(color_by = "val", palette = c("#000000", "#FFFFFF"), na_color = "#111111")
  cols <- figure_link_colors(l)
  expect_equal(cols[[1]], "#000000")
  expect_equal(cols[[4]], "#FFFFFF")
  expect_equal(cols[[3]], "#111111")
  expect_equal(cols[[2]], map_ramp(c("#000000", "#FFFFFF"), 0.5))

  captured <- NULL
  testthat::local_mocked_bindings(grid.polyline = function(...) captured <<- list(...), .package = "grid")
  figure_draw_links(c(0, 1), c(0, 1), c(2, 3), c(0, 1), "horizontal", link(linetype = "dashed", linewidth = 1)$style, c("#FF0000", "#00FF00"))
  expect_equal(captured$gp$lty, "dashed")
  expect_equal(captured$gp$col[1], "#FF0000")

  fig <- add_panel_links(base, rel, "tree1", "a", "tree2", "b", linetype = "dotted", color_by = "grp", palette = c(x = "#FF0000", y = "#0000FF"))
  f <- tempfile(fileext = ".taijitree.gz")
  export_studio_project(fig, f)
  doc <- jsonlite::fromJSON(paste(readLines(gzfile(f), warn = FALSE), collapse = ""), simplifyVector = FALSE)
  st <- doc$links[[1]]$style
  expect_equal(c(st$linetype, st$colorBy, st$naColor), c("dotted", "grp", "#7F7F7F"))
  expect_equal(st$palette, list(x = "#FF0000", y = "#0000FF"))
})

test_that("links are placed in the viewport the figure is drawn in", {
  captured <- NULL
  testthat::local_mocked_bindings(grid.polyline = function(...) captured <<- list(...), .package = "grid")
  style <- list(shape = "straight", curvature = 0, color = "#000000", alpha = 1,
                linewidth = 0.3, linetype = "solid")
  pdf(NULL, width = 6, height = 6)
  on.exit(dev.off(), add = TRUE)
  grid::grid.newpage()
  figure_draw_links(c(1, 2), c(1, 2), c(3, 4), c(1, 2), "horizontal", style)
  at_root <- as.numeric(captured$x)

  grid::grid.newpage()
  grid::pushViewport(grid::viewport(x = grid::unit(1, "in"), y = grid::unit(2, "in"),
                                    width = grid::unit(3, "in"), height = grid::unit(3, "in"),
                                    just = c("left", "bottom")))
  figure_draw_links(c(1, 2), c(1, 2), c(3, 4), c(1, 2), "horizontal", style)
  in_vp_x <- as.numeric(captured$x)
  in_vp_y <- as.numeric(captured$y)
  grid::popViewport()

  expect_equal(in_vp_x, at_root - 1)
  expect_equal(in_vp_y, c(1, 1, 2, 2) - 2)
})
