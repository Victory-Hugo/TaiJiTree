.rect_family_layouts <- c("rectangular", "slanted", "ellipse", "roundrect", "dendrogram")
.mirror_choices <- c("none", "horizontal", "vertical")

#' Rotate or mirror a tree
#'
#' Rotate or reflect the tree and its annotations together.
#'
#' @param x A `taijitree` object.
#' @param angle Clockwise rotation in degrees.
#' @param mirror Reflection direction.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_tree_rotation(angle = 90)
#'
#' @export
adjust_tree_rotation <- function(x, angle = 0, mirror = c("none", "horizontal", "vertical")) {
  check_taijitree(x)
  mirror <- match.arg(mirror)
  if (!is.numeric(angle) || length(angle) != 1L || !is.finite(angle)) {
    stop("`angle` must be a single number of degrees.", call. = FALSE)
  }
  angle <- angle %% 360
  check_rotation_angle(x$layout, angle, isTRUE(x$has_tree))
  x$view_rotation <- if (angle == 0 && mirror == "none") NULL else list(angle = angle, mirror = mirror)
  x
}

check_rotation_angle <- function(layout, angle, known) {
  if (known && layout %in% .rect_family_layouts && angle %% 90 != 0) {
    stop("The \"", layout, "\" layout is turned in quarter turns: `angle` must be ",
         "0, 90, 180 or 270.", call. = FALSE)
  }
  invisible(TRUE)
}

# ---- Transform matrices ----

# 2x2 matrix in screen coordinates (x right, y down), ordered [a b; c d]; same convention as orient.js in Studio.
mat2 <- function(a, b, c, d) matrix(c(a, c, b, d), 2L, 2L)
screen_turns <- function(n) {
  switch(as.character(n %% 4L), "0" = mat2(1, 0, 0, 1), "1" = mat2(0, -1, 1, 0),
         "2" = mat2(-1, 0, 0, -1), "3" = mat2(0, 1, -1, 0))
}
screen_mirror <- function(mirror) {
  switch(mirror, none = mat2(1, 0, 0, 1), horizontal = mat2(-1, 0, 0, 1), vertical = mat2(1, 0, 0, -1))
}
screen_rotation <- function(angle) {
  r <- angle * pi / 180
  mat2(cos(r), -sin(r), sin(r), cos(r))
}
# Screen matrix to data coordinates (y up): M_data = S M S, S = diag(1, -1).
to_data_matrix <- function(m) diag(c(1, -1)) %*% m %*% diag(c(1, -1))

# Scene decomposition for rectangular layouts: G = mirror o rotation o the layout's own view; for an even number of quarter turns F = G, otherwise F = G o (-90 degrees),
# and F is the axis flip (fx, fy) relative to the default scene view, matching linearOrientation() in Studio.
rect_family_flips <- function(layout, angle, mirror) {
  quarter <- as.integer(round(angle / 90)) %% 4L
  own <- if (identical(layout, "dendrogram")) screen_turns(1L) else screen_turns(0L)
  g <- screen_mirror(mirror) %*% screen_turns(quarter) %*% own
  swap <- abs(g[1, 2]) > 0.5
  f <- if (swap) g %*% screen_turns(3L) else g
  list(fx = f[1, 1] < 0, fy = f[2, 2] < 0, swap = swap)
}

# ---- Layer transforms ----

.position_pairs <- list(c("x", "y"), c("xend", "yend"))
.rect_aes <- c("xmin", "xmax", "ymin", "ymax")

eval_aes <- function(layer, aes_name, data) {
  quo <- layer$mapping[[aes_name]]
  if (is.null(quo)) return(NULL)
  expr <- if (inherits(quo, "quosure")) rlang::quo_get_expr(quo) else quo
  env <- if (inherits(quo, "quosure")) rlang::quo_get_env(quo) else globalenv()
  eval(expr, c(list(.data = data), as.list(data)), env)
}

set_aes_column <- function(layer, data, aes_name, values) {
  column <- unused_plot_column(data, paste0(".o_", aes_name))
  data[[column]] <- values
  mapping <- layer$mapping
  mapping[[aes_name]] <- ggplot2::aes(x = .data[[column]])$x
  list(data = data, mapping = mapping)
}

# Text: orientation beyond position. `m` is the data-coordinate matrix; tip labels rotate with the tree and stay readable, other text keeps its orientation and only the anchor is mirrored by flips.
orient_text_values <- function(angle, hjust, vjust, m, along, flips) {
  if (!along) {
    if (flips$fx) hjust <- 1 - hjust
    if (flips$fy) vjust <- 1 - vjust
    return(list(angle = angle, hjust = hjust, vjust = vjust))
  }
  a <- angle * pi / 180
  u <- m %*% rbind(cos(a), sin(a))
  new <- atan2(u[2, ], u[1, ]) * 180 / pi
  if (det(m) < 0) vjust <- 1 - vjust
  upside <- cos(new * pi / 180) < -1e-6
  new[upside] <- new[upside] + 180
  new <- ((new + 180) %% 360) - 180
  hjust[upside] <- 1 - hjust[upside]
  vjust[upside] <- 1 - vjust[upside]
  list(angle = new, hjust = hjust, vjust = vjust)
}

