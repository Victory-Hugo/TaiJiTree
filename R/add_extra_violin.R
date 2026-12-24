# Peripheral violin layer (add_extra_violin); shares data joining, tracks, value scales, colour scales and projection with add_extra_boxplot.
#
# Density: for raw long tables an exact Gaussian kernel density is computed per tip (not the binned approximation of stats::density, so R and Studio
# agree point by point) at .extra_violin$points equally spaced points; bandwidth bw is "nrd0" (default), "nrd" or a positive number, multiplied by adjust.
# With trim = TRUE the curve is limited to the data range, otherwise extended by 3 bandwidths at both ends. Precomputed tables give each tip's density curve (value, density, optional sample size).
# Width normalisation follows ggplot2::stat_ydensity(): area = density / maximum density over all tips; count = additionally times n / maximum n;
# width = each tip's own maximum density is 1. Half width = slot half width * box_width * normalised width.
# Quantile lines: quantiles of the cumulative distribution of the curve (trapezoid rule), with segment length equal to the violin width there;
# raw observations and precomputed curves take the same path. Outline ends are straight lines in the projection plane; quantile lines are subdivided in 1-degree steps along the tip direction.

.extra_violin <- list(points = 128L)

extra_violin_bandwidth <- function(y, bw) {
  if (is.numeric(bw)) return(bw)
  n <- length(y)
  spread <- stats::sd(y)
  iqr <- diff(stats::quantile(y, c(0.25, 0.75), names = FALSE))
  low <- min(spread, iqr / 1.34)
  if (!low) {
    low <- spread
    if (!low) low <- abs(y[1L])
    if (!low) low <- 1
  }
  (if (identical(bw, "nrd")) 1.06 else 0.9) * low * n^(-0.2)
}

extra_violin_density <- function(y, bw, adjust, trim, points = .extra_violin$points) {
  h <- extra_violin_bandwidth(y, bw) * adjust
  rng <- range(y)
  if (!trim) rng <- rng + c(-3, 3) * h
  grid <- seq(rng[1L], rng[2L], length.out = points)
  z <- outer(grid, y, "-") / h
  list(y = grid, density = rowMeans(exp(-0.5 * z * z)) / (h * sqrt(2 * pi)))
}

# Quantile: first position where the cumulative distribution reaches p, interpolated linearly within the segment.
extra_violin_quantiles <- function(y, density, probs) {
  m <- length(y)
  cdf <- c(0, cumsum(diff(y) * (density[-1L] + density[-m]) / 2))
  cdf <- cdf / cdf[m]
  vapply(probs, function(p) {
    j <- which(cdf >= p - 1e-12)[1L]
    if (j == 1L || cdf[j] == cdf[j - 1L]) return(y[j])
    y[j - 1L] + (y[j] - y[j - 1L]) * (p - cdf[j - 1L]) / (cdf[j] - cdf[j - 1L])
  }, numeric(1))
}

# Width normalisation; curves hold node, y and density, n is the sample size per tip (indexed by node).
extra_violin_widths <- function(curves, n, scale) {
  top <- tapply(curves$density, curves$node, max)
  per <- as.numeric(top[as.character(curves$node)])
  switch(scale,
    area = curves$density / max(curves$density),
    count = curves$density / max(curves$density) *
      n[as.character(curves$node)] / max(n),
    width = curves$density / per
  )
}

# Quantile line records independent of the column number: one row per tip and quantile (node, prob, y, width).
extra_violin_quantile_rows <- function(curves, probs) {
  if (length(probs) == 0L) {
    return(data.frame(node = integer(0), prob = numeric(0), y = numeric(0), width = numeric(0)))
  }
  parts <- lapply(split(curves, curves$node), function(cv) {
    q <- extra_violin_quantiles(cv$y, cv$density, probs)
    data.frame(node = cv$node[1L], prob = probs, y = q,
               width = stats::approx(cv$y, cv$violinwidth, q, ties = "ordered")$y)
  })
  out <- do.call(rbind, parts)
  rownames(out) <- NULL
  out
}

