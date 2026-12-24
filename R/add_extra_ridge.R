# Peripheral ridgeline layer (add_extra_ridge); density curves, width normalisation and quantiles are those of
# add_extra_violin(), with the number of curve points as a parameter.
#
# Geometry: the baseline of a tip lies on its slot centre t along the value axis; the normalised density w (0..1) is
# drawn as an offset of w * H along the tip direction, with H = height * slot width (2 * half). side "positive" draws
# on [t, t + wH], "negative" on [t - wH, t] and "both" on [t - wH/2, t + wH/2]. The fill is made of strips between the
# baseline and each contour, in the order of the visible tips. Quantile lines join the baseline to the contour (both
# contours for side "both") at the quantile of the curve's cumulative distribution.
#
# Colours: base colour (fixed or mapped) -> saturation (blend towards white) -> gradient shade -> alpha. The shade at
# t in [0, 1] blends the base towards white by .extra_ridge$light * (1 - t): t is the position on the track scale for
# gradient = "value" and the normalised density height for gradient = "density" (0 on the baseline). Studio
# interpolates vertex colours; R draws polygons of .extra_ridge$levels shade steps, over curve segments ("value") or
# over .extra_ridge$bands bands of the density height ("density"), each with the shade at the centre of its segments.
#
# placement "track" uses the outer tracks; "panel" draws the ridges in a panel right of an unrooted tree (no outer tip
# edge) with the visible tips from top to bottom in cladewise order. "auto" picks by layout.

.extra_ridge <- list(light = 0.6, bands = 8L, levels = 16L,
                     panel_layouts = c("equal_angle", "ape", "daylight"), sides = list(positive = c(0, 1), negative = c(-1, 0),
                                                           both = c(-0.5, 0.5)))

extra_ridge_shade <- function(colors, t) {
  rgb <- grDevices::col2rgb(rep_len(colors, length(t))) / 255
  k <- .extra_ridge$light * (1 - pmin(pmax(t, 0), 1))
  mixed <- rgb + (1 - rgb) * rep(k, each = 3L)
  grDevices::rgb(mixed[1L, ], mixed[2L, ], mixed[3L, ])
}

# Base colour per record of a colour spec, as the legend scale maps it (palettes already saturated).
extra_ridge_base <- function(spec, values) {
  if (!identical(spec$type, "mapped")) return(rep(spec$value, length(values)))
  sc <- extra_color_scale("fill", spec$value, spec$continuous, spec$palette, "grey50")
  sc$train(values)
  sc$map(values)
}

# Panel axis: the visible tips in cladewise order from top to bottom over the vertical extent of the tree; the value
# axis starts at the right edge of the tree.
extra_panel_axis <- function(x) {
  tree <- x$tree
  n <- length(tree$tip.label)
  shown <- visible_tip_data(x$layout_data)$node
  edge <- ape::reorder.phylo(tree, "cladewise")$edge
  order <- node_id(x, edge[edge[, 2] <= n, 2])
  node <- order[order %in% shown]
  xs <- c(x$layout_data$x, x$collapse_data$x)
  ys <- c(x$layout_data$y, x$collapse_data$y)
  x0 <- min(xs, na.rm = TRUE)
  w <- diff(range(xs, na.rm = TRUE))
  span <- diff(range(ys, na.rm = TRUE))
  k <- length(node)
  step <- if (span > 0 && k > 0) span / k else 1
  top <- max(ys, na.rm = TRUE)
  list(kind = "panel", half = step / 2, node = node, pos = top - (seq_len(k) - 0.5) * step,
       depth = if (w > 0) w else 1, x0 = x0, n_tip = k * step, labels = tip_labels_by_id(x))
}

