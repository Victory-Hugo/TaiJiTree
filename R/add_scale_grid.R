.scale_grid_rect_layouts <- c("rectangular", "slanted", "ellipse", "roundrect")
.scale_grid_polar_layouts <- c("circular", "fan", "radial", "inward_circular")
.scale_grid_layouts <- c(.scale_grid_rect_layouts, "dendrogram",
                         .scale_grid_polar_layouts)
.scale_grid_label_sides <- c("bottom", "top", "left", "right")

# Tree depth under the active branch length, the same max(r) used by make_proj().
scale_grid_depth <- function(x) {
  max(x$layout_data$r, na.rm = TRUE)
}

# Automatic breaks: the extended algorithm of continuous ggplot2 axes, restricted to the break range
# (by default [0, tree depth]); returns break values, whose positions follow from the time coordinate.
scale_grid_breaks <- function(axis) {
  range <- sort(axis$to_value(c(0, axis$depth)))
  breaks <- scales::extended_breaks(n = 5)(range)
  eps <- 1e-9 * max(1, abs(range))
  breaks[is.finite(breaks) & breaks >= range[1] - eps &
           breaks <= range[2] + eps]
}

# Interval breaks: integer multiples of the interval within the break range; exceeding the limit is an error rather than silent truncation.
.scale_grid_max_interval_ticks <- 500L

scale_grid_interval_breaks <- function(axis, interval) {
  range <- sort(axis$to_value(c(0, axis$depth)))
  eps <- 1e-9 * max(1, abs(range))
  first <- ceiling((range[1] - eps) / interval)
  last <- floor((range[2] + eps) / interval)
  if (last - first + 1 > .scale_grid_max_interval_ticks) {
    stop("`interval` would draw more than ", .scale_grid_max_interval_ticks,
         " grid lines; use a larger interval.", call. = FALSE)
  }
  if (last < first) return(numeric(0))
  signif(seq(first, last) * interval, 12) + 0
}

scale_grid_sides <- function(layout) {
  if (layout %in% .scale_grid_polar_layouts) .scale_grid_label_sides
  else if (layout == "dendrogram") c("left", "right")
  else c("bottom", "top")
}

scale_grid_default_side <- function(layout) {
  switch(layout, dendrogram = "left", fan = "right",
         if (layout %in% .scale_grid_polar_layouts) "top" else "bottom")
}

