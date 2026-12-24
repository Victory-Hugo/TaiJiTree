#' Create a multi-panel figure
#'
#' Prepare a canvas for up to two tree or map panels.
#'
#' @param arrange Horizontal or vertical panel arrangement.
#' @param split First panel's share of the figure, between 0.15 and 0.85.
#' @param legend Separate `"panels"` legends or a shared `"right"` or
#'   `"bottom"` area.
#' @param merge_legends Whether to combine compatible categorical map legends
#'   in a shared legend area.
#' @param legend_text_size Legend font size in points.
#' @param legend_title_size Legend title font size in points.
#' @param legend_spacing Space between legends in points.
#' @param width Optional canvas width in `units`.
#' @param height Optional canvas height in `units`.
#' @param units Measurement unit, `"mm"`, `"cm"`, or `"in"`.
#' @param background Canvas background color.
#' @param margin Canvas margin in `units`.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' fig <- taijifigure() |> add_map_panel(id = "map")
#' fig
#'
#' @export
taijifigure <- function(arrange = c("horizontal", "vertical"), split = 0.5, legend = c("panels", "right", "bottom"),
                        merge_legends = FALSE, legend_text_size = NULL, legend_title_size = NULL, legend_spacing = NULL,
                        width = NULL, height = NULL, units = c("mm", "cm", "in"), background = "white", margin = NULL) {
  arrange <- match.arg(arrange)
  legend <- match.arg(legend)
  units <- match.arg(units)
  canvas <- NULL
  if (!is.null(width) || !is.null(height)) {
    k <- canvas_mm(units)
    for (arg in list(list("width", width), list("height", height))) {
      if (!is.numeric(arg[[2]]) || length(arg[[2]]) != 1L || !is.finite(arg[[2]]) || arg[[2]] * k < 10 || arg[[2]] * k > 5000) {
        stop("`", arg[[1]], "` must be a single number between 10 and 5000 mm.", call. = FALSE)
      }
    }
    if (!is.null(margin) && (!is.numeric(margin) || length(margin) != 1L || !is.finite(margin) || margin < 0)) stop("`margin` must be a single non-negative number.", call. = FALSE)
    validate_static_color(background, arg = "background")
    canvas <- list(width = width * k, height = height * k, background = background,
                   margin = min(min(width, height) * k / 3, if (is.null(margin)) 10 else margin * k), units = units, layout = list())
  }
  opt <- function(v, name) {
    if (is.null(v)) return(NULL)
    if (!is.numeric(v) || length(v) != 1L || !is.finite(v) || v < 0) stop("`", name, "` must be a positive number or NULL.", call. = FALSE)
    v
  }
  style <- list(textSize = opt(legend_text_size, "legend_text_size"), titleSize = opt(legend_title_size, "legend_title_size"),
                spacing = opt(legend_spacing, "legend_spacing"))
  structure(list(arrange = arrange, split = figure_split(split), legend = legend, merge_legends = isTRUE(merge_legends),
                 legend_style = if (length(Filter(Negate(is.null), style))) style, canvas = canvas, panels = list(), links = list()),
            class = "taijifigure")
}

# Millimetres per unit, as canvas.js converts (25.4 mm per inch).
canvas_mm <- function(units) switch(units, mm = 1, cm = 10, `in` = 25.4)

#' Position a figure panel
#'
#' Set the position and dimensions of a panel on a fixed canvas.
#'
#' @param fig A `taijifigure` object.
#' @param panel Panel ID.
#' @param x Left offset from the canvas origin.
#' @param y Top offset from the canvas origin.
#' @param width Panel width of at least 5 mm.
#' @param height Panel height of at least 5 mm.
#' @param units Measurement unit or `NULL` to use canvas units.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' taijifigure(width = 150, height = 100) |>
#'   add_map_panel(id = "map") |>
#'   set_panel_layout("map", 10, 10, 130, 80)
#'
#' @export
set_panel_layout <- function(fig, panel, x, y, width, height, units = NULL) {
  check_taijifigure(fig)
  if (is.null(fig$canvas)) stop("The figure has no canvas; create it with `taijifigure(width =, height =)`.", call. = FALSE)
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  if (!is.character(panel) || length(panel) != 1L || !panel %in% ids) {
    stop("`panel` must be the id of a panel of the figure: ", paste(ids, collapse = ", "), ".", call. = FALSE)
  }
  k <- canvas_mm(if (is.null(units)) fig$canvas$units else match.arg(units, c("mm", "cm", "in")))
  for (arg in list(list("x", x), list("y", y), list("width", width), list("height", height))) {
    if (!is.numeric(arg[[2]]) || length(arg[[2]]) != 1L || !is.finite(arg[[2]])) stop("`", arg[[1]], "` must be a single number.", call. = FALSE)
  }
  if (width * k < 5 || height * k < 5) stop("A panel box must be at least 5 mm wide and high.", call. = FALSE)
  fig$canvas$layout[[panel]] <- list(x = x * k, y = y * k, w = width * k, h = height * k)
  fig
}

