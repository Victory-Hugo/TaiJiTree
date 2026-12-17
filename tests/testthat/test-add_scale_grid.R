grid_tree <- function(layout = "rectangular", ..., branch.length = "branch.length") {
  set.seed(11)
  tr <- ape::rtree(24)
  x <- taijitree(tr, branch.length = branch.length, verbose = FALSE)
  do.call(get(paste0("add_", layout, "_tree")), list(x, ...))
}

transform_unit <- function(tr) {
  tr$edge.length <- rep(1, nrow(tr$edge))
  tr
}

grid_data <- function(x, geom) {
  hit <- Filter(function(l) inherits(l$geom, geom) && "value" %in% names(l$data), x$plot$layers)
  if (length(hit) == 0) NULL else hit[[1]]$data
}

test_that("add_scale_grid() needs a drawn tree", {
  x <- taijitree(ape::rtree(5), verbose = FALSE)
  expect_error(add_scale_grid(x), "add_\\*_tree")
  expect_error(add_scale_grid("x"), "taijitree")
})

test_that("rectangular grid: vertical lines at the active scale over the tip range", {
  x <- grid_tree("rectangular")
  depth <- max(x$layout_data$r)
  g <- add_scale_grid(x)
  lines <- grid_data(g, "GeomSegment")
  breaks <- scales::extended_breaks(n = 5)(c(0, depth))
  breaks <- breaks[breaks >= 0 & breaks <= depth]
  expect_equal(lines$x, breaks)
  expect_equal(lines$xend, breaks)
  expect_equal(unique(lines$y), min(x$layout_data$y))
  expect_equal(unique(lines$yend), max(x$layout_data$y))
  labels <- grid_data(g, "GeomText")
  expect_equal(labels$label, format(breaks, trim = TRUE))
  expect_true(all(labels$y < min(x$layout_data$y)))
  expect_equal(grid_data(add_scale_grid(x, label_position = "top"), "GeomText")$y[1] > max(x$layout_data$y), TRUE)
  panel <- grid_data(add_scale_grid(x, extent = "panel"), "GeomSegment")
  span <- diff(range(x$layout_data$y))
  expect_equal(unique(panel$y), min(x$layout_data$y) - 0.05 * span)
  expect_equal(unique(panel$yend), max(x$layout_data$y) + 0.05 * span)
})

test_that("slanted, ellipse and roundrect use the same vertical lines", {
  for (layout in c("slanted", "ellipse", "roundrect")) {
    x <- grid_tree(layout)
    lines <- grid_data(add_scale_grid(x), "GeomSegment")
    expect_equal(lines$x, lines$xend, info = layout)
    expect_true(all(lines$x <= max(x$layout_data$r)), info = layout)
  }
})

test_that("dendrogram grid: horizontal lines at the distance from the root", {
  x <- grid_tree("dendrogram")
  depth <- max(x$layout_data$r)
  lines <- grid_data(add_scale_grid(x, position = c(0.2, 0.6)), "GeomSegment")
  expect_equal(lines$y, depth - c(0.2, 0.6))
  expect_equal(lines$y, lines$yend)
  expect_equal(unique(lines$x), min(x$layout_data$x))
  labels <- grid_data(add_scale_grid(x), "GeomText")
  expect_true(all(labels$x < min(x$layout_data$x)))
  expect_error(add_scale_grid(x, label_position = "bottom"), "label_position")
})

test_that("circular family: concentric circles around the centre", {
  for (layout in c("circular", "radial")) {
    x <- grid_tree(layout)
    paths <- grid_data(add_scale_grid(x, position = c(0.3, 0.9)), "GeomPath")
    r <- sqrt(paths$x^2 + paths$y^2)
    expect_equal(as.numeric(tapply(r, paths$group, mean)), c(0.3, 0.9), info = layout)
    expect_true(all(tapply(r, paths$group, function(v) diff(range(v)) < 1e-9)))
    first <- paths[paths$group == 1, ]
    expect_equal(c(first$x[1], first$y[1]), c(first$x[nrow(first)], first$y[nrow(first)]), tolerance = 1e-9)
  }
})

