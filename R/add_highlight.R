validate_static_color_or_na <- function(color, arg = "color") {
  if (length(color) == 1 && is.na(color)) {
    return(NA_character_)
  }
  validate_static_color(color, arg = arg)
}

standardize_highlight_shape <- function(shape) {
  choices <- c("auto", "rect", "encircle", "roundrect")
  if (!is.character(shape) || length(shape) != 1 || is.na(shape) ||
      !shape %in% choices) {
    stop("`shape` must be one of: ", paste(choices, collapse = ", "), ".",
         call. = FALSE)
  }
  shape
}

# rt/tr are aliases of right/left.
standardize_gradient_direction <- function(gradient_direction) {
  choices <- c("right", "left", "top", "bottom", "rt", "tr")
  if (!is.character(gradient_direction) || length(gradient_direction) != 1 ||
      is.na(gradient_direction) || !gradient_direction %in% choices) {
    stop("`gradient_direction` must be one of: ",
         paste(choices, collapse = ", "), ".", call. = FALSE)
  }
  switch(gradient_direction,
    rt = "right",
    tr = "left",
    gradient_direction
  )
}

highlight_sector_layouts <- function() {
  c("circular", "fan", "radial", "inward_circular")
}

highlight_descendant_nodes <- function(tree, node) {
  n_tip <- length(tree$tip.label)
  n_total <- n_tip + tree$Nnode
  if (!is.numeric(node) || length(node) != 1 || is.na(node) ||
      node < 1 || node > n_total || node != as.integer(node)) {
    stop("`node` must be a valid node number in the tree.", call. = FALSE)
  }

  descendant_nodes(tree, node, self_include = TRUE)
}

resolve_highlight_node <- function(x, node) {
  highlight_descendant_nodes(x$tree, node)
  collapsed <- x$collapse_state$nodes
  if (length(collapsed) > 0 && node %in% collapsed) {
    return(list(node = as.integer(node), collapsed = TRUE))
  }
  if (node %in% x$layout_data$node) {
    return(list(node = as.integer(node), collapsed = FALSE))
  }

  map <- x$collapse_state$hidden_to_collapsed
  key <- as.character(node)
  if (!is.null(map) && key %in% names(map)) {
    return(list(node = as.integer(unname(map[[key]])), collapsed = TRUE))
  }
  list(node = as.integer(node), collapsed = FALSE)
}

# Reuse the outline of the automatic collapse glyph to avoid recomputing the bounding box of hidden clades.
highlight_collapsed_data <- function(x, node, fill_color, border_color, alpha,
                                     linewidth, linetype) {
  dat <- x$collapse_data[x$collapse_data$node == node, , drop = FALSE]
  if (nrow(dat) == 0) {
    stop(
      "`node` is hidden by automatic collapsing and no collapsed glyph was ",
      "available. Use `show_all_tip = TRUE` to highlight the original clade.",
      call. = FALSE
    )
  }
  dat$group <- paste0("collapsed_highlight_", node)
  dat$clade_root_node <- node
  dat$fill <- fill_color
  dat$colour <- border_color
  dat$alpha <- alpha
  dat$linewidth <- linewidth
  dat$linetype <- linetype
  dat
}

check_visible_clade <- function(clade, node) {
  if (nrow(clade) == 0) {
    stop(
      "`node` ", node, " is hidden by automatic collapsing. Use ",
      "`show_all_tip = TRUE` to draw all tips, or highlight the visible ",
      "collapsed clade root.",
      call. = FALSE
    )
  }
  invisible(TRUE)
}

highlight_balance_children <- function(tree, node) {
  highlight_descendant_nodes(tree, node)
  children <- tree$edge[tree$edge[, 1] == as.integer(node), 2]
  if (length(children) < 2) {
    stop("`node` must be an internal node; balance cannot be a tip.",
         call. = FALSE)
  }
  if (length(children) > 2) {
    stop(
      "`node` must be binary; balance has >2 direct child nodes. ",
      "Use `ape::multi2di()` to convert the tree to binary.",
      call. = FALSE
    )
  }
  as.integer(children)
}

