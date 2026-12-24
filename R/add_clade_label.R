# Resolve endpoints: strings match tip labels, integers match node IDs.
resolve_clade_endpoint <- function(value, nodes, arg) {
  if (length(value) != 1 || is.na(value)) {
    stop("`", arg, "` must be a single tip label or node number.",
         call. = FALSE)
  }
  if (is.character(value)) {
    hit <- which(nodes$label == value)
    if (length(hit) == 0) {
      stop("`", arg, " = \"", value, "\"` does not match any visible tip ",
           "label.", call. = FALSE)
    }
    return(as.integer(nodes$node[hit[1]]))
  }
  if (is.numeric(value) && value == as.integer(value)) {
    if (!value %in% nodes$node) {
      stop("`", arg, " = ", value, "` is not a visible node in the tree.",
           call. = FALSE)
    }
    return(as.integer(value))
  }
  stop("`", arg, "` must be a single tip label or node number.", call. = FALSE)
}

clade_tip_rows <- function(x, node) {
  nodes <- x$layout_data
  ids <- highlight_descendant_nodes(x, node)
  tips <- nodes[nodes$node %in% ids & nodes$isTip, , drop = FALSE]
  if (nrow(tips) == 0) {
    stop("Node ", node, " covers no visible tip. It may be hidden by ",
         "automatic collapsing; use `show_all_tip = TRUE`.", call. = FALSE)
  }
  tips
}

resolve_clade_span <- function(x, node, begin, end) {
  nodes <- x$layout_data
  by_node <- !is.null(node)
  by_span <- !is.null(begin) || !is.null(end)

  if (by_node && by_span) {
    stop("Use either `node` or `begin`/`end`, not both.", call. = FALSE)
  }
  if (!by_node && !by_span) {
    stop("Supply `node`, or both `begin` and `end`.", call. = FALSE)
  }

  if (by_node) {
    if (length(node) != 1 || is.na(node) || !is.numeric(node) ||
        node != as.integer(node)) {
      stop("`node` must be a single node number.", call. = FALSE)
    }
    if (!node %in% nodes$node) {
      stop("`node = ", node, "` is not a visible node in the tree.",
           call. = FALSE)
    }
    return(clade_tip_rows(x, as.integer(node)))
  }

  if (is.null(begin) || is.null(end)) {
    stop("Supply both `begin` and `end`.", call. = FALSE)
  }
  first <- resolve_clade_endpoint(begin, nodes, "begin")
  last <- resolve_clade_endpoint(end, nodes, "end")
  rbind(clade_tip_rows(x, first), clade_tip_rows(x, last))
}

# Angular gap between adjacent tips, used to convert `extend` (in tip spacings) to radians.
clade_theta_step <- function(nodes) {
  tip_theta <- sort(unique(nodes$theta[nodes$isTip & !is.na(nodes$theta)]))
  step <- suppressWarnings(stats::median(diff(tip_theta), na.rm = TRUE))
  if (is.finite(step) && step > 0) step else 0.05
}

clade_label_linear <- function(x, span, bar_offset, label_offset, extend,
                               align) {
  nodes <- x$layout_data
  bar_x <- if (isTRUE(align)) {
    max(nodes$x[nodes$isTip], na.rm = TRUE)
  } else {
    max(span$x, na.rm = TRUE)
  }
  bar_x <- bar_x + bar_offset
  y_min <- min(span$y, na.rm = TRUE) - extend
  y_max <- max(span$y, na.rm = TRUE) + extend

  list(
    bar = data.frame(x = bar_x, xend = bar_x, y = y_min, yend = y_max),
    text = data.frame(x = bar_x + label_offset, y = (y_min + y_max) / 2),
    angle_auto = 0
  )
}

# Dendrogram layout is transposed (x = tip order, root on top); the bar sits below the tips, so bar_offset decreases y.
clade_label_dendrogram <- function(x, span, bar_offset, label_offset, extend,
                                   align) {
  nodes <- x$layout_data
  bar_y <- if (isTRUE(align)) {
    min(nodes$y[nodes$isTip], na.rm = TRUE)
  } else {
    min(span$y, na.rm = TRUE)
  }
  bar_y <- bar_y - bar_offset
  x_min <- min(span$x, na.rm = TRUE) - extend
  x_max <- max(span$x, na.rm = TRUE) + extend

  list(
    bar = data.frame(x = x_min, xend = x_max, y = bar_y, yend = bar_y),
    text = data.frame(x = (x_min + x_max) / 2, y = bar_y - label_offset),
    angle_auto = 0
  )
}