# Geometry of the reference grid: `lines` are straight segments (Cartesian layouts), `paths` circles or arcs (polar layouts),
# `labels` the anchors of the break labels. In polar layouts the centre is the origin and the radius follows from the break value through the
# layout's own projection: rho = value for circular / fan / radial, rho = 1.25 * tree depth - value for inward_circular.
scale_grid_geometry <- function(x, position = NULL, extent = "tree",
                                label_position = NULL, axis = NULL,
                                interval = NULL) {
  layout <- x$layout
  if (!layout %in% .scale_grid_layouts) {
    stop("`add_scale_grid()` is not available for the `", layout,
         "` layout: distance from the root is not a coordinate there.",
         call. = FALSE)
  }
  axis <- axis %||% resolve_time_axis(x, "branch")
  depth <- axis$depth
  at <- if (is.null(position) && is.null(interval)) {
    scale_grid_breaks(axis)
  } else {
    sort(unique(c(position, if (!is.null(interval)) {
      scale_grid_interval_breaks(axis, interval)
    })))
  }
  value <- at
  at <- axis$to_depth(value)
  side <- label_position %||% scale_grid_default_side(layout)
  valid <- scale_grid_sides(layout)
  if (!side %in% valid) {
    stop("`label_position` must be one of ",
         paste0("\"", valid, "\"", collapse = ", "), " for the `", layout,
         "` layout.", call. = FALSE)
  }
  empty_lines <- data.frame(x = numeric(0), y = numeric(0),
                            xend = numeric(0), yend = numeric(0),
                            value = numeric(0))
  empty_paths <- data.frame(x = numeric(0), y = numeric(0),
                            group = integer(0), value = numeric(0))
  empty_labels <- data.frame(x = numeric(0), y = numeric(0),
                             label = character(0), value = numeric(0),
                             stringsAsFactors = FALSE)
  out <- list(lines = empty_lines, paths = empty_paths, labels = empty_labels,
              side = side, depth = depth)
  if (length(at) == 0) return(out)

  ld <- x$layout_data
  if (layout %in% .scale_grid_polar_layouts) {
    rin <- if (layout == "inward_circular") 1.25 * depth else 0
    rho <- if (layout == "inward_circular") rin - at else at
    keep <- is.finite(rho) & rho > 0
    at <- at[keep]
    value <- value[keep]
    rho <- rho[keep]
    if (length(at) == 0) return(out)
    span <- if (layout == "fan" && identical(extent, "tree")) {
      gap <- x$layout_params$open_angle * pi / 180
      c(gap / 2, 2 * pi - gap / 2)
    } else {
      c(0, 2 * pi)
    }
    n <- max(2L, as.integer(ceiling((span[2] - span[1]) / (2 * pi) * 360)) + 1L)
    k <- rep(seq_len(n) - 1L, times = length(rho))
    r <- rep(rho, each = n)
    theta <- span[1] + k / (n - 1L) * (span[2] - span[1])
    out$paths <- data.frame(x = r * cos(theta), y = r * sin(theta),
                            group = rep(seq_along(rho), each = n),
                            value = rep(value, each = n))
    alpha <- c(right = 0, top = pi / 2, left = pi, bottom = 3 * pi / 2)[[side]]
    out$labels <- data.frame(x = rho * cos(alpha), y = rho * sin(alpha),
                             label = scale_grid_labels(value), value = value,
                             stringsAsFactors = FALSE)
    out$unit <- scale_grid_unit_label(axis, x = max(rho) * cos(alpha),
                                      y = max(rho) * sin(alpha))
    return(out)
  }

  # Collapsed clades are drawn as polygons that can reach past the tip range.
  across <- if (layout == "dendrogram") {
    c(ld$x, x$collapse_data$x)
  } else {
    c(ld$y, x$collapse_data$y)
  }
  lo <- min(across, na.rm = TRUE)
  hi <- max(across, na.rm = TRUE)
  span <- hi - lo
  pad <- if (identical(extent, "panel")) 0.05 * span else 0
  lo <- lo - pad
  hi <- hi + pad
  gap <- 0.02 * if (span > 0) span else 1
  if (layout == "dendrogram") {
    pos <- depth - at
    out$lines <- data.frame(x = lo, y = pos, xend = hi, yend = pos, value = value)
    lab_x <- if (side == "left") lo - gap else hi + gap
    out$labels <- data.frame(x = lab_x, y = pos, label = scale_grid_labels(value),
                             value = value, stringsAsFactors = FALSE)
    out$unit <- scale_grid_unit_label(axis, x = lab_x, y = min(pos))
  } else {
    out$lines <- data.frame(x = at, y = lo, xend = at, yend = hi, value = value)
    lab_y <- if (side == "bottom") lo - gap else hi + gap
    out$labels <- data.frame(x = at, y = lab_y, label = scale_grid_labels(value),
                             value = value, stringsAsFactors = FALSE)
    out$unit <- scale_grid_unit_label(axis, x = mean(range(at)), y = lab_y)
  }
  out
}

# Unit label: one line outside the break labels, direction follows the side of the labels; NULL without unit.
scale_grid_unit_label <- function(axis, x, y) {
  if (is.null(axis$unit) || !nzchar(axis$unit)) return(NULL)
  data.frame(x = x, y = y, label = axis$unit, stringsAsFactors = FALSE)
}

scale_grid_labels <- function(at) format(at, trim = TRUE)

# Alignment of break labels relative to the anchor: outside the line end; in polar layouts outside the intersection of the circle with the axis.
scale_grid_label_just <- function(layout, side) {
  if (layout == "dendrogram") {
    return(list(hjust = if (side == "left") 1 else 0, vjust = 0.5))
  }
  if (layout %in% .scale_grid_polar_layouts) {
    return(switch(side,
      top = list(hjust = 0.5, vjust = -0.3),
      bottom = list(hjust = 0.5, vjust = 1.3),
      right = list(hjust = -0.15, vjust = 0.5),
      left = list(hjust = 1.15, vjust = 0.5)))
  }
  list(hjust = 0.5, vjust = if (side == "bottom") 1 else 0)
}

# Alignment of the unit label relative to the anchor: one line outside the break labels.
scale_grid_unit_just <- function(layout, side) {
  if (layout == "dendrogram") {
    return(list(hjust = if (side == "left") 1 else 0, vjust = 2.2))
  }
  if (layout %in% .scale_grid_polar_layouts) {
    return(switch(side,
      top = list(hjust = 0.5, vjust = -1.6),
      bottom = list(hjust = 0.5, vjust = 2.6),
      right = list(hjust = -0.15, vjust = 2),
      left = list(hjust = 1.15, vjust = 2)))
  }
  list(hjust = 0.5, vjust = if (side == "bottom") 2.4 else -1.4)
}

