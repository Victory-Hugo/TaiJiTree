extra_fixture <- function(n = 20, seed = 3) {
  set.seed(seed)
  tree <- ape::rtree(n)
  tree$tip.label <- paste0("s", seq_len(n))
  metadata <- data.frame(
    sample_id = tree$tip.label,
    dN = round(runif(n), 3), dS = round(runif(n), 3),
    population = sample(c("A", "B", "C"), n, TRUE),
    abundance = round(runif(n, 0, 100))
  )
  metadata$dNdS <- metadata$dN / metadata$dS
  long_data <- data.frame(
    sample_id = rep(tree$tip.label, each = 3),
    component = rep(c("x", "y", "z"), n),
    abundance = round(runif(3 * n, 1, 10))
  )
  list(tree = tree, metadata = metadata, long_data = long_data)
}

built_layer <- function(p, type, slot = "main", k = 1) {
  idx <- which(vapply(p$layers, function(l) l$type == type, logical(1)))[k]
  i <- p$layers[[idx]]$params$layer_index[[slot]]
  list(raw = p$plot$layers[[i]]$data, built = ggplot2::ggplot_build(p$plot)$data[[i]],
       params = p$layers[[idx]]$params)
}

render_ok <- function(p) {
  f <- tempfile(fileext = ".pdf")
  grDevices::pdf(f)
  on.exit(grDevices::dev.off())
  expect_no_error(print(p))
}

test_that("the five documented examples draw", {
  fx <- extra_fixture()
  tree <- fx$tree
  metadata <- fx$metadata
  long_data <- fx$long_data
  p1 <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_heatmap(data = metadata, by = c(label = "sample_id"),
                      columns = c("dN", "dS", "dNdS"), palette = "viridis")
  p2 <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_tile(data = metadata, by = c(label = "sample_id"), value = population,
                   palette = "Set2")
  p3 <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_absolute_bar(data = long_data, by = c(label = "sample_id"), value = abundance,
                  color = component, position = "stack", palette = "Set2")
  p4 <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_point(data = metadata, by = c(label = "sample_id"), value = dNdS,
                    color = population, size = abundance, palette = "Set2")
  p5 <- suppressMessages(taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_heatmap(data = metadata, columns = c("dN", "dS"), track = 1) |>
    add_extra_absolute_bar(data = metadata, value = abundance, limits = c(0, 100), track = 2) |>
    add_extra_point(data = metadata, value = abundance, limits = c(0, 100), track = 2) |>
    add_extra_tile(data = metadata, value = population, track = 3))
  for (p in list(p1, p2, p3, p4, p5)) render_ok(p)

  h <- built_layer(p1, "extra_heatmap")
  expect_equal(nrow(h$raw[!duplicated(h$raw$group), ]), 3 * 20)
  expect_equal(h$params$variables, c("dN", "dS", "dNdS"))
  t <- built_layer(p2, "extra_tile")
  # Discrete palettes behave as in other layers: a palette longer than the number of levels is sampled evenly.
  set2 <- tidyplots_downsample_evenly(taijitree_palette_table()$discrete$Set2, 3)
  expect_setequal(unique(t$built$fill), set2)
  b <- built_layer(p3, "extra_absolute_bar")
  expect_setequal(unique(b$built$fill), set2)
  pt <- built_layer(p4, "extra_point")
  expect_equal(nrow(pt$built), 20)
  expect_equal(range(pt$built$size), c(1, 5))
  # Example five: track 1 heatmap, track 2 bars and points overlaid, track 3 tiles.
  tracks <- vapply(p5$layers[extra_entries(p5)], function(l) l$params$track, integer(1))
  expect_equal(tracks, c(1L, 2L, 2L, 3L))
})