is_d4 <- function(m) all(abs(abs(m) - round(abs(m))) < 1e-9)

orient_layer <- function(layer, m, flips, along) {
  data <- layer$data
  if (!is.data.frame(data)) return(layer)
  out <- ggproto_child(layer)
  mapping <- layer$mapping
  touched <- FALSE
  apply_pair <- function(ax, ay) {
    vx <- eval_aes(layer, ax, data)
    vy <- eval_aes(layer, ay, data)
    if (is.null(vx) || is.null(vy)) return()
    p <- m %*% rbind(as.numeric(vx), as.numeric(vy))
    a <- set_aes_column(layer, data, ax, p[1, ])
    data <<- a$data
    mapping[[ax]] <<- a$mapping[[ax]]
    b <- set_aes_column(layer, data, ay, p[2, ])
    data <<- b$data
    mapping[[ay]] <<- b$mapping[[ay]]
    touched <<- TRUE
  }
  for (pair in .position_pairs) apply_pair(pair[1], pair[2])
  rect <- lapply(.rect_aes, function(a) eval_aes(layer, a, data))
  if (!any(vapply(rect, is.null, logical(1)))) {
    if (!is_d4(m)) {
      stop("A rectangle layer cannot be rotated by an angle that is not a multiple of 90.", call. = FALSE)
    }
    p1 <- m %*% rbind(as.numeric(rect[[1]]), as.numeric(rect[[3]]))
    p2 <- m %*% rbind(as.numeric(rect[[2]]), as.numeric(rect[[4]]))
    values <- list(xmin = pmin(p1[1, ], p2[1, ]), xmax = pmax(p1[1, ], p2[1, ]),
                   ymin = pmin(p1[2, ], p2[2, ]), ymax = pmax(p1[2, ], p2[2, ]))
    for (a in .rect_aes) {
      r <- set_aes_column(layer, data, a, values[[a]])
      data <- r$data
      mapping[[a]] <- r$mapping[[a]]
    }
    touched <- TRUE
  }
  if (inherits(layer$geom, c("GeomText", "GeomLabel"))) {
    get <- function(name, default) {
      v <- eval_aes(layer, name, data)
      if (is.null(v)) v <- layer$aes_params[[name]]
      if (is.null(v)) v <- default
      rep_len(as.numeric(v), nrow(data))
    }
    t <- orient_text_values(get("angle", 0), get("hjust", 0.5), get("vjust", 0.5), m, along, flips)
    for (a in c("angle", "hjust", "vjust")) {
      r <- set_aes_column(layer, data, a, t[[a]])
      data <- r$data
      mapping[[a]] <- r$mapping[[a]]
    }
    out$aes_params[c("angle", "hjust", "vjust")] <- NULL
    touched <- TRUE
  }
  if (inherits(layer$geom, "GeomCurve") && det(m) < 0) {
    out$geom_params$curvature <- -(layer$geom_params$curvature %||% 0.5)
  }
  if (touched) {
    out$data <- data
    out$mapping <- mapping
  }
  out
}

# The panel range (xlim / ylim of coord) follows the same transform: bounding box of the transformed corners, a bounding square for equal-aspect coordinates.
orient_coord <- function(coord, m) {
  lim <- coord$limits
  xl <- lim$x
  yl <- lim$y
  if (is.null(xl) || is.null(yl)) return(coord)
  corners <- m %*% rbind(c(xl[1], xl[2], xl[1], xl[2]), c(yl[1], yl[1], yl[2], yl[2]))
  rx <- range(corners[1, ])
  ry <- range(corners[2, ])
  if (inherits(coord, "CoordCartesian") && !is.null(coord$ratio)) {
    half <- max(diff(rx), diff(ry)) / 2
    rx <- mean(rx) + c(-half, half)
    ry <- mean(ry) + c(-half, half)
  }
  ggproto_child(coord, limits = list(x = rx, y = ry))
}

# ggplot used for drawing: layers are transformed by `$view_rotation`; the scale bar is regenerated at its corner in the transformed view.
# Linear map from plot coordinates to the rotated or mirrored coordinates drawn by orient_plot().
orient_matrix <- function(x) {
  rot <- x$view_rotation
  screen <- screen_mirror(rot$mirror) %*% (
    if (x$layout %in% .rect_family_layouts) screen_turns(as.integer(round(rot$angle / 90))) else screen_rotation(rot$angle)
  )
  to_data_matrix(screen)
}