extra_violin_frames <- function(p, axis, tr) {
  r <- p$records
  s <- extra_slot(axis, r$node)
  r <- r[s$keep, , drop = FALSE]
  pos <- stats::setNames(s$pos[s$keep], r$node)
  cv <- p$curves[as.character(p$curves$node) %in% names(pos), , drop = FALSE]
  hw <- axis$half * p$box_width
  m <- as.integer(table(factor(cv$node, levels = r$node)))
  tip <- rep(seq_along(m), m)
  t0 <- unname(pos[as.character(cv$node)])
  off <- hw * cv$violinwidth
  rr <- extra_rr(cv$y, tr)
  # Outline of each tip: left side from low to high, then back along the right side.
  start <- cumsum(c(0L, m[-length(m)]))
  idx <- unlist(Map(function(a, k) c(a + seq_len(k), a + rev(seq_len(k))), start, m), use.names = FALSE)
  side <- unlist(lapply(m, function(k) rep(c(-1, 1), each = k)), use.names = FALSE)
  xy <- extra_project(axis, t0[idx] + side * off[idx], rr[idx])
  grp <- rep(seq_along(m), 2L * m)
  poly <- data.frame(x = xy$x, y = xy$y, group = grp)
  if (!is.null(r$.fill)) poly$.fill <- r$.fill[grp]
  if (!is.null(r$.color)) poly$.color <- r$.color[grp]
  out <- list(main = poly)
  q <- p$quantile_rows
  q <- q[as.character(q$node) %in% names(pos) & !is.na(q$y) & q$y >= tr$limits[1] &
           q$y <= tr$limits[2], , drop = FALSE]
  if (nrow(q) > 0L) {
    qt <- unname(pos[as.character(q$node)])
    qoff <- hw * q$width
    seg <- extra_tip_arcs(axis, qt - qoff, qt + qoff, extra_rr(q$y, tr))
    if (!is.null(r$.color)) seg$.color <- r$.color[match(q$node, r$node)][seg$group]
    out$quantile <- seg
  }
  extra_value_guides(p, axis, tr, out)
}

# Blend towards white; saturation = 1 keeps the original colour (as tidyplots saturation).
extra_saturate <- function(colors, saturation) {
  if (saturation == 1) return(colors)
  na <- is.na(colors)
  out <- colors
  rgb <- grDevices::col2rgb(colors[!na]) / 255
  mixed <- (1 - saturation) + saturation * rgb
  out[!na] <- grDevices::rgb(mixed[1L, ], mixed[2L, ], mixed[3L, ])
  out
}

extra_violin_spec <- function(spec, palette, saturation) {
  if (identical(spec$type, "mapped")) {
    pal <- spec$palette %||% (if (spec$continuous) taijitree_continuous_palette() else tidyplots_discrete_friendly())
    spec$palette <- extra_saturate(pal, saturation)
  } else {
    spec$value <- extra_saturate(spec$value, saturation)
  }
  spec
}