test_that("fan grid: arcs over the tip range, full circles with extent = 'panel'", {
  x <- grid_tree("fan", open_angle = 40)
  arcs <- grid_data(add_scale_grid(x, position = 0.5), "GeomPath")
  theta <- atan2(arcs$y, arcs$x) %% (2 * pi)
  expect_equal(theta[1], 20 * pi / 180, tolerance = 1e-9)
  expect_equal(theta[nrow(arcs)], (360 - 20) * pi / 180, tolerance = 1e-9)
  full <- grid_data(add_scale_grid(x, position = 0.5, extent = "panel"), "GeomPath")
  expect_equal(c(full$x[1], full$y[1]), c(full$x[nrow(full)], full$y[nrow(full)]), tolerance = 1e-9)
  expect_equal(grid_data(add_scale_grid(x, position = 0.5), "GeomText")$x > 0, TRUE)
})

test_that("inward_circular grid: radius follows the layout's own projection", {
  x <- grid_tree("inward_circular")
  depth <- max(x$layout_data$r)
  paths <- grid_data(add_scale_grid(x, position = c(0, 0.4, depth)), "GeomPath")
  r <- sqrt(paths$x^2 + paths$y^2)
  expect_equal(as.numeric(tapply(r, paths$group, mean)), 1.25 * depth - c(0, 0.4, depth), tolerance = 1e-9)
  # The deepest tip lies exactly on the circle at position = tree depth.
  deepest <- x$layout_data[which.max(x$layout_data$r), ]
  expect_equal(sqrt(deepest$x^2 + deepest$y^2), 1.25 * depth - depth, tolerance = 1e-9)
})

test_that("grid follows the active branch length", {
  tr <- ape::rtree(16)
  genetic <- taijitree(tr, verbose = FALSE) |> add_tree()
  cladogram <- taijitree(tr, branch.length = "none", verbose = FALSE) |> add_tree()
  fixed <- taijitree(tr, branch.length = 5, verbose = FALSE) |> add_circular_tree()
  expect_lte(max(grid_data(add_scale_grid(genetic), "GeomSegment")$x), max(ape::node.depth.edgelength(tr)))
  edges <- max(ape::node.depth.edgelength(transform_unit(tr)))
  expect_lte(max(grid_data(add_scale_grid(cladogram), "GeomSegment")$x), edges)
  expect_gt(max(grid_data(add_scale_grid(cladogram), "GeomSegment")$x), 0)
  paths <- grid_data(add_scale_grid(fixed), "GeomPath")
  expect_lte(max(sqrt(paths$x^2 + paths$y^2)), max(fixed$layout_data$r) + 1e-9)
  expect_gt(max(fixed$layout_data$r), 5)

  skip_if_not_installed("treeio")
  skip_if_not_installed("tibble")
  td <- treeio::as.treedata(tr)
  n <- ape::Ntip(tr) + tr$Nnode
  td@data <- tibble::tibble(node = as.character(seq_len(n)), time = rep(100, n))
  by_col <- taijitree(td, branch.length = "time", verbose = FALSE) |> add_tree()
  expect_gt(max(by_col$layout_data$r), 100)
  expect_lte(max(grid_data(add_scale_grid(by_col), "GeomSegment")$x), max(by_col$layout_data$r))
  expect_gt(max(grid_data(add_scale_grid(by_col), "GeomSegment")$x), 100)
})

test_that("unrooted layouts are rejected", {
  for (layout in c("equal_angle", "ape", "daylight")) {
    expect_error(add_scale_grid(grid_tree(layout)), "not available", info = layout)
  }
})

test_that("manual positions are kept sorted and unique; unusable ones are dropped", {
  x <- grid_tree("circular")
  paths <- grid_data(add_scale_grid(x, position = c(0.8, 0, 0.2, 0.2)), "GeomPath")
  expect_equal(sort(unique(round(sqrt(paths$x^2 + paths$y^2), 8))), c(0.2, 0.8))
  expect_error(add_scale_grid(x, position = "a"), "position")
  expect_error(add_scale_grid(x, position = NA_real_), "position")
  rect <- grid_data(add_scale_grid(grid_tree("rectangular"), position = c(0, 1)), "GeomSegment")
  expect_equal(rect$x, c(0, 1))
})

