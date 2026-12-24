# Room for text drawn outside the panel. Labels of tips, clades, scales and tracks may reach past the panel; at output
# time their glyph boxes are measured with their final font, size, angle and justification, and each side of the panel
# gets the room its own text needs. On a side with legends the room lies between the panel and the legends.

text_layer_geoms <- c("GeomText", "GeomLabel")

# Glyph boxes (mm, relative to the panel's lower left corner) of the text layers of a built plot.
text_glyph_extent <- function(plot, built, panel_w, panel_h) {
  pp <- built$layout$panel_params[[1]]
  xr <- pp$x.range
  yr <- pp$y.range
  if (is.null(xr) || is.null(yr) || diff(xr) <= 0 || diff(yr) <= 0) return(NULL)
  lo <- c(x = Inf, y = Inf)
  hi <- c(x = -Inf, y = -Inf)
  for (i in seq_along(plot$layers)) {
    if (!inherits(plot$layers[[i]]$geom, text_layer_geoms)) next
    d <- built$data[[i]]
    if (!nrow(d) || is.null(d$label)) next
    ok <- is.finite(d$x) & is.finite(d$y) & !is.na(d$label)
    d <- d[ok, , drop = FALSE]
    if (!nrow(d)) next
    px <- (d$x - xr[1]) / diff(xr) * panel_w
    py <- (d$y - yr[1]) / diff(yr) * panel_h
    size <- (d$size %||% 3.88) * ggplot2::.pt
    family <- d$family %||% ""
    face <- d$fontface %||% 1
    wh <- text_label_sizes(as.character(d$label), size, family, face)
    pad <- if (inherits(plot$layers[[i]]$geom, "GeomLabel")) 1.5 else 0
    w <- wh$w + 2 * pad
    h <- wh$h + 2 * pad
    hj <- text_just(d$hjust, nrow(d))
    vj <- text_just(d$vjust, nrow(d))
    a <- (if (is.null(d$angle)) 0 else as.numeric(d$angle)) * pi / 180
    a <- rep_len(a, nrow(d))
    for (corner in list(c(0, 0), c(1, 0), c(1, 1), c(0, 1))) {
      cx <- (corner[1] - hj) * w
      cy <- (corner[2] - vj) * h
      gx <- px + cx * cos(a) - cy * sin(a)
      gy <- py + cx * sin(a) + cy * cos(a)
      lo <- pmin(lo, c(min(gx), min(gy)))
      hi <- pmax(hi, c(max(gx), max(gy)))
    }
  }
  if (!all(is.finite(c(lo, hi)))) return(NULL)
  c(left = max(0, -lo[["x"]]), right = max(0, hi[["x"]] - panel_w),
    bottom = max(0, -lo[["y"]]), top = max(0, hi[["y"]] - panel_h))
}

text_just <- function(v, n) {
  if (is.null(v)) return(rep(0.5, n))
  if (is.character(v)) {
    v <- c(left = 0, bottom = 0, center = 0.5, middle = 0.5, centre = 0.5, right = 1, top = 1,
           inward = 0.5, outward = 0.5)[v]
  }
  out <- rep_len(as.numeric(v), n)
  out[is.na(out)] <- 0.5
  out
}

# Width and height (mm) of each label; strings are measured once per distinct font.
text_label_sizes <- function(labels, size, family, face) {
  n <- length(labels)
  size <- rep_len(size, n)
  family <- rep_len(as.character(family), n)
  face <- rep_len(face, n)
  with_measure_device(function() {
    key <- paste(labels, size, family, face, sep = "\r")
    first <- !duplicated(key)
    w <- h <- numeric(n)
    idx <- which(first)
    for (k in idx) {
      g <- grid::textGrob(labels[k], gp = grid::gpar(fontsize = size[k], fontfamily = family[k], fontface = face[k]))
      w[k] <- grid::convertWidth(grid::grobWidth(g), "mm", valueOnly = TRUE)
      h[k] <- grid::convertHeight(grid::grobHeight(g), "mm", valueOnly = TRUE)
    }
    m <- match(key, key[idx])
    list(w = w[idx][m], h = h[idx][m])
  })
}

# Text is measured on the open device; without one a null PDF device is used so that measuring writes no file.
with_measure_device <- function(f) {
  if (grDevices::dev.cur() == 1L) {
    grDevices::pdf(NULL)
    on.exit(grDevices::dev.off())
  }
  f()
}

