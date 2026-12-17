rd_fixture <- function(n = 12, seed = 5) {
  set.seed(seed)
  tree <- ape::rtree(n)
  tree$tip.label <- paste0("s", seq_len(n))
  raw <- data.frame(label = rep(tree$tip.label, each = 15), y = round(rnorm(15 * n), 3),
                    grp = rep(sample(c("A", "B", "C"), n, TRUE), each = 15))
  grid <- seq(-3, 3, length.out = 21)
  curve <- data.frame(label = rep(tree$tip.label, each = 21), x = rep(grid, n),
                      d = rep(dnorm(grid), n), n = rep(seq_len(n) + 4, each = 21))
  list(tree = tree, raw = raw, curve = curve)
}

rd_base <- function(fx, layout = "rectangular", ...) {
  x <- taijitree(fx$tree, verbose = FALSE)
  suppressMessages(do.call(paste0("add_", layout, "_tree"), list(x, show_all_tip = TRUE, ...)))
}

rd_entry <- function(p) p$layers[[length(p$layers)]]
rd_frame <- function(p, slot) {
  e <- rd_entry(p)
  p$plot$layers[[e$params$layer_index[[slot]]]]$data
}

test_that("densities, points and scaling match add_extra_violin()", {
  fx <- rd_fixture()
  ridge <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, scale = "area")
  violin <- rd_base(fx) |> add_extra_violin(value = y, data = fx$raw, scale = "area")
  expect_equal(rd_entry(ridge)$params$curves, rd_entry(violin)$params$curves)
  few <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, points = 16, trim = FALSE, bw = 0.4)
  cv <- rd_entry(few)$params$curves
  expect_equal(as.integer(table(cv$node)), rep(16L, 12))
  y1 <- fx$raw$y[fx$raw$label == "s1"]
  expect_equal(range(cv$y[cv$node == 1]), range(y1) + c(-1.2, 1.2))
  width <- rd_entry(rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw))$params$curves
  expect_equal(as.numeric(tapply(width$violinwidth, width$node, max)), rep(1, 12))
  pre <- rd_base(fx) |> add_extra_ridge(data = fx$curve, stats = c(y = "x", density = "d", n = "n"),
                                         scale = "count")
  pc <- rd_entry(pre)$params$curves
  expect_equal(max(pc$violinwidth[pc$node == 12]), 1)
  expect_equal(max(pc$violinwidth[pc$node == 1]), 5 / 16)
  expect_warning(rd_base(fx) |> add_extra_ridge(data = fx$curve, stats = c(y = "x", density = "d"),
                                                points = 32), "points.*ignored")
})

test_that("raw values and the equivalent precomputed curve give the same ridge", {
  fx <- rd_fixture()
  raw <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, points = 50, draw_quantiles = 0.5)
  cv <- rd_entry(raw)$params$curves
  pre <- rd_base(fx) |> add_extra_ridge(data = data.frame(label = fx$tree$tip.label[cv$node], x = cv$y,
                                                          d = cv$density),
                                        stats = c(y = "x", density = "d"), draw_quantiles = 0.5)
  expect_equal(rd_entry(pre)$params$curves$violinwidth, cv$violinwidth)
  expect_equal(rd_entry(pre)$params$quantile_rows, rd_entry(raw)$params$quantile_rows)
  expect_equal(rd_frame(pre, "main"), rd_frame(raw, "main"))
})

test_that("height and side place the curve above, below or around the baseline", {
  fx <- rd_fixture()
  for (side in c("positive", "negative", "both")) {
    p <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, height = 2, side = side)
    curve <- rd_frame(p, "contour")
    axis <- extra_tip_axis(p)
    off <- curve$y[curve$.node == 1] - axis$pos[match(1L, axis$node)]
    peak <- switch(side, positive = c(0, 2), negative = c(-2, 0), both = c(-1, 1))
    expect_equal(c(min(off, 0), max(off, 0)), peak, tolerance = 1e-9, info = side)
  }
  base <- rd_frame(rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw), "baseline")
  expect_equal(length(unique(base$group)), 12L)
  plain <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, baseline = FALSE)
  expect_false("baseline" %in% names(rd_entry(plain)$params$layer_index))
})