# Panel boxes on the canvas (mm): the boxes set, and for a panel without one the box studio gives it on a first switch
# to the canvas (initialLayout() in canvas.js).
canvas_layout <- function(fig) {
  cv <- fig$canvas
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  if (all(ids %in% names(cv$layout))) return(cv$layout[ids])
  init <- canvas_initial(fig, ids)
  out <- lapply(ids, function(id) cv$layout[[id]] %||% init[[id]])
  stats::setNames(out, ids)
}

canvas_initial <- function(fig, ids) {
  cv <- fig$canvas
  b <- list(x = cv$margin, y = cv$margin, w = max(1, cv$width - 2 * cv$margin), h = max(1, cv$height - 2 * cv$margin))
  if (length(ids) < 2L) return(stats::setNames(list(b), ids))
  g <- min(cv$margin, b$w / 4, b$h / 4)
  if (identical(fig$arrange, "vertical")) {
    h0 <- (b$h - g) * fig$split
    out <- list(list(x = b$x, y = b$y, w = b$w, h = h0), list(x = b$x, y = b$y + h0 + g, w = b$w, h = b$h - h0 - g))
  } else {
    w0 <- (b$w - g) * fig$split
    out <- list(list(x = b$x, y = b$y, w = w0, h = b$h), list(x = b$x + w0 + g, y = b$y, w = b$w - w0 - g, h = b$h))
  }
  stats::setNames(out, ids)
}

# Paper and orientation of a size in mm (within 0.05 mm), as presetOf() in canvas.js.
canvas_preset <- function(w, h) {
  papers <- list(A4 = c(210, 297), A3 = c(297, 420), A2 = c(420, 594), A1 = c(594, 841), A0 = c(841, 1189),
                 Letter = c(215.9, 279.4), Tabloid = c(279.4, 431.8))
  for (nm in names(papers)) {
    p <- papers[[nm]]
    if (abs(p[1] - w) < 0.05 && abs(p[2] - h) < 0.05) return(list(preset = nm, orientation = "portrait"))
    if (abs(p[2] - w) < 0.05 && abs(p[1] - h) < 0.05) return(list(preset = nm, orientation = "landscape"))
  }
  list(preset = "custom", orientation = if (w > h) "landscape" else "portrait")
}

figure_split <- function(split) {
  if (!is.numeric(split) || length(split) != 1L || is.na(split)) {
    stop("`split` must be a single number.", call. = FALSE)
  }
  min(0.85, max(0.15, split))
}

figure_max_panels <- 2L

check_taijifigure <- function(x) {
  if (!inherits(x, "taijifigure")) {
    stop("`fig` must be a `taijifigure` object created by `taijifigure()`.", call. = FALSE)
  }
  invisible(x)
}

#' Add a tree panel
#'
#' Place a tree plot in a figure.
#'
#' @param fig A `taijifigure` object.
#' @param plot A `taijitree` object with branches drawn.
#' @param id Optional panel ID.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' p <- taiji_example_codeml_tree |> taijitree() |> add_tree()
#' taijifigure() |> add_tree_panel(p)
#'
#' @export
add_tree_panel <- function(fig, plot, id = NULL) {
  check_taijifigure(fig)
  check_taijitree(plot)
  if (!isTRUE(plot$has_tree)) {
    stop("`plot` has no tree layer yet; add one with an `add_*_tree()` function.", call. = FALSE)
  }
  if (length(fig$panels) >= figure_max_panels) {
    stop("A figure holds at most ", figure_max_panels, " panels.", call. = FALSE)
  }
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  if (is.null(id)) {
    k <- 1L
    while (paste0("tree", k) %in% ids) k <- k + 1L
    id <- paste0("tree", k)
  }
  if (!is.character(id) || length(id) != 1L || is.na(id) || !nzchar(id)) {
    stop("`id` must be a single non-empty string.", call. = FALSE)
  }
  if (id %in% ids) stop("A panel with id '", id, "' already exists.", call. = FALSE)
  fig$panels[[length(fig$panels) + 1L]] <- list(id = id, type = "tree", plot = plot)
  fig
}