test_that("wide and long heatmaps give the same cells, matched by tip id not row order", {
  fx <- extra_fixture()
  wide <- fx$metadata[sample(nrow(fx$metadata)), ]
  long <- rbind(
    data.frame(sample_id = wide$sample_id, metric = "dN", v = wide$dN),
    data.frame(sample_id = wide$sample_id, metric = "dS", v = wide$dS)
  )
  long <- long[sample(nrow(long)), ]
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  a <- base |> add_extra_heatmap(data = wide, by = c(label = "sample_id"), columns = c("dN", "dS"))
  b <- base |> add_extra_heatmap(data = long, by = c(label = "sample_id"), variable = metric, value = v)
  ca <- built_layer(a, "extra_heatmap")
  cb <- built_layer(b, "extra_heatmap")
  key <- function(d) d[order(d$.node, d$.var), c(".node", ".var", ".value", "xmin", "ymin")]
  expect_equal(key(ca$raw), key(cb$raw), ignore_attr = TRUE)
  # Values lie on the row of the corresponding tip.
  lay <- a$layout_data
  r <- ca$raw[ca$raw$.var == 1, ]
  tip_y <- lay$y[match(r$.node, lay$node)]
  expect_equal((r$ymin + r$ymax) / 2, tip_y)
  expect_equal(r$.value, fx$metadata$dN[match(fx$tree$tip.label[r$.node], fx$metadata$sample_id)])
})

test_that("continuous heatmap columns share one unscaled color scale", {
  fx <- extra_fixture()
  d <- data.frame(sample_id = fx$tree$tip.label, a = (0:19) / 10, b = (0:19) / 5)
  p <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_extra_heatmap(data = d, by = c(label = "sample_id"), columns = c("a", "b"))
  h <- built_layer(p, "extra_heatmap")
  # a = 0.4 and b = 0.4 have the same colour (no per-column standardisation); the scale covers the combined range of both columns.
  fill_of <- function(var, value) unique(h$built$fill[h$raw$.var == var & abs(h$raw$.value - value) < 1e-9])
  expect_length(fill_of(1, 0.4), 1)
  expect_equal(fill_of(1, 0.4), fill_of(2, 0.4))
  expect_false(identical(fill_of(2, 3.8), fill_of(1, 1.9)))
  sc <- ggplot2::ggplot_build(p$plot)$plot$scales$get_scales("fill")
  expect_equal(sc$get_limits(), c(0, 3.8))
})

test_that("limits squish heatmap colors; categorical heatmaps and tiles are discrete", {
  fx <- extra_fixture()
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  p <- base |> add_extra_heatmap(data = fx$metadata, columns = "dN", limits = c(0.4, 0.6),
                                 palette = c("#000000", "#FFFFFF"))
  h <- built_layer(p, "extra_heatmap")
  expect_true(all(h$built$fill[h$raw$.value <= 0.4] == "#000000"))
  expect_true(all(h$built$fill[h$raw$.value >= 0.6] == "#FFFFFF"))
  expect_error(base |> add_extra_heatmap(data = fx$metadata, columns = "population",
                                         limits = c(0, 1)), "continuous")
  d <- base |> add_extra_heatmap(data = fx$metadata, columns = "population")
  expect_false(built_layer(d, "extra_heatmap")$params$continuous)
  tile <- base |> add_extra_tile(data = fx$metadata, value = abundance)
  expect_type(built_layer(tile, "extra_tile")$raw$.value, "character")
})

test_that("tips without data get na_color cells; rows without a tip are reported", {
  fx <- extra_fixture()
  part <- fx$metadata[-(1:3), ]
  part <- rbind(part, data.frame(sample_id = "nope", dN = 1, dS = 1, population = "A",
                                 abundance = 1, dNdS = 1))
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  expect_warning(
    p <- base |> add_extra_heatmap(data = part, columns = "dN", na_color = "#123456"),
    "1 of 18 rows.*\"nope\""
  )
  h <- built_layer(p, "extra_heatmap")
  missing <- h$raw$.node %in% match(fx$metadata$sample_id[1:3], fx$tree$tip.label)
  expect_true(all(h$built$fill[missing] == "#123456"))
  expect_error(suppressWarnings(base |> add_extra_heatmap(data = data.frame(sample_id = "zz", v = 1),
                                                          by = c(label = "sample_id"), columns = "v")),
               "No row of `data` matched")
})

