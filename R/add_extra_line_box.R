# Peripheral line (add_extra_tip_connect_line) and boxplot (add_extra_boxplot) layers. They share data joining, tracks, value scales,
# colour scales and projection (extra_refresh()) with add_extra_absolute_bar / relative_bar / point.
#
# Line: at most one value per group and tip, connected in the order of visible tips in the current layout (not data row order).
# Missing values (tips without data and values outside limits) break the line for na_action = "break" and are skipped for "connect".
# In polar layouts consecutive vertices are interpolated linearly in (theta, r) in 1-degree steps; `closed` joins the last vertex
# to the first only in circular and radial layouts.
#
# Boxplot: raw long tables follow ggplot2 stat_boxplot (quantile type 7; whiskers reach the farthest data within
# [Q1 - coef * IQR, Q3 + coef * IQR], united with the hinges; points beyond are outliers). Precomputed tables map the five numbers
# explicitly through stats and outliers come only from the outliers column. Appearance follows tidyplots::add_boxplot():
# whisker caps 0.8 of the box width, median line twice the line width, solid outlier points (shape 19, size 0.5) in the border
# colour, alpha applied to the fill only, butt line ends.

.extra_box <- list(staple = 0.8, median_fatten = 2, outlier_size = 0.5, outlier_shape = 19)

# Arc along the tip direction (1-degree steps in polar layouts) or straight segment in linear layouts; start and end may differ per segment. Returns geom_path data.
extra_tip_arcs <- function(axis, lo, hi, rr) {
  n <- length(rr)
  if (n == 0) return(data.frame(x = numeric(0), y = numeric(0), group = integer(0)))
  k <- if (axis$kind == "polar") {
    pmax(1L, as.integer(ceiling(abs(hi - lo) / .extra_defaults$arc_step - 1e-9)))
  } else {
    rep(1L, n)
  }
  g <- rep.int(seq_len(n), k + 1L)
  j <- sequence(k + 1L) - 1L
  t <- lo[g] + (hi[g] - lo[g]) * j / k[g]
  xy <- extra_project(axis, t, rr[g])
  data.frame(x = xy$x, y = xy$y, group = g)
}

extra_segments <- function(axis, pos, r0, r1) {
  a <- extra_project(axis, pos, r0)
  b <- extra_project(axis, pos, r1)
  data.frame(x = a$x, y = a$y, xend = b$x, yend = b$y)
}

extra_rr <- function(v, tr) {
  lim <- tr$limits
  tr$r0 + extra_unit(pmin(pmax(v, lim[1]), lim[2]), lim) * (tr$r1 - tr$r0)
}

# ---- Lines ----

# Vertices of each path: tips sorted by position; interpolated between neighbours in polar layouts.
extra_line_paths <- function(axis, pos, rr, closed, period) {
  n <- length(pos)
  if (n < 2) return(NULL)
  if (closed) {
    pos <- c(pos, pos[1] + period)
    rr <- c(rr, rr[1])
    n <- n + 1L
  }
  if (axis$kind != "polar") {
    xy <- extra_project(axis, pos, rr)
    return(data.frame(x = xy$x, y = xy$y))
  }
  k <- pmax(1L, as.integer(ceiling(abs(diff(pos)) / .extra_defaults$arc_step - 1e-9)))
  g <- rep.int(seq_len(n - 1L), k)
  j <- sequence(k) - 1L
  t <- c(pos[g] + (pos[g + 1L] - pos[g]) * j / k[g], pos[n])
  r <- c(rr[g] + (rr[g + 1L] - rr[g]) * j / k[g], rr[n])
  xy <- extra_project(axis, t, r)
  data.frame(x = xy$x, y = xy$y)
}