# Half a tip spacing, used as angular padding of fan highlights.
highlight_theta_padding <- function(nodes) {
  tip_theta <- sort(unique(nodes$theta[nodes$isTip & !is.na(nodes$theta)]))
  theta_step <- suppressWarnings(stats::median(diff(tip_theta), na.rm = TRUE))
  if (is.finite(theta_step) && theta_step > 0) {
    theta_step / 2
  } else {
    0.05
  }
}

highlight_project_radius <- function(r, layout, r_max) {
  if (layout == "inward_circular") {
    r_max * 1.25 - r
  } else {
    r
  }
}

highlight_sector_data <- function(x, node, fill_color, border_color, alpha,
                                  linewidth, linetype, extend, extendto, expand = 0) {
  nodes <- x$layout_data
  ids <- highlight_descendant_nodes(x$tree, node)
  clade <- nodes[nodes$node %in% ids, ]
  root <- nodes[match(node, nodes$node), ]
  check_visible_clade(clade, node)

  clade_tips <- clade[clade$isTip & !is.na(clade$theta), ]
  theta_values <- if (nrow(clade_tips) > 0) clade_tips$theta else clade$theta
  theta_values <- theta_values[!is.na(theta_values)]
  if (length(theta_values) == 0) {
    stop("Cannot calculate a sector highlight for this layout.",
         call. = FALSE)
  }

  theta_pad <- highlight_theta_padding(nodes)
  theta_min <- min(theta_values) - theta_pad
  theta_max <- max(theta_values) + theta_pad

  r_span <- diff(range(nodes$r, na.rm = TRUE))
  r_pad <- if (r_span > 0) r_span * 0.02 else 0.05
  r_min <- max(0, min(clade$r, na.rm = TRUE) - root$branch.length / 2)
  r_max <- max(clade$r, na.rm = TRUE) + r_pad + extend

  if (!is.null(extendto)) {
    if (!is.numeric(extendto) || length(extendto) != 1 || is.na(extendto)) {
      stop("`extendto` must be NULL or a single numeric value.",
           call. = FALSE)
    }
    r_max <- extendto
  }

  r_max <- max(r_min, r_max)
  tree_r_max <- max(nodes$r, na.rm = TRUE)
  rho_min <- highlight_project_radius(r_min, x$layout, tree_r_max)
  rho_max <- highlight_project_radius(r_max, x$layout, tree_r_max)
  inner <- max(0, min(rho_min, rho_max) - expand)
  outer <- max(rho_min, rho_max) + expand

  n_arc <- max(24, ceiling(abs(theta_max - theta_min) / (2 * pi) * 180))
  theta <- seq(theta_min, theta_max, length.out = n_arc)
  px <- c(outer * cos(theta), rev(inner * cos(theta)), outer * cos(theta[1]))
  py <- c(outer * sin(theta), rev(inner * sin(theta)), outer * sin(theta[1]))

  data.frame(
    x = px,
    y = py,
    group = node,
    clade_root_node = node,
    fill = fill_color,
    colour = border_color,
    alpha = alpha,
    linewidth = linewidth,
    linetype = linetype,
    stringsAsFactors = FALSE
  )
}