test_that("interval ticks are multiples inside the range and merge with manual ones", {
  x <- grid_tree("rectangular")
  depth <- max(x$layout_data$r)
  step <- depth / 4.5
  xs <- function(...) grid_data(add_scale_grid(x, ...), "GeomSegment")$x
  expect_equal(xs(interval = step), step * 0:4)
  expect_equal(xs(interval = 0.5, position = c(1, 0.75, -1, 0)),
               sort(unique(c(-1, 0, 0.5, 0.75, 1, seq(1.5, depth, by = 0.5)))))
  expect_equal(xs(interval = depth * 2, position = 0.01), c(0, 0.01))
  expect_equal(xs(interval = depth * 2), 0)
  expect_equal(xs(interval = 0.1), 0.1 * (0:floor(depth / 0.1 + 1e-9)))
  for (bad in list(0, -1, NA_real_, Inf, c(1, 2), "a")) {
    expect_error(add_scale_grid(x, interval = bad), "interval", info = format(bad))
  }
  expect_error(add_scale_grid(x, interval = depth / 1000), "more than 500")
  circ <- grid_tree("circular")
  d <- max(circ$layout_data$r)
  g <- grid_data(add_scale_grid(circ, interval = d / 2.5), "GeomPath")
  expect_equal(sort(unique(round(sqrt(g$x^2 + g$y^2), 8))), round(c(d / 2.5, d * 2 / 2.5), 8))
})

test_that("interval ticks follow shifted and reversed label values", {
  x <- grid_tree("rectangular")
  depth <- max(x$layout_data$r)
  vals <- seq(ceiling(100 / 0.5) * 0.5, floor((100 + depth) / 0.5) * 0.5, by = 0.5)
  g <- add_scale_grid(x, interval = 0.5, time = "age", reference = 100)
  expect_equal(grid_data(g, "GeomText")$label, format(vals, trim = TRUE))
  expect_equal(grid_data(g, "GeomSegment")$x, depth - (vals - 100))
  r <- add_scale_grid(x, interval = 0.5, time = "age", reference = 100, reverse = TRUE)
  expect_equal(grid_data(r, "GeomSegment")$x, vals - 100)
  reg <- Filter(function(l) identical(l$type, "scale_grid"), r$layers)
  expect_equal(reg[[1]]$params$interval, 0.5)
})

test_that("labels can be turned off or supplied", {
  x <- grid_tree("rectangular")
  none <- add_scale_grid(x, position = c(0.2, 0.4), labels = FALSE)
  expect_null(grid_data(none, "GeomText"))
  custom <- add_scale_grid(x, position = c(0.2, 0.4), labels = c("a", "b"))
  expect_equal(grid_data(custom, "GeomText")$label, c("a", "b"))
  expect_error(add_scale_grid(x, position = c(0.2, 0.4), labels = "a"), "one element per grid line")
  expect_error(add_scale_grid(x, labels = NA), "labels")
})

test_that("line style reaches the layer; invalid style is rejected", {
  x <- add_scale_grid(grid_tree("rectangular"), color = "red", linewidth = 1.2,
                      linetype = "dotted", alpha = 0.3, label_color = "blue", fontsize = 9)
  seg <- Filter(function(l) inherits(l$geom, "GeomSegment") && "value" %in% names(l$data), x$plot$layers)[[1]]
  expect_equal(seg$aes_params$colour, "red")
  expect_equal(seg$aes_params$linewidth, 1.2)
  expect_equal(seg$aes_params$linetype, "dotted")
  expect_equal(seg$aes_params$alpha, 0.3)
  txt <- Filter(function(l) inherits(l$geom, "GeomText"), x$plot$layers)[[1]]
  expect_equal(txt$aes_params$colour, "blue")
  expect_equal(txt$aes_params$size, 9 / ggplot2::.pt)
  base <- grid_tree("rectangular")
  expect_error(add_scale_grid(base, color = "not-a-color"), "color")
  expect_error(add_scale_grid(base, linewidth = -1), "linewidth")
  expect_error(add_scale_grid(base, alpha = 2), "alpha")
  expect_error(add_scale_grid(base, linetype = "wavy"), "line type")
  expect_error(add_scale_grid(base, extent = "page"))
  blank <- add_scale_grid(base, linetype = "blank")
  expect_null(grid_data(blank, "GeomSegment"))
})