extra_line_frames <- function(p, axis, tr, layout) {
  r <- p$records
  ord <- order(axis$pos)
  tips <- axis$node[ord]
  pos <- axis$pos[ord]
  lim <- tr$limits
  can_close <- isTRUE(p$closed) && layout %in% c("circular", "radial")
  paths <- list()
  path_group <- character(0)
  k <- 0L
  for (g in p$groups) {
    rows <- r[r$group == g, , drop = FALSE]
    v <- rows$value[match(tips, rows$node)]
    v[!is.na(v) & (v < lim[1] | v > lim[2])] <- NA
    ok <- !is.na(v)
    if (identical(p$na_action, "connect")) {
      runs <- list(which(ok))
      wrap <- can_close
    } else {
      id <- cumsum(!ok)
      runs <- split(which(ok), id[ok])
      # Closing: when the first and last tips both have values, connect the last segment to the first through 360 degrees.
      wrap <- can_close && all(ok)
      if (can_close && !all(ok) && ok[1] && ok[length(ok)] && length(runs) > 1) {
        last <- runs[[length(runs)]]
        first <- runs[[1]]
        runs <- runs[-length(runs)]
        runs[[1]] <- c(last, first)
      }
    }
    for (run in runs) {
      if (length(run) < 1) next
      t <- pos[run]
      # Vertices wrapping past 360 degrees get one full turn added to stay monotonic.
      jump <- which(diff(run) < 0)
      if (length(jump) > 0) t[seq_along(t) > jump[1]] <- t[seq_along(t) > jump[1]] + 2 * pi
      d <- extra_line_paths(axis, t, extra_rr(v[run], tr), wrap && length(run) == length(tips), 2 * pi)
      if (is.null(d)) next
      k <- k + 1L
      d$.path <- k
      paths[[k]] <- d
      path_group[k] <- g
    }
  }
  main <- if (k == 0) data.frame(x = numeric(0), y = numeric(0), .path = integer(0)) else
    do.call(rbind, paths)
  if (!is.null(p$color_map) && k > 0) {
    main$.color <- p$color_map[path_group[main$.path]]
  }
  extra_value_guides(p, axis, tr, list(main = main))
}

# ---- Boxplots ----

# Five-number summaries and outliers as in ggplot2::stat_boxplot(), computed for all tips at once: hinges and median by quantile(type = 7) within each group;
# whiskers reach the farthest data within [Q1 - coef * IQR, Q3 + coef * IQR] united with the hinges (the minimum and maximum without outliers).
# `group` holds group numbers 1..G; returns a G x 5 matrix and the outliers (group, value).
extra_box_stats <- function(y, group, G, coef) {
  o <- order(group, y)
  ys <- y[o]
  gs <- group[o]
  n <- tabulate(group, G)
  start <- c(0L, cumsum(n)[-G])
  q7 <- function(p) {
    index <- 1 + (n - 1) * p
    lo <- floor(index)
    hi <- ceiling(index)
    a <- ys[start + lo]
    b <- ys[start + hi]
    h <- index - lo
    ifelse(h > 0 & b != a, (1 - h) * a + h * b, a)
  }
  q1 <- q7(0.25)
  q2 <- q7(0.5)
  q3 <- q7(0.75)
  iqr <- q3 - q1
  out <- ys < (q1 - coef * iqr)[gs] | ys > (q3 + coef * iqr)[gs]
  keep <- which(!out)
  kmin <- rep(Inf, G)
  kmax <- rep(-Inf, G)
  first <- keep[!duplicated(gs[keep])]
  last <- rev(keep)[!duplicated(rev(gs[keep]))]
  kmin[gs[first]] <- ys[first]
  kmax[gs[last]] <- ys[last]
  any_out <- tabulate(gs[out], G) > 0
  ymin <- ifelse(any_out, pmin(q1, kmin), ys[start + 1L])
  ymax <- ifelse(any_out, pmax(q3, kmax), ys[start + n])
  list(stats = cbind(ymin, q1, q2, q3, ymax), outliers = data.frame(group = gs[out], value = ys[out]))
}