clade_label_polar <- function(x, span, bar_offset, label_offset, extend,
                              align) {
  nodes <- x$layout_data
  theta <- span$theta[!is.na(span$theta)]
  if (length(theta) == 0) {
    stop("Cannot place a clade label in this layout.", call. = FALSE)
  }

  step <- clade_theta_step(nodes)
  theta_min <- min(theta) - extend * step
  theta_max <- max(theta) + extend * step
  theta_mid <- (theta_min + theta_max) / 2

  bar_r <- if (isTRUE(align)) {
    max(nodes$r[nodes$isTip], na.rm = TRUE)
  } else {
    max(span$r, na.rm = TRUE)
  }
  bar_r <- bar_r + bar_offset
  r_max <- max(nodes$r, na.rm = TRUE)
  rho_bar <- highlight_project_radius(bar_r, x$layout, r_max)
  rho_text <- highlight_project_radius(bar_r + label_offset, x$layout, r_max)

  n_arc <- max(24, ceiling(abs(theta_max - theta_min) / (2 * pi) * 180))
  arc_theta <- seq(theta_min, theta_max, length.out = n_arc)

  # Text reads outward along the radius; the left half is flipped by 180 degrees.
  deg <- theta_mid / pi * 180
  angle_auto <- if (cos(theta_mid) < 0) deg + 180 else deg

  list(
    bar = data.frame(x = rho_bar * cos(arc_theta),
                     y = rho_bar * sin(arc_theta)),
    text = data.frame(x = rho_text * cos(theta_mid),
                      y = rho_text * sin(theta_mid)),
    angle_auto = angle_auto
  )
}

# Justification of a clade label. A value the user gives is kept; otherwise the text box lies wholly on the outer side
# of the bar (away from the tips), CLADE_LABEL_GAP_MM from it, whatever the angle of the text.
CLADE_LABEL_GAP_MM <- 1

clade_label_just <- function(geometry, layout, angle, label, fontsize, font, hjust = NULL, vjust = NULL) {
  if (!is.null(hjust) && !is.null(vjust)) return(list(hjust = hjust, vjust = vjust))
  out <- if (layout %in% highlight_sector_layouts()) {
    th <- atan2(geometry$text$y, geometry$text$x)
    c(cos(th), sin(th))
  } else if (identical(layout, "dendrogram")) {
    c(0, -1)
  } else {
    c(1, 0)
  }
  a <- angle * pi / 180
  along <- sum(out * c(cos(a), sin(a)))
  up <- sum(out * c(-sin(a), cos(a)))
  wh <- text_label_sizes(label, fontsize, font$family %||% "", font$face %||% "plain")
  side <- function(dot, extent) {
    if (dot > 0.3) -CLADE_LABEL_GAP_MM / max(extent, 1e-6)
    else if (dot < -0.3) 1 + CLADE_LABEL_GAP_MM / max(extent, 1e-6)
    else 0.5
  }
  list(hjust = hjust %||% side(along, wh$w), vjust = vjust %||% side(up, wh$h))
}