test_that("grid is the lowest layer by default and keeps indexes of the other layers valid", {
  x <- grid_tree("rectangular") |> add_tip_labels() |> add_node_points() |> add_scale_grid()
  expect_equal(x$layers[[1]]$type, "scale_grid")
  expect_equal(x$layers[[2]]$type, "tree")
  expect_true(inherits(x$plot$layers[[1]]$geom, "GeomSegment") && "value" %in% names(x$plot$layers[[1]]$data))
  idx <- x$tip_label_params$layer_index
  expect_s3_class(x$plot$layers[[idx]]$geom, "GeomText")
  expect_identical(x$plot$layers[[idx]], x$tip_label_params$layer)
  for (i in x$branch_layers) {
    expect_true(inherits(x$plot$layers[[i]]$geom, c("GeomSegment", "GeomPath")))
    expect_false("value" %in% names(x$plot$layers[[i]]$data))
  }
  dashed <- adjust_branch_line(x, "dotted")
  seg <- dashed$plot$layers[[x$branch_layers[1]]]
  expect_equal(seg$aes_params$linetype, "dotted")
  grid_seg <- dashed$plot$layers[[1]]
  expect_equal(grid_seg$aes_params$linetype, "dashed")
  expect_silent(ggplot2::ggplot_build(x$plot))

  top <- grid_tree("rectangular") |> add_tip_labels() |> add_scale_grid(to_bottom = FALSE)
  expect_equal(top$layers[[length(top$layers)]]$type, "scale_grid")
  expect_true("value" %in% names(top$plot$layers[[length(top$plot$layers)]]$data) ||
                inherits(top$plot$layers[[length(top$plot$layers)]]$geom, "GeomText"))
})

test_that("every supported layout renders", {
  for (layout in c("rectangular", "slanted", "dendrogram", "circular", "fan", "radial",
                   "inward_circular", "ellipse", "roundrect")) {
    x <- grid_tree(layout) |> add_tip_labels() |> add_scale_grid()
    expect_silent(ggplot2::ggplot_build(x$plot))
  }
})

test_that("grid works on collapsed trees and with extra layers", {
  set.seed(5)
  tr <- ape::rtree(60)
  x <- taijitree(tr, verbose = FALSE) |> add_circular_tree(collapse_nodes = 70L) |> add_scale_grid()
  expect_s3_class(ggplot2::ggplot_build(x$plot), "ggplot_built")
})

test_that("show_webgl layer payload carries the grid settings", {
  skip_if_not_installed("jsonlite")
  x <- grid_tree("circular") |> add_scale_grid(position = c(0.5, 1), color = "red", linetype = "dotted",
                                               label_position = "left", extent = "panel", labels = FALSE)
  layers <- webgl_layers(x)
  grid <- layers[[which(vapply(layers, function(l) identical(l$type, "scale_grid"), logical(1)))]]
  expect_equal(grid$params$position, I(c(0.5, 1)))
  expect_equal(grid$params$color, "#FF0000")
  expect_equal(grid$params$colorRgba, c(255, 0, 0, 255))
  expect_equal(grid$params$linetype, "dotted")
  expect_equal(grid$params$labelPosition, "left")
  expect_equal(grid$params$extent, "panel")
  expect_false(grid$params$labels)
  expect_equal(grid$params$labelColor, "#666666")
  expect_equal(layers[[1]]$type, "scale_grid")
})

test_that("apply_webgl_config() rebuilds the grid like the R call", {
  skip_if_not_installed("jsonlite")
  set.seed(3)
  tr <- ape::rtree(30)
  cfg <- function(layout, layers, ...) {
    list(version = 4, source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
         layout = layout, openAngle = 15,
         collapse = list(nodes = list(), shape = "max", height = list(rel = 1)), layers = layers, ...)
  }
  grid <- list(type = "scale_grid", visible = TRUE, params = list(
    position = list(0.5, 1), labels = TRUE, extent = "panel", color = "#FF0000", colorRgba = c(255, 0, 0, 255),
    linewidth = 1, linetype = "dotted", alpha = 0.5, labelPosition = "left", fontsize = 8,
    labelColor = "#000000"))
  for (layers in list(list(grid, list(type = "tree")), list(list(type = "tree"), grid))) {
    below <- identical(layers[[1]]$type, "scale_grid")
    g <- apply_webgl_config(taijitree(tr), jsonlite::toJSON(cfg("circular", layers), auto_unbox = TRUE))
    ref <- taijitree(tr) |> add_circular_tree() |>
      add_scale_grid(position = c(0.5, 1), extent = "panel", color = "#FF0000", linewidth = 1,
                     linetype = "dotted", alpha = 0.5, label_position = "left", fontsize = 8,
                     label_color = "#000000", to_bottom = below)
    expect_identical(vapply(g$layers, function(l) l$type, ""), vapply(ref$layers, function(l) l$type, ""))
    expect_equal(grid_data(g, "GeomPath"), grid_data(ref, "GeomPath"))
    expect_equal(grid_data(g, "GeomText"), grid_data(ref, "GeomText"))
  }
  expect_message(apply_webgl_config(taijitree(tr), jsonlite::toJSON(
    cfg("ape", list(list(type = "tree"), grid)), auto_unbox = TRUE)), "scale grid")
})

