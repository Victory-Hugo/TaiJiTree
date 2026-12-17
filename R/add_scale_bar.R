.scale_bar_positions <- c("bottom_left", "bottom_right", "top_left", "top_right")

# Automatic scale bar length: 1, 2 or 5 times 10^k not exceeding one fifth of the tree depth.
nice_scale_length <- function(depth) {
  target <- depth / 5
  unit <- 10^floor(log10(target))
  base <- target / unit
  unit * if (base >= 5) 5 else if (base >= 2) 2 else 1
}

# Numeric text identical to Studio (R format() rules).
scale_bar_label <- function(length, unit = NULL) {
  text <- format(length, trim = TRUE)
  if (is.null(unit) || !nzchar(unit)) text else paste(text, unit)
}

# Scale bar geometry (plot coordinates): a segment along the root-distance direction with a short tick at each end and the label outside the line.
# Horizontal layouts (including polar and unrooted ones) draw a horizontal line, dendrogram a vertical one. The position is relative to the node bounding box:
# the segment is placed one gap outside the box and the corner decides which end is aligned.
# `box` (node bounding box list(x, y)) and `vertical` default to the original view at drawing time; after rotation or mirroring they are recomputed in the transformed view.
scale_bar_geometry <- function(x, length = "auto", position = "bottom_left", unit = NULL,
                               box = NULL, vertical = NULL) {
  ld <- x$layout_data
  depth <- extra_tree_depth(x)
  len <- if (identical(length, "auto")) nice_scale_length(depth) else length
  xr <- if (is.null(box)) range(ld$x, na.rm = TRUE) else box$x
  yr <- if (is.null(box)) range(ld$y, na.rm = TRUE) else box$y
  bottom <- startsWith(position, "bottom")
  left <- endsWith(position, "left")
  if (is.null(vertical)) vertical <- identical(x$layout, "dendrogram")
  across <- if (vertical) diff(xr) else if (x$layout %in% .rect_family_layouts) diff(yr) else max(diff(xr), diff(yr))
  across <- if (across > 0) across else 1
  gap <- 0.04 * across
  tick <- 0.012 * across
  text <- scale_bar_label(len, unit)
  if (vertical) {
    xx <- if (left) xr[1] - gap else xr[2] + gap
    y0 <- if (bottom) yr[1] else yr[2] - len
    segments <- data.frame(
      x = c(xx, xx - tick, xx - tick), y = c(y0, y0, y0 + len),
      xend = c(xx, xx + tick, xx + tick), yend = c(y0 + len, y0, y0 + len)
    )
    label <- data.frame(x = if (left) xx - 1.5 * tick else xx + 1.5 * tick, y = y0 + len / 2,
                        label = text, hjust = if (left) 1 else 0, vjust = 0.5,
                        stringsAsFactors = FALSE)
  } else {
    yy <- if (bottom) yr[1] - gap else yr[2] + gap
    x0 <- if (left) xr[1] else xr[2] - len
    segments <- data.frame(
      x = c(x0, x0, x0 + len), y = c(yy, yy - tick, yy - tick),
      xend = c(x0 + len, x0, x0 + len), yend = c(yy, yy + tick, yy + tick)
    )
    label <- data.frame(x = if (left) x0 else x0 + len, y = if (bottom) yy - 1.5 * tick else yy + 1.5 * tick,
                        label = text, hjust = if (left) 0 else 1, vjust = if (bottom) 1 else 0,
                        stringsAsFactors = FALSE)
  }
  list(length = len, segments = segments, label = label)
}

#' Draw a scale bar
#'
#' Show a reference distance in branch length units.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param length Bar length in branch length units or `"auto"` for automatic
#'   sizing.
#' @param position Corner, `"bottom_left"`, `"bottom_right"`, `"top_left"`, or
#'   `"top_right"`.
#' @param unit Optional text following the scale value.
#' @param color Bar and label color.
#' @param linewidth Bar line width in millimeters.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param font_family Font family.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_scale_bar()
#'
#' @export
add_scale_bar <- function(x, length = "auto", position = "bottom_left",
                          unit = NULL, color = "black", linewidth = 0.5,
                          fontsize = "auto", font_family = NULL, bold = NULL,
                          italic = NULL) {
  check_taijitree(x)
  if (!isTRUE(x$has_tree)) {
    stop("Draw the tree with an `add_*_tree()` function before ",
         "`add_scale_bar()`.", call. = FALSE)
  }
  if (!branch_scale_is_native(x)) {
    stop("`add_scale_bar()` needs the branch lengths of the tree; this tree is ",
         "drawn with ", x$branch_length_desc, ".", call. = FALSE)
  }
  if (!identical(length, "auto") &&
      (!is.numeric(length) || base::length(length) != 1L || is.na(length) ||
         !is.finite(length) || length <= 0)) {
    stop("`length` must be \"auto\" or a single positive number.", call. = FALSE)
  }
  position <- match.arg(position, .scale_bar_positions)
  if (!is.null(unit) && (!is.character(unit) || base::length(unit) != 1L || is.na(unit))) {
    stop("`unit` must be NULL or a single string.", call. = FALSE)
  }
  if (!is.numeric(linewidth) || base::length(linewidth) != 1L || is.na(linewidth) ||
      linewidth < 0) {
    stop("`linewidth` must be a single non-negative number.", call. = FALSE)
  }
  if (missing(color) && !is.null(x$font$color)) color <- x$font$color
  validate_static_color(color, "color")
  if (missing(fontsize)) {
    fontsize <- if (is.numeric(x$font$fontsize)) x$font$fontsize else "auto"
  }
  fontsize_arg <- validate_auto_size(fontsize, "fontsize")
  fontsize <- if (is_auto_size(fontsize_arg)) 6 else fontsize_arg
  font <- resolve_text_font(x, font_family, bold, italic)

  geometry <- scale_bar_geometry(x, length, position, unit)
  # The label may exceed the panel: linear layouts clip by default, equal-aspect layouts already use clip = "off".
  if (identical(class(x$plot$coordinates)[1], "CoordCartesian") &&
      identical(x$plot$coordinates$clip, "on")) {
    x$plot <- suppressMessages(x$plot + ggplot2::coord_cartesian(
      xlim = x$plot$coordinates$limits$x, ylim = x$plot$coordinates$limits$y,
      expand = x$plot$coordinates$expand, clip = "off"))
  }
  before <- base::length(x$plot$layers)
  if (linewidth > 0) {
    x$plot <- x$plot + ggplot2::geom_segment(
      data = geometry$segments,
      mapping = ggplot2::aes(x = .data$x, y = .data$y,
                             xend = .data$xend, yend = .data$yend),
      inherit.aes = FALSE, color = color, linewidth = linewidth, lineend = "butt"
    )
  }
  x$plot <- x$plot + ggplot2::geom_text(
    data = geometry$label,
    mapping = ggplot2::aes(x = .data$x, y = .data$y, label = .data$label,
                           hjust = .data$hjust, vjust = .data$vjust),
    inherit.aes = FALSE, color = color, size = fontsize / ggplot2::.pt,
    family = font$family, fontface = font$face
  )
  x <- register_layer(x, "scale_bar", list(
    length = length, position = position, unit = unit, color = color,
    linewidth = linewidth, fontsize = fontsize_arg,
    family = font_family, bold = bold, italic = italic,
    layer_index = before + 1L, layer_span = c(before + 1L, base::length(x$plot$layers))
  ))
  x
}