# Text drawn as geom_text(), then shifted on the page by `dx`, `dy` points (right / up) after the coordinate transform.
GeomTaijitreeShiftText <- ggplot2::ggproto(
  "GeomTaijitreeShiftText", ggplot2::GeomText,
  extra_params = c("na.rm", "dx", "dy"),
  draw_panel = function(self, data, panel_params, coord, dx = 0, dy = 0, ...) {
    grob <- ggplot2::ggproto_parent(ggplot2::GeomText, self)$draw_panel(
      data, panel_params, coord, ...)
    grob$x <- grob$x + grid::unit(dx, "pt")
    grob$y <- grob$y + grid::unit(dy, "pt")
    grob
  }
)

scale_grid_text_layer <- function(data, color, fontsize, font, just, dx, dy) {
  args <- list(
    data = data,
    mapping = ggplot2::aes(x = .data$x, y = .data$y, label = .data$label),
    inherit.aes = FALSE, color = color, size = fontsize / ggplot2::.pt,
    family = font$family, fontface = font$face,
    hjust = just$hjust, vjust = just$vjust
  )
  if (dx == 0 && dy == 0) return(do.call(ggplot2::geom_text, args))
  ggplot2::layer(
    geom = GeomTaijitreeShiftText, stat = "identity", position = "identity",
    data = data, mapping = args$mapping, inherit.aes = FALSE, show.legend = FALSE,
    params = c(list(na.rm = FALSE, dx = dx, dy = dy),
               args[c("color", "size", "family", "fontface", "hjust", "vjust")])
  )
}