test_that("stacked bars keep every row of a tip and sum exactly; dodge splits the slot", {
  fx <- extra_fixture()
  long <- fx$long_data
  long$abundance[2] <- -4
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  p <- base |> add_extra_absolute_bar(data = long, by = c(label = "sample_id"), value = abundance,
                             color = component)
  b <- built_layer(p, "extra_absolute_bar")
  r <- b$params$records
  expect_equal(nrow(r), nrow(long))
  pos <- tapply(pmax(r$end, 0), r$node, max)
  want <- tapply(pmax(long$abundance, 0), match(long$sample_id, fx$tree$tip.label), sum)
  expect_equal(as.numeric(pos[names(want)]), as.numeric(want))
  expect_equal(min(r$end), -4)
  # Segments of the same tip join end to end without overlap.
  one <- r[r$node == 5 & r$end > 0, ]
  one <- one[order(one$start), ]
  expect_equal(one$start[-1], one$end[-nrow(one)])

  dodge <- base |> add_extra_absolute_bar(data = long, by = c(label = "sample_id"), value = abundance,
                                 color = component, position = "dodge")
  rd <- built_layer(dodge, "extra_absolute_bar")$params$records
  expect_setequal(round(rd$slot1 - rd$slot0, 6), round(1 / 3, 6))
  expect_error(base |> add_extra_absolute_bar(data = rbind(long, long[1, ]), by = c(label = "sample_id"),
                                     value = abundance, color = component, position = "dodge"),
               "one row per tip and category")
  expect_error(base |> add_extra_absolute_bar(data = long, by = c(label = "sample_id"),
                                     value = abundance, color = abundance, position = "dodge"),
               "categorical")
  na <- long
  na$abundance[1] <- NA
  expect_warning(base |> add_extra_absolute_bar(data = na, by = c(label = "sample_id"), value = abundance),
                 "1 rows with a missing")
})

test_that("bars and points on one track share one value scale", {
  fx <- extra_fixture()
  d <- fx$metadata
  p <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_extra_absolute_bar(data = d, value = abundance, track = 1) |>
    add_extra_point(data = d, value = abundance, track = 1)
  bar <- built_layer(p, "extra_absolute_bar")$raw
  pt <- built_layer(p, "extra_point")$raw
  tops <- bar$xmax[order(bar$.node)]
  expect_equal(pt$x[order(pt$.node)], tops)
  # Explicit limits are used by all layers sharing the track.
  q <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_extra_point(data = d, value = abundance, track = 1) |>
    add_extra_absolute_bar(data = d, value = abundance, limits = c(0, 200), track = 1)
  pt <- built_layer(q, "extra_point")$raw
  tr <- extra_track_layout(q, extra_tip_axis(q))[["1"]]
  expect_equal(tr$limits, c(0, 200))
  expect_equal(pt$x, tr$r0 + d$abundance[match(fx$tree$tip.label[pt$.node], d$sample_id)] / 200 *
                 (tr$r1 - tr$r0))
  expect_error(q |> add_extra_point(data = d, value = dN, limits = c(0, 1), track = 1),
               "share one value scale")
})

test_that("track numbers fix the radial order whatever the call order", {
  fx <- extra_fixture()
  d <- fx$metadata
  base <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree()
  a <- base |> add_extra_heatmap(data = d, columns = "dN", track = 1) |>
    add_extra_tile(data = d, value = population, track = 2)
  b <- base |> add_extra_tile(data = d, value = population, track = 2) |>
    add_extra_heatmap(data = d, columns = "dN", track = 1)
  expect_equal(built_layer(a, "extra_heatmap")$raw, built_layer(b, "extra_heatmap")$raw)
  expect_equal(built_layer(a, "extra_tile")$raw, built_layer(b, "extra_tile")$raw)
  auto <- base |> add_extra_heatmap(data = d, columns = "dN", track = 3) |>
    add_extra_tile(data = d, value = population)
  expect_equal(built_layer(auto, "extra_tile")$params$track, 4L)
  expect_error(a |> add_extra_absolute_bar(data = d, value = abundance, track = 1), "only value layers")
  expect_error(a |> add_extra_tile(data = d, value = population, track = 0), "positive integer")
  expect_error(base |> add_extra_absolute_bar(data = d, value = abundance, track = 1, width = 0.2) |>
                 add_extra_point(data = d, value = abundance, track = 1, width = 0.4),
               "width")
  # width / gap are relative to the tree depth: the first track starts at depth * (1 + gap).
  w <- base |> add_extra_heatmap(data = d, columns = c("dN", "dS"), width = 0.5, gap = 0.1)
  depth <- max(ape::node.depth.edgelength(fx$tree))
  r <- sqrt(w$plot$layers[[w$layers[[2]]$params$layer_index[["main"]]]]$data$x^2 +
              w$plot$layers[[w$layers[[2]]$params$layer_index[["main"]]]]$data$y^2)
  expect_equal(range(r), depth * c(1.1, 1.6))
})