extra_box_frames <- function(p, axis, tr) {
  r <- p$records
  s <- extra_slot(axis, r$node)
  r <- r[s$keep, , drop = FALSE]
  pos <- s$pos[s$keep]
  hw <- axis$half * p$box_width
  sw <- hw * .extra_box$staple
  box <- extra_cells(axis, pos - hw, pos + hw, extra_rr(r$lower, tr), extra_rr(r$upper, tr))
  polar <- axis$kind == "polar"
  each <- function(v) if (polar) v[box$group] else v
  if (!is.null(r$.fill)) box$.fill <- each(r$.fill)
  if (!is.null(r$.color)) box$.color <- each(r$.color)
  box$.node <- each(r$node)
  median <- extra_tip_arcs(axis, pos - hw, pos + hw, extra_rr(r$middle, tr))
  staple <- extra_tip_arcs(axis, rep(pos - sw, 2), rep(pos + sw, 2),
                           c(extra_rr(r$ymin, tr), extra_rr(r$ymax, tr)))
  whisker <- extra_segments(axis, rep(pos, 2), c(extra_rr(r$lower, tr), extra_rr(r$upper, tr)),
                            c(extra_rr(r$ymin, tr), extra_rr(r$ymax, tr)))
  if (!is.null(r$.color)) {
    median$.color <- r$.color[median$group]
    staple$.color <- rep(r$.color, 2)[staple$group]
    whisker$.color <- rep(r$.color, 2)
  }
  out <- list(main = box, median = median, staple = staple, whisker = whisker)
  if (isTRUE(p$outliers)) {
    o <- p$outlier_values
    o <- o[o$node %in% r$node & o$value >= tr$limits[1] & o$value <= tr$limits[2], , drop = FALSE]
    opos <- axis$pos[match(o$node, axis$node)]
    xy <- extra_project(axis, opos, extra_rr(o$value, tr))
    pts <- data.frame(x = xy$x, y = xy$y, .node = o$node)
    if (!is.null(r$.color)) pts$.color <- r$.color[match(o$node, r$node)]
    out$outlier <- pts
  }
  extra_value_guides(p, axis, tr, out)
}

# One mapped value per tip: rows of the same tip must agree.
extra_per_tip <- function(dat, column, arg) {
  v <- dat[[column]]
  first <- match(unique(extra_nodes(dat)), extra_nodes(dat))
  per <- v[first]
  ref <- per[match(extra_nodes(dat), extra_nodes(dat)[first])]
  same <- (is.na(v) & is.na(ref)) | (!is.na(v) & !is.na(ref) & as.character(v) == as.character(ref))
  if (!all(same)) {
    stop("`", arg, " = ", column, "` must be the same on every row of a tip.", call. = FALSE)
  }
  list(node = extra_nodes(dat)[first], value = if (is.logical(per)) ifelse(per, "TRUE", "FALSE") else per)
}

extra_box_style <- function(expr, data, palette, arg) {
  spec <- extra_color_spec(expr, data, palette, "grey50", arg = arg)
  spec
}