extra_ridge_frames <- function(p, axis, tr) {
  r <- p$records
  s <- extra_slot(axis, r$node)
  r <- r[s$keep, , drop = FALSE]
  pos <- s$pos[s$keep]
  ord <- order(pos)
  r <- r[ord, , drop = FALSE]
  pos <- pos[ord]
  # Mapped colours are scaled on the drawn tips, as the legend of the key layer.
  r$.base <- extra_ridge_base(p$fill, r$.fill %||% rep(NA, nrow(r)))
  H <- p$height * 2 * axis$half
  sides <- .extra_ridge$sides[[p$side]]
  parts <- which(sides != 0)
  lim <- tr$limits
  rows_of <- split(seq_len(nrow(p$curves)), p$curves$node)[as.character(r$node)]
  m <- lengths(rows_of)
  idx <- unlist(rows_of, use.names = FALSE)
  first <- cumsum(c(0L, m[-length(m)]))
  tip <- rep(seq_len(nrow(r)), m)
  t0 <- pos[tip]
  w <- p$curves$violinwidth[idx]
  yv <- p$curves$y[idx]
  rr <- extra_rr(yv, tr)
  np <- length(parts)
  # Rows of a side (in tip order) with the group of tip i and side k: (i - 1) * np + k, the drawing order of Studio.
  by_group <- function(frames) {
    out <- do.call(rbind, frames)
    out <- out[order(out$group), , drop = FALSE]
    rownames(out) <- NULL
    out
  }
  empty_fill <- data.frame(x = numeric(0), y = numeric(0), group = integer(0), .shade = character(0))
  contour <- lapply(seq_len(np), function(k) {
    xy <- extra_project(axis, t0 + sides[parts[k]] * H * w, rr)
    data.frame(x = xy$x, y = xy$y, group = (tip - 1L) * np + k, .node = r$node[tip])
  })
  if (identical(p$gradient, "none")) {
    ring <- unlist(Map(function(a, k) c(a + seq_len(k), a + rev(seq_len(k))), first, m), use.names = FALSE)
    up <- unlist(lapply(m, function(k) rep(c(TRUE, FALSE), each = k)), use.names = FALSE)
    ring_tip <- tip[ring]
    fill <- lapply(seq_len(np), function(k) {
      xy <- extra_project(axis, t0[ring] + up * sides[parts[k]] * H * w[ring], rr[ring])
      data.frame(x = xy$x, y = xy$y, group = (ring_tip - 1L) * np + k, .shade = r$.base[ring_tip])
    })
    main <- if (length(ring)) by_group(fill) else empty_fill
  } else {
    # Shades are quantised to .extra_ridge$levels steps; neighbouring segments of one band with the same step form
    # one polygon.
    bands <- if (identical(p$gradient, "value")) 1L else .extra_ridge$bands
    fill <- list()
    for (i in seq_len(nrow(r))) {
      a0 <- first[i] + seq_len(m[i])
      j <- seq_len(m[i] - 1L)
      for (sd in sides[parts]) {
        for (k in seq_len(bands)) {
          tval <- if (bands == 1L) {
            extra_unit((yv[a0[j]] + yv[a0[j + 1L]]) / 2, lim)
          } else {
            (k - 0.5) / bands * (w[a0[j]] + w[a0[j + 1L]]) / 2
          }
          lev <- round(pmin(pmax(tval, 0), 1) * (.extra_ridge$levels - 1L))
          run <- cumsum(c(TRUE, diff(lev) != 0))
          for (u in unique(run)) {
            js <- j[run == u]
            a <- a0[c(js, js[length(js)] + 1L)]
            xy <- extra_project(axis, c(pos[i] + sd * H * w[a] * k / bands, rev(pos[i] + sd * H * w[a] * (k - 1) / bands)),
                                c(rr[a], rev(rr[a])))
            fill[[length(fill) + 1L]] <- list(x = xy$x, y = xy$y, n = length(xy$x),
                                              shade = extra_ridge_shade(r$.base[i], lev[run == u][1L] / (.extra_ridge$levels - 1L)))
          }
        }
      }
    }
    main <- if (length(fill)) {
      n <- vapply(fill, function(f) f$n, integer(1))
      data.frame(x = unlist(lapply(fill, `[[`, "x"), use.names = FALSE), y = unlist(lapply(fill, `[[`, "y"), use.names = FALSE),
                 group = rep(seq_along(fill), n), .shade = rep(vapply(fill, `[[`, character(1), "shade"), n))
    } else empty_fill
  }
  out <- list(main = main)
  colour <- function(d) {
    if (!is.null(r$.color)) d$.color <- r$.color[match(d$.node, r$node)]
    d
  }
  if (length(idx)) out$contour <- colour(by_group(contour))
  if (isTRUE(p$baseline) && nrow(r) > 0L) {
    ends <- c(rbind(first + 1L, first + m))
    xy <- extra_project(axis, t0[ends], rr[ends])
    out$baseline <- colour(data.frame(x = xy$x, y = xy$y, group = rep(seq_len(nrow(r)), each = 2L),
                                      .node = r$node[tip[ends]]))
  }
  q <- p$quantile_rows
  q <- q[q$node %in% r$node & !is.na(q$y) & q$y >= lim[1] & q$y <= lim[2], , drop = FALSE]
  if (nrow(q) > 0L) {
    qt <- pos[match(q$node, r$node)]
    seg <- extra_tip_arcs(axis, qt + sides[1L] * H * q$width, qt + sides[2L] * H * q$width,
                          extra_rr(q$y, tr))
    if (!is.null(r$.color)) seg$.color <- r$.color[match(q$node, r$node)][seg$group]
    out$quantile <- seg
  }
  keys <- if (identical(p$fill$type, "mapped")) unique(r$.fill) else p$value %||% "ridge"
  out$key <- data.frame(x = rep(NA_real_, length(keys)), y = NA_real_, group = seq_along(keys), .fill = keys)
  if (identical(axis$kind, "panel") && nrow(r) > 0L) {
    tick <- extra_tick_length(axis, tr$r1)
    xy <- extra_project(axis, pos, rep(tr$r1, length(pos)))
    out$labels <- data.frame(x = xy$x + tick, y = xy$y, label = axis$labels[r$node],
                             angle = 0, hjust = 0)
  }
  extra_value_guides(p, axis, tr, out)
}