# The plot with each side's margin (or legend spacing) widened to the room its text needs, and clipping off where text
# reaches past the panel. A plot without fixed panel size, or with a margin set by `label_margin`, is left as it is.
fit_text_margins <- function(plot, x) {
  if (isTRUE(x$text_margin_fixed)) return(plot)
  if (!any(vapply(plot$layers, function(l) inherits(l$geom, text_layer_geoms), logical(1)))) return(plot)
  pw <- plot$theme$panel.widths
  ph <- plot$theme$panel.heights
  if (is.null(pw) || is.null(ph)) return(plot)
  built <- ggplot2::ggplot_build(plot)
  panel_w <- with_measure_device(function() grid::convertWidth(pw[1], "mm", valueOnly = TRUE))
  panel_h <- with_measure_device(function() grid::convertHeight(ph[1], "mm", valueOnly = TRUE))
  need <- text_glyph_extent(plot, built, panel_w, panel_h)
  if (is.null(need) || all(need <= 0)) return(plot)
  pad <- 1
  need[need > 0] <- need[need > 0] + pad
  legend_side <- plot$theme$legend.position %||% "right"
  if (!is.character(legend_side)) legend_side <- "inside"
  margin <- plot$theme$plot.margin
  current <- if (is.null(margin)) rep(0, 4) else with_measure_device(function() {
    c(grid::convertHeight(margin[1], "mm", TRUE), grid::convertWidth(margin[2], "mm", TRUE),
      grid::convertHeight(margin[3], "mm", TRUE), grid::convertWidth(margin[4], "mm", TRUE))
  })
  sides <- c("top", "right", "bottom", "left")
  has_legend <- length(built$plot$scales$scales) > 0 && !identical(legend_side, "none")
  spacing <- NULL
  for (k in seq_along(sides)) {
    s <- sides[k]
    if (need[[s]] <= 0) next
    if (has_legend && identical(legend_side, s) && legend_has_guides(plot)) {
      spacing <- max(spacing %||% 0, need[[s]])
    } else {
      current[k] <- max(current[k], need[[s]])
    }
  }
  theme_args <- list(plot.margin = ggplot2::margin(current[1], current[2], current[3], current[4], unit = "mm"))
  if (!is.null(spacing)) theme_args$legend.box.spacing <- ggplot2::unit(spacing, "mm")
  plot <- plot + do.call(ggplot2::theme, theme_args)
  coord <- plot$coordinates
  if (identical(coord$clip, "on")) plot$coordinates <- ggproto_child(coord, clip = "off")
  plot
}

# Whether any scale of the plot draws a legend.
legend_has_guides <- function(plot) {
  any(vapply(plot$scales$scales, function(s) {
    !inherits(s, "ScaleContinuousPosition") && !inherits(s, "ScaleDiscretePosition") &&
      !identical(s$guide, "none")
  }, logical(1)))
}

# Legends above or below the panel share its width. When their box is wider than the plot, the legends are stacked
# one per row (in their order) with their titles above the keys; a legend still too wide wraps its keys into as few
# rows as fit, and then its title onto more lines.
fit_legend_rows <- function(plot) {
  side <- plot$theme$legend.position %||% "right"
  if (!is.character(side) || !side %in% c("top", "bottom") || !legend_has_guides(plot)) return(plot)
  measure <- function(p) {
    gt <- ggplot2::ggplotGrob(p)
    k <- grep(paste0("^guide-box-", side), gt$layout$name)
    g <- if (length(k)) gt$grobs[[k[1]]]
    if (is.null(g) || inherits(g, "zeroGrob")) return(c(legend = 0, room = Inf))
    keep <- !grepl("^guide-box", gt$layout$name)
    cols <- unique(unlist(lapply(which(keep), function(i) gt$layout$l[i]:gt$layout$r[i])))
    with_measure_device(function() c(
      legend = grid::convertWidth(grid::grobWidth(g), "mm", valueOnly = TRUE),
      room = grid::convertWidth(sum(gt$widths[sort(cols)]), "mm", valueOnly = TRUE)))
  }
  m <- measure(plot)
  if (m[["legend"]] <= m[["room"]] + 1e-6) return(plot)
  plot <- plot + ggplot2::theme(legend.box = "vertical", legend.title.position = "top")
  m <- measure(plot)
  if (m[["legend"]] <= m[["room"]] + 1e-6) return(plot)
  trained <- ggplot2::ggplot_build(plot)$plot$scales
  plot$scales <- plot$scales$clone()
  for (i in seq_along(plot$scales$scales)) {
    s <- plot$scales$scales[[i]]
    if (!inherits(s, "ScaleDiscrete") || inherits(s, "ScaleDiscretePosition") || identical(s$guide, "none")) next
    t <- trained$get_scales(s$aesthetics[1])
    n <- if (is.null(t)) 0L else length(t$get_limits())
    if (n < 2) next
    for (rows in seq.int(2L, n)) {
      plot$scales$scales[[i]] <- ggproto_child(s, guide = guide_with_rows(s, rows))
      m <- measure(plot)
      if (m[["legend"]] <= m[["room"]] + 1e-6) return(plot)
    }
  }
  # A title wider than the plot is broken at spaces onto more lines; its words are kept.
  for (i in seq_along(plot$scales$scales)) {
    s <- plot$scales$scales[[i]]
    title <- s$name
    if (!is.character(title) || length(title) != 1L || !grepl(" ", title)) next
    for (width in rev(seq.int(8L, max(8L, nchar(title) - 1L)))) {
      wrapped <- paste(strwrap(title, width = width), collapse = "\n")
      if (identical(wrapped, plot$scales$scales[[i]]$name)) next
      plot$scales$scales[[i]] <- ggproto_child(plot$scales$scales[[i]], name = wrapped)
      m <- measure(plot)
      if (m[["legend"]] <= m[["room"]] + 1e-6) return(plot)
    }
  }
  plot
}

# The scale's legend guide laid out in `rows` rows; a guide object keeps its other settings.
guide_with_rows <- function(scale, rows) {
  guide <- scale$guide
  if (inherits(guide, "Guide")) {
    return(ggproto_child(guide, params = utils::modifyList(guide$params, list(nrow = rows, ncol = NULL, byrow = TRUE))))
  }
  ggplot2::guide_legend(nrow = rows, byrow = TRUE)
}