time_tree <- function(heterochronous = FALSE, with_height = TRUE) {
  testthat::skip_if_not_installed("treeio")
  set.seed(3)
  tr <- ape::rcoal(12)
  if (heterochronous) tr$edge.length[tr$edge[, 2] <= 12][1:4] <-
    tr$edge.length[tr$edge[, 2] <= 12][1:4] * 0.6
  depth <- ape::node.depth.edgelength(tr)
  if (!with_height) return(tr)
  new("treedata", phylo = tr,
      data = tibble::tibble(node = seq_along(depth),
                            height = max(depth) - depth))
}

test_that("time axes label by value and keep grid geometry fixed", {
  tr <- time_tree()
  p <- taijitree(tr, verbose = FALSE) |> add_tree()
  depth <- max(p$layout_data$r)
  ax <- resolve_time_axis(p, "auto")
  expect_identical(ax$mode, "age")
  forward <- scale_grid_geometry(p, NULL, "tree", NULL, resolve_time_axis(p, "branch"))
  expect_equal(forward$lines$x, forward$lines$value)
  age <- scale_grid_geometry(p, NULL, "tree", NULL, ax)
  expect_equal(age$lines$x, depth - age$lines$value)
  expect_equal(age$labels$label, format(age$labels$value, trim = TRUE))
  rev_age <- scale_grid_geometry(p, NULL, "tree", NULL,
                                 resolve_time_axis(p, "auto", reverse = TRUE))
  expect_equal(rev_age$lines$x, rev_age$lines$value)

  # Reversing the ticks only changes labels: values at the same geometric positions mirror each other.
  b <- resolve_time_axis(p, "branch", reverse = TRUE)
  expect_equal(b$to_value(c(0, depth)), c(depth, 0))
  pos <- scale_grid_geometry(p, c(0, depth / 2, depth), "tree", NULL, b)
  expect_equal(pos$lines$x, c(depth, depth / 2, 0))
  q <- add_scale_grid(p, time = "age", reverse = TRUE)
  expect_identical(q$layout_data, p$layout_data)
})

test_that("calendar and age axes use the reference and the deepest tip", {
  p <- taijitree(time_tree(TRUE), verbose = FALSE) |> add_tree()
  depth <- max(p$layout_data$r)
  cal <- resolve_time_axis(p, "calendar", reference = 2020)
  expect_equal(cal$to_value(c(0, depth)), c(2020 - depth, 2020))
  expect_equal(cal$to_depth(2020), depth)
  tips_deepest <- which.max(p$layout_data$r)
  expect_equal(cal$to_value(p$layout_data$r[tips_deepest]), 2020)
  shallow <- p$layout_data$r[p$layout_data$isTip] < depth - 1e-8
  expect_true(any(shallow))
  age <- resolve_time_axis(p, "age", reference = 100)
  expect_equal(age$to_value(depth), 100)
  expect_equal(age$to_value(0), 100 + depth)
  g <- scale_grid_geometry(p, c(2000, 2020), "tree", NULL, cal)
  expect_equal(g$lines$x, cal$to_depth(c(2000, 2020)))
})