test_that("each outer layer keeps its own palette and legend", {
  fx <- extra_fixture()
  d <- fx$metadata
  base <- taijitree(fx$tree, verbose = FALSE) |>
    add_extra_data(d, by = c(label = "sample_id"), quiet = TRUE) |>
    add_rectangular_tree(color = population)
  branch_before <- ggplot2::ggplot_build(base$plot)$data[[1]]$colour
  p <- base |>
    add_extra_tile(value = population, palette = "Set2") |>
    add_extra_tile(value = population, palette = "okabeito") |>
    add_extra_point(value = abundance, color = population, palette = "apple") |>
    add_tip_points(color = population)
  built <- ggplot2::ggplot_build(p$plot)
  expect_equal(built$data[[1]]$colour, branch_before)
  t1 <- built_layer(p, "extra_tile", k = 1)
  t2 <- built_layer(p, "extra_tile", k = 2)
  pal <- taijitree_palette_table()$discrete
  expect_setequal(unique(t1$built$fill), tidyplots_downsample_evenly(pal$Set2, 3))
  expect_setequal(unique(t2$built$fill), tidyplots_downsample_evenly(pal$okabeito, 3))
  pt <- built_layer(p, "extra_point")
  expect_setequal(unique(pt$built$colour), tidyplots_downsample_evenly(pal$apple, 3))
  tips <- built$data[[length(built$data)]]
  expect_setequal(unique(tips$colour), tidyplots_discrete_friendly()[c(1, 3, 6)])
  hidden <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_extra_tile(data = d, value = population, legend = FALSE)
  expect_equal(built_layer(hidden, "extra_tile")$params$legend, FALSE)
  g <- ggplot2::ggplot_build(hidden$plot)$plot$scales$get_scales("fill")
  expect_identical(g$guide, "none")
})

test_that("column arguments take quoted or unquoted names; colors follow the static-first rule", {
  fx <- extra_fixture()
  d <- fx$metadata
  d$red <- d$population
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  a <- base |> add_extra_point(data = d, value = "abundance", color = "population", size = "dN")
  b <- base |> add_extra_point(data = d, value = abundance, color = population, size = dN)
  expect_equal(built_layer(a, "extra_point")$built$colour, built_layer(b, "extra_point")$built$colour)
  expect_equal(built_layer(a, "extra_point")$built$size, built_layer(b, "extra_point")$built$size)
  s <- base |> add_extra_point(data = d, value = abundance, color = "red", size = 3)
  expect_equal(unique(built_layer(s, "extra_point")$built$colour), "red")
  expect_equal(unique(built_layer(s, "extra_point")$built$size), 3)
  s2 <- base |> add_extra_absolute_bar(data = d, value = abundance, color = red)
  expect_equal(built_layer(s2, "extra_absolute_bar")$params$color$type, "mapped")
})