#' Connect figure panels
#'
#' Link corresponding identifiers across two panels.
#'
#' @param fig A `taijifigure` object.
#' @param data Data frame of relationships between panels.
#' @param from Source panel ID.
#' @param from_id Source identifier column in `data`.
#' @param to Destination panel ID distinct from `from`.
#' @param to_id Destination identifier column distinct from `from_id`.
#' @param shape Straight or curved links.
#' @param curvature Link curvature from 0 (straight) to 1.
#' @param color Link color.
#' @param linewidth Line width.
#' @param alpha Opacity between 0 and 1.
#' @param linetype Named line type for links.
#' @param color_by Optional column mapping relationships to colors.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param show Whether to draw links.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' p <- taiji_example_codeml_tree |> taijitree() |> add_tree()
#' d <- data.frame(a = "E", b = "O")
#' taijifigure() |> add_tree_panel(p, "A") |> add_tree_panel(p, "B") |>
#'   add_panel_links(d, "A", "a", "B", "b")
#'
#' @export
add_panel_links <- function(fig, data, from, from_id, to, to_id,
                            shape = c("curve", "straight"), curvature = 0.5,
                            color = "#7f7f7f", linewidth = 0.3, alpha = 0.7,
                            linetype = c("solid", "dashed", "dotted", "dotdash", "longdash", "twodash"),
                            color_by = NULL, palette = NULL, na_color = "#7F7F7F", show = TRUE) {
  check_taijifigure(fig)
  shape <- match.arg(shape)
  linetype <- match.arg(linetype)
  if (!is.data.frame(data)) stop("`data` must be a data frame.", call. = FALSE)
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  for (arg in list(list("from", from), list("to", to))) {
    if (!is.character(arg[[2]]) || length(arg[[2]]) != 1L || !arg[[2]] %in% ids) {
      stop("`", arg[[1]], "` must be the id of a panel of the figure: ", paste(ids, collapse = ", "), ".", call. = FALSE)
    }
  }
  if (identical(from, to)) stop("`from` and `to` must be different panels.", call. = FALSE)
  for (arg in list(list("from_id", from_id), list("to_id", to_id))) {
    if (!is.character(arg[[2]]) || length(arg[[2]]) != 1L || !arg[[2]] %in% names(data)) {
      stop("`", arg[[1]], "` must name a column of `data`.", call. = FALSE)
    }
  }
  if (identical(from_id, to_id)) stop("`from_id` and `to_id` must be different columns.", call. = FALSE)
  if (!is.null(color_by) && (!is.character(color_by) || length(color_by) != 1L || !color_by %in% names(data))) {
    stop("`color_by` must be NULL or name a column of `data`.", call. = FALSE)
  }
  validate_palette(palette)
  num <- function(v, name, lo, hi) {
    if (!is.numeric(v) || length(v) != 1L || is.na(v)) stop("`", name, "` must be a single number.", call. = FALSE)
    min(hi, max(lo, v))
  }
  link <- list(
    data = data, data_expr = paste(deparse(substitute(data)), collapse = ""),
    from = from, to = to, from_id = from_id, to_id = to_id,
    style = list(show = isTRUE(show), shape = shape, color = color,
                 linewidth = num(linewidth, "linewidth", 1e-6, Inf),
                 alpha = num(alpha, "alpha", 0, 1), curvature = num(curvature, "curvature", 0, 1),
                 linetype = linetype, colorBy = color_by %||% "", palette = if (!is.null(palette)) webgl_palette(palette),
                 naColor = na_color)
  )
  link$report <- figure_link_report(fig, link)
  figure_warn_report(link$report)
  fig$links[[length(fig$links) + 1L]] <- link
  fig
}

# Identifiers as text, the same strings Studio compares (whole numbers without decimals).
figure_keys <- function(v) {
  out <- if (is.factor(v)) as.character(v) else if (is.numeric(v)) as.character(v) else as.character(v)
  out[is.na(v)] <- NA_character_
  out
}

figure_panel <- function(fig, id) fig$panels[[match(id, vapply(fig$panels, `[[`, character(1), "id"))]]

# Identifiers of a panel's objects: tip labels of a tree, site ids of a map (over all its layers; an id placed at
# several positions is listed once per position, so it is ambiguous and not linked).
figure_tip_labels <- function(panel) {
  if (identical(panel$type, "map")) vapply(map_panel_sites(panel), `[[`, "", "id") else panel$plot$tree$tip.label
}

# Relations read with the rules of Studio: rows with a missing id are skipped, repeated rows are linked once, ids absent from
# their panel or naming several tips stay unlinked. Row numbers are 1-based rows of `data`.
figure_link_report <- function(fig, link) {
  a <- figure_keys(link$data[[link$from_id]])
  b <- figure_keys(link$data[[link$to_id]])
  missing <- which(is.na(a) | !nzchar(a) | is.na(b) | !nzchar(b))
  ok <- setdiff(seq_along(a), missing)
  sig <- paste(a, b, sep = "\r")
  repeated <- ok[duplicated(sig[ok])]
  rows <- setdiff(ok, repeated)
  tips_a <- figure_tip_labels(figure_panel(fig, link$from))
  tips_b <- figure_tip_labels(figure_panel(fig, link$to))
  dup_a <- unique(tips_a[duplicated(tips_a)])
  dup_b <- unique(tips_b[duplicated(tips_b)])
  ambiguous_from <- unique(a[rows][a[rows] %in% dup_a])
  ambiguous_to <- unique(b[rows][b[rows] %in% dup_b])
  unmatched_from <- unique(a[rows][!a[rows] %in% tips_a])
  unmatched_to <- unique(b[rows][!b[rows] %in% tips_b])
  linked <- rows[a[rows] %in% tips_a & !a[rows] %in% dup_a & b[rows] %in% tips_b & !b[rows] %in% dup_b]
  list(rows = rows, linked = linked, missing = missing, repeated = repeated,
       unmatched_from = unmatched_from, unmatched_to = unmatched_to,
       ambiguous_from = ambiguous_from, ambiguous_to = ambiguous_to,
       from_tip = match(a[linked], tips_a), to_tip = match(b[linked], tips_b))
}