highlight_rect_data <- function(x, node, fill_color, border_color, alpha,
                                linewidth, linetype, extend, extendto, expand = 0) {
  nodes <- x$layout_data
  ids <- highlight_descendant_nodes(x$tree, node)
  clade <- nodes[nodes$node %in% ids, ]
  root <- nodes[match(node, nodes$node), ]
  check_visible_clade(clade, node)

  x_span <- diff(range(nodes$x, na.rm = TRUE))
  y_span <- diff(range(nodes$y, na.rm = TRUE))
  pad_x <- if (x_span > 0) x_span * 0.02 else 0.05

  if (x$layout == "dendrogram") {
    tip_x <- sort(unique(nodes$x[nodes$isTip]))
    x_step <- suppressWarnings(stats::median(diff(tip_x), na.rm = TRUE))
    pad_y <- 0
    pad_x <- if (is.finite(x_step) && x_step > 0) x_step / 2 else
      if (x_span > 0) x_span * 0.05 else 0.5
  } else {
    tip_y <- sort(unique(nodes$y[nodes$isTip]))
    y_step <- suppressWarnings(stats::median(diff(tip_y), na.rm = TRUE))
    pad_y <- if (is.finite(y_step) && y_step > 0) y_step / 2 else
      if (y_span > 0) y_span * 0.05 else 0.5
  }

  xmin <- min(clade$x, na.rm = TRUE) - pad_x
  depth_layout <- x$layout %in% c("rectangular", "slanted", "ellipse", "roundrect")
  xmax <- max(clade$x, na.rm = TRUE) + if (depth_layout) 0 else pad_x
  ymin <- min(clade$y, na.rm = TRUE) - pad_y
  ymax <- max(clade$y, na.rm = TRUE) + pad_y

  if (x$layout %in% c("rectangular", "slanted", "ellipse", "roundrect")) {
    xmin <- min(clade$x, na.rm = TRUE) - root$branch.length / 2
  }
  if (x$layout == "dendrogram") {
    ymax <- max(clade$y, na.rm = TRUE) + root$branch.length / 2
  }

  xmax <- xmax + extend
  if (!is.null(extendto)) {
    if (!is.numeric(extendto) || length(extendto) != 1 || is.na(extendto)) {
      stop("`extendto` must be NULL or a single numeric value.",
           call. = FALSE)
    }
    xmax <- extendto
  }

  data.frame(
    xmin = xmin - expand,
    xmax = max(xmin, xmax) + expand,
    ymin = ymin - expand,
    ymax = ymax + expand,
    clade_root_node = node,
    fill = fill_color,
    colour = border_color,
    alpha = alpha,
    linewidth = linewidth,
    linetype = linetype,
    stringsAsFactors = FALSE
  )
}

highlight_balance_rect_data <- function(x, node, fill_color, border_color,
                                        alpha, linewidth, linetype, extend,
                                        extendto, expand = 0) {
  nodes <- x$layout_data
  children <- highlight_balance_children(x$tree, node)
  ids_all <- highlight_descendant_nodes(x$tree, node)
  all_clade <- nodes[nodes$node %in% ids_all, ]
  root <- nodes[match(node, nodes$node), ]
  check_visible_clade(all_clade, node)

  tip_y <- sort(unique(nodes$y[nodes$isTip]))
  y_step <- suppressWarnings(stats::median(diff(tip_y), na.rm = TRUE))
  y_span <- diff(range(nodes$y, na.rm = TRUE))
  pad_y <- if (is.finite(y_step) && y_step > 0) y_step / 2 else
    if (y_span > 0) y_span * 0.05 else 0.5

  x_span <- diff(range(nodes$x, na.rm = TRUE))
  pad_x <- if (x_span > 0) x_span * 0.02 else 0.05
  xmin <- min(all_clade$x, na.rm = TRUE) - pad_x
  xmax <- max(all_clade$x, na.rm = TRUE) +
    (if (x$layout %in% c("rectangular", "slanted", "ellipse", "roundrect")) 0 else pad_x) + extend

  if (x$layout %in% c("rectangular", "slanted", "ellipse", "roundrect")) {
    xmin <- min(all_clade$x, na.rm = TRUE) - root$branch.length / 2
  }
  if (x$layout == "dendrogram") {
    ymax_shared <- max(all_clade$y, na.rm = TRUE) + root$branch.length / 2
  }

  if (!is.null(extendto)) {
    if (!is.numeric(extendto) || length(extendto) != 1 || is.na(extendto)) {
      stop("`extendto` must be NULL or a single numeric value.",
           call. = FALSE)
    }
    xmax <- extendto
  }

  out <- lapply(children, function(child) {
    ids <- highlight_descendant_nodes(x$tree, child)
    child_clade <- nodes[nodes$node %in% ids, ]
    check_visible_clade(child_clade, child)
    ymax <- max(child_clade$y, na.rm = TRUE) + pad_y
    if (x$layout == "dendrogram") ymax <- ymax_shared
    data.frame(
      xmin = xmin - expand,
      xmax = max(xmin, xmax) + expand,
      ymin = min(child_clade$y, na.rm = TRUE) - pad_y - expand,
      ymax = ymax + expand,
      clade_root_node = child,
      balance_node = node,
      fill = fill_color,
      colour = border_color,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      stringsAsFactors = FALSE
    )
  })
  do.call(rbind, out)
}