test_that("invalid input raises clear errors", {
  fx <- extra_fixture()
  d <- fx$metadata
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  expect_error(taijitree(fx$tree, verbose = FALSE) |> add_extra_heatmap(data = d, columns = "dN"),
               "tree skeleton")
  expect_error(base |> add_extra_heatmap(data = d, columns = "dN", variable = population,
                                         value = dN), "not both")
  expect_error(base |> add_extra_heatmap(data = d, variable = population), "both `variable` and `value`")
  expect_error(base |> add_extra_heatmap(data = d), "needs `columns`")
  expect_error(base |> add_extra_heatmap(data = d, columns = c("dN", "missing")), "not found")
  expect_error(base |> add_extra_heatmap(data = d, columns = c("dN", "population")), "mix numeric")
  expect_error(base |> add_extra_heatmap(data = rbind(d, d[1, ]), columns = "dN"),
               "one row per tip.*s1")
  long <- data.frame(sample_id = c("s1", "s1"), metric = "a", v = 1:2)
  expect_error(base |> add_extra_heatmap(data = long, variable = metric, value = v),
               "s1 / a")
  expect_error(base |> add_extra_absolute_bar(data = d, value = population), "numeric column")
  expect_error(base |> add_extra_point(data = d, value = abundance, size = population), "numeric column")
  expect_error(base |> add_extra_absolute_bar(data = d, value = abundance, position = "fill"), "stack")
  expect_error(base |> add_extra_heatmap(columns = "dN", by = "label"), "only applies when `data`")
  expect_error(base |> add_extra_heatmap(data = as.list(d), columns = "dN"), "data.frame")
  expect_error(base |> add_extra_absolute_bar(data = d, value = abundance, limits = c(2, 1)), "increasing")
  expect_error(base |> add_extra_point(data = d, value = abundance, size_range = c(3, 1)), "size_range")
  expect_error(base |> add_extra_heatmap(data = d, columns = "dN", width = 0), "greater than 0")
  for (layout in c("ape", "equal_angle")) {
    p <- suppressMessages(eval(call(paste0("add_", layout, "_tree"),
                                    taijitree(fx$tree, verbose = FALSE))))
    expect_error(p |> add_extra_heatmap(data = d, columns = "dN"), layout)
  }
})

test_that("every layout with an outer edge draws the four layers", {
  fx <- extra_fixture()
  d <- fx$metadata
  for (layout in c("rectangular", "slanted", "ellipse", "roundrect", "dendrogram",
                   "circular", "fan", "radial", "inward_circular")) {
    p <- suppressMessages(eval(call(paste0("add_", layout, "_tree"),
                                    taijitree(fx$tree, verbose = FALSE)))) |>
      add_extra_heatmap(data = d, columns = c("dN", "dS")) |>
      add_extra_tile(data = d, value = population) |>
      add_extra_absolute_bar(data = fx$long_data, value = abundance, color = component, axis = TRUE,
                    grid = TRUE) |>
      add_extra_point(data = d, value = abundance, size = dN, color = population, axis = TRUE)
    render_ok(p)
    # All peripheral graphics lie outside the tree.
    depth <- max(ape::node.depth.edgelength(fx$tree))
    cells <- built_layer(p, "extra_heatmap")$raw
    if (layout %in% c("circular", "fan", "radial", "inward_circular")) {
      expect_true(all(sqrt(cells$x^2 + cells$y^2) >= depth - 1e-9), info = layout)
    } else if (layout == "dendrogram") {
      expect_true(all(cells$ymax <= 1e-9), info = layout)
    } else {
      expect_true(all(cells$xmin >= depth - 1e-9), info = layout)
    }
  }
})

test_that("collapsed clades hide their tips; earlier highlights moved to the bottom keep tracks in place", {
  fx <- extra_fixture(40)
  d <- data.frame(sample_id = fx$tree$tip.label, v = seq_len(40))
  counts <- descendant_tip_counts(fx$tree)
  inner <- seq_len(fx$tree$Nnode) + 40L
  node <- inner[counts[inner] >= 4 & counts[inner] <= 8][1]
  p <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |>
    add_circular_tree(collapse_nodes = node)) |>
    add_extra_heatmap(data = d, columns = "v")
  h <- built_layer(p, "extra_heatmap")$raw
  expect_equal(length(unique(h$.node)), 40 - counts[node])
  q <- p |> add_highlight(node = inner[2], to_bottom = TRUE) |> add_extra_tile(data = d, value = v)
  expect_equal(built_layer(q, "extra_heatmap")$raw, h)
  render_ok(q)
})