figure_warn_report <- function(r) {
  show <- function(x) paste0(paste(utils::head(x, 5), collapse = ", "), if (length(x) > 5) paste0(" ... (+", length(x) - 5, ")"))
  msg <- c(
    if (length(r$missing)) paste0("rows with a missing id, not linked: ", show(r$missing)),
    if (length(r$repeated)) paste0("repeated rows, linked once: ", show(r$repeated)),
    if (length(r$unmatched_from)) paste0("not found in `from`: ", show(r$unmatched_from)),
    if (length(r$unmatched_to)) paste0("not found in `to`: ", show(r$unmatched_to)),
    if (length(r$ambiguous_from)) paste0("several tips share the name in `from`, not linked: ", show(r$ambiguous_from)),
    if (length(r$ambiguous_to)) paste0("several tips share the name in `to`, not linked: ", show(r$ambiguous_to))
  )
  if (length(msg)) {
    warning("add_panel_links(): ", length(r$linked), " of ", length(r$rows), " relations linked.\n",
            paste0("* ", msg, collapse = "\n"), call. = FALSE)
  }
}

#' Draw a multi-panel figure
#'
#' Display all panels and links on a new page.
#'
#' @param x A `taijifigure` object.
#' @param ... Unused.
#'
#' @return `x`, invisibly.
#'
#' @examples
#' fig <- taijifigure() |> add_map_panel(id = "map")
#' print(fig)
#'
#' @export
print.taijifigure <- function(x, ...) {
  grid::grid.newpage()
  draw_taijifigure(x)
  invisible(x)
}

#' Draw a multi-panel figure
#'
#' Display all panels and links on a new page.
#'
#' @param x A `taijifigure` object.
#' @param ... Unused.
#'
#' @return `x`, invisibly.
#'
#' @examples
#' fig <- taijifigure() |> add_map_panel(id = "map")
#' plot(fig)
#'
#' @export
plot.taijifigure <- function(x, ...) print(x, ...)

#' Draw a multi-panel figure
#'
#' Render the figure on the current page.
#'
#' @param x A `taijifigure` object.
#' @param recording Unused.
#'
#' @return `x`, invisibly.
#'
#' @examples
#' fig <- taijifigure() |> add_map_panel(id = "map")
#' getS3method("grid.draw", "taijifigure", envir = asNamespace("taijitree"))(fig)
#'
#' @importFrom grid grid.draw
#' @export
grid.draw.taijifigure <- function(x, recording = TRUE) {
  draw_taijifigure(x)
  invisible(x)
}

figure_cells <- function(arrange, split, n) {
  if (n < 2L) return(list(list(x = 0, y = 0, w = 1, h = 1)))
  if (identical(arrange, "vertical")) {
    list(list(x = 0, y = 1 - split, w = 1, h = split), list(x = 0, y = 0, w = 1, h = 1 - split))
  } else {
    list(list(x = 0, y = 0, w = split, h = 1), list(x = split, y = 0, w = 1 - split, h = 1))
  }
}

# Draws the panels in their shares of the current viewport, then the links between the tips (device inches). A legend
# area takes its room on the right or at the bottom first.
draw_taijifigure <- function(fig) {
  if (length(fig$panels) == 0L) return(invisible(NULL))
  if (!is.null(fig$canvas)) return(draw_canvas(fig))
  area <- if (length(fig$panels) > 1L) fig$legend %||% "panels" else "panels"
  W <- grid::convertWidth(grid::unit(1, "npc"), "in", valueOnly = TRUE)
  H <- grid::convertHeight(grid::unit(1, "npc"), "in", valueOnly = TRUE)
  gathered <- if (area != "panels") figure_legends(fig) else NULL
  box <- if (length(gathered)) figure_legend_box(gathered, fig, W, H)
  pw <- if (!is.null(box) && area == "right") max(0, 1 - (box$w + 6) / 96 / W) else 1
  ph <- if (!is.null(box) && area == "bottom") max(0, 1 - (box$h + 6) / 96 / H) else 1
  grid::pushViewport(grid::viewport(x = 0, y = 1 - ph, width = pw, height = ph, just = c("left", "bottom")))
  cells <- figure_cells(fig$arrange, fig$split, length(fig$panels))
  anchors <- list()
  for (i in seq_along(fig$panels)) {
    p <- fig$panels[[i]]
    cell <- cells[[i]]
    grid::pushViewport(grid::viewport(x = cell$x, y = cell$y, width = cell$w, height = cell$h,
                                      just = c("left", "bottom"), name = paste0("taijifigure.", p$id)))
    anchors[[p$id]] <- if (identical(p$type, "map")) figure_draw_map(p, external = area != "panels") else figure_draw_tree(figure_panel_plot(fig, i), legend = area == "panels")
    grid::upViewport()
  }
  grid::upViewport()
  if (length(gathered)) figure_draw_legends(gathered, fig, W, H)
  for (l in fig$links) {
    if (!isTRUE(l$style$show) || length(l$report$linked) == 0L) next
    a <- anchors[[l$from]]
    b <- anchors[[l$to]]
    figure_draw_links(a$x[l$report$from_tip], a$y[l$report$from_tip], b$x[l$report$to_tip], b$y[l$report$to_tip],
                      fig$arrange, l$style, figure_link_colors(l))
  }
  invisible(anchors)
}

