lb_fixture <- function(n = 16, seed = 5) {
  set.seed(seed)
  tree <- ape::rtree(n)
  tree$tip.label <- paste0("s", seq_len(n))
  gc <- data.frame(label = tree$tip.label, gc = round(runif(n, 0.3, 0.6), 3))
  raw <- data.frame(label = rep(tree$tip.label, each = 9), y = round(rnorm(9 * n), 3),
                    grp = rep(sample(c("A", "B"), n, TRUE), each = 9))
  list(tree = tree, gc = gc, raw = raw)
}

lb_layer <- function(p, type, slot = "main", k = 1) {
  idx <- which(vapply(p$layers, function(l) l$type == type, logical(1)))[k]
  params <- p$layers[[idx]]$params
  i <- params$layer_index[[slot]]
  list(raw = p$plot$layers[[i]]$data, built = ggplot2::ggplot_build(p$plot)$data[[i]],
       params = params)
}

test_that("boxplot has a visible legend and can hide it", {
  fx <- lb_fixture()
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE)
  p <- base |> add_extra_boxplot(value = y, data = fx$raw)
  built <- ggplot2::ggplot_build(p$plot)
  expect_true("fill" %in% built$plot$scales$get_scales("fill")$aesthetics)
  expect_true(any(grepl("guide-box", ggplot2::ggplotGrob(p$plot)$layout$name)))
  hidden <- p |> adjust_legend_guide("y", show = FALSE)
  expect_true(all(vapply(ggplot2::ggplotGrob(hidden$plot)$grobs[grepl("guide-box", ggplot2::ggplotGrob(hidden$plot)$layout$name)],
                         function(g) inherits(g, "zeroGrob"), logical(1))))
})

test_that("tip lines follow the layout's tip order, not the row order", {
  fx <- lb_fixture()
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE)
  a <- base |> add_extra_tip_connect_line(value = gc, data = fx$gc)
  b <- base |> add_extra_tip_connect_line(value = gc, data = fx$gc[sample(nrow(fx$gc)), ])
  expect_equal(lb_layer(a, "extra_line")$raw, lb_layer(b, "extra_line")$raw)
  d <- lb_layer(a, "extra_line")$raw
  # One path through all tips, ascending in tip position (y), values projected onto the track.
  expect_equal(length(unique(d$.path)), 1)
  expect_equal(d$y, sort(d$y))
  tips <- a$layout_data[a$layout_data$isTip, ]
  want <- fx$gc$gc[match(tips$label[order(tips$y)], fx$gc$label)]
  lim <- lb_layer(a, "extra_line")$params$track_limits
  tr <- extra_track_layout(a, extra_tip_axis(a))[["1"]]
  expect_equal(d$x, tr$r0 + (want - lim[1]) / diff(lim) * (tr$r1 - tr$r0))
})

test_that("missing values break or are skipped; limits clip; groups and colours", {
  fx <- lb_fixture()
  g <- fx$gc
  g$gc[c(3, 8)] <- NA
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE)
  brk <- lb_layer(base |> add_extra_tip_connect_line(value = gc, data = g), "extra_line")$raw
  con <- lb_layer(base |> add_extra_tip_connect_line(value = gc, data = g, na_action = "connect"),
                  "extra_line")$raw
  expect_gt(length(unique(brk$.path)), 1)
  expect_equal(length(unique(con$.path)), 1)
  expect_equal(nrow(con), 14)
  expect_warning(
    clip <- base |> add_extra_tip_connect_line(value = gc, data = fx$gc, limits = c(0.3, 0.45)),
    "outside the track limits"
  )
  expect_true(all(lb_layer(clip, "extra_line")$raw$x <= extra_track_layout(clip, extra_tip_axis(clip))[["1"]]$r1 + 1e-9))

  long <- data.frame(label = rep(fx$tree$tip.label, 2), metric = rep(c("gc", "at"), each = 16),
                     v = runif(32))
  m <- base |> add_extra_tip_connect_line(value = v, data = long, group = metric, color = metric,
                                          palette = c("#FF0000", "#0000FF"))
  e <- lb_layer(m, "extra_line")
  expect_equal(length(unique(e$raw$.path)), 2)
  expect_setequal(toupper(unique(e$built$colour)), c("#FF0000", "#0000FF"))
  expect_equal(m$plot$scales$get_scales("colour")$name, "metric")
  expect_error(base |> add_extra_tip_connect_line(value = v, data = long), "one value per tip")
  expect_error(base |> add_extra_tip_connect_line(value = v, data = long, group = metric, color = v),
               "categorical")
  long$k <- sample(c("p", "q"), 32, TRUE)
  expect_error(base |> add_extra_tip_connect_line(value = v, data = long, group = metric, color = k),
               "constant within each")
  expect_error(base |> add_extra_tip_connect_line(value = label, data = fx$gc), "numeric")
  expect_error(base |> add_extra_tip_connect_line(value = gc, data = fx$gc, na_action = "drop"),
               "na_action")
})