test_that("quantile lines join the baseline and the curve at the curve's quantiles", {
  fx <- rd_fixture()
  p <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, draw_quantiles = c(0.25, 0.5, 0.75),
                                      height = 1)
  e <- rd_entry(p)$params
  q <- e$quantile_rows
  cv <- e$curves[e$curves$node == 1, ]
  expect_equal(q$y[q$node == 1], extra_violin_quantiles(cv$y, cv$density, c(0.25, 0.5, 0.75)))
  seg <- rd_frame(p, "quantile")
  axis <- extra_tip_axis(p)
  pos <- axis$pos[match(1L, axis$node)]
  first <- seg[seg$group == 1L, ]
  expect_equal(first$y[1], pos)
  expect_equal(first$y[2] - pos, q$width[1], tolerance = 1e-9)
  # the area below the drawn curve between the outer quantiles holds half of the density
  inside <- cv$y >= q$y[1] & cv$y <= q$y[3]
  total <- sum(diff(cv$y) * (head(cv$density, -1) + tail(cv$density, -1)) / 2)
  expect_gt(sum(diff(cv$y[inside]) * (head(cv$density[inside], -1) + tail(cv$density[inside], -1)) / 2) / total, 0.45)
})

test_that("gradients shade the fixed or mapped colour towards white, before alpha", {
  fx <- rd_fixture()
  expect_equal(extra_ridge_shade("#4682B4", c(1, 0)), c("#4682B4", "#B5CDE1"))
  p <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, gradient = "value", alpha = 0.4)
  shade <- unique(rd_frame(p, "main")$.shade)
  expect_gt(length(shade), 4L)
  expect_true(all(shade %in% extra_ridge_shade("#4682B4", seq(0, 15) / 15)))
  dens <- rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, gradient = "density", fill = grp)
  built <- ggplot2::ggplot_build(dens$plot)
  main <- built$data[[rd_entry(dens)$params$layer_index[["main"]]]]
  expect_equal(unique(main$alpha), 0.7)
  key <- built$data[[rd_entry(dens)$params$layer_index[["key"]]]]
  expect_setequal(key$fill, unique(extra_ridge_base(rd_entry(dens)$params$fill,
                                                    rd_entry(dens)$params$records$.fill)))
  none <- rd_frame(rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, fill = grp), "main")
  expect_equal(length(unique(none$group)), 12L)
})

test_that("polar layouts, collapsing and the fan opening keep one ridge per visible tip", {
  fx <- rd_fixture()
  for (layout in c("circular", "fan", "radial", "inward_circular", "dendrogram", "slanted", "ellipse", "roundrect")) {
    p <- rd_base(fx, layout) |> add_extra_ridge(value = y, data = fx$raw, axis = TRUE, grid = TRUE)
    expect_equal(length(unique(rd_frame(p, "contour")$group)), 12L, info = layout)
  }
  fan <- rd_base(fx, "fan", open_angle = 90) |> add_extra_ridge(value = y, data = fx$raw, height = 0.9)
  poly <- rd_frame(fan, "main")
  axis <- extra_tip_axis(fan)
  d <- (atan2(poly$y, poly$x) - min(axis$pos)) %% (2 * pi)
  reach <- diff(range(axis$pos)) + 0.9 * 2 * axis$half
  expect_true(all(d <= reach + 1e-6 | d >= 2 * pi - 1e-6))
  tree <- fx$tree
  inner <- ape::getMRCA(tree, c("s1", "s2"))
  hidden <- length(ape::extract.clade(tree, inner)$tip.label)
  col <- rd_base(fx, "rectangular", collapse_nodes = inner) |> add_extra_ridge(value = y, data = fx$raw)
  expect_equal(length(unique(rd_frame(col, "contour")$group)), 12L - hidden)
})