# A figure on its canvas: the page fills the current viewport (save_plot() makes the device the canvas size), each panel
# is drawn in its box and cut at the page edge, then the links; a legend area lies inside the page.
draw_canvas <- function(fig) {
  cv <- fig$canvas
  grid::pushViewport(grid::viewport(x = grid::unit(0, "npc"), y = grid::unit(1, "npc"), width = grid::unit(cv$width, "mm"),
                                    height = grid::unit(cv$height, "mm"), just = c("left", "top"), clip = "on",
                                    name = "taijifigure.canvas"))
  grid::grid.rect(gp = grid::gpar(fill = cv$background, col = NA))
  area <- fig$legend %||% "panels"
  boxes <- canvas_layout(fig)
  gathered <- if (area != "panels") figure_legends(fig) else NULL
  if (length(gathered)) {
    box <- figure_legend_box(gathered, fig, cv$width / 25.4, cv$height / 25.4)
    boxes <- lapply(boxes, canvas_reserve_legend, legend = box, position = area, page = cv)
  }
  anchors <- list()
  for (i in seq_along(fig$panels)) {
    p <- fig$panels[[i]]
    b <- boxes[[p$id]]
    grid::pushViewport(grid::viewport(x = b$x, y = cv$height - b$y, width = b$w, height = b$h, default.units = "mm",
                                      just = c("left", "top"), name = paste0("taijifigure.", p$id)))
    anchors[[p$id]] <- if (identical(p$type, "map")) figure_draw_map(p, external = area != "panels") else figure_draw_tree(figure_panel_plot(fig, i), legend = area == "panels", fill = TRUE)
    grid::upViewport()
  }
  if (length(gathered)) figure_draw_legends(gathered, fig, cv$width / 25.4, cv$height / 25.4)
  grid::upViewport()
  for (l in fig$links) {
    if (!isTRUE(l$style$show) || length(l$report$linked) == 0L) next
    a <- anchors[[l$from]]
    b <- anchors[[l$to]]
    figure_draw_links(a$x[l$report$from_tip], a$y[l$report$from_tip], b$x[l$report$to_tip], b$y[l$report$to_tip],
                      fig$arrange, l$style, figure_link_colors(l))
  }
  invisible(anchors)
}

# With linked panels and legends kept in the panels, a tree legend left at its default side goes to the panel's outer
# side, so the links between the panels do not run through it; a side set with adjust_legend_position() is kept.
figure_panel_plot <- function(fig, i) {
  x <- fig$panels[[i]]$plot
  if (!is.null(x$legend_position) || length(fig$panels) < 2L || (fig$legend %||% "panels") != "panels" ||
      !any(vapply(fig$links, function(l) isTRUE(l$style$show), logical(1)))) {
    return(x)
  }
  side <- if (identical(fig$arrange, "vertical")) c("top", "bottom")[min(i, 2L)] else c("left", "right")[min(i, 2L)]
  x$plot <- x$plot + ggplot2::theme(legend.position = side)
  x
}

# A panel box (mm) on a canvas cut back so that it ends a gap before the legend area at the right or bottom page edge;
# a box that already leaves that room is kept as it is.
canvas_reserve_legend <- function(b, legend, position, page) {
  gap <- .figure_legend_gap / 96 * 25.4
  if (identical(position, "right")) {
    limit <- page$width - legend$w / 96 * 25.4 - gap
    if (b$x + b$w > limit) b$w <- max(1, limit - b$x)
  } else if (identical(position, "bottom")) {
    limit <- page$height - legend$h / 96 * 25.4 - gap
    if (b$y + b$h > limit) b$h <- max(1, limit - b$y)
  }
  b
}

# Draws a tree plot in the current viewport and returns its tips in device inches (a tip of a collapsed clade at the clade).
# On a canvas (`fill`) a tree whose size was not set with adjust_size() fills its box, as in studio.
figure_draw_tree <- function(x, legend = TRUE, fill = FALSE) {
  plot <- taijitree_plot(x)
  if (fill && !isTRUE(x$size_adjusted)) plot <- plot + .panel_size_theme(NA, NA, x$unit %||% "mm")
  if (!legend) plot <- plot + ggplot2::theme(legend.position = "none")
  gt <- ggplot2::ggplotGrob(plot)
  if (!fill && !isTRUE(x$size_adjusted) && !figure_grob_fits(gt)) {
    plot <- plot + .panel_size_theme(NA, NA, x$unit %||% "mm")
    gt <- ggplot2::ggplotGrob(plot)
  }
  grid::grid.draw(gt)
  built <- ggplot2::ggplot_build(plot)
  xy <- figure_tip_xy(x)
  npc <- built$layout$coord$transform(data.frame(x = xy$x, y = xy$y), built$layout$panel_params[[1]])
  panel <- gt$layout[gt$layout$name == "panel", , drop = FALSE][1, ]
  grid::pushViewport(grid::viewport(layout = grid::grid.layout(nrow(gt), ncol(gt), widths = gt$widths,
                                                               heights = gt$heights, respect = gt$respect)))
  grid::pushViewport(grid::viewport(layout.pos.row = panel$t:panel$b, layout.pos.col = panel$l:panel$r))
  loc <- grid::deviceLoc(grid::unit(npc$x, "npc"), grid::unit(npc$y, "npc"), valueOnly = TRUE)
  grid::upViewport(2)
  list(x = loc$x, y = loc$y)
}