test_that("a time tree is only assumed from reliable metadata", {
  plain <- taijitree(ape::rcoal(10), verbose = FALSE) |> add_tree()
  expect_identical(resolve_time_axis(plain, "auto")$mode, "branch")
  expect_false(plain$layout_data |> (\(d) "height" %in% names(d))())
  expect_error(resolve_time_axis(plain, "auto", reference = 1),
               "no reliable time metadata")
  expect_error(resolve_time_axis(plain, "calendar"), "needs `reference`")
  expect_error(resolve_time_axis(plain, "branch", reference = 1), "applies to")

  # A height inconsistent with the branch lengths is not taken as time metadata.
  tr <- time_tree(with_height = FALSE)
  skip_if_not_installed("treeio")
  bad <- new("treedata", phylo = tr,
             data = tibble::tibble(node = seq_len(ape::Ntip(tr) + tr$Nnode),
                                   height = rep(5, ape::Ntip(tr) + tr$Nnode)))
  pb <- taijitree(bad, verbose = FALSE) |> add_tree()
  expect_false(time_tree_detected(pb))
  expect_identical(resolve_time_axis(pb, "auto")$mode, "branch")

  # Non-original branch lengths must not be taken as years.
  clado <- taijitree(time_tree(), branch.length = "none", verbose = FALSE) |>
    add_tree()
  expect_false(time_tree_detected(clado))
  expect_error(resolve_time_axis(clado, "age"), "own branch lengths")
  expect_error(resolve_time_axis(plain, "age", reverse = NA), "reverse")
})

test_that("time axes work in the polar layouts and add a unit label", {
  tr <- time_tree()
  for (builder in list(add_circular_tree, add_fan_tree, add_inward_circular_tree)) {
    p <- taijitree(tr, verbose = FALSE) |> builder() |>
      add_scale_grid(time = "age", reverse = TRUE, unit = "Ma")
    layout <- p$layout
    ax <- resolve_time_axis(p, "age", reverse = TRUE, unit = "Ma")
    g <- scale_grid_geometry(p, NULL, "tree", NULL, ax)
    depth <- max(p$layout_data$r)
    rho <- if (layout == "inward_circular") 1.25 * depth - ax$to_depth(g$labels$value) else ax$to_depth(g$labels$value)
    expect_equal(sqrt(g$labels$x^2 + g$labels$y^2), rho)
    expect_equal(g$unit$label, "Ma")
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |>
    add_scale_grid(unit = "Ma", time = "age")
  texts <- vapply(p$plot$layers, function(l) inherits(l$geom, "GeomText"), logical(1))
  expect_equal(sum(texts), 2)
})

test_that("label offsets move only the label text", {
  base <- add_scale_grid(grid_tree("rectangular"), position = c(0.5, 1), unit = "Ma")
  moved <- add_scale_grid(grid_tree("rectangular"), position = c(0.5, 1), unit = "Ma",
                          label_offset_x = 4, label_offset_y = -6)
  texts <- function(p) Filter(function(l) inherits(l$geom, "GeomText"), p$plot$layers)
  expect_false(any(vapply(texts(base), function(l) inherits(l$geom, "GeomTaijitreeShiftText"), logical(1))))
  shifted <- Filter(function(l) inherits(l$geom, "GeomTaijitreeShiftText"), moved$plot$layers)
  expect_length(shifted, 2)
  expect_equal(shifted[[1]]$geom_params$dx, 4)
  expect_equal(shifted[[1]]$geom_params$dy, -6)
  expect_identical(grid_data(base, "GeomSegment"), grid_data(moved, "GeomSegment"))
  expect_identical(texts(base)[[1]]$data, shifted[[1]]$data)
  expect_equal(moved$layers[[1]]$params$label_offset_x, 4)
  expect_no_error(ggplot2::ggplotGrob(moved$plot))
  zero <- add_scale_grid(grid_tree("rectangular"), label_offset_x = 0, label_offset_y = 0)
  expect_false(any(vapply(zero$plot$layers, function(l) inherits(l$geom, "GeomTaijitreeShiftText"), logical(1))))
  for (bad in list(NA_real_, Inf, "1", c(1, 2))) {
    expect_error(add_scale_grid(grid_tree("rectangular"), label_offset_x = bad), "label_offset_x")
  }
})

test_that("grid range covers collapsed clades", {
  x <- grid_tree("rectangular", collapse_nodes = 30)
  g <- scale_grid_geometry(x, NULL, "tree", NULL, resolve_time_axis(x, "branch"))
  expect_lte(min(g$lines$y), min(x$collapse_data$y, na.rm = TRUE))
  expect_lte(max(g$lines$yend), max(x$layout_data$y, x$collapse_data$y, na.rm = TRUE) + 1e-9)
  expect_gte(max(g$lines$yend), max(x$collapse_data$y, na.rm = TRUE))
})