test_that("closed lines wrap in circular and radial layouts only; fan never crosses its opening", {
  fx <- lb_fixture()
  for (lay in c("circular", "radial")) {
    fn <- get(paste0("add_", lay, "_tree"))
    p <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |> fn(show_all_tip = TRUE))
    open <- lb_layer(p |> add_extra_tip_connect_line(value = gc, data = fx$gc), "extra_line")$raw
    shut <- lb_layer(p |> add_extra_tip_connect_line(value = gc, data = fx$gc, closed = TRUE),
                     "extra_line")$raw
    expect_gt(nrow(shut), nrow(open))
    expect_equal(unlist(shut[nrow(shut), c("x", "y")]), unlist(shut[1, c("x", "y")]),
                 tolerance = 1e-9, info = lay)
  }
  fan <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |> add_fan_tree(show_all_tip = TRUE))
  expect_warning(f <- fan |> add_extra_tip_connect_line(value = gc, data = fx$gc, closed = TRUE),
                 "left open")
  expect_equal(lb_layer(f, "extra_line")$raw,
               lb_layer(fan |> add_extra_tip_connect_line(value = gc, data = fx$gc), "extra_line")$raw)
  for (lay in c("ape")) {
    q <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |> (get(paste0("add_", lay, "_tree")))())
    expect_error(q |> add_extra_tip_connect_line(value = gc, data = fx$gc), "does not support")
    expect_error(q |> add_extra_boxplot(value = y, data = fx$raw), "does not support")
  }
})

test_that("raw boxplots use ggplot2's stat_boxplot statistics and draw no raw points", {
  fx <- lb_fixture()
  raw <- fx$raw
  raw$y[c(3, 50)] <- c(9, -8)
  p <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE) |>
    add_extra_boxplot(value = y, data = raw, coef = 1.5)
  r <- lb_layer(p, "extra_boxplot")$params$records
  for (lab in c("s1", "s6", "s9")) {
    v <- match(lab, fx$tree$tip.label)
    ref <- ggplot2:::StatBoxplot$compute_group(data.frame(y = raw$y[raw$label == lab], x = 1),
                                               scales = NULL, coef = 1.5)
    row <- r[r$node == v, ]
    expect_equal(c(row$ymin, row$lower, row$middle, row$upper, row$ymax),
                 c(ref$ymin, ref$lower, ref$middle, ref$upper, ref$ymax), info = lab)
    o <- lb_layer(p, "extra_boxplot")$params$outlier_values
    expect_equal(sort(o$value[o$node == v]), sort(ref$outliers[[1]]), info = lab)
  }
  # Outliers are the only points drawn: one per outlier value.
  pts <- lb_layer(p, "extra_boxplot", "outlier")$raw
  expect_equal(nrow(pts), nrow(lb_layer(p, "extra_boxplot")$params$outlier_values))
  none <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE) |>
    add_extra_boxplot(value = y, data = raw, outliers = FALSE)
  expect_false("outlier" %in% names(lb_layer(none, "extra_boxplot")$params$layer_index))
})

test_that("the grouped box statistics equal ggplot2's StatBoxplot for random groups", {
  set.seed(8)
  for (i in 1:120) {
    n <- sample(1:12, 1)
    y <- round(rnorm(n), 1)
    if (runif(1) < 0.3) y <- c(y, 9)
    coef <- sample(c(0, 1, 1.5, 3), 1)
    ref <- ggplot2:::StatBoxplot$compute_group(data.frame(y = y, x = 1), scales = NULL, coef = coef)
    got <- extra_box_stats(y, rep(1L, length(y)), 1L, coef)
    expect_equal(unname(got$stats[1, ]), c(ref$ymin, ref$lower, ref$middle, ref$upper, ref$ymax))
    expect_equal(sort(got$outliers$value), sort(ref$outliers[[1]]))
  }
  # Several groups at once give the same as one at a time.
  y <- rnorm(60)
  g <- sample(1:7, 60, TRUE)
  all <- extra_box_stats(y, g, 7L, 1.5)
  for (k in 1:7) expect_equal(all$stats[k, ], extra_box_stats(y[g == k], rep(1L, sum(g == k)), 1L, 1.5)$stats[1, ])
})