# Whether the fixed parts of a plot grob (panel of set size, legends, labels) fit the current viewport.
figure_grob_fits <- function(gt) {
  w <- grid::convertWidth(sum(gt$widths), "mm", valueOnly = TRUE)
  h <- grid::convertHeight(sum(gt$heights), "mm", valueOnly = TRUE)
  W <- grid::convertWidth(grid::unit(1, "npc"), "mm", valueOnly = TRUE)
  H <- grid::convertHeight(grid::unit(1, "npc"), "mm", valueOnly = TRUE)
  w <= W + 1e-6 && h <= H + 1e-6
}

# Plot coordinates of every tip (in tip.label order), through the view rotation when one is set.
figure_tip_xy <- function(x) {
  ld <- x$layout_data
  n <- length(x$tree$tip.label)
  tip_ids <- node_id(x, seq_len(n))
  row <- match(tip_ids, ld$node)
  hidden <- is.na(row)
  if (any(hidden)) {
    map <- x$collapse_state$hidden_to_collapsed
    owner <- unname(map[as.character(tip_ids[hidden])])
    row[hidden] <- match(owner, ld$node)
  }
  xs <- ld$x[row]
  ys <- ld$y[row]
  if (!is.null(x$view_rotation)) {
    m <- orient_matrix(x)
    p <- m %*% rbind(xs, ys)
    xs <- p[1, ]
    ys <- p[2, ]
  }
  list(x = xs, y = ys)
}

figure_cubic <- function(ax, ay, bx, by, arrange, shape, curvature, steps = 24L) {
  if (!identical(shape, "curve") || curvature == 0) {
    return(list(x = rbind(ax, bx), y = rbind(ay, by)))
  }
  if (identical(arrange, "vertical")) {
    d <- (by - ay) * curvature
    c1x <- ax; c1y <- ay + d; c2x <- bx; c2y <- by - d
  } else {
    d <- (bx - ax) * curvature
    c1x <- ax + d; c1y <- ay; c2x <- bx - d; c2y <- by
  }
  t <- seq(0, 1, length.out = steps + 1L)
  w0 <- (1 - t)^3; w1 <- 3 * (1 - t)^2 * t; w2 <- 3 * (1 - t) * t^2; w3 <- t^3
  list(x = outer(w0, ax) + outer(w1, c1x) + outer(w2, c2x) + outer(w3, bx),
       y = outer(w0, ay) + outer(w1, c1y) + outer(w2, c2y) + outer(w3, by))
}

# Colour of each linked relation: the fixed colour, or the `colorBy` column of its row under the palette.
figure_link_colors <- function(link) {
  st <- link$style
  rows <- link$report$linked
  if (!nzchar(st$colorBy %||% "")) return(rep(st$color, length(rows)))
  v <- link$data[[st$colorBy]][rows]
  pal <- st$palette
  if (is.list(pal)) pal <- unlist(pal)
  if (is.numeric(v)) {
    lo <- suppressWarnings(min(v, na.rm = TRUE))
    hi <- suppressWarnings(max(v, na.rm = TRUE))
    out <- rep(st$naColor, length(v))
    ok <- is.finite(v)
    out[ok] <- map_ramp(pal, if (hi > lo) (v[ok] - lo) / (hi - lo) else rep(0.5, sum(ok)))
    return(out)
  }
  v <- as.character(v)
  v[is.na(v) | !nzchar(v)] <- "NA"
  cats <- unique(v)
  unname(map_category_colors(cats, pal, st$naColor)[v])
}

figure_draw_links <- function(ax, ay, bx, by, arrange, style, colors = style$color) {
  ok <- is.finite(ax) & is.finite(ay) & is.finite(bx) & is.finite(by)
  if (!any(ok)) return(invisible(NULL))
  colors <- rep_len(colors, length(ok))[ok]
  pts <- figure_cubic(ax[ok], ay[ok], bx[ok], by[ok], arrange, style$shape, style$curvature)
  k <- nrow(pts$x)
  # The anchors are device inches; shift them into the viewport the figure is drawn in.
  org <- grid::deviceLoc(grid::unit(0, "npc"), grid::unit(0, "npc"), valueOnly = TRUE)
  grid::grid.polyline(
    x = grid::unit(as.vector(pts$x) - org$x, "in"), y = grid::unit(as.vector(pts$y) - org$y, "in"),
    id = rep(seq_len(ncol(pts$x)), each = k),
    gp = grid::gpar(col = colors, alpha = style$alpha, lwd = style$linewidth * ggplot2::.pt, lty = style$linetype %||% "solid", lineend = "round"),
    vp = grid::viewport(x = 0, y = 0, width = grid::unit(1, "in"), height = grid::unit(1, "in"), just = c("left", "bottom"))
  )
}