#' Connect values across tips
#'
#' Connect observations in tip order in an outer annotation track.
#'
#' @inheritParams add_extra_absolute_bar
#' @param value Numeric value column.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param group Grouping column or `NULL` to group by mapped line color.
#' @param color Line color or a categorical column.
#' @param linetype Numeric or named line type.
#' @param alpha Opacity between 0 and 1.
#' @param na_action Use `"break"` for gaps or `"connect"` to skip missing
#'   values.
#' @param closed Whether to connect the last and first tips in circular or
#'   radial layouts.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_tip_connect_line(value = dN)
#'
#' @export
add_extra_tip_connect_line <- function(x, value, data = NULL, by = NULL, group = NULL,
                                       color = "steelblue", palette = NULL, linewidth = 0.6,
                                       linetype = "solid", alpha = 1, na_action = "break",
                                       closed = FALSE, track = NULL, width = NULL, gap = NULL,
                                       limits = NULL, axis = FALSE, grid = FALSE, legend = TRUE) {
  caller <- "add_extra_tip_connect_line"
  extra_check_layout(x, caller)
  data_expr <- extra_data_expr(substitute(data))
  value_expr <- substitute(value)
  group_expr <- substitute(group)
  color_expr <- substitute(color)
  common <- extra_common_args(track, width, gap, alpha, legend)
  limits <- extra_limits_arg(limits)
  linewidth <- extra_number(linewidth, "linewidth", min = 0, null = FALSE)
  linetype <- standardize_branch_linetype(linetype)
  na_action <- pie_check_choice(na_action, "na_action", c("break", "connect"))
  closed <- extra_flag(closed, "closed")
  axis <- extra_flag(axis, "axis")
  grid <- extra_flag(grid, "grid")
  if (closed && !x$layout %in% c("circular", "radial")) {
    warning("`", caller, "()`: `closed = TRUE` only applies to the circular and radial layouts; ",
            "the line is left open in the ", x$layout, " layout.", call. = FALSE)
  }
  joined <- extra_layer_data(x, data, by, caller)
  dat <- joined$data
  value <- extra_column_arg(value_expr, dat, "value")
  if (!is.numeric(dat[[value]])) {
    stop("`value = ", value, "` must be a numeric column for `", caller, "()`.", call. = FALSE)
  }
  group <- extra_column_arg(group_expr, dat, "group")
  spec <- extra_color_spec(color_expr, dat, palette, "grey50")
  mapped <- identical(spec$type, "mapped")
  if (mapped && spec$continuous) {
    stop("`color` of a line must be a static color or a categorical column.", call. = FALSE)
  }
  key <- group %||% if (mapped) spec$value
  gv <- if (is.null(key)) rep("1", nrow(dat)) else {
    v <- dat[[key]]
    if (anyNA(v)) stop("`group = ", key, "` has missing values.", call. = FALSE)
    if (is.logical(v)) ifelse(v, "TRUE", "FALSE") else as.character(v)
  }
  groups <- if (is.null(key)) "1" else extra_discrete_levels(dat[[key]])
  dup <- duplicated(paste(extra_nodes(dat), gv, sep = "\r"))
  if (any(dup)) {
    stop("`", caller, "()` needs one value per tip", if (!is.null(key)) " and group",
         "; these tips have several rows: ", extra_examples(tip_labels_by_id(x)[extra_nodes(dat)[dup]]),
         ".", call. = FALSE)
  }
  color_map <- NULL
  if (mapped) {
    cv <- dat[[spec$value]]
    cv <- if (is.logical(cv)) ifelse(cv, "TRUE", "FALSE") else as.character(cv)
    per <- tapply(cv, gv, function(z) length(unique(z)))
    if (any(per > 1)) {
      stop("`color = ", spec$value, "` must be constant within each `group`.", call. = FALSE)
    }
    color_map <- tapply(cv, gv, `[`, 1)
  }
  track <- common$track %||% extra_next_track(x)
  extra_check_track(x, "extra_line", track, common$width, common$gap, limits)
  records <- data.frame(node = extra_nodes(dat), value = dat[[value]], group = gv)

  slots <- list()
  g <- extra_guide_geoms(x, slots, grid, axis, before = TRUE)
  x <- g$x
  slots <- g$slots
  if (mapped) {
    x <- extra_add_scale(x, "colour", discrete_color_scale(
      ggplot2::scale_color_discrete, spec$palette %||% tidyplots_discrete_friendly(),
      name = spec$value,
      limits = extra_discrete_levels(dat[[spec$value]]),
      guide = if (common$legend) "legend" else "none"))
  }
  mapping <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$.path)
  args <- list(data = data.frame(), inherit.aes = FALSE, linewidth = linewidth,
               linetype = linetype, alpha = common$alpha, lineend = "butt", linejoin = "round")
  if (mapped) mapping$colour <- quote(.data$.color) else args$colour <- spec$value
  r <- extra_add_geom(x, do.call(ggplot2::geom_path, c(list(mapping = mapping), args)), slots, "main")
  g <- extra_guide_geoms(r$x, r$slots, grid, axis, before = FALSE)
  x <- g$x
  slots <- g$slots
  finite <- records$value[is.finite(records$value)]
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$value_width,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    value = value, group = group, color = spec, palette = spec$palette_spec,
    linewidth = linewidth, linetype = linetype, alpha = common$alpha, na_action = na_action,
    closed = closed, limits = limits, axis = axis, grid = grid, legend = common$legend,
    span = if (length(finite)) range(finite) else c(NA_real_, NA_real_),
    groups = groups, color_map = color_map, records = records
  )
  extra_register(x, "extra_line", params, slots)
}