# Density curves per tip from raw values (`value_expr`, Gaussian KDE at `points` points) or precomputed `stats`
# columns; returns the value column, the stats mapping, curves (node, y, density, violinwidth) and per-tip records.
# `smoothing_given` names the raw-data arguments the caller set explicitly (warned about with `stats`).
extra_density_curves <- function(x, dat, value_expr, stats, scale, bw, adjust, trim, points,
                                 smoothing_given, caller, noun) {
  tips <- tip_labels_by_id(x)
  dropped <- integer(0)
  stat_cols <- NULL
  if (is.null(stats)) {
    value <- extra_column_arg(value_expr, dat, "value")
    if (!is.numeric(dat[[value]])) {
      stop("`value = ", value, "` must be a numeric column for `", caller, "()`.", call. = FALSE)
    }
    keep <- extra_numeric_value(dat, value, caller)
    dat <- dat[keep, , drop = FALSE]
    if (nrow(dat) == 0) stop("No finite `value` to summarise.", call. = FALSE)
    by_node <- split(dat[[value]], factor(extra_nodes(dat), levels = unique(extra_nodes(dat))))
    nodes <- as.integer(names(by_node))
    usable <- vapply(by_node, function(y) length(y) >= 2L && diff(range(y)) > 0, logical(1))
    dropped <- nodes[!usable]
    dens <- lapply(by_node[usable], extra_violin_density, bw = bw, adjust = adjust, trim = trim,
                   points = points)
    curves <- if (length(dens)) {
      data.frame(node = rep(nodes[usable], each = points),
                 y = unlist(lapply(dens, `[[`, "y"), use.names = FALSE),
                 density = unlist(lapply(dens, `[[`, "density"), use.names = FALSE))
    }
    n_of <- vapply(by_node[usable], length, integer(1))
    names(n_of) <- nodes[usable]
  } else {
    value <- NULL
    if (length(smoothing_given) > 0L) {
      warning("Smoothing arguments (`", paste(smoothing_given, collapse = "`, `"),
              "`) only apply to raw data and are ignored with `stats`.", call. = FALSE)
    }
    need <- c("y", "density")
    if (!is.character(stats) || is.null(names(stats)) || !all(need %in% names(stats)) ||
        !all(names(stats) %in% c(need, "n")) || anyDuplicated(names(stats))) {
      stop("`stats` must name the columns of y and density (and optionally n), e.g. ",
           "c(y = \"x\", density = \"d\", n = \"n\").", call. = FALSE)
    }
    stat_cols <- stats
    for (nm in names(stats)) {
      col <- extra_column_arg(stats[[nm]], dat, paste0("stats[\"", nm, "\"]"))
      if (!is.numeric(dat[[col]])) stop("Column `", col, "` (", nm, ") must be numeric.", call. = FALSE)
    }
    yy <- dat[[stats[["y"]]]]
    dd <- dat[[stats[["density"]]]]
    bad <- !is.finite(yy) | !is.finite(dd)
    if (any(bad)) {
      stop("Precomputed `stats` have missing or non-finite values for tips ",
           extra_examples(tips[unique(extra_nodes(dat)[bad])]), ".", call. = FALSE)
    }
    if (any(dd < 0)) {
      stop("Precomputed `density` must not be negative; check tips ",
           extra_examples(tips[unique(extra_nodes(dat)[dd < 0])]), ".", call. = FALSE)
    }
    n_col <- if ("n" %in% names(stats)) dat[[stats[["n"]]]] else NULL
    if (is.null(n_col) && identical(scale, "count")) {
      stop("`scale = \"count\"` needs the sample size column `n` in `stats`.", call. = FALSE)
    }
    if (!is.null(n_col) && (any(!is.finite(n_col)) || any(n_col <= 0))) {
      stop("The sample size column `n` must hold positive finite numbers.", call. = FALSE)
    }
    nodes <- unique(extra_nodes(dat))
    ord <- order(match(extra_nodes(dat), nodes), yy)
    all_curves <- data.frame(node = extra_nodes(dat), y = yy, density = dd)[ord, , drop = FALSE]
    n_row <- if (!is.null(n_col)) n_col[ord]
    pieces <- split(seq_len(nrow(all_curves)), factor(all_curves$node, levels = nodes))
    usable <- vapply(pieces, function(i) length(i) >= 2L && diff(range(all_curves$y[i])) > 0 &&
                       max(all_curves$density[i]) > 0, logical(1))
    dropped <- nodes[!usable]
    curves <- if (any(usable)) all_curves[unlist(pieces[usable], use.names = FALSE), , drop = FALSE]
    n_of <- NULL
    if (!is.null(n_row)) {
      n_of <- vapply(pieces[usable], function(i) {
        if (length(unique(n_row[i])) > 1L) {
          stop("`n` must be constant over the rows of a tip; check tip \"",
               tips[all_curves$node[i[1L]]], "\".", call. = FALSE)
        }
        as.numeric(n_row[i[1L]])
      }, numeric(1))
      names(n_of) <- nodes[usable]
    }
  }
  if (length(dropped) > 0L) {
    warning("`", caller, "()`: ", length(dropped), " tip(s) have too few distinct values or ",
            "no density to draw a ", noun, " and are dropped: ",
            extra_examples(tips[dropped]), ".", call. = FALSE)
  }
  if (is.null(curves)) stop("No tip has enough data to draw a ", noun, ".", call. = FALSE)
  rownames(curves) <- NULL
  curves$violinwidth <- extra_violin_widths(curves, n_of, scale)
  node_ids <- unique(curves$node)
  records <- data.frame(node = node_ids,
                        ymin = as.numeric(tapply(curves$y, curves$node, min)[as.character(node_ids)]),
                        ymax = as.numeric(tapply(curves$y, curves$node, max)[as.character(node_ids)]),
                        n = if (!is.null(n_of)) as.numeric(n_of[as.character(node_ids)]) else NA_real_)
  list(value = value, stats = stat_cols, curves = curves, records = records)
}