test_that("unrooted layouts draw the ridges in a panel in tree order", {
  fx <- rd_fixture()
  p <- rd_base(fx, "ape") |> add_extra_ridge(value = y, data = fx$raw, axis = TRUE)
  expect_identical(rd_entry(p)$params$placement, "panel")
  lab <- rd_frame(p, "labels")
  edge <- ape::reorder.phylo(fx$tree, "cladewise")$edge
  order <- fx$tree$tip.label[edge[edge[, 2] <= 12, 2]]
  expect_equal(lab$label[order(-lab$y)], order)
  expect_gt(min(rd_frame(p, "main")$x), max(p$layout_data$x))
  for (layout in c("equal_angle", "daylight")) {
    q <- rd_base(fx, layout) |> add_extra_ridge(value = y, data = fx$raw)
    expect_equal(nrow(rd_frame(q, "labels")), 12L, info = layout)
  }
  expect_error(rd_base(fx) |> add_extra_ridge(value = y, data = fx$raw, placement = "panel"), "unrooted")
  expect_error(rd_base(fx, "ape") |> add_extra_ridge(value = y, data = fx$raw, placement = "track"),
               "does not support")
  heat <- data.frame(label = fx$tree$tip.label, v = seq_len(12))
  both <- rd_base(fx) |> add_extra_heatmap(data = heat, columns = "v") |>
    add_extra_ridge(value = y, data = fx$raw)
  expect_equal(rd_entry(both)$params$track, 2L)
})

test_that("invalid input is reported", {
  fx <- rd_fixture()
  b <- rd_base(fx)
  expect_error(add_extra_ridge(b, data = fx$raw), "needs `value`")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, height = 0), "height")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, points = 1), "points")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, points = 10.5), "points")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, side = "up"), "side")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, gradient = "x"), "gradient")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, adjust = 0), "adjust")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, bw = -1), "bw")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, draw_quantiles = 1), "draw_quantiles")
  expect_error(add_extra_ridge(b, value = y, data = fx$raw, color = grp), "same column")
  bad <- fx$curve
  bad$d[3] <- -1
  expect_error(add_extra_ridge(b, data = bad, stats = c(y = "x", density = "d")), "negative")
  bad$d[3] <- NA
  expect_error(add_extra_ridge(b, data = bad, stats = c(y = "x", density = "d")), "non-finite")
  expect_error(add_extra_ridge(b, data = fx$curve, stats = c(y = "x", density = "d"), scale = "count"),
               "sample size")
  few <- fx$raw[!(fx$raw$label == "s2" & duplicated(fx$raw$label)), ]
  expect_warning(add_extra_ridge(b, value = y, data = few), "dropped: \"s2\"")
  expect_warning(add_extra_ridge(b, value = y, data = fx$raw, limits = c(-0.5, 0.5)), "cut at the limits")
})

test_that("the Studio parameters carry every setting and the configuration rebuilds the layer", {
  fx <- rd_fixture()
  p <- rd_base(fx) |>
    add_extra_ridge(value = y, data = fx$raw, fill = grp, color = grp, points = 64, height = 1.4,
                    side = "both", baseline = FALSE, gradient = "density", draw_quantiles = 0.5,
                    linetype = "dashed", alpha = 0.5, saturation = 0.8, axis = TRUE)
  l <- Filter(function(l) l$type == "extra_ridge", show_webgl(p)$x$layers)[[1]]$params
  expect_equal(l[c("points", "height", "side", "baseline", "gradient", "placement", "linetype", "fillField",
                   "colorField", "alpha", "saturation")],
               list(points = 64L, height = 1.4, side = "both", baseline = FALSE, gradient = "density",
                    placement = "auto", linetype = "dashed", fillField = "grp", colorField = "grp",
                    alpha = 0.5, saturation = 0.8))
  st <- list(data = "d1", treeBy = "label", value = "y", points = 64, height = 1.4, side = "both",
             baseline = FALSE, gradient = "density", drawQuantiles = list(0.5), fillField = "grp",
             colorField = "grp", linetype = "dashed", alpha = 0.5, saturation = 0.8, axis = TRUE,
             placement = "auto")
  tables <- list(d1 = list(columns = lapply(names(fx$raw), function(nm) {
    list(name = nm, type = if (is.numeric(fx$raw[[nm]])) "num" else "chr", values = as.list(fx$raw[[nm]]))
  }), nrow = nrow(fx$raw)))
  q <- suppressMessages(webgl_add_extra(rd_base(fx), "extra_ridge", st, tables))
  a <- rd_entry(q)$params
  b <- rd_entry(p)$params
  for (k in c("points", "height", "side", "baseline", "gradient", "linetype", "alpha", "saturation",
              "draw_quantiles", "curves")) {
    expect_equal(a[[k]], b[[k]], info = k)
  }
})