highlight_balance_sector_data <- function(x, node, fill_color, border_color,
                                          alpha, linewidth, linetype, extend,
                                          extendto, expand = 0) {
  nodes <- x$layout_data
  children <- highlight_balance_children(x$tree, node)
  ids_all <- highlight_descendant_nodes(x$tree, node)
  all_clade <- nodes[nodes$node %in% ids_all, ]
  root <- nodes[match(node, nodes$node), ]
  check_visible_clade(all_clade, node)

  r_span <- diff(range(nodes$r, na.rm = TRUE))
  r_pad <- if (r_span > 0) r_span * 0.02 else 0.05
  r_min <- max(0, min(all_clade$r, na.rm = TRUE) -
                 root$branch.length / 2)
  r_max <- max(all_clade$r, na.rm = TRUE) + r_pad + extend

  if (!is.null(extendto)) {
    if (!is.numeric(extendto) || length(extendto) != 1 || is.na(extendto)) {
      stop("`extendto` must be NULL or a single numeric value.",
           call. = FALSE)
    }
    r_max <- extendto
  }

  r_max <- max(r_min, r_max)
  tree_r_max <- max(nodes$r, na.rm = TRUE)
  rho_min <- highlight_project_radius(r_min, x$layout, tree_r_max)
  rho_max <- highlight_project_radius(r_max, x$layout, tree_r_max)
  inner <- max(0, min(rho_min, rho_max) - expand)
  outer <- max(rho_min, rho_max) + expand
  theta_pad <- highlight_theta_padding(nodes)

  out <- lapply(children, function(child) {
    ids <- highlight_descendant_nodes(x$tree, child)
    child_clade <- nodes[nodes$node %in% ids, ]
    check_visible_clade(child_clade, child)
    child_tips <- child_clade[child_clade$isTip & !is.na(child_clade$theta), ]
    theta_values <- if (nrow(child_tips) > 0) child_tips$theta else
      child_clade$theta
    theta_values <- theta_values[!is.na(theta_values)]
    if (length(theta_values) == 0) {
      stop("Cannot calculate a sector balance highlight for this layout.",
           call. = FALSE)
    }

    theta_min <- min(theta_values) - theta_pad
    theta_max <- max(theta_values) + theta_pad
    n_arc <- max(24, ceiling(abs(theta_max - theta_min) / (2 * pi) * 180))
    theta <- seq(theta_min, theta_max, length.out = n_arc)
    px <- c(outer * cos(theta), rev(inner * cos(theta)),
            outer * cos(theta[1]))
    py <- c(outer * sin(theta), rev(inner * sin(theta)),
            outer * sin(theta[1]))

    data.frame(
      x = px,
      y = py,
      group = child,
      clade_root_node = child,
      balance_node = node,
      fill = fill_color,
      colour = border_color,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      stringsAsFactors = FALSE
    )
  })
  do.call(rbind, out)
}

highlight_balance_encircle_data <- function(x, node, fill_color, border_color,
                                            alpha, linewidth, linetype,
                                            expand) {
  children <- highlight_balance_children(x$tree, node)
  out <- lapply(children, function(child) {
    highlight_encircle_data(
      x = x,
      node = child,
      fill_color = fill_color,
      border_color = border_color,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      expand = expand
    )
  })
  dat <- do.call(rbind, out)
  dat$balance_node <- node
  dat
}

highlight_hull <- function(x, y, radius) {
  ok <- is.finite(x) & is.finite(y)
  angle <- seq(0, 2 * pi, length.out = 17)[-17]
  px <- as.vector(outer(angle, x[ok], function(a, v) v + radius * cos(a)))
  py <- as.vector(outer(angle, y[ok], function(a, v) v + radius * sin(a)))
  h <- rev(grDevices::chull(px, py))
  first <- order(px[h], py[h])[1]
  h <- h[c(first:length(h), seq_len(first - 1))]
  list(x = px[h], y = py[h])
}

highlight_hull_hits <- function(ring, px, py) {
  m <- length(ring$x)
  inside <- is.finite(px) & is.finite(py)
  j <- c(seq_len(m)[-1], 1L)
  for (i in seq_len(m)) {
    inside <- inside & ((ring$x[j[i]] - ring$x[i]) * (py - ring$y[i]) -
                          (ring$y[j[i]] - ring$y[i]) * (px - ring$x[i]) >= 0)
  }
  any(inside)
}