test_that("boxes, whiskers, caps and medians align with their tips", {
  fx <- lb_fixture()
  p <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE) |>
    add_extra_boxplot(value = y, data = fx$raw, box_width = 0.5, linewidth = 0.3)
  e <- lb_layer(p, "extra_boxplot")
  tips <- p$layout_data[p$layout_data$isTip, ]
  box <- e$raw
  y <- tips$y[match(box$.node, tips$node)]
  expect_equal((box$ymin + box$ymax) / 2, y)
  expect_equal(box$ymax - box$ymin, rep(0.5, nrow(box)))
  st <- lb_layer(p, "extra_boxplot", "staple")$raw
  w <- tapply(st$y, st$group, function(v) diff(range(v)))
  expect_equal(as.numeric(w), rep(0.5 * 0.8, length(w)))
  wh <- lb_layer(p, "extra_boxplot", "whisker")$raw
  expect_true(all(wh$y == wh$yend))
  expect_equal(lb_layer(p, "extra_boxplot", "median")$built$linewidth[1], 0.6)
  expect_equal(lb_layer(p, "extra_boxplot", "staple")$built$linewidth[1], 0.3)
  # tidyplots look: fill alpha, opaque lines, solid outlier points of size 0.5 in the line colour.
  expect_equal(unique(e$built$colour), "grey30")
  o <- lb_layer(p, "extra_boxplot", "outlier")$built
  if (nrow(o) > 0) {
    expect_equal(unique(o$shape), 19)
    expect_equal(unique(o$size), 0.5)
  }
  circ <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |> add_circular_tree(show_all_tip = TRUE)) |>
    add_extra_boxplot(value = y, data = fx$raw)
  cb <- lb_layer(circ, "extra_boxplot")$raw
  th <- atan2(cb$y, cb$x)
  centre <- tapply(seq_along(th), cb$group, function(i) {
    a <- th[i]
    a <- a[1] + ((a - a[1] + pi) %% (2 * pi)) - pi
    mean(range(a))
  })
  node <- tapply(cb$.node, cb$group, `[`, 1)
  tips <- circ$layout_data[circ$layout_data$isTip, ]
  want <- tips$theta[match(node, tips$node)]
  diffs <- ((centre - want + pi) %% (2 * pi)) - pi
  expect_lt(max(abs(diffs)), 1e-9)
})

test_that("precomputed stats map whisker ends explicitly and never invent outliers", {
  fx <- lb_fixture()
  tips <- fx$tree$tip.label
  five <- data.frame(label = tips, lo = -2, q1 = -1, med = 0, q3 = 1, hi = 2,
                     out = c("3;4", rep(NA, 15)), xmin = -50, xmax = 50)
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE)
  st <- c(ymin = "lo", lower = "q1", middle = "med", upper = "q3", ymax = "hi")
  p <- base |> add_extra_boxplot(data = five, stats = st)
  r <- lb_layer(p, "extra_boxplot")$params$records
  expect_true(all(r$ymin == -2 & r$ymax == 2))
  expect_equal(nrow(lb_layer(p, "extra_boxplot")$params$outlier_values), 0)
  # The data extremes (xmin / xmax columns) are not whisker ends.
  expect_equal(lb_layer(p, "extra_boxplot")$params$track_limits, c(-2, 2))
  q <- base |> add_extra_boxplot(data = five, stats = c(st, outliers = "out"))
  expect_equal(lb_layer(q, "extra_boxplot")$params$outlier_values$value, c(3, 4))
  bad <- five
  bad$q1[2] <- 5
  expect_error(base |> add_extra_boxplot(data = bad, stats = st), "ymin <= lower")
  bad <- five
  bad$med[2] <- NA
  expect_error(base |> add_extra_boxplot(data = bad, stats = st), "missing")
  expect_error(base |> add_extra_boxplot(data = rbind(five, five[1, ]), stats = st), "one row per tip")
  expect_error(base |> add_extra_boxplot(data = five, stats = c(lower = "q1")), "must name")
  expect_error(base |> add_extra_boxplot(value = lo, data = five, stats = st), "not both")
  expect_error(base |> add_extra_boxplot(data = five), "needs `value`")
  raw <- fx$raw
  raw$grp[2] <- if (raw$grp[1] == "A") "B" else "A"
  expect_error(base |> add_extra_boxplot(value = y, data = raw, fill = grp), "same on every row")
  expect_error(base |> add_extra_boxplot(value = y, data = fx$raw, fill = "red", color = grp),
               "same column as `fill`")
})