#' Label a clade
#'
#' Draw a labeled bar beside a clade or a range of tips.
#'
#' @param x A `taijitree` object.
#' @param node Internal node number, mutually exclusive with `begin` and `end`.
#' @param begin Endpoint specified by tip label or node number.
#' @param end Endpoint specified by tip label or node number.
#' @param label Label text.
#' @param bar_offset Distance from tips to the bar.
#' @param label_offset Distance from the bar to the label.
#' @param color Bar and text color.
#' @param bar_color Bar color or `NULL` to use `color`.
#' @param linewidth Line width.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param font_family Font family.
#' @param angle Text rotation in degrees or `"auto"` to follow the bar.
#' @param align Whether to align the bar with the farthest tip.
#' @param extend Extra length at each end in tip spacings.
#' @param label_box Whether to draw a background behind each label.
#' @param fill_color Background color when `label_box = TRUE`.
#' @param ... Additional text styling arguments.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_clade_label(begin = "E", end = "O", label = "A")
#'
#' @export
add_clade_label <- function(x, node = NULL, begin = NULL, end = NULL, label,
                            bar_offset = 0, label_offset = 0,
                            color = "black", bar_color = NULL,
                            linewidth = 0.5, fontsize = "auto", font_family = NULL,
                            angle = 0,
                            align = FALSE, extend = 0,
                            label_box = FALSE, fill_color = "white", ...,
                            bold = NULL, italic = NULL) {
  check_taijitree(x)
  reject_size_dot(list(...), "add_clade_label")
  font <- resolve_text_font(x, font_family, bold, italic)
  if (missing(fontsize) && !is.null(x$font$fontsize)) fontsize <- x$font$fontsize
  if (missing(color) && !is.null(x$font$color)) color <- x$font$color
  if (!isTRUE(x$has_tree)) {
    stop("`add_clade_label()` requires an existing tree skeleton. ",
         "Call `add_tree()` or another `add_*_tree()` first.", call. = FALSE)
  }
  if (x$layout %in% c("equal_angle", "ape", "daylight")) {
    stop("`add_clade_label()` does not support unrooted layouts: ",
         "`equal_angle`, `ape`, or `daylight`.", call. = FALSE)
  }
  if (missing(label)) {
    stop("`label` is required: it is the text drawn next to the bar. ",
         "For example `add_clade_label(node = ", if (is.null(node)) 12 else node,
         ", label = \"Clade A\")`.", call. = FALSE)
  }
  if (length(label) != 1 || is.na(label)) {
    stop("`label` must be a single string.", call. = FALSE)
  }
  if (!is.logical(label_box) || length(label_box) != 1 || is.na(label_box)) {
    stop("`label_box` must be TRUE or FALSE.", call. = FALSE)
  }
  for (arg in c("bar_offset", "label_offset", "extend", "linewidth")) {
    value <- get(arg)
    if (!is.numeric(value) || length(value) != 1 || is.na(value)) {
      stop("`", arg, "` must be a single number.", call. = FALSE)
    }
  }
  text_color <- validate_static_color(color, "color")
  bar_color <- if (is.null(bar_color)) {
    text_color
  } else {
    validate_static_color(bar_color, "bar_color")
  }

  span <- resolve_clade_span(x, node, begin, end)
  label_nodes <- if (is.null(node)) {
    c(resolve_clade_endpoint(begin, x$layout_data, "begin"),
      resolve_clade_endpoint(end, x$layout_data, "end"))
  } else {
    as.integer(node)
  }
  polar <- x$layout %in% highlight_sector_layouts()
  geometry <- if (polar) {
    clade_label_polar(x, span, bar_offset, label_offset, extend, align)
  } else if (identical(x$layout, "dendrogram")) {
    clade_label_dendrogram(x, span, bar_offset, label_offset, extend, align)
  } else {
    clade_label_linear(x, span, bar_offset, label_offset, extend, align)
  }

  angle_arg <- angle
  if (identical(angle, "auto")) {
    angle <- geometry$angle_auto
  } else if (!is.numeric(angle) || length(angle) != 1 || is.na(angle)) {
    stop("`angle` must be a single number or \"auto\".", call. = FALSE)
  }

  bar_layer <- if (polar) {
    ggplot2::geom_path(
      data = geometry$bar,
      mapping = ggplot2::aes(x = .data$x, y = .data$y),
      colour = bar_color, linewidth = linewidth
    )
  } else {
    ggplot2::geom_segment(
      data = geometry$bar,
      mapping = ggplot2::aes(x = .data$x, y = .data$y,
                             xend = .data$xend, yend = .data$yend),
      colour = bar_color, linewidth = linewidth
    )
  }

  text_data <- geometry$text
  text_data$.clade_label <- as.character(label)
  fontsize <- validate_auto_size(fontsize, "fontsize")
  fontsize_arg <- fontsize
  fontsize <- resolve_auto_size(fontsize, x, .auto_size_reference$fontsize)
  size <- fontsize / ggplot2::.pt
  dots <- list(...)
  just <- clade_label_just(geometry, x$layout, angle, as.character(label), fontsize, font,
                           hjust = dots$hjust, vjust = dots$vjust)
  dots$hjust <- NULL
  dots$vjust <- NULL
  geom_args <- c(
    list(
      data = text_data,
      mapping = ggplot2::aes(x = .data$x, y = .data$y,
                             label = .data$.clade_label),
      size = size,
      family = font$family,
      fontface = font$face,
      colour = text_color,
      angle = angle,
      hjust = just$hjust,
      vjust = just$vjust
    ),
    if (label_box) list(fill = validate_static_color(fill_color, "fill_color")),
    dots
  )
  text_geom <- if (label_box) ggplot2::geom_label else ggplot2::geom_text

  x$plot <- x$plot + bar_layer + do.call(text_geom, geom_args)
  # Polar layouts fix their square coordinate range when the tree is drawn, so a bar
  # placed outside the tips, and its label, must widen it as outer tracks do.
  if (x$layout %in% .isometric_layouts()) {
    x$clade_label_extent <- list(
      x = range(c(x$clade_label_extent$x, geometry$bar$x, geometry$text$x), na.rm = TRUE),
      y = range(c(x$clade_label_extent$y, geometry$bar$y, geometry$text$y), na.rm = TRUE)
    )
    rx <- range(c(x$layout_data$x, x$collapse_data$x, x$extra_extent$x,
                  x$root_edge_extent$x, x$clade_label_extent$x), na.rm = TRUE)
    ry <- range(c(x$layout_data$y, x$collapse_data$y, x$extra_extent$y,
                  x$root_edge_extent$y, x$clade_label_extent$y), na.rm = TRUE)
    half <- max(diff(rx), diff(ry)) / 2 * 1.05
    x$plot <- suppressMessages(x$plot + ggplot2::coord_fixed(
      ratio = 1, xlim = mean(rx) + c(-half, half), ylim = mean(ry) + c(-half, half), clip = "off"
    ))
  }
  x$annotations <- c(x$annotations, list(list(
    type = "clade_label", nodes = label_nodes, label = as.character(label),
    color = text_color, bar_color = if (identical(bar_color, text_color)) NULL else bar_color,
    linewidth = linewidth,
    bar_offset = bar_offset, label_offset = label_offset, extend = extend,
    align = isTRUE(align), angle = angle_arg, fontsize = fontsize_arg,
    family = font_family, bold = bold, italic = italic,
    label_box = label_box, fill_color = fill_color,
    hjust = list(...)$hjust, vjust = list(...)$vjust
  )))
  entry <- x$annotations[[length(x$annotations)]]
  entry$type <- NULL
  x <- register_layer(x, "clade_label", entry)
  x
}