highlight_encircle_data <- function(x, node, fill_color, border_color, alpha,
                                    linewidth, linetype, expand) {
  nodes <- x$layout_data
  ids <- highlight_descendant_nodes(x$tree, node)
  clade <- nodes[nodes$node %in% ids, ]
  check_visible_clade(clade, node)

  x_span <- diff(range(nodes$x, na.rm = TRUE))
  y_span <- diff(range(nodes$y, na.rm = TRUE))
  pad <- max(x_span, y_span) * min(0.03, 0.02 / sqrt(max(1, sum(nodes$isTip))))
  if (!is.finite(pad) || pad <= 0) pad <- 0.1
  edge <- x$tree$edge
  parent <- edge[match(nodes$node, edge[, 2]), 1]
  skip <- node
  while (!is.na(p <- parent[match(utils::tail(skip, 1), nodes$node)])) skip <- c(skip, p)
  others <- nodes[!(nodes$node %in% c(ids, skip)), ]
  for (i in 0:5) {
    ring <- highlight_hull(clade$x, clade$y, pad)
    if (pad <= 0 || !highlight_hull_hits(ring, others$x, others$y)) break
    pad <- if (i == 4) 0 else pad / 2
  }
  ring <- highlight_hull(clade$x, clade$y, pad + expand)

  data.frame(
    x = ring$x,
    y = ring$y,
    group = node,
    clade_root_node = node,
    fill = fill_color,
    colour = border_color,
    alpha = alpha,
    linewidth = linewidth,
    linetype = linetype,
    stringsAsFactors = FALSE
  )
}

highlight_gradient_fill <- function(fill, alpha, direction, length_out) {
  colors <- grDevices::adjustcolor(c(fill, "white"), alpha.f = alpha)
  x1 <- 0
  x2 <- 1
  y1 <- 0.5
  y2 <- 0.5

  if (direction == "left") {
    colors <- rev(colors)
  } else if (direction == "top") {
    x1 <- 0.5
    x2 <- 0.5
    y1 <- 0
    y2 <- 1
    colors <- rev(colors)
  } else if (direction == "bottom") {
    x1 <- 0.5
    x2 <- 0.5
    y1 <- 0
    y2 <- 1
  }

  grid::linearGradient(
    x1 = x1, x2 = x2,
    y1 = y1, y2 = y2,
    colours = colors,
    stops = seq(0, 1, length.out = length_out)
  )
}

GeomTaijitreeHighlightRect <- ggplot2::ggproto(
  "GeomTaijitreeHighlightRect",
  ggplot2::Geom,
  required_aes = c("xmin", "xmax", "ymin", "ymax"),
  default_aes = ggplot2::aes(),
  draw_key = ggplot2::draw_key_polygon,
  draw_panel = function(data, panel_params, coord, linejoin = "mitre",
                        gradient = FALSE, gradient_direction = "right",
                        gradient_length = 2, roundrect = FALSE,
                        roundrect_r = 0.05, fill_value = "steelblue",
                        border_value = NA, alpha = 0.5, linewidth = 0.5,
                        linetype = 1) {
    coords <- coord$transform(data, panel_params)
    grobs <- lapply(seq_len(nrow(coords)), function(i) {
      row <- coords[i, ]
      fill <- if (isTRUE(gradient)) {
        highlight_gradient_fill(fill_value, alpha, gradient_direction,
                                gradient_length)
      } else {
        grDevices::adjustcolor(fill_value, alpha.f = alpha)
      }
      gp <- grid::gpar(
        col = border_value,
        fill = fill,
        lwd = linewidth * ggplot2::.pt,
        lty = linetype,
        linejoin = linejoin,
        lineend = if (identical(linejoin, "round")) "round" else "square"
      )

      if (isTRUE(roundrect)) {
        grid::roundrectGrob(
          x = row$xmin,
          y = row$ymax,
          width = row$xmax - row$xmin,
          height = row$ymax - row$ymin,
          r = grid::unit(roundrect_r, "snpc"),
          default.units = "native",
          just = c("left", "top"),
          gp = gp
        )
      } else {
        grid::rectGrob(
          x = row$xmin,
          y = row$ymax,
          width = row$xmax - row$xmin,
          height = row$ymax - row$ymin,
          default.units = "native",
          just = c("left", "top"),
          gp = gp
        )
      }
    })
    grid::grobTree(children = do.call(grid::gList, grobs))
  }
)