test_that("show_webgl() sends outer layers and their tables; apply_webgl_config() rebuilds them", {
  skip_if_not_installed("jsonlite")
  skip_if_not_installed("htmlwidgets")
  fx <- extra_fixture()
  metadata <- fx$metadata
  long_data <- fx$long_data
  p <- taijitree(fx$tree, verbose = FALSE) |>
    add_extra_data(metadata, by = c(label = "sample_id"), quiet = TRUE) |>
    add_circular_tree() |>
    add_extra_heatmap(columns = c("dN", "dS"), palette = "viridis") |>
    add_extra_absolute_bar(data = long_data, by = c(label = "sample_id"), value = abundance,
                  color = component, palette = "Set2", track = 3) |>
    add_extra_point(data = metadata, value = abundance, color = "#112233", track = 3)
  w <- show_webgl(p)
  types <- vapply(w$x$layers, function(l) l$type, character(1))
  expect_equal(types, c("tree", "extra_heatmap", "extra_absolute_bar", "extra_point"))
  expect_equal(length(w$x$extra_data), 2)
  expect_equal(w$x$extra_data[[1]]$name, "long_data")
  bar <- w$x$layers[[3]]$params
  expect_equal(bar$colorField, "component")
  expect_equal(bar$track, 3)
  expect_null(w$x$layers[[2]]$params$track)
  expect_true(all(c("dN", "dS") %in% names(w$x$meta)))

  cfg <- list(
    version = 4, layout = "circular", openAngle = 15, lineWidth = "auto",
    source = list(kind = "widget", ladderize = TRUE, right = FALSE, data = "p$node_data"),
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
  cfg$layers[[2]]$params$data <- NULL
  json <- jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null", digits = NA)
  q <- apply_webgl_config(p, json)
  for (type in c("extra_heatmap", "extra_absolute_bar", "extra_point")) {
    expect_equal(built_layer(q, type)$raw, built_layer(p, type)$raw, info = type)
    expect_equal(built_layer(q, type)$built$fill, built_layer(p, type)$built$fill, info = type)
  }
  expect_equal(built_layer(q, "extra_absolute_bar")$params$data_expr, "long_data")
})

test_that("the square panel of polar layouts covers both the outer tracks and a later root edge", {
  fx <- extra_fixture()
  tree <- fx$tree
  tree$root.edge <- 0.5
  p <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_absolute_bar(data = fx$metadata, value = abundance, width = 0.6) |>
    add_root_edge()
  lim <- p$plot$coordinates$limits
  bars <- built_layer(p, "extra_absolute_bar")$raw
  expect_true(lim$x[1] <= min(bars$x) && lim$x[2] >= max(bars$x))
  expect_true(lim$y[1] <= min(bars$y) && lim$y[2] >= max(bars$y))
})

test_that("relative bars are rescaled to equal total length per tip", {
  fx <- extra_fixture()
  long <- fx$long_data
  long$abundance <- long$abundance * ifelse(seq_len(nrow(long)) %% 3 == 0, 5, 1)
  base <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree()
  p <- base |>
    add_extra_relative_bar(data = long, by = c(label = "sample_id"), value = abundance,
                           color = component)
  b <- built_layer(p, "extra_relative_bar")
  expect_equal(b$params$limits, c(0, 1))
  tot <- tapply(b$params$records$end, b$params$records$node, max)
  expect_equal(as.numeric(tot), rep(1, length(tot)))
  expect_error(base |> add_extra_relative_bar(data = transform(long, abundance = -abundance),
                                                 by = c(label = "sample_id"), value = abundance),
               "non-negative")
  expect_error(base |> add_extra_relative_bar(data = long, by = c(label = "sample_id"),
                                                 value = abundance, position = "dodge"), "unused")
  expect_no_error(ggplot2::ggplot_build(p$plot))
})

test_that("add_extra_tile() can hide the variable names of the track", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);")
  meta <- data.frame(label = c("a", "b", "c", "d"), grp = c("x", "x", "y", "y"))
  shown <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_tile(data = meta, by = "label", value = grp)
  hidden <- taijitree(tree, verbose = FALSE) |> add_circular_tree() |>
    add_extra_tile(data = meta, by = "label", value = grp, show_colnames = FALSE)
  expect_true(tail(shown$layers, 1)[[1]]$params$show_colnames)
  expect_false(tail(hidden$layers, 1)[[1]]$params$show_colnames)
  texts <- function(p) {
    b <- ggplot2::ggplot_build(taijitree_plot(p))
    sum(vapply(b$data, function(d) sum(!is.na(d$label %||% NA)), numeric(1)))
  }
  expect_gt(texts(shown), texts(hidden))
})
