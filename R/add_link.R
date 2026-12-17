resolve_link_endpoints <- function(nodes, value, arg) {
  if (length(value) == 0) {
    stop("`", arg, "` must name at least one tip or node.", call. = FALSE)
  }
  vapply(value, function(one) resolve_clade_endpoint(one, nodes, arg),
         integer(1), USE.NAMES = FALSE)
}

# For positive curvature the curve bulges to the right of start -> end; this decides whether it bulges toward or away from the centre.
link_curvature <- function(dat, curve, direction) {
  vx <- dat$xend - dat$x
  vy <- dat$yend - dat$y
  mid_x <- (dat$x + dat$xend) / 2
  mid_y <- (dat$y + dat$yend) / 2
  # The sign of the cross product of the chord and the chord-midpoint-to-centre vector gives the side of the centre.
  cross <- vx * (-mid_y) - vy * (-mid_x)
  toward_center <- ifelse(cross > 0, -1, 1)

  sign <- switch(direction,
    inward = toward_center,
    outward = -toward_center
  )
  abs(curve) * sign
}

#' Link tips or nodes
#'
#' Connect pairs of tips or nodes with straight or curved lines.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param begin Endpoint specified by tip label or node number.
#' @param end Endpoint specified by tip label or node number.
#' @param curve Curvature, with zero producing straight lines.
#' @param smooth Number of control points per curve.
#' @param direction Curve direction in polar layouts.
#' @param color Line color.
#' @param linewidth Line width.
#' @param alpha Opacity between 0 and 1.
#' @param type Numeric or named line type.
#' @param ... Additional line styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_link("E", "F")
#'
#' @export
add_link <- function(x, begin, end, curve = 0.5, smooth = 1,
                     direction = c("auto", "outward", "inward"),
                     color = "black", linewidth = 0.5, alpha = 1,
                     type = 1, ...) {
  check_taijitree(x)
  if (!isTRUE(x$has_tree)) {
    stop("`add_link()` requires an existing tree skeleton. ",
         "Call `add_tree()` or another `add_*_tree()` first.", call. = FALSE)
  }
  if (missing(begin) || missing(end)) {
    stop("Supply both `begin` and `end`.", call. = FALSE)
  }
  if (length(begin) != length(end)) {
    stop("`begin` and `end` must have the same length.", call. = FALSE)
  }
  direction <- match.arg(direction)
  for (arg in c("curve", "linewidth", "alpha")) {
    value <- get(arg)
    if (!is.numeric(value) || length(value) != 1 || is.na(value)) {
      stop("`", arg, "` must be a single number.", call. = FALSE)
    }
  }
  if (!is.numeric(smooth) || length(smooth) != 1 || is.na(smooth) ||
      smooth < 1 || smooth != as.integer(smooth)) {
    stop("`smooth` must be a single positive whole number.", call. = FALSE)
  }
  color <- validate_static_color(color, "color")

  nodes <- x$layout_data
  polar <- x$layout %in% highlight_sector_layouts()
  if (!polar && !identical(direction, "auto")) {
    stop("`direction` only applies to the polar layouts (`circular`, `fan`, ",
         "`radial`, `inward_circular`). Use the sign of `curve` to bow the ",
         "line in a linear layout.", call. = FALSE)
  }

  from <- resolve_link_endpoints(nodes, begin, "begin")
  to <- resolve_link_endpoints(nodes, end, "end")
  head <- nodes[match(from, nodes$node), , drop = FALSE]
  tail <- nodes[match(to, nodes$node), , drop = FALSE]
  dat <- data.frame(x = head$x, y = head$y, xend = tail$x, yend = tail$y)

  curvature <- if (polar) {
    resolved <- if (identical(direction, "auto")) "inward" else direction
    link_curvature(dat, curve, resolved)
  } else {
    rep(curve, nrow(dat))
  }

  mapping <- ggplot2::aes(x = .data$x, y = .data$y,
                          xend = .data$xend, yend = .data$yend)
  # curvature is a scalar argument, so layers are drawn per value.
  for (value in unique(curvature)) {
    geom_args <- c(
      list(
        data = dat[curvature == value, , drop = FALSE],
        mapping = mapping,
        curvature = value,
        ncp = smooth,
        colour = color,
        linewidth = linewidth,
        alpha = alpha,
        linetype = type
      ),
      list(...)
    )
    x$plot <- x$plot + do.call(ggplot2::geom_curve, geom_args)
  }
  x <- register_layer(x, "link", list(
    begin = from, end = to, curve = curve, smooth = smooth,
    direction = direction, color = color, linewidth = linewidth,
    alpha = alpha, type = type
  ))
  x
}