test_that("lines, boxplots, bars and points share a value track and its scale", {
  fx <- lb_fixture()
  pts <- data.frame(label = fx$tree$tip.label, w = seq(-5, 10, length.out = 16))
  p <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree(show_all_tip = TRUE) |>
    add_extra_tip_connect_line(value = gc, data = fx$gc, track = 2) |>
    add_extra_point(value = w, data = pts, track = 2) |>
    add_extra_boxplot(value = y, data = fx$raw, track = 2)
  lims <- vapply(p$layers[extra_entries(p)], function(l) l$params$track_limits, numeric(2))
  expect_true(all(lims[1, ] == lims[1, 1]) && all(lims[2, ] == lims[2, 1]))
  expect_equal(lims[, 1], range(c(fx$gc$gc, pts$w, fx$raw$y)))
  tile <- data.frame(label = fx$tree$tip.label, grp = "A")
  expect_error(p |> add_extra_tile(data = tile, value = grp, track = 2), "only value layers")
  set <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree(show_all_tip = TRUE) |>
    add_extra_tip_connect_line(value = gc, data = fx$gc, track = 1, width = 0.4, limits = c(0, 1))
  expect_error(set |> add_extra_point(value = w, data = pts, track = 1, width = 0.9), "width")
  expect_error(set |> add_extra_boxplot(value = y, data = fx$raw, track = 1, limits = c(-3, 3)),
               "limits")
})

test_that("show_webgl() sends lines and boxplots; apply_webgl_config() rebuilds them", {
  skip_if_not_installed("jsonlite")
  skip_if_not_installed("htmlwidgets")
  fx <- lb_fixture()
  gcdata <- fx$gc
  rawdata <- fx$raw
  five <- data.frame(label = fx$tree$tip.label, lo = -2, q1 = -1, med = 0, q3 = 1, hi = 2)
  p <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_tip_connect_line(value = gc, data = gcdata, closed = TRUE, linetype = "dashed",
                               axis = TRUE) |>
    add_extra_boxplot(value = y, data = rawdata, fill = grp, color = grp, palette = "Set2",
                      alpha = 0.5) |>
    add_extra_boxplot(data = five, stats = c(ymin = "lo", lower = "q1", middle = "med",
                                             upper = "q3", ymax = "hi"), box_width = 0.4)
  w <- show_webgl(p)
  params <- lapply(Filter(function(l) l$type %in% c("extra_line", "extra_boxplot"), w$x$layers),
                   function(l) l$params)
  expect_equal(params[[1]]$linetype, "dashed")
  expect_true(params[[1]]$closed)
  expect_equal(params[[2]]$fillField, "grp")
  expect_equal(params[[2]]$colorField, "grp")
  expect_equal(params[[3]]$stats$middle, "med")
  cfg <- list(
    version = 4, layout = "circular", openAngle = 15, lineWidth = "auto",
    source = list(kind = "widget", ladderize = TRUE, right = FALSE),
    collapse = list(nodes = list(), shape = "max"),
    layers = lapply(w$x$layers, function(l) list(id = l$id, type = l$type, visible = TRUE,
                                                params = l$params)),
    extraData = setNames(lapply(w$x$extra_data, function(d) {
      d$columns <- lapply(d$columns, function(c) {
        c$values <- as.list(unclass(c$values))
        c
      })
      d
    }), vapply(w$x$extra_data, function(d) d$id, character(1)))
  )
  json <- jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null", digits = NA)
  q <- suppressWarnings(apply_webgl_config(p, json))
  expect_equal(lb_layer(q, "extra_line")$raw, lb_layer(p, "extra_line")$raw)
  for (k in 1:2) {
    for (slot in c("main", "median", "whisker", "staple")) {
      expect_equal(lb_layer(q, "extra_boxplot", slot, k)$raw, lb_layer(p, "extra_boxplot", slot, k)$raw,
                   info = paste(k, slot))
    }
  }
  expect_equal(lb_layer(q, "extra_boxplot")$built$fill, lb_layer(p, "extra_boxplot")$built$fill)
})

test_that("lines and boxplots are written to SVG and PDF as vector paths", {
  skip_if_not_installed("svglite")
  fx <- lb_fixture()
  p <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_tip_connect_line(value = gc, data = fx$gc, color = "#AA3377") |>
    add_extra_boxplot(value = y, data = fx$raw, fill = "#11AA88")
  svg <- tempfile(fileext = ".svg")
  suppressMessages(save_plot(p, svg, width = 120, height = 120))
  txt <- paste(readLines(svg, warn = FALSE), collapse = "\n")
  expect_match(txt, "#AA3377", ignore.case = TRUE)
  expect_match(txt, "#11AA88", ignore.case = TRUE)
  pdf <- tempfile(fileext = ".pdf")
  suppressMessages(save_plot(p, pdf, width = 120, height = 120))
  expect_gt(file.size(pdf), 1000)
})