# Size of a figure from its panels: each panel's plot fits in its share. A figure with a canvas has the canvas size.
figure_size <- function(fig, units = "mm") {
  if (!is.null(fig$canvas)) {
    k <- canvas_mm(units)
    return(c(width = fig$canvas$width / k, height = fig$canvas$height / k))
  }
  sizes <- lapply(fig$panels, function(p) {
    if (identical(p$type, "map")) {
      k <- grid::convertUnit(grid::unit(1, p$unit), units, valueOnly = TRUE)
      return(c(width = p$width * k, height = p$height * k))
    }
    get_layout_size(list(taijitree_plot(p$plot)), units)$max
  })
  w <- vapply(sizes, `[[`, numeric(1), "width")
  h <- vapply(sizes, `[[`, numeric(1), "height")
  if (length(sizes) < 2L) return(c(width = w[1], height = h[1]))
  share <- c(fig$split, 1 - fig$split)
  if (identical(fig$arrange, "vertical")) c(width = max(w), height = max(h / share)) else c(width = max(w / share), height = max(h))
}

# The figure as a TaiJiTree Studio project (version 4): the tables of map panels and links are datasets of the figure (one
# dataset for the same data frame used several times), each tree panel is the R plot that show_webgl() sends. `fig_expr` is
# the R expression of the figure used by the code that studio writes.
figure_project <- function(fig, fig_expr, embed = NULL) {
  if (length(fig$panels) == 0L) stop("The figure has no panels; add one with `add_tree_panel()`.", call. = FALSE)
  if (!identical(fig$panels[[1]]$type, "tree")) stop("The first panel of a figure opened in TaiJiTree Studio must be a tree.", call. = FALSE)
  datasets <- list()
  dataset_of <- function(data, expr, base) {
    for (d in datasets) if (identical(d$expr, expr) && identical(d$data, data)) return(d$id)
    id <- base
    k <- 2L
    while (id %in% vapply(datasets, `[[`, "", "id")) { id <- paste0(base, "_", k); k <- k + 1L }
    datasets[[length(datasets) + 1L]] <<- list(id = id, expr = expr, data = data)
    id
  }
  geo_sources <- list()
  geo_id <- function(l) {
    key <- paste(l$geo$kind, l$geo$path, l$geo$assumed_crs, l$geo$encoding)
    if (is.null(geo_sources[[key]])) geo_sources[[key]] <<- map_geo_source_record(l, paste0("geo", length(geo_sources) + 1L), embed)
    geo_sources[[key]]$id
  }
  panels <- lapply(seq_along(fig$panels), function(i) {
    p <- fig$panels[[i]]
    if (identical(p$type, "map")) return(list(id = p$id, type = "map", project = map_panel_project(p, dataset_of, geo_id)))
    if (!p$plot$layout %in% c(webgl_layouts, "equal_angle")) {
      stop("The '", p$plot$layout, "' layout of panel '", p$id, "' cannot be opened in TaiJiTree Studio.", call. = FALSE)
    }
    expr <- paste0(fig_expr, "$panels[[", i, "]]$plot$tree")
    list(id = p$id, type = p$type,
         project = list(format = "taijitree-studio-project", version = 2L, minReader = 2L, kind = "r-plot",
                        plot = webgl_widget_data(p$plot, expr), issues = I(studio_project_issues(p$plot))))
  })
  links <- lapply(fig$links, function(l) {
    list(from = l$from, to = l$to, fromCol = l$from_id, toCol = l$to_id, dataset = dataset_of(l$data, l$data_expr, "relations"),
         style = l$style)
  })
  figure <- webgl_compact(list(arrange = fig$arrange, split = fig$split, legend = fig$legend %||% "panels",
                               mergeLegends = isTRUE(fig$merge_legends), legendStyle = fig$legend_style,
                               canvas = figure_canvas_project(fig)))
  version <- if (length(geo_sources)) 6L else 5L
  list(format = "taijitree-studio-project", version = version, minReader = version, kind = "figure",
       created = format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
       writer = paste("TaiJiTree", utils::packageVersion(utils::packageName())),
       figure = figure, active = 0L,
       datasets = lapply(datasets, function(d) list(id = d$id, name = d$expr, expr = d$expr, table = figure_table(d$data))),
       geoSources = if (length(geo_sources)) unname(geo_sources), panels = panels, links = links, ui = stats::setNames(list(), character(0)))
}

# The canvas as studio keeps it (canvas.js): size and margin in mm, the paper of the size, the panel boxes.
figure_canvas_project <- function(fig) {
  cv <- fig$canvas
  if (is.null(cv)) return(NULL)
  pr <- canvas_preset(cv$width, cv$height)
  list(enabled = TRUE, preset = pr$preset, orientation = pr$orientation, width = cv$width, height = cv$height,
       background = webgl_hex(cv$background), margin = cv$margin, snap = TRUE, guides = TRUE,
       layout = canvas_layout(fig))
}