#' Draw violin plots for tips
#'
#' Show each tip distribution as a symmetric density curve in an outer annotation track.
#'
#' @inheritParams add_extra_absolute_bar
#' @param value Numeric column with at least two distinct finite observations
#'   per tip unless using `stats`.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param stats Precomputed density columns named `y`, `density`, and
#'   optionally `n`.
#' @param scale Density scaling by `"width"`, `"area"`, or `"count"`.
#' @param trim Whether to trim densities to the observed range.
#' @param bw Density bandwidth or bandwidth selection rule.
#' @param adjust Bandwidth multiplier.
#' @param draw_quantiles Quantile probabilities strictly between 0 and 1, or
#'   `NULL` for none.
#' @param box_width Width as a fraction of the spacing between tips.
#' @param fill Fill color or a column with one value per tip.
#' @param color Outline color or the same column as `fill`.
#' @param saturation Fraction of color retained when blending with white,
#'   between 0 and 1.
#' @param alpha Fill opacity between 0 and 1.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(node = rep(1:15, each = 5), measure = seq_len(75))
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_violin(measure, data = d, by = "node")
#'
#' @export
add_extra_violin <- function(x, value = NULL, data = NULL, by = NULL, stats = NULL,
                             scale = "width", trim = TRUE, bw = "nrd0", adjust = 1,
                             draw_quantiles = NULL, box_width = 0.65,
                             fill = "steelblue", color = "grey30", palette = NULL,
                             saturation = 1, linewidth = 0.25, alpha = 0.3,
                             track = NULL, width = NULL, gap = NULL, limits = NULL,
                             axis = FALSE, grid = FALSE, legend = TRUE) {
  caller <- "add_extra_violin"
  extra_check_layout(x, caller)
  data_expr <- extra_data_expr(substitute(data))
  value_expr <- substitute(value)
  fill_expr <- substitute(fill)
  color_expr <- substitute(color)
  smoothing_given <- c("trim", "bw", "adjust")[c(!missing(trim), !missing(bw), !missing(adjust))]
  common <- extra_common_args(track, width, gap, alpha, legend)
  limits <- extra_limits_arg(limits)
  scale <- pie_check_choice(scale, "scale", c("width", "area", "count"))
  trim <- extra_flag(trim, "trim")
  if (!(is.numeric(bw) && length(bw) == 1L && is.finite(bw) && bw > 0) &&
      !(is.character(bw) && length(bw) == 1L && bw %in% c("nrd0", "nrd"))) {
    stop("`bw` must be \"nrd0\", \"nrd\" or a single positive number.", call. = FALSE)
  }
  extra_number(adjust, "adjust", min = 0, null = FALSE, strict_min = TRUE)
  extra_number(box_width, "box_width", min = 0, max = 1, null = FALSE, strict_min = TRUE)
  extra_number(saturation, "saturation", min = 0, max = 1, null = FALSE)
  linewidth <- extra_number(linewidth, "linewidth", min = 0, null = FALSE)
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
  dc <- extra_density_curves(x, dat, value_expr, stats, scale, bw, adjust, trim,
                             .extra_violin$points, smoothing_given, caller, "violin")
  value <- dc$value
  stat_cols <- dc$stats
  curves <- dc$curves
  records <- dc$records
  fill_spec <- extra_violin_spec(fill_spec, palette, saturation)
  color_spec <- extra_violin_spec(color_spec, palette, saturation)
  fill_mapped <- identical(fill_spec$type, "mapped")
  color_mapped <- identical(color_spec$type, "mapped")
  if (fill_mapped) {
    per <- extra_per_tip(dat, fill_spec$value, "fill")
    records$.fill <- per$value[match(records$node, per$node)]
    if (color_mapped) records$.color <- records$.fill
  }
  static_legend <- !fill_mapped && common$legend
  title <- value %||% "violin"
  if (static_legend) records$.fill <- rep(title, nrow(records))
  quantile_rows <- extra_violin_quantile_rows(curves, draw_quantiles %||% numeric(0))
  track <- common$track %||% extra_next_track(x)
  extra_check_track(x, "extra_violin", track, common$width, common$gap, limits)

  slots <- list()
  g <- extra_guide_geoms(x, slots, grid, axis, before = TRUE)
  x <- g$x
  slots <- g$slots
  if (static_legend) {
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
  line_args <- function() {
    args <- list(data = data.frame(), inherit.aes = FALSE, linewidth = linewidth)
    if (!color_mapped) args$colour <- color_spec$value
    args
  }
  pmap <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
  if (fill_mapped || static_legend) pmap$fill <- quote(.data$.fill)
  if (color_mapped) pmap$colour <- quote(.data$.color)
  pargs <- c(line_args(), list(alpha = common$alpha, linejoin = "mitre"))
  if (!(fill_mapped || static_legend)) pargs$fill <- fill_spec$value
  r <- extra_add_geom(x, do.call(ggplot2::geom_polygon, c(list(mapping = pmap), pargs)),
                      slots, "main")
  if (length(draw_quantiles) > 0L) {
    qmap <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
    if (color_mapped) qmap$colour <- quote(.data$.color)
    qargs <- line_args()
    qargs$lineend <- "butt"
    r <- extra_add_geom(r$x, do.call(ggplot2::geom_path, c(list(mapping = qmap), qargs)),
                        r$slots, "quantile")
  }
  g <- extra_guide_geoms(r$x, r$slots, grid, axis, before = FALSE)
  x <- g$x
  slots <- g$slots
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$value_width,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    value = value, stats = stat_cols, scale = scale, trim = trim, bw = bw, adjust = adjust,
    draw_quantiles = draw_quantiles, box_width = box_width,
    fill = fill_spec, color = color_spec, palette = palette,
    saturation = saturation, linewidth = linewidth, alpha = common$alpha, limits = limits,
    axis = axis, grid = grid, legend = common$legend,
    span = range(curves$y), records = records, curves = curves,
    quantile_rows = quantile_rows
  )
  extra_register(x, "extra_violin", params, slots)
}