orient_plot <- function(x) {
  rot <- x$view_rotation
  layout <- x$layout
  check_rotation_angle(layout, rot$angle, TRUE)
  m <- orient_matrix(x)
  flips <- if (layout %in% .rect_family_layouts) {
    rect_family_flips(layout, rot$angle, rot$mirror)
  } else {
    list(fx = FALSE, fy = FALSE)
  }
  plot <- x$plot
  tip_layers <- integer(0)
  bar_layers <- integer(0)
  for (entry in x$layers) {
    span <- entry$params$layer_span
    index <- entry$params$layer_index
    if (identical(entry$type, "tip_labels") && !is.null(span)) tip_layers <- c(tip_layers, seq.int(span[1], span[2]))
    if (identical(entry$type, "scale_bar") && !is.null(span)) bar_layers <- c(bar_layers, seq.int(span[1], span[2]))
  }
  for (i in seq_along(plot$layers)) {
    if (i %in% bar_layers) next
    plot$layers[[i]] <- orient_layer(plot$layers[[i]], m, flips, i %in% tip_layers)
  }
  plot$coordinates <- orient_coord(plot$coordinates, m)
  plot <- regenerate_scale_bars(x, plot, m)
  # The distance axis of theme presets is only meaningful in the original orientation and is not drawn after a transform.
  if (!is.null(x$theme_params) && !identical(x$theme_params$preset, "void")) {
    plot <- plot + ggplot2::theme(
      axis.line = ggplot2::element_blank(), axis.ticks = ggplot2::element_blank(),
      axis.text = ggplot2::element_blank(), axis.title = ggplot2::element_blank(),
      panel.border = ggplot2::element_blank()
    )
  }
  if (layout %in% .rect_family_layouts && as.integer(round(rot$angle / 90)) %% 2L == 1L &&
      !is.null(x$size_adjusted) && isTRUE(x$size_adjusted)) {
    plot <- plot + .panel_size_theme(x$height, x$width, x$unit)
  }
  plot
}

# Scale bar: drawn along the distance axis; if that axis is vertical after the transform a vertical line is drawn, positioned at the corner of the transformed node bounding box.
regenerate_scale_bars <- function(x, plot, m) {
  for (entry in x$layers) {
    if (!identical(entry$type, "scale_bar")) next
    p <- entry$params
    ld <- x$layout_data
    pts <- m %*% rbind(ld$x, ld$y)
    box <- list(x = range(pts[1, ], na.rm = TRUE), y = range(pts[2, ], na.rm = TRUE))
    vertical <- if (x$layout %in% .rect_family_layouts) {
      dir <- m %*% (if (identical(x$layout, "dendrogram")) c(0, -1) else c(1, 0))
      abs(dir[2]) > abs(dir[1])
    } else {
      FALSE
    }
    g <- scale_bar_geometry(x, p$length, p$position, p$unit, box = box, vertical = vertical)
    span <- p$layer_span
    first <- span[1]
    if (p$linewidth > 0) {
      plot$layers[[first]] <- with_data(plot$layers[[first]], g$segments)
      plot$layers[[span[2]]] <- with_data(plot$layers[[span[2]]], g$label)
    } else {
      plot$layers[[first]] <- with_data(plot$layers[[first]], g$label)
    }
  }
  plot
}

with_data <- function(layer, data) {
  out <- ggproto_child(layer)
  out$data <- data
  out
}

# ggplot for output: equal to `$plot` when no rotation or mirroring is set.
taijitree_plot <- function(x) {
  plot <- if (is.null(x$view_rotation)) x$plot else orient_plot(x)
  clear_transparent_layers(fit_legend_rows(fit_text_margins(fit_isometric_aspect(plot, x), x)))
}

# With a panel of set width and height, ggplot2 cannot keep the aspect of coord_fixed(), so equal-aspect layouts would be
# stretched to the panel. The coordinate range is widened about its centre to the panel's aspect, so a data unit has the
# same physical length along x and y.
fit_isometric_aspect <- function(plot, x) {
  coord <- plot$coordinates
  w <- x$width
  h <- x$height
  if (!x$layout %in% .isometric_layouts() || !inherits(coord, "CoordCartesian") || is.null(coord$ratio) ||
      !is.numeric(w) || !is.numeric(h) || is.na(w) || is.na(h) || w <= 0 || h <= 0) {
    return(plot)
  }
  xl <- coord$limits$x
  yl <- coord$limits$y
  if (is.null(xl) || is.null(yl) || any(!is.finite(c(xl, yl)))) return(plot)
  ratio <- coord$ratio %||% 1
  sx <- diff(xl)
  sy <- diff(yl) * ratio
  target <- w / h
  if (sx <= 0 || sy <= 0 || abs(sx / sy - target) < 1e-9) return(plot)
  if (sx / sy < target) {
    xl <- mean(xl) + c(-1, 1) * sy * target / 2
  } else {
    yl <- mean(yl) + c(-1, 1) * sx / target / ratio / 2
  }
  plot$coordinates <- ggproto_child(coord, limits = list(x = xl, y = yl))
  plot
}