# ---- Legend area ----------------------------------------------------------------------------------------------------
# Legends of the panels for a legend area: the legends of map panels as legend_layout() items, and the ggplot2 legend box
# of each tree panel as a grob.
figure_legends <- function(fig) {
  out <- list()
  for (p in fig$panels) {
    if (identical(p$type, "map")) {
      for (l in map_legend_items(map_legends(p))) out[[length(out) + 1L]] <- l
    } else {
      gt <- ggplot2::ggplotGrob(taijitree_plot(p$plot))
      k <- grep("^guide-box", gt$layout$name)
      for (j in k) {
        g <- gt$grobs[[j]]
        if (!inherits(g, "zeroGrob") && length(g$grobs)) out[[length(out) + 1L]] <- list(kind = "grob", grob = g)
      }
    }
  }
  if (isTRUE(fig$merge_legends)) {
    if (any(vapply(out, function(l) identical(l$kind, "grob"), logical(1)))) {
      warning("merge_legends: the ggplot2 legends of tree panels are drawn as they are; only map legends are merged.", call. = FALSE)
    }
    out <- figure_merge_legends(out)
  }
  out
}

# Categorical legends of the same title whose shared categories have the same colours (opacity aside) become one (as
# mergeLegends() in studio).
figure_merge_legends <- function(list) {
  out <- list()
  for (l in list) {
    into <- 0L
    if (identical(l$kind, "discrete")) {
      for (i in seq_along(out)) {
        o <- out[[i]]
        if (identical(o$kind, "discrete") && identical(o$title, l$title)) {
          shared <- intersect(o$labels, l$labels)
          rgb <- function(x) toupper(substr(x, 1, 7))
          if (all(rgb(o$colors[match(shared, o$labels)]) == rgb(l$colors[match(shared, l$labels)]))) { into <- i; break }
        }
      }
    }
    if (into == 0L) { out[[length(out) + 1L]] <- l; next }
    new <- !l$labels %in% out[[into]]$labels
    out[[into]]$labels <- c(out[[into]]$labels, l$labels[new])
    out[[into]]$colors <- c(out[[into]]$colors, l$colors[new])
  }
  out
}

figure_legend_opts <- function(fig) {
  st <- fig$legend_style %||% list()
  list(position = fig$legend, text_size = st$textSize, title_size = st$titleSize, spacing = st$spacing)
}

# Size of the legend area in pixels: the laid-out map legends, and the ggplot2 legend boxes stacked after them.
figure_legend_box <- function(legends, fig, W, H) {
  opts <- figure_legend_opts(fig)
  maps <- Filter(function(l) !identical(l$kind, "grob"), legends)
  grobs <- Filter(function(l) identical(l$kind, "grob"), legends)
  box <- if (length(maps)) legend_layout(maps, opts, W * 96, H * 96)$box else list(w = 0, h = 0)
  gw <- vapply(grobs, function(g) grid::convertWidth(grid::grobWidth(g$grob), "in", valueOnly = TRUE) * 96, 0)
  gh <- vapply(grobs, function(g) grid::convertHeight(grid::grobHeight(g$grob), "in", valueOnly = TRUE) * 96, 0)
  gap <- .figure_legend_gap
  if (identical(fig$legend, "right")) {
    list(w = max(c(box$w, gw + gap)), h = box$h + sum(gh + gap))
  } else {
    list(w = box$w + sum(gw + gap), h = max(c(box$h, gh + gap)))
  }
}

# Pixels (at 96 per inch) between gathered legends and between them and the page edge, as GAP in studio.
.figure_legend_gap <- 6

figure_draw_legends <- function(legends, fig, W, H, inset = 0) {
  opts <- figure_legend_opts(fig)
  maps <- Filter(function(l) !identical(l$kind, "grob"), legends)
  grobs <- Filter(function(l) identical(l$kind, "grob"), legends)
  lay <- if (length(maps)) legend_draw(maps, opts, W * 96, H * 96) else NULL
  gap <- .figure_legend_gap / 96
  used <- if (is.null(lay)) 0 else if (identical(fig$legend, "right")) lay$box$y + lay$box$h else lay$box$x + lay$box$w
  used <- used / 96 + inset
  for (g in grobs) {
    gw <- grid::convertWidth(grid::grobWidth(g$grob), "in", valueOnly = TRUE)
    gh <- grid::convertHeight(grid::grobHeight(g$grob), "in", valueOnly = TRUE)
    if (identical(fig$legend, "right")) {
      vp <- grid::viewport(x = W - inset - gap - gw, y = H - used - gap - gh, width = gw, height = gh,
                           default.units = "in", just = c("left", "bottom"))
      used <- used + gh + gap
    } else {
      vp <- grid::viewport(x = used + gap, y = inset + gap, width = gw, height = gh,
                           default.units = "in", just = c("left", "bottom"))
      used <- used + gw + gap
    }
    grid::pushViewport(vp)
    grid::grid.draw(g$grob)
    grid::upViewport()
  }
}

figure_table <- function(d) {
  columns <- lapply(names(d), function(nm) {
    v <- d[[nm]]
    type <- if (is.numeric(v)) "num" else if (is.logical(v)) "lgl" else "chr"
    values <- if (type == "chr") as.character(v) else as.vector(v)
    webgl_compact(list(name = nm, type = type, values = I(values), levels = if (is.factor(v)) I(levels(v))))
  })
  list(nrow = nrow(d), columns = columns)
}