geom_highlight_rect <- function(data, gradient = FALSE,
                                gradient_direction = "right",
                                gradient_length = 2,
                                roundrect = FALSE,
                                roundrect_r = 0.05,
                                fill_value = "steelblue",
                                border_value = NA,
                                alpha = 0.5,
                                linewidth = 0.5,
                                linetype = 1,
                                linejoin = "mitre", ...) {
  ggplot2::layer(
    data = data,
    mapping = ggplot2::aes(
      xmin = .data$xmin, xmax = .data$xmax,
      ymin = .data$ymin, ymax = .data$ymax
    ),
    stat = "identity",
    geom = GeomTaijitreeHighlightRect,
    position = "identity",
    inherit.aes = FALSE,
    params = list(
      gradient = gradient,
      gradient_direction = gradient_direction,
      gradient_length = gradient_length,
      roundrect = roundrect,
      roundrect_r = roundrect_r,
      fill_value = fill_value,
      border_value = border_value,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      linejoin = linejoin,
      ...
    )
  )
}

#' Highlight selected clades
#'
#' Shade the area occupied by each selected clade.
#'
#' @param x A `taijitree` object.
#' @param node Node numbers identifying clades to highlight.
#' @param shape Highlight shape, with `"auto"` enclosing unrooted clades and
#'   using bands elsewhere.
#' @param fill_color Highlight fill color.
#' @param border_color Border color or `NA` for no border.
#' @param alpha Opacity between 0 and 1.
#' @param linewidth Line width.
#' @param linetype Numeric or named line type.
#' @param extend Extra distance beyond the outer edge.
#' @param extendto Absolute position of the outer edge.
#' @param gradient Whether to fade the fill to white.
#' @param gradient_direction Fade direction, `"right"`, `"left"`, `"top"`, or
#'   `"bottom"`.
#' @param gradient_length Number of gradient stops.
#' @param expand Nonnegative padding in tree layout units.
#' @param to_bottom Whether to place this layer behind existing layers.
#' @param ... Additional highlight styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_highlight(node = 17)
#'
#' @export
add_highlight <- function(x, node,
                          shape = c("auto", "rect", "encircle", "roundrect"),
                          fill_color = "steelblue",
                          border_color = NA,
                          alpha = 0.5,
                          linewidth = 0.5,
                          linetype = 1,
                          extend = 0,
                          extendto = NULL,
                          gradient = FALSE,
                          gradient_direction = c("right", "left", "top",
                                                 "bottom", "rt", "tr"),
                          gradient_length = 2,
                          expand = 0,
                          to_bottom = FALSE,
                          ...) {
  check_taijitree(x)
  if (missing(node)) {
    stop("`node` is required.", call. = FALSE)
  }
  if (length(shape) > 1) shape <- shape[1]
  shape <- standardize_highlight_shape(shape)
  fill_color <- validate_static_color(fill_color, arg = "fill_color")
  border_color <- validate_static_color_or_na(border_color,
                                              arg = "border_color")
  if (length(gradient_direction) > 1) gradient_direction <- gradient_direction[1]
  gradient_direction <- standardize_gradient_direction(gradient_direction)

  if (!is.logical(gradient) || length(gradient) != 1 || is.na(gradient)) {
    stop("`gradient` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.numeric(alpha) || length(alpha) != 1 || is.na(alpha) ||
      alpha < 0 || alpha > 1) {
    stop("`alpha` must be a single number between 0 and 1.",
         call. = FALSE)
  }
  if (!is.numeric(gradient_length) || length(gradient_length) != 1 ||
      is.na(gradient_length) || gradient_length < 2) {
    stop("`gradient_length` must be a single number >= 2.", call. = FALSE)
  }
  if (!is.numeric(expand) || length(expand) != 1 || is.na(expand) ||
      expand < 0) {
    stop("`expand` must be a single non-negative number.", call. = FALSE)
  }
  if (!is.numeric(extend) || length(extend) != 1 || is.na(extend)) {
    stop("`extend` must be a single numeric value.", call. = FALSE)
  }

  node <- as.integer(node)
  before <- length(x$plot$layers)
  for (nd in node) {
    x$annotations <- c(x$annotations, list(list(
      type = "highlight", node = nd, shape = shape, fill = fill_color,
      border = border_color, alpha = alpha, extend = extend,
      extendto = extendto, expand = expand, to_bottom = isTRUE(to_bottom)
    )))
    x <- register_layer(x, "highlight", list(
      node = nd, shape = shape, fill = fill_color, border = border_color,
      alpha = alpha, linewidth = linewidth, linetype = linetype, extend = extend,
      extendto = extendto, expand = expand, gradient = isTRUE(gradient),
      gradient_direction = gradient_direction, gradient_length = gradient_length
    ))
    resolved <- resolve_highlight_node(x, nd)
    nd <- resolved$node
    layer_shape <- shape
    if (layer_shape == "auto") {
      layer_shape <- if (x$layout %in% c("equal_angle", "ape", "daylight")) {
        "encircle"
      } else {
        "rect"
      }
    }

    if (isTRUE(resolved$collapsed)) {
      if (isTRUE(gradient)) {
        warning("`gradient = TRUE` is ignored for collapsed-clade highlights.",
                call. = FALSE)
      }
      dat <- highlight_collapsed_data(
        x = x,
        node = nd,
        fill_color = fill_color,
        border_color = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype
      )
      x$plot <- x$plot +
        ggplot2::geom_polygon(
          data = dat,
          mapping = ggplot2::aes(
            x = .data$x, y = .data$y,
            group = .data$group
          ),
          fill = fill_color,
          colour = border_color,
          alpha = alpha,
          linewidth = linewidth,
          linetype = linetype,
          inherit.aes = FALSE,
          show.legend = FALSE,
          ...
        )
    } else if (layer_shape == "encircle") {
      if (isTRUE(gradient)) {
        warning("`gradient = TRUE` is ignored for `shape = \"encircle\"`.",
                call. = FALSE)
      }
      dat <- highlight_encircle_data(
        x = x,
        node = nd,
        fill_color = fill_color,
        border_color = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype,
        expand = expand
      )
      x$plot <- x$plot +
        ggplot2::geom_polygon(
          data = dat,
          mapping = ggplot2::aes(
            x = .data$x, y = .data$y,
            group = .data$group
          ),
          fill = fill_color,
          colour = border_color,
          alpha = alpha,
          linewidth = linewidth,
          linetype = linetype,
          inherit.aes = FALSE,
          show.legend = FALSE,
          ...
        )
    } else if (x$layout %in% highlight_sector_layouts()) {
      if (layer_shape == "roundrect") {
        warning("`shape = \"roundrect\"` falls back to a sector highlight ",
                "for circular/fan/radial/inward-circular layouts.",
                call. = FALSE)
      }
      if (isTRUE(gradient)) {
        warning("`gradient = TRUE` is ignored for sector highlights.",
                call. = FALSE)
      }
      dat <- highlight_sector_data(
        x = x,
        node = nd,
        fill_color = fill_color,
        border_color = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype,
        extend = extend,
        extendto = extendto,
        expand = expand
      )
      x$plot <- x$plot +
        ggplot2::geom_polygon(
          data = dat,
          mapping = ggplot2::aes(
            x = .data$x, y = .data$y,
            group = .data$group
          ),
          fill = fill_color,
          colour = border_color,
          alpha = alpha,
          linewidth = linewidth,
          linetype = linetype,
          inherit.aes = FALSE,
          show.legend = FALSE,
          ...
        )
    } else {
      dat <- highlight_rect_data(
        x = x,
        node = nd,
        fill_color = fill_color,
        border_color = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype,
        extend = extend,
        extendto = extendto,
        expand = expand
      )
      x$plot <- x$plot +
        geom_highlight_rect(
          data = dat,
          gradient = gradient,
          gradient_direction = gradient_direction,
          gradient_length = as.integer(gradient_length),
          roundrect = layer_shape == "roundrect",
          fill_value = fill_color,
          border_value = border_color,
          alpha = alpha,
          linewidth = linewidth,
          linetype = linetype,
          ...
        )
    }
  }

  if (isTRUE(to_bottom)) {
    added <- seq.int(before + 1L, length(x$plot$layers))
    x$plot$layers <- c(x$plot$layers[added], x$plot$layers[-added])
    x <- move_registered_layers_to_bottom(x, length(node), length(added))
  }
  x
}

#' Highlight two sister clades
#'
#' Highlight the two groups descending from a binary internal node.
#'
#' @param x A `taijitree` object.
#' @param node Number of an internal node with exactly two children.
#' @param fill_color Highlight fill color.
#' @param border_color Border color or `NA` for no border.
#' @param alpha Opacity between 0 and 1.
#' @param linewidth Line width.
#' @param linetype Numeric or named line type.
#' @param extend Extra distance beyond the outer edge.
#' @param extendto Absolute position of the outer edge.
#' @param expand Nonnegative padding in tree layout units.
#' @param to_bottom Whether to place this layer behind existing layers.
#' @param ... Additional highlight styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_balance_highlight(node = 21)
#'
#' @export
add_balance_highlight <- function(x, node,
                                  fill_color = "steelblue",
                                  border_color = "white",
                                  alpha = 0.5,
                                  linewidth = 0.5,
                                  linetype = 1,
                                  extend = 0,
                                  extendto = NULL,
                                  expand = 0,
                                  to_bottom = FALSE,
                                  ...) {
  check_taijitree(x)
  if (missing(node)) {
    stop("`node` is required.", call. = FALSE)
  }
  if (!is.numeric(node) || length(node) != 1 || is.na(node)) {
    stop("`node` must be a single binary internal node number.",
         call. = FALSE)
  }
  fill_color <- validate_static_color(fill_color, arg = "fill_color")
  border_color <- validate_static_color_or_na(border_color,
                                              arg = "border_color")
  if (!is.numeric(alpha) || length(alpha) != 1 || is.na(alpha) ||
      alpha < 0 || alpha > 1) {
    stop("`alpha` must be a single number between 0 and 1.",
         call. = FALSE)
  }
  if (!is.numeric(extend) || length(extend) != 1 || is.na(extend)) {
    stop("`extend` must be a single numeric value.", call. = FALSE)
  }
  if (!is.numeric(expand) || length(expand) != 1 || is.na(expand) ||
      expand < 0) {
    stop("`expand` must be a single non-negative number.", call. = FALSE)
  }

  node <- as.integer(node)
  before <- length(x$plot$layers)
  x <- register_layer(x, "balance_highlight", list(
    node = node, fill = fill_color, border = border_color, alpha = alpha,
    linewidth = linewidth, linetype = linetype, extend = extend,
    extendto = extendto, expand = expand
  ))

  if (x$layout %in% c("equal_angle", "ape", "daylight")) {
    dat <- highlight_balance_encircle_data(
      x = x,
      node = node,
      fill_color = fill_color,
      border_color = border_color,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      expand = expand
    )
    x$plot <- x$plot +
      ggplot2::geom_polygon(
        data = dat,
        mapping = ggplot2::aes(
          x = .data$x, y = .data$y,
          group = .data$group
        ),
        fill = fill_color,
        colour = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype,
        inherit.aes = FALSE,
        show.legend = FALSE,
        ...
      )
  } else if (x$layout %in% highlight_sector_layouts()) {
    dat <- highlight_balance_sector_data(
      x = x,
      node = node,
      fill_color = fill_color,
      border_color = border_color,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      extend = extend,
      extendto = extendto,
      expand = expand
    )
    x$plot <- x$plot +
      ggplot2::geom_polygon(
        data = dat,
        mapping = ggplot2::aes(
          x = .data$x, y = .data$y,
          group = .data$group
        ),
        fill = fill_color,
        colour = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype,
        inherit.aes = FALSE,
        show.legend = FALSE,
        ...
      )
  } else {
    dat <- highlight_balance_rect_data(
      x = x,
      node = node,
      fill_color = fill_color,
      border_color = border_color,
      alpha = alpha,
      linewidth = linewidth,
      linetype = linetype,
      extend = extend,
      extendto = extendto,
      expand = expand
    )
    x$plot <- x$plot +
      geom_highlight_rect(
        data = dat,
        fill_value = fill_color,
        border_value = border_color,
        alpha = alpha,
        linewidth = linewidth,
        linetype = linetype,
        ...
      )
  }

  if (isTRUE(to_bottom)) {
    added <- seq.int(before + 1L, length(x$plot$layers))
    x$plot$layers <- c(x$plot$layers[added], x$plot$layers[-added])
    x <- move_registered_layers_to_bottom(x, 1L, length(added))
  }
  x
}