#' Draw ridgelines for tips
#'
#' Show density curves for individual tips in a panel or an outer annotation track.
#'
#' @inheritParams add_extra_violin
#' @param value Numeric column with at least two distinct finite observations
#'   per tip unless using `stats`.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param points Number of evaluation points per density curve.
#' @param height Positive peak height relative to tip spacing.
#' @param side Ridge side, `"positive"`, `"negative"`, or `"both"`.
#' @param baseline Whether to draw each ridge baseline.
#' @param color Outline color or the same column as `fill`.
#' @param gradient Fill gradient by `"value"` or `"density"`, or `"none"`.
#' @param linetype Numeric or named line type.
#' @param alpha Fill opacity between 0 and 1.
#' @param placement Use `"track"` for rooted trees, `"panel"` for unrooted trees,
#'   or `"auto"` to follow the layout.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(node = rep(1:15, each = 5), measure = seq_len(75))
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_ridge(measure, data = d, by = "node")
#'
#' @export
add_extra_ridge <- function(x, value = NULL, data = NULL, by = NULL, stats = NULL,
                            scale = "width", bw = "nrd0", adjust = 1,
                            trim = TRUE, points = 128,
                            height = 0.85, side = "positive",
                            baseline = TRUE, draw_quantiles = NULL,
                            fill = "steelblue", color = "grey30",
                            palette = NULL, saturation = 1,
                            gradient = "none", linewidth = 0.25,
                            linetype = "solid", alpha = 0.7,
                            placement = "auto",
                            track = NULL, width = NULL, gap = NULL,
                            limits = NULL, axis = FALSE,
                            grid = FALSE, legend = TRUE) {
  caller <- "add_extra_ridge"
  check_taijitree(x)
  if (!isTRUE(x$has_tree)) {
    stop("`", caller, "()` needs a tree skeleton; add one first, e.g. ",
         "`add_rectangular_tree()` or `add_circular_tree()`.", call. = FALSE)
  }
  placement <- pie_check_choice(placement, "placement", c("auto", "track", "panel"))
  placement_arg <- placement
  unrooted <- x$layout %in% .extra_ridge$panel_layouts
  if (identical(placement, "auto")) placement <- if (unrooted) "panel" else "track"
  if (identical(placement, "track")) extra_check_layout(x, caller)
  if (identical(placement, "panel") && !unrooted) {
    stop("`placement = \"panel\"` is for the unrooted layouts (",
         paste(.extra_ridge$panel_layouts, collapse = ", "),
         "); the \"", x$layout, "\" layout draws ridges on an outer track.", call. = FALSE)
  }
  data_expr <- extra_data_expr(substitute(data))
  value_expr <- substitute(value)
  fill_expr <- substitute(fill)
  color_expr <- substitute(color)
  smoothing_given <- c("trim", "bw", "adjust", "points")[
    c(!missing(trim), !missing(bw), !missing(adjust), !missing(points))]
  common <- extra_common_args(track, width, gap, alpha, legend)
  limits <- extra_limits_arg(limits)
  scale <- pie_check_choice(scale, "scale", c("width", "area", "count"))
  side <- pie_check_choice(side, "side", c("positive", "negative", "both"))
  gradient <- pie_check_choice(gradient, "gradient", c("none", "value", "density"))
  trim <- extra_flag(trim, "trim")
  baseline <- extra_flag(baseline, "baseline")
  if (!(is.numeric(bw) && length(bw) == 1L && is.finite(bw) && bw > 0) &&
      !(is.character(bw) && length(bw) == 1L && bw %in% c("nrd0", "nrd"))) {
    stop("`bw` must be \"nrd0\", \"nrd\" or a single positive number.", call. = FALSE)
  }
  extra_number(adjust, "adjust", min = 0, null = FALSE, strict_min = TRUE)
  if (!is.numeric(points) || length(points) != 1L || !is.finite(points) || points != round(points) ||
      points < 2 || points > 4096) {
    stop("`points` must be a single whole number between 2 and 4096.", call. = FALSE)
  }
  points <- as.integer(points)
  extra_number(height, "height", min = 0, null = FALSE, strict_min = TRUE)
  extra_number(saturation, "saturation", min = 0, max = 1, null = FALSE)
  linewidth <- extra_number(linewidth, "linewidth", min = 0, null = FALSE)
  linetype <- standardize_branch_linetype(linetype)
  if (!is.null(draw_quantiles)) {
    if (!is.numeric(draw_quantiles) || length(draw_quantiles) == 0L ||
        any(!is.finite(draw_quantiles)) || any(draw_quantiles <= 0 | draw_quantiles >= 1)) {
      stop("`draw_quantiles` must be NULL or probabilities strictly between 0 and 1.",
           call. = FALSE)
    }
    draw_quantiles <- sort(unique(as.numeric(draw_quantiles)))
  }
  axis <- extra_flag(axis, "axis")
  grid <- extra_flag(grid, "grid")
  joined <- extra_layer_data(x, data, by, caller)
  dat <- joined$data
  if (!is.null(stats) && !is.null(value_expr)) {
    stop("Use either `value` (raw data) or `stats` (precomputed curves), not both.",
         call. = FALSE)
  }
  if (is.null(stats) && is.null(value_expr)) {
    stop("`", caller, "()` needs `value` (raw data) or `stats` (precomputed curves).",
         call. = FALSE)
  }
  fill_spec <- extra_color_spec(fill_expr, dat, palette, "grey50", arg = "fill")
  color_spec <- extra_color_spec(color_expr, dat, palette, "grey50")
  if (identical(color_spec$type, "mapped") &&
      !(identical(fill_spec$type, "mapped") && identical(fill_spec$value, color_spec$value))) {
    stop("`color` must be a static color or the same column as `fill`.", call. = FALSE)
  }
  dc <- extra_density_curves(x, dat, value_expr, stats, scale, bw, adjust, trim, points,
                             smoothing_given, caller, "ridge")
  value <- dc$value
  curves <- dc$curves
  records <- dc$records
  fill_spec <- extra_violin_spec(fill_spec, palette, saturation)
  color_spec <- extra_violin_spec(color_spec, palette, saturation)
  fill_mapped <- identical(fill_spec$type, "mapped")
  color_mapped <- identical(color_spec$type, "mapped")
  title <- value %||% "ridge"
  if (fill_mapped) {
    per <- extra_per_tip(dat, fill_spec$value, "fill")
    records$.fill <- per$value[match(records$node, per$node)]
    if (color_mapped) records$.color <- records$.fill
  }
  quantile_rows <- extra_violin_quantile_rows(curves, draw_quantiles %||% numeric(0))
  panel <- identical(placement, "panel")
  track <- common$track %||% extra_next_track(x, panel)
  extra_check_track(x, "extra_ridge", track, common$width, common$gap, limits, panel)

  slots <- list()
  g <- extra_guide_geoms(x, slots, grid, axis, before = TRUE)
  x <- g$x
  slots <- g$slots
  show_key <- common$legend
  if (!fill_mapped && common$legend) {
    x <- extra_add_scale(x, "fill", ggplot2::scale_fill_manual(
      name = title, values = stats::setNames(fill_spec$value, title)))
  }
  if (fill_mapped) {
    x <- extra_add_scale(x, "fill", extra_color_scale(
      "fill", fill_spec$value, fill_spec$continuous, fill_spec$palette, "grey50", NULL,
      common$legend))
  }
  if (color_mapped) {
    x <- extra_add_scale(x, "colour", extra_color_scale(
      "colour", color_spec$value, color_spec$continuous, color_spec$palette, "grey50", NULL,
      common$legend))
  }
  r <- extra_add_geom(x, ggplot2::geom_polygon(
    data = data.frame(), mapping = ggplot2::aes(x = .data$x, y = .data$y, group = .data$group),
    inherit.aes = FALSE, fill = NA, colour = NA, alpha = common$alpha), slots, "main")
  if (show_key) {
    r <- extra_add_geom(r$x, ggplot2::geom_polygon(
      data = data.frame(), mapping = ggplot2::aes(x = .data$x, y = .data$y, group = .data$group,
                                                  fill = .data$.fill),
      inherit.aes = FALSE, colour = NA, alpha = common$alpha, na.rm = TRUE), r$slots, "key")
  }
  line_layer <- function(r, slot, lineend) {
    lmap <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
    if (color_mapped) lmap$colour <- quote(.data$.color)
    args <- list(data = data.frame(), mapping = lmap, inherit.aes = FALSE, linewidth = linewidth,
                 linetype = linetype, lineend = lineend, linejoin = "round")
    if (!color_mapped) args$colour <- color_spec$value
    extra_add_geom(r$x, do.call(ggplot2::geom_path, args), r$slots, slot)
  }
  if (linewidth > 0) {
    r <- line_layer(r, "contour", "round")
    if (baseline) r <- line_layer(r, "baseline", "butt")
    if (length(draw_quantiles) > 0L) r <- line_layer(r, "quantile", "butt")
  }
  if (panel) r <- extra_add_geom(r$x, extra_text_geom(), r$slots, "labels")
  g <- extra_guide_geoms(r$x, r$slots, grid, axis, before = FALSE)
  x <- g$x
  slots <- g$slots
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$value_width,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    value = value, stats = dc$stats, scale = scale, trim = trim, bw = bw, adjust = adjust,
    points = points, height = height, side = side, baseline = baseline,
    draw_quantiles = draw_quantiles, gradient = gradient, placement = placement,
    placement_arg = placement_arg,
    fill = fill_spec, color = color_spec, palette = palette,
    saturation = saturation, linewidth = linewidth, linetype = linetype,
    alpha = common$alpha, limits = limits,
    axis = axis, grid = grid, legend = common$legend,
    span = range(curves$y), records = records, curves = curves,
    quantile_rows = quantile_rows
  )
  extra_register(x, "extra_ridge", params, slots)
}