#' Draw a scale grid
#'
#' Mark distances or times with lines and optional labels.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param position Label values for lines, chosen automatically when both
#'   `position` and `interval` are `NULL`.
#' @param labels Whether to show labels, or one string per line.
#' @param extent Whether lines span the tree or the entire plot panel.
#' @param color Line color.
#' @param linewidth Line width.
#' @param linetype Numeric or named line type.
#' @param alpha Opacity between 0 and 1.
#' @param label_position Label side, `"top"`, `"bottom"`, `"left"`, or
#'   `"right"`, depending on layout.
#' @param fontsize Font size in points.
#' @param label_color Label color.
#' @param to_bottom Whether to place this layer behind existing layers.
#' @param time Use `"branch"`, `"age"`, or `"calendar"`. With `"auto"`, reliable
#'   node heights select ages, otherwise labels show branch distances.
#' @param reference Deepest tip value, required for calendar dates and zero by
#'   default for ages.
#' @param reverse Whether to reverse values along the depth axis.
#' @param unit Optional time unit beside labels.
#' @param font_family Font family.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#' @param interval Positive step between regularly spaced lines, with at most
#'   500 lines.
#' @param label_offset_x Horizontal offset in points, positive to the right.
#' @param label_offset_y Vertical offset in points, positive upward.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_scale_grid()
#'
#' @export
add_scale_grid <- function(x, position = NULL, labels = TRUE,
                           extent = c("tree", "panel"), color = "grey80",
                           linewidth = 0.5, linetype = "dashed", alpha = 0.8,
                           label_position = NULL, fontsize = 6,
                           label_color = "grey40", to_bottom = TRUE,
                           time = "auto", reference = NULL, reverse = FALSE,
                           unit = NULL, font_family = NULL, bold = NULL,
                           italic = NULL, interval = NULL,
                           label_offset_x = 0, label_offset_y = 0) {
  check_taijitree(x)
  font <- resolve_text_font(x, font_family, bold, italic)
  if (!isTRUE(x$has_tree)) {
    stop("Draw the tree with an `add_*_tree()` function before ",
         "`add_scale_grid()`.", call. = FALSE)
  }
  extent <- match.arg(extent)
  if (!is.null(position) &&
      (!is.numeric(position) || anyNA(position) || any(!is.finite(position)))) {
    stop("`position` must be NULL or a vector of finite numbers.",
         call. = FALSE)
  }
  if (!is.null(interval) &&
      (!is.numeric(interval) || length(interval) != 1 || !is.finite(interval) ||
       interval <= 0)) {
    stop("`interval` must be NULL or a single positive number.", call. = FALSE)
  }
  if (!(is.character(labels) && length(labels) > 0) &&
      !(is.logical(labels) && length(labels) == 1 && !is.na(labels))) {
    stop("`labels` must be TRUE, FALSE or a character vector.", call. = FALSE)
  }
  if (!is.numeric(linewidth) || length(linewidth) != 1 || is.na(linewidth) ||
      linewidth < 0) {
    stop("`linewidth` must be a single non-negative number.", call. = FALSE)
  }
  if (!is.numeric(alpha) || length(alpha) != 1 || is.na(alpha) ||
      alpha < 0 || alpha > 1) {
    stop("`alpha` must be a single number between 0 and 1.", call. = FALSE)
  }
  if (!is.numeric(fontsize) || length(fontsize) != 1 || is.na(fontsize) ||
      fontsize < 0) {
    stop("`fontsize` must be a single non-negative number.", call. = FALSE)
  }
  for (arg in c("label_offset_x", "label_offset_y")) {
    value <- get(arg)
    if (!is.numeric(value) || length(value) != 1 || !is.finite(value)) {
      stop("`", arg, "` must be a single finite number.", call. = FALSE)
    }
  }
  for (arg in c("color", "label_color")) {
    value <- get(arg)
    ok <- is.character(value) && length(value) == 1 && !is.na(value) &&
      !inherits(try(grDevices::col2rgb(value), silent = TRUE), "try-error")
    if (!ok) stop("`", arg, "` must be a single valid color.", call. = FALSE)
  }
  linetype <- standardize_branch_linetype(linetype)
  axis <- resolve_time_axis(x, time, reference, reverse, unit)
  grid <- scale_grid_geometry(x, position, extent, label_position, axis, interval)
  n_lines <- max(nrow(grid$lines), length(unique(grid$paths$group)))
  if (is.character(labels) && length(labels) != n_lines) {
    stop("`labels` must have one element per grid line (", n_lines, ").",
         call. = FALSE)
  }

  before <- length(x$plot$layers)
  draw_lines <- !(identical(linetype, "blank") || identical(linetype, 0))
  if (nrow(grid$lines) > 0 && draw_lines) {
    x$plot <- x$plot + ggplot2::geom_segment(
      data = grid$lines,
      mapping = ggplot2::aes(x = .data$x, y = .data$y,
                             xend = .data$xend, yend = .data$yend),
      inherit.aes = FALSE, color = color, alpha = alpha,
      linewidth = linewidth, linetype = linetype, lineend = "butt"
    )
  }
  if (nrow(grid$paths) > 0 && draw_lines) {
    x$plot <- x$plot + ggplot2::geom_path(
      data = grid$paths,
      mapping = ggplot2::aes(x = .data$x, y = .data$y, group = .data$group),
      inherit.aes = FALSE, color = color, alpha = alpha,
      linewidth = linewidth, linetype = linetype, lineend = "butt"
    )
  }
  show_labels <- !isFALSE(labels) && nrow(grid$labels) > 0
  if (show_labels) {
    if (is.character(labels)) grid$labels$label <- labels
    just <- scale_grid_label_just(x$layout, grid$side)
    x$plot <- x$plot + scale_grid_text_layer(
      grid$labels, label_color, fontsize, font, just, label_offset_x, label_offset_y)
  }
  if (show_labels && !is.null(grid$unit)) {
    just <- scale_grid_unit_just(x$layout, grid$side)
    x$plot <- x$plot + scale_grid_text_layer(
      grid$unit, label_color, fontsize, font, just, label_offset_x, label_offset_y)
  }
  added <- seq_len(length(x$plot$layers) - before) + before
  x <- register_layer(x, "scale_grid", list(
    position = position, interval = interval, labels = labels, extent = extent,
    color = color,
    linewidth = linewidth, linetype = linetype, alpha = alpha,
    label_position = label_position, fontsize = fontsize,
    family = font_family, bold = bold, italic = italic,
    label_color = label_color, label_offset_x = label_offset_x,
    label_offset_y = label_offset_y, to_bottom = isTRUE(to_bottom),
    time = time, reference = reference, reverse = isTRUE(reverse), unit = unit
  ))
  if (isTRUE(to_bottom) && length(added) > 0) {
    x$plot$layers <- c(x$plot$layers[added], x$plot$layers[-added])
    x <- move_registered_layers_to_bottom(x, 1L, length(added))
    x <- shift_layer_indices(x, length(added))
  }
  x
}

# After a layer is moved to the front of `$plot$layers`, the indices of the other ggplot layers recorded by position shift accordingly.
shift_layer_indices <- function(x, shift) {
  if (length(x$branch_layers) > 0) x$branch_layers <- x$branch_layers + shift
  for (field in c("tip_label_params", "layer_params", "point_params")) {
    entries <- x[[field]]
    if (is.null(entries)) next
    if (!is.null(entries$layer_index)) {
      entries$layer_index <- entries$layer_index + shift
      if (!is.null(entries$layer_span)) entries$layer_span <- entries$layer_span + shift
    } else {
      for (name in names(entries)) {
        if (is.list(entries[[name]]) && !is.null(entries[[name]]$layer_index)) {
          entries[[name]]$layer_index <- entries[[name]]$layer_index + shift
        }
      }
    }
    x[[field]] <- entries
  }
  x
}