#' Draw boxplots for tips
#'
#' Summarize each tip distribution with a box and whiskers in an outer annotation track.
#'
#' @inheritParams add_extra_absolute_bar
#' @param value Numeric observations per tip when `stats` is omitted.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param stats Column mapping for `ymin`, `lower`, `middle`, `upper`, `ymax`,
#'   and optionally `outliers`.
#' @param box_width Width as a fraction of the spacing between tips.
#' @param coef Whisker length in interquartile ranges.
#' @param outliers Whether to draw outliers.
#' @param fill Fill color or a column with one value per tip.
#' @param color Outline color or the same column as `fill`.
#' @param alpha Fill opacity between 0 and 1.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(node = rep(1:15, each = 5), measure = seq_len(75))
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_boxplot(measure, data = d, by = "node")
#'
#' @export
add_extra_boxplot <- function(x, value = NULL, data = NULL, by = NULL, stats = NULL,
                              box_width = 0.65, coef = 1.5, outliers = TRUE,
                              fill = "steelblue", color = "grey30", palette = NULL,
                              linewidth = 0.4, alpha = 1, track = NULL, width = NULL,
                              gap = NULL, limits = NULL, axis = FALSE, grid = FALSE,
                              legend = TRUE) {
  caller <- "add_extra_boxplot"
  extra_check_layout(x, caller)
  data_expr <- extra_data_expr(substitute(data))
  value_expr <- substitute(value)
  fill_expr <- substitute(fill)
  color_expr <- substitute(color)
  common <- extra_common_args(track, width, gap, alpha, legend)
  limits <- extra_limits_arg(limits)
  extra_number(box_width, "box_width", min = 0, max = 1, null = FALSE, strict_min = TRUE)
  extra_number(coef, "coef", min = 0, null = FALSE)
  outliers <- extra_flag(outliers, "outliers")
  linewidth <- extra_number(linewidth, "linewidth", min = 0, null = FALSE)
  axis <- extra_flag(axis, "axis")
  grid <- extra_flag(grid, "grid")
  joined <- extra_layer_data(x, data, by, caller)
  dat <- joined$data
  if (!is.null(stats) && !is.null(value_expr)) {
    stop("Use either `value` (raw data) or `stats` (precomputed summaries), not both.",
         call. = FALSE)
  }
  if (is.null(stats) && is.null(value_expr)) {
    stop("`", caller, "()` needs `value` (raw data) or `stats` (precomputed summaries).",
         call. = FALSE)
  }
  fill_spec <- extra_color_spec(fill_expr, dat, palette, "grey50", arg = "fill")
  color_spec <- extra_color_spec(color_expr, dat, palette, "grey50")
  if (identical(color_spec$type, "mapped") &&
      !(identical(fill_spec$type, "mapped") && identical(fill_spec$value, color_spec$value))) {
    stop("`color` must be a static color or the same column as `fill`.", call. = FALSE)
  }
  stat_cols <- NULL
  if (is.null(stats)) {
    value <- extra_column_arg(value_expr, dat, "value")
    if (!is.numeric(dat[[value]])) {
      stop("`value = ", value, "` must be a numeric column for `", caller, "()`.", call. = FALSE)
    }
    keep <- extra_numeric_value(dat, value, caller)
    dat <- dat[keep, , drop = FALSE]
    if (nrow(dat) == 0) stop("No finite `value` to summarise.", call. = FALSE)
    nodes <- unique(extra_nodes(dat))
    group <- match(extra_nodes(dat), nodes)
    st <- extra_box_stats(dat[[value]], group, length(nodes), coef)
    q <- st$stats
    records <- data.frame(node = nodes, ymin = q[, 1], lower = q[, 2], middle = q[, 3],
                          upper = q[, 4], ymax = q[, 5], n = tabulate(group, length(nodes)))
    outlier_values <- data.frame(node = nodes[st$outliers$group], value = st$outliers$value)
  } else {
    value <- NULL
    need <- c("ymin", "lower", "middle", "upper", "ymax")
    if (!is.character(stats) || is.null(names(stats)) || !all(need %in% names(stats)) ||
        !all(names(stats) %in% c(need, "outliers")) || anyDuplicated(names(stats))) {
      stop("`stats` must name the columns of ymin, lower, middle, upper and ymax (and ",
           "optionally outliers), e.g. c(ymin = \"lo\", lower = \"q1\", middle = \"med\", ",
           "upper = \"q3\", ymax = \"hi\").", call. = FALSE)
    }
    stat_cols <- stats
    for (nm in need) {
      col <- extra_column_arg(stats[[nm]], dat, paste0("stats[\"", nm, "\"]"))
      if (!is.numeric(dat[[col]])) stop("Column `", col, "` (", nm, ") must be numeric.", call. = FALSE)
    }
    dup <- extra_nodes(dat)[duplicated(extra_nodes(dat))]
    if (length(dup) > 0) {
      stop("Precomputed `stats` need one row per tip; these tips have several: ",
           extra_examples(tip_labels_by_id(x)[dup]), ".", call. = FALSE)
    }
    q <- vapply(need, function(nm) as.numeric(dat[[stats[[nm]]]]), numeric(nrow(dat)))
    q <- matrix(q, nrow = nrow(dat))
    bad <- rowSums(!is.finite(q)) > 0
    if (any(bad)) {
      stop("Precomputed `stats` have missing or non-finite values for tips ",
           extra_examples(tip_labels_by_id(x)[extra_nodes(dat)[bad]]), ".", call. = FALSE)
    }
    unordered <- apply(q, 1, function(r) any(diff(r) < 0))
    if (any(unordered)) {
      stop("Precomputed `stats` must satisfy ymin <= lower <= middle <= upper <= ymax; ",
           "they do not for tips ", extra_examples(tip_labels_by_id(x)[extra_nodes(dat)[unordered]]), ".",
           call. = FALSE)
    }
    records <- data.frame(node = extra_nodes(dat), ymin = q[, 1], lower = q[, 2], middle = q[, 3],
                          upper = q[, 4], ymax = q[, 5], n = NA_integer_)
    outlier_values <- data.frame(node = integer(0), value = numeric(0))
    if ("outliers" %in% names(stats)) {
      col <- extra_column_arg(stats[["outliers"]], dat, "stats[\"outliers\"]")
      raw <- dat[[col]]
      vals <- if (is.list(raw)) lapply(raw, as.numeric) else lapply(strsplit(ifelse(is.na(raw), "", as.character(raw)), "[,;]"), function(s) {
        s <- trimws(s)
        as.numeric(s[nzchar(s)])
      })
      if (any(vapply(vals, function(v) any(!is.finite(v)), logical(1)))) {
        stop("Column `", col, "` (outliers) must hold numbers separated by `,` or `;`.", call. = FALSE)
      }
      outlier_values <- data.frame(node = rep(extra_nodes(dat), lengths(vals)), value = unlist(vals))
    }
  }
  fill_mapped <- identical(fill_spec$type, "mapped")
  color_mapped <- identical(color_spec$type, "mapped")
  if (fill_mapped) {
    per <- extra_per_tip(dat, fill_spec$value, "fill")
    records$.fill <- per$value[match(records$node, per$node)]
    if (color_mapped) records$.color <- records$.fill
  }
  static_legend <- !fill_mapped && common$legend
  if (static_legend) records$.fill <- rep(value %||% "boxplot", nrow(records))
  track <- common$track %||% extra_next_track(x)
  extra_check_track(x, "extra_boxplot", track, common$width, common$gap, limits)

  slots <- list()
  g <- extra_guide_geoms(x, slots, grid, axis, before = TRUE)
  x <- g$x
  slots <- g$slots
  if (static_legend) {
    title <- value %||% "boxplot"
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
    args <- list(data = data.frame(), inherit.aes = FALSE, linewidth = linewidth,
                 lineend = "butt")
    if (!color_mapped) args$colour <- color_spec$value
    args
  }
  path <- function(width = linewidth) {
    mapping <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
    if (color_mapped) mapping$colour <- quote(.data$.color)
    args <- line_args()
    args$linewidth <- width
    do.call(ggplot2::geom_path, c(list(mapping = mapping), args))
  }
  if (outliers) {
    mapping <- ggplot2::aes(x = .data$x, y = .data$y)
    args <- list(data = data.frame(), inherit.aes = FALSE, shape = .extra_box$outlier_shape,
                 size = .extra_box$outlier_size)
    if (color_mapped) mapping$colour <- quote(.data$.color) else args$colour <- color_spec$value
    r <- extra_add_geom(x, do.call(ggplot2::geom_point, c(list(mapping = mapping), args)), slots,
                        "outlier")
    x <- r$x
    slots <- r$slots
  }
  r <- extra_add_geom(x, path(), slots, "staple")
  wmap <- ggplot2::aes(x = .data$x, y = .data$y, xend = .data$xend, yend = .data$yend)
  if (color_mapped) wmap$colour <- quote(.data$.color)
  r <- extra_add_geom(r$x, do.call(ggplot2::geom_segment, c(list(mapping = wmap), line_args())),
                      r$slots, "whisker")
  polar <- x$layout %in% c("circular", "fan", "radial", "inward_circular")
  bmap <- if (polar) ggplot2::aes(x = .data$x, y = .data$y, group = .data$group) else
    ggplot2::aes(xmin = .data$xmin, xmax = .data$xmax, ymin = .data$ymin, ymax = .data$ymax)
  bargs <- c(line_args(), list(alpha = common$alpha))
  if (fill_mapped || static_legend) bmap$fill <- quote(.data$.fill) else bargs$fill <- fill_spec$value
  bargs$key_glyph <- ggplot2::draw_key_boxplot
  if (color_mapped) bmap$colour <- quote(.data$.color)
  bargs$linejoin <- "mitre"
  r <- extra_add_geom(r$x, do.call(if (polar) ggplot2::geom_polygon else ggplot2::geom_rect,
                                   c(list(mapping = bmap), bargs)), r$slots, "main")
  r <- extra_add_geom(r$x, path(linewidth * .extra_box$median_fatten), r$slots, "median")
  g <- extra_guide_geoms(r$x, r$slots, grid, axis, before = FALSE)
  x <- g$x
  slots <- g$slots
  span_values <- c(records$ymin, records$ymax, if (outliers) outlier_values$value)
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$value_width,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    value = value, stats = stat_cols, box_width = box_width, coef = coef, outliers = outliers,
    fill = fill_spec, color = color_spec, palette = fill_spec$palette_spec %||% color_spec$palette_spec,
    linewidth = linewidth, alpha = common$alpha, limits = limits, axis = axis, grid = grid,
    legend = common$legend, span = range(span_values), records = records,
    outlier_values = outlier_values
  )
  extra_register(x, "extra_boxplot", params, slots)
}
