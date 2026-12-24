# Shared engine for the peripheral annotation layers (add_extra_heatmap / tile / absolute_bar / relative_bar / point).
# Each layer is reduced to layout-independent records (tip node, variable index, numeric or categorical value) and
# registered in `x$layers`. Track placement and projection are computed in extra_refresh(), which recomputes all
# tracks and value scales on every addition, so track numbers do not depend on the order of calls and layers on
# the same numeric track share one scale.
#
# Coordinate convention (shared with Studio): D is the root-to-farthest-tip distance (1 if D <= 0).
# Tracks are numbered from the inside out; track k spans the radial interval [r0, r1] with
# r0 = outer edge of the previous track (D for the first) + gap * D and r1 = r0 + width * D.
# Each tip owns one slot: y +/- 0.5 in linear layouts, x +/- 0.5 in dendrogram, and theta +/- half a slot angle
# in polar layouts (pi / n for circular and radial, span / (n - 1) / 2 for fan).
# A radial value rr projects to x = rr (linear), y = D - rr (dendrogram), (rr cos theta, rr sin theta) (polar).

.extra_layer_types <- c("extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_relative_bar",
                        "extra_point", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge")
.extra_value_types <- c("extra_absolute_bar", "extra_relative_bar", "extra_point", "extra_line",
                        "extra_boxplot", "extra_violin", "extra_ridge")

.extra_layouts <- c("rectangular", "slanted", "ellipse", "roundrect",
                    "dendrogram", "circular", "fan", "radial", "inward_circular")

.extra_defaults <- list(gap = 0.05, cell_width = 0.08, value_width = 0.3,
                        bar_fill = 0.9, text_pt = 5, tick = 0.01,
                        grid_color = "grey85", grid_linewidth = 0.2,
                        axis_color = "grey30", axis_linewidth = 0.3,
                        arc_step = 2 * pi / 360)

extra_check_layout <- function(x, caller) {
  check_taijitree(x)
  if (!isTRUE(x$has_tree)) {
    stop("`", caller, "()` needs a tree skeleton; add one first, e.g. ",
         "`add_rectangular_tree()` or `add_circular_tree()`.", call. = FALSE)
  }
  if (!x$layout %in% .extra_layouts) {
    stop("`", caller, "()` does not support the \"", x$layout, "\" layout: ",
         "outer tracks need the tips on one outer edge. Use one of: ",
         paste(.extra_layouts, collapse = ", "), ".", call. = FALSE)
  }
  invisible(x)
}

# Tree depth: largest root distance over all tips, including collapsed ones.
extra_tree_depth <- function(x) {
  tree <- x$tree
  if (is.null(tree$edge.length)) tree$edge.length <- rep(1, nrow(tree$edge))
  tree$edge.length[is.na(tree$edge.length)] <- 1
  d <- max(taiji_depth_edgelength(tree)[seq_along(tree$tip.label)])
  if (!is.finite(d) || d <= 0) 1 else d
}

# Tip axis: node IDs, positions and half slot widths of the visible tips.
extra_tip_axis <- function(x) {
  tips <- visible_tip_data(x$layout_data)
  n <- length(x$tree$tip.label)
  layout <- x$layout
  if (layout %in% c("circular", "fan", "radial", "inward_circular")) {
    half <- if (identical(layout, "fan")) {
      span <- 2 * pi - x$layout_params$open_angle * pi / 180
      span / max(n - 1, 1) / 2
    } else {
      pi / n
    }
    kind <- "polar"
    pos <- tips$theta
  } else if (identical(layout, "dendrogram")) {
    kind <- "dendrogram"
    half <- 0.5
    pos <- tips$x
  } else {
    kind <- "linear"
    half <- 0.5
    pos <- tips$y
  }
  list(kind = kind, half = half, node = tips$node, pos = pos,
       depth = extra_tree_depth(x), n_tip = n)
}

extra_project <- function(axis, pos, rr) {
  switch(axis$kind,
    linear = list(x = rr, y = pos),
    dendrogram = list(x = pos, y = axis$depth - rr),
    polar = list(x = rr * cos(pos), y = rr * sin(pos)),
    panel = list(x = axis$x0 + rr, y = pos)
  )
}

# Slot rectangles: geom_rect data for linear layouts, annular sector polygons (1-degree steps) for polar layouts.
extra_cells <- function(axis, lo, hi, r0, r1) {
  n <- length(lo)
  if (axis$kind == "linear") {
    return(data.frame(xmin = r0, xmax = r1, ymin = lo, ymax = hi))
  }
  if (axis$kind == "dendrogram") {
    return(data.frame(xmin = lo, xmax = hi, ymin = axis$depth - r1,
                      ymax = axis$depth - r0))
  }
  if (n == 0) return(data.frame(x = numeric(0), y = numeric(0), group = integer(0)))
  k <- pmax(1L, as.integer(ceiling((hi - lo) / .extra_defaults$arc_step - 1e-9)))
  m <- 2L * (k + 1L)
  g <- rep.int(seq_len(n), m)
  j <- sequence(m) - 1L
  kk <- k[g]
  outer <- j <= kk
  frac <- ifelse(outer, j / kk, (m[g] - 1L - j) / kk)
  theta <- lo[g] + (hi[g] - lo[g]) * frac
  rr <- ifelse(outer, r1[g], r0[g])
  data.frame(x = rr * cos(theta), y = rr * sin(theta), group = g)
}

# Polyline along the tip axis (an arc in polar layouts), used for grid lines.
extra_arc_paths <- function(axis, lo, hi, rr) {
  n <- length(rr)
  if (n == 0) return(data.frame(x = numeric(0), y = numeric(0), group = integer(0)))
  if (axis$kind != "polar") {
    p0 <- extra_project(axis, rep(lo, n), rr)
    p1 <- extra_project(axis, rep(hi, n), rr)
    return(data.frame(x = c(rbind(p0$x, p1$x)), y = c(rbind(p0$y, p1$y)),
                      group = rep(seq_len(n), each = 2L)))
  }
  k <- max(1L, as.integer(ceiling((hi - lo) / .extra_defaults$arc_step - 1e-9)))
  theta <- lo + (hi - lo) * (0:k) / k
  data.frame(x = c(outer(cos(theta), rr)), y = c(outer(sin(theta), rr)),
             group = rep(seq_len(n), each = k + 1L))
}

# Anchor outside the start edge and text direction: pointing away from the slot, text kept upright.
extra_edge_frame <- function(axis, rr) {
  lo <- min(axis$pos) - axis$half
  p <- extra_project(axis, rep(lo, length(rr)), rr)
  d <- switch(axis$kind,
    linear = , panel = c(0, -1),
    dendrogram = c(-1, 0),
    polar = c(sin(lo), -cos(lo))
  )
  deg <- atan2(d[2], d[1]) * 180 / pi
  flip <- (deg %% 360) > 90 + 1e-9 & (deg %% 360) <= 270 + 1e-9
  list(x = p$x, y = p$y, dx = d[1], dy = d[2],
       angle = if (flip) deg + 180 else deg, hjust = if (flip) 1 else 0)
}

# Tick length and label gap in data units: 1% of the tip-axis span for linear layouts, 1% of the outer radius for polar ones.
extra_tick_length <- function(axis, r_out) {
  if (axis$kind == "polar") return(.extra_defaults$tick * r_out)
  .extra_defaults$tick * axis$n_tip
}

extra_text_size <- function() .extra_defaults$text_pt / ggplot2::.pt

# ---- Arguments and data ----

extra_flag <- function(value, arg) {
  if (!is.logical(value) || length(value) != 1 || is.na(value)) {
    stop("`", arg, "` must be TRUE or FALSE.", call. = FALSE)
  }
  value
}

extra_number <- function(value, arg, min = -Inf, max = Inf, null = TRUE,
                         strict_min = FALSE) {
  if (is.null(value) && null) return(NULL)
  bad <- !is.numeric(value) || length(value) != 1 || !is.finite(value) ||
    value < min || value > max || (strict_min && value <= min)
  if (bad) {
    range <- if (strict_min) paste0("greater than ", min) else
      if (is.finite(max)) paste0("between ", min, " and ", max) else
        paste0("at least ", min)
    stop("`", arg, "` must be a single number ", range,
         if (null) " (or NULL)" else "", ".", call. = FALSE)
  }
  value
}

extra_track_arg <- function(track) {
  if (is.null(track)) return(NULL)
  if (!is.numeric(track) || length(track) != 1 || !is.finite(track) ||
      track < 1 || track != round(track)) {
    stop("`track` must be NULL or a single positive integer.", call. = FALSE)
  }
  as.integer(track)
}

extra_limits_arg <- function(limits) {
  if (is.null(limits)) return(NULL)
  if (!is.numeric(limits) || length(limits) != 2 || any(!is.finite(limits)) ||
      limits[1] >= limits[2]) {
    stop("`limits` must be NULL or two increasing finite numbers.",
         call. = FALSE)
  }
  as.numeric(limits)
}

extra_border_arg <- function(border_color) {
  if (length(border_color) == 1 && is.na(border_color)) return(NA_character_)
  validate_static_color(border_color, arg = "border_color")
}

# Column arguments: unquoted column name or string; NULL means not given.
extra_column_arg <- function(expr, data, arg) {
  if (is.null(expr)) return(NULL)
  name <- if (is.symbol(expr)) {
    as.character(expr)
  } else if (is.character(expr) && length(expr) == 1 && !is.na(expr)) {
    expr
  } else {
    stop("`", arg, "` must be a single column name, quoted or unquoted.",
         call. = FALSE)
  }
  if (!name %in% names(data)) {
    stop("`", arg, " = ", name, "` is not a column of the data. Available ",
         "columns: ", paste(names(data), collapse = ", "), ".", call. = FALSE)
  }
  name
}

extra_columns_arg <- function(expr, data) {
  if (is.null(expr)) return(NULL)
  names <- if (is.character(expr)) {
    expr
  } else if (is.symbol(expr)) {
    as.character(expr)
  } else if (is.call(expr) && identical(expr[[1]], as.name("c"))) {
    vapply(as.list(expr)[-1], function(e) {
      if (is.symbol(e)) as.character(e) else if (is.character(e) && length(e) == 1) e else
        stop("`columns` must name data columns.", call. = FALSE)
    }, character(1))
  } else {
    stop("`columns` must be a character vector of column names.", call. = FALSE)
  }
  if (length(names) == 0 || anyNA(names) || anyDuplicated(names)) {
    stop("`columns` must name one or more distinct columns.", call. = FALSE)
  }
  missing <- setdiff(names, names(data))
  if (length(missing) > 0) {
    stop("`columns` not found in the data: ", paste(missing, collapse = ", "),
         ". Available columns: ", paste(names(data), collapse = ", "), ".",
         call. = FALSE)
  }
  names
}

# Deparse an expression so Studio can reference the original data object in generated code.
extra_data_expr <- function(expr) {
  if (is.null(expr) || !(is.symbol(expr) || is.call(expr))) return(NULL)
  text <- paste(deparse(expr, width.cutoff = 500L), collapse = " ")
  if (nchar(text) > 200L) NULL else text
}

extra_examples <- function(x, n = 5L) {
  x <- unique(as.character(x))
  shown <- utils::head(x, n)
  paste0(paste0("\"", shown, "\"", collapse = ", "),
         if (length(x) > n) paste0(" and ", length(x) - n, " more") else "")
}

set_extra_nodes <- function(data, ids) {
  key <- unused_plot_column(data, ".node")
  if (key != ".node") attr(data, "taiji_node_column") <- key
  data[[key]] <- ids
  data
}

extra_nodes <- function(data) {
  data[[attr(data, "taiji_node_column", exact = TRUE) %||% ".node"]]
}

# Data of a peripheral layer: with data = NULL use the joined tree data (one row per visible tip);
# otherwise join each row to a tip by `by` (one-to-many allowed) and retain the matched node IDs separately.
extra_layer_data <- function(x, data, by, caller) {
  if (is.null(data)) {
    if (!is.null(by)) {
      stop("`by` only applies when `data` is given; without `data` the ",
           "layer uses the data already joined with add_extra_data().",
           call. = FALSE)
    }
    tips <- visible_tip_data(x$layout_data)
    out <- tips[, setdiff(names(tips), c(.taijitree_struct_cols, ".original_isTip",
                                         ".is_collapsed", ".collapsed_n_tips")),
                drop = FALSE]
    out <- set_extra_nodes(out, tips$node)
    return(list(data = out, tree_by = NULL, data_by = NULL))
  }
  if (!is.data.frame(data)) {
    stop("`data` must be a data.frame or tibble.", call. = FALSE)
  }
  data <- as.data.frame(data, stringsAsFactors = FALSE)
  if (nrow(data) == 0) stop("`data` must contain at least one row.", call. = FALSE)
  key <- if (is.null(by)) {
    guess_extra_data_by(x, data)
  } else {
    resolve_extra_data_by(by, NULL, NULL)
  }
  if (isTRUE(key$from_rownames)) {
    stop("The tip key of `data` was only found in its row names; make it a ",
         "column and pass it with `by`.", call. = FALSE)
  }
  tree_by <- key$tree_by
  data_by <- key$data_by
  if (!data_by %in% names(data)) {
    stop("`by` names data column `", data_by, "`, which `data` does not have.",
         call. = FALSE)
  }
  n_tip <- length(x$tree$tip.label)
  tree_key <- if (identical(tree_by, "label")) {
    x$tree$tip.label
  } else if (identical(tree_by, "node")) {
    node_id(x, seq_len(n_tip))
  } else {
    ld <- x$layout_data
    if (!tree_by %in% names(ld)) {
      stop("`by` names tree column `", tree_by, "`, which the tree data does ",
           "not have. Use \"label\" or \"node\".", call. = FALSE)
    }
    tips <- visible_tip_data(ld)
    keys <- rep(NA, n_tip)
    keys[node_index_of(x, tips$node)] <- as.character(tips[[tree_by]])
    keys
  }
  tree_key <- extra_key_chr(tree_key)
  dup <- unique(tree_key[!is.na(tree_key) & duplicated(tree_key)])
  data_key <- extra_key_chr(data[[data_by]])
  if (length(dup) > 0 && any(data_key %in% dup)) {
    stop("Tip key `", tree_by, "` is not unique in the tree (",
         extra_examples(dup), "), so rows cannot be matched to tips.",
         call. = FALSE)
  }
  node <- match(data_key, tree_key, incomparables = NA)
  if (anyNA(node)) {
    bad <- data_key[is.na(node)]
    bad[is.na(bad)] <- "NA"
    warning("`", caller, "()`: ", sum(is.na(node)), " of ", nrow(data),
            " rows of `data` did not match a tip by `", data_by, "` = tree `",
            tree_by, "` and are not drawn: ", extra_examples(bad), ".",
            call. = FALSE)
  }
  data <- set_extra_nodes(data, node_id(x, node))
  data <- data[!is.na(node), , drop = FALSE]
  if (nrow(data) == 0) {
    stop("No row of `data` matched a tip of the tree by `", data_by,
         "` = tree `", tree_by, "`.", call. = FALSE)
  }
  list(data = data, tree_by = tree_by, data_by = data_by)
}

# Colour arguments: a fixed colour or a column name, same rules as resolve_color_spec().
extra_color_spec <- function(expr, data, palette, na_color, arg = "color") {
  spec <- resolve_color_spec(expr, list(data), arg = arg, palette = palette,
                             na_color = na_color)
  if (identical(spec$type, "mapped")) {
    spec$continuous <- is.numeric(data[[spec$value]])
  }
  spec
}

# size: a data column (unquoted or string) is mapped; otherwise the value is a fixed size.
extra_size_spec <- function(expr, value, data) {
  is_column <- (is.symbol(expr) && as.character(expr) %in% names(data)) ||
    (is.character(expr) && length(expr) == 1)
  if (!is_column) {
    value <- value()
    extra_number(value, "size", min = 0, null = FALSE)
    return(list(type = "static", value = as.numeric(value)))
  }
  name <- extra_column_arg(expr, data, "size")
  if (!is.numeric(data[[name]])) {
    stop("`size = ", name, "` must be a numeric column.", call. = FALSE)
  }
  list(type = "mapped", value = name)
}

# Wide or long tables to long records: .node, .var (variable index), .value.
extra_long_records <- function(data, columns, variable, value, caller,
                               tip_labels, allow_value_only = FALSE) {
  wide <- !is.null(columns)
  long <- !is.null(variable)
  if (wide && (long || !is.null(value))) {
    stop("Use either `columns` (wide data) or `variable` and `value` (long ",
         "data), not both.", call. = FALSE)
  }
  if (long && is.null(value)) {
    stop("Long data needs both `variable` and `value`.", call. = FALSE)
  }
  if (!wide && !long) {
    if (allow_value_only && !is.null(value)) {
      columns <- value
      wide <- TRUE
    } else {
      stop("`", caller, "()` needs `columns` (wide data) or `variable` and ",
           "`value` (long data).", call. = FALSE)
    }
  }
  if (wide) {
    dup <- extra_nodes(data)[duplicated(extra_nodes(data))]
    if (length(dup) > 0) {
      stop("`", caller, "()` with `columns` needs one row per tip; rows for ",
           "these tips are duplicated: ", extra_examples(tip_labels[dup]),
           ". Use long data (`variable`, `value`) or remove the duplicates.",
           call. = FALSE)
    }
    vals <- lapply(columns, function(col) data[[col]])
    return(list(node = rep(extra_nodes(data), length(columns)),
                var = rep(seq_along(columns), each = nrow(data)),
                value = extra_combine(vals), variables = columns,
                title = if (length(columns) == 1) columns else "value",
                format = "wide"))
  }
  var_col <- data[[variable]]
  if (anyNA(var_col)) {
    stop("`variable = ", variable, "` has missing values; every row needs a ",
         "variable name.", call. = FALSE)
  }
  variables <- if (is.factor(var_col)) levels(droplevels(var_col)) else
    unique(as.character(var_col))
  var <- match(as.character(var_col), variables)
  key <- paste(extra_nodes(data), var, sep = "\r")
  dup <- duplicated(key)
  if (any(dup)) {
    cells <- paste0(tip_labels[extra_nodes(data)[dup]], " / ", variables[var[dup]])
    stop("`", caller, "()` found more than one row for these tip / variable ",
         "cells: ", extra_examples(cells), ". Each cell takes one value.",
         call. = FALSE)
  }
  values <- data[[value]]
  if (is.logical(values)) values <- ifelse(values, "TRUE", "FALSE")
  list(node = extra_nodes(data), var = var, value = values,
       variables = variables, title = value, format = "long")
}

# Combining columns: factors keep the union of levels, otherwise the usual vector rules apply.
extra_combine <- function(vals) {
  if (all(vapply(vals, is.factor, logical(1)))) {
    levels <- unique(unlist(lapply(vals, levels)))
    return(factor(unlist(lapply(vals, as.character)), levels = levels))
  }
  if (length(vals) > 1 && length(unique(vapply(vals, is.numeric, logical(1)))) > 1) {
    stop("`columns` mix numeric and categorical columns; a heatmap takes ",
         "either all numeric (continuous) or all categorical columns.",
         call. = FALSE)
  }
  out <- unlist(lapply(vals, function(v) if (is.factor(v)) as.character(v) else v),
                use.names = FALSE)
  if (is.logical(out)) out <- ifelse(is.na(out), NA_character_, ifelse(out, "TRUE", "FALSE"))
  out
}

# ---- Colour scales ----

extra_discrete_palette <- function(colors) {
  function(n) {
    if (length(colors) >= n) return(tidyplots_downsample_evenly(colors, n))
    grDevices::colorRampPalette(colors)(n)
  }
}

extra_squish <- function(x, range = c(0, 1), only.finite = TRUE) {
  ok <- is.finite(x)
  x[ok & x < range[1]] <- range[1]
  x[ok & x > range[2]] <- range[2]
  x
}

# Each peripheral layer has its own colour scale; a new scale is started with ggnewscale when one of the same kind exists.
extra_add_scale <- function(x, aesthetic, scale) {
  counter <- switch(aesthetic, colour = "color_scale_count",
                    fill = "fill_scale_count", size = "size_scale_count")
  count <- x[[counter]] %||% 0L
  if (count > 0L) {
    x$plot <- x$plot + switch(aesthetic,
      colour = ggnewscale::new_scale_color(),
      fill = ggnewscale::new_scale_fill(),
      size = ggnewscale::new_scale("size")
    )
  }
  x$plot <- x$plot + scale
  x[[counter]] <- count + 1L
  if (identical(aesthetic, "colour")) x$current_color_scale <- paste0("extra:", count)
  pos <- if (is.null(x$legend_position)) "right" else x$legend_position
  x$plot <- x$plot + .taijitree_legend_theme(pos)
  x
}

extra_color_scale <- function(aesthetic, name, continuous, palette, na_color,
                              limits = NULL, legend = TRUE) {
  guide <- if (legend) "legend" else "none"
  if (continuous) {
    colors <- palette %||% taijitree_continuous_palette()
    fn <- if (aesthetic == "fill") ggplot2::scale_fill_gradientn else
      ggplot2::scale_color_gradientn
    return(fn(name = name, colours = grDevices::colorRampPalette(colors)(256),
              limits = limits, oob = extra_squish, na.value = na_color,
              guide = if (legend) "colourbar" else "none"))
  }
  colors <- palette %||% tidyplots_discrete_friendly()
  fn <- if (aesthetic == "fill") ggplot2::scale_fill_discrete else
    ggplot2::scale_color_discrete
  discrete_color_scale(fn, colors, name = name, na.value = na_color, guide = guide)
}

# ---- Tracks ----

extra_entries <- function(x) {
  which(vapply(x$layers, function(l) l$type %in% .extra_layer_types, logical(1)))
}

# Ridges in a panel (placement = "panel") have tracks of their own beside the tree.
extra_in_panel <- function(l) identical(l$params$placement, "panel")

extra_next_track <- function(x, panel = FALSE) {
  same <- Filter(function(l) extra_in_panel(l) == panel, x$layers[extra_entries(x)])
  used <- vapply(same, function(l) l$params$track, integer(1))
  if (length(used) == 0) 1L else max(used) + 1L
}

extra_track_kind <- function(type) {
  if (type %in% .extra_value_types) "value" else "cell"
}

# Compatibility when adding to an existing track: only numeric layers (bar, point, line, box) can share a track, with equal width and gap.
extra_check_track <- function(x, type, track, width, gap, limits, panel = FALSE) {
  for (i in extra_entries(x)) {
    p <- x$layers[[i]]$params
    if (p$track != track || extra_in_panel(x$layers[[i]]) != panel) next
    if (extra_track_kind(type) != "value" || extra_track_kind(x$layers[[i]]$type) != "value") {
      stop("Track ", track, " already holds a ",
           gsub("_", " ", sub("^extra_", "", x$layers[[i]]$type)), " layer; only value layers (bar, point, ",
           "line, boxplot, violin and ridge) can share a track. Use another `track`.", call. = FALSE)
    }
    if (!is.null(width) && !is.null(p$width) && !isTRUE(all.equal(width, p$width))) {
      stop("Track ", track, " already has `width = ", p$width, "`.", call. = FALSE)
    }
    if (!is.null(gap) && !is.null(p$gap) && !isTRUE(all.equal(gap, p$gap))) {
      stop("Track ", track, " already has `gap = ", p$gap, "`.", call. = FALSE)
    }
    if (!is.null(limits) && !is.null(p$limits) && !isTRUE(all.equal(limits, p$limits))) {
      stop("Track ", track, " already uses `limits = c(", p$limits[1], ", ",
           p$limits[2], ")`; layers sharing a track share one value scale.",
           call. = FALSE)
    }
  }
}

# Track layout: a list named by track number, each with r0, r1 and the value scale limits.
extra_track_layout <- function(x, axis, panel = FALSE) {
  idx <- extra_entries(x)
  entries <- Filter(function(l) extra_in_panel(l) == panel, x$layers[idx])
  if (length(entries) == 0L) return(list())
  tracks <- sort(unique(vapply(entries, function(l) l$params$track, integer(1))))
  D <- axis$depth
  out <- list()
  edge <- D
  for (k in tracks) {
    members <- Filter(function(l) l$params$track == k, entries)
    first <- function(field, default) {
      for (l in members) if (!is.null(l$params[[field]])) return(l$params[[field]])
      default
    }
    width <- first("width", members[[1]]$params$default_width)
    gap <- first("gap", .extra_defaults$gap)
    r0 <- edge + gap * D
    r1 <- r0 + width * D
    edge <- r1
    limits <- first("limits", NULL)
    if (is.null(limits) && extra_track_kind(members[[1]]$type) == "value") {
      span <- range(unlist(lapply(members, function(l) l$params$span)), na.rm = TRUE)
      if (!all(is.finite(span))) span <- c(0, 1)
      if (span[1] == span[2]) span <- span + c(-0.5, 0.5)
      limits <- span
    }
    out[[as.character(k)]] <- list(r0 = r0, r1 = r1, limits = limits)
  }
  out
}

extra_unit <- function(values, limits) (values - limits[1]) / (limits[2] - limits[1])

# ---- Geometry by type ----

extra_slot <- function(axis, node) {
  pos <- axis$pos[match(node, axis$node)]
  list(pos = pos, keep = !is.na(pos))
}

extra_cell_frames <- function(p, axis, tr) {
  r <- p$records
  s <- extra_slot(axis, r$node)
  r <- r[s$keep, , drop = FALSE]
  pos <- s$pos[s$keep]
  k <- length(p$variables)
  w <- (tr$r1 - tr$r0) / k
  r0 <- tr$r0 + (r$var - 1) * w
  cells <- extra_cells(axis, pos - axis$half, pos + axis$half, r0, r0 + w)
  value <- r$value
  cells$.value <- if (axis$kind == "polar") value[cells$group] else value
  cells$.node <- if (axis$kind == "polar") r$node[cells$group] else r$node
  cells$.var <- if (axis$kind == "polar") r$var[cells$group] else r$var
  out <- list(main = cells)
  if (isTRUE(p$show_colnames)) {
    mid <- tr$r0 + (seq_len(k) - 0.5) * w
    tick <- extra_tick_length(axis, tr$r1)
    e <- extra_edge_frame(axis, mid)
    out$colnames <- data.frame(x = e$x + e$dx * tick, y = e$y + e$dy * tick,
                               label = p$variables, angle = e$angle,
                               hjust = e$hjust)
  }
  out
}

extra_value_guides <- function(p, axis, tr, out) {
  breaks <- extra_breaks(tr$limits, room_mm = (tr$r1 - tr$r0) * (axis$mm_per_unit %||% Inf))
  rr <- tr$r0 + extra_unit(breaks$at, tr$limits) * (tr$r1 - tr$r0)
  lo <- min(axis$pos) - axis$half
  hi <- max(axis$pos) + axis$half
  if (isTRUE(p$grid)) out$grid <- extra_arc_paths(axis, lo, hi, rr)
  if (isTRUE(p$axis)) {
    tick <- extra_tick_length(axis, tr$r1)
    e0 <- extra_edge_frame(axis, c(tr$r0, tr$r1))
    e <- extra_edge_frame(axis, rr)
    out$axis <- data.frame(
      x = c(e0$x[1], e$x), y = c(e0$y[1], e$y),
      xend = c(e0$x[2], e$x + e$dx * tick), yend = c(e0$y[2], e$y + e$dy * tick)
    )
    out$axis_text <- data.frame(x = e$x + e$dx * tick * 2, y = e$y + e$dy * tick * 2,
                                label = breaks$labels, angle = e$angle,
                                hjust = e$hjust)
  }
  out
}

# Ticks match a continuous ggplot2 axis (five labeling::extended breaks, format() labels). Along a track only
# `room_mm` long, fewer breaks are taken until neighbouring labels, each the font size of axis text tall, keep 0.3 mm
# apart.
extra_breaks <- function(limits, room_mm = Inf) {
  pick <- function(n) {
    at <- ggplot2::scale_x_continuous(limits = limits, n.breaks = n)$get_breaks()
    at[!is.na(at) & at >= limits[1] - 1e-10 * diff(limits) & at <= limits[2] + 1e-10 * diff(limits)]
  }
  at <- all <- pick(NULL)
  if (is.finite(room_mm) && length(at) > 1 && diff(limits) > 0) {
    need <- extra_axis_text_mm() + 0.3
    fits <- function(at) length(at) < 2 || min(diff(sort(at))) / diff(limits) * room_mm >= need
    n <- length(at)
    while (!fits(at) && n > 2) {
      n <- n - 1L
      cand <- pick(n)
      if (length(cand) >= 2L && length(cand) < length(at)) at <- cand
    }
    if (!fits(at)) at <- all[c(1L, length(all))]
    if (!fits(at)) at <- at[1L]
  }
  list(at = at, labels = format(at, trim = TRUE))
}

extra_axis_text_mm <- function() {
  .extra_defaults$text_pt * 25.4 / 72.27
}

# Physical length of a data unit (mm) on the panel, for spacing axis labels; equal-aspect layouts span the outer
# radius of the tracks across the shorter side of the panel.
extra_mm_per_unit <- function(x, axis, tracks) {
  k <- switch(x$unit %||% "mm", mm = 1, cm = 10, `in` = 25.4)
  w <- x$width * k
  h <- x$height * k
  if (!is.numeric(w) || !is.numeric(h) || is.na(w) || is.na(h)) return(Inf)
  outer <- max(c(vapply(tracks, function(t) t$r1, numeric(1)), x$layout_data$r), na.rm = TRUE)
  if (axis$kind == "polar") return(min(w, h) / (2 * 1.05 * outer))
  inner <- min(x$layout_data$x, na.rm = TRUE)
  if (axis$kind == "dendrogram") return(h / (1.05 * max(outer - inner, 1e-9)))
  w / (1.05 * max(outer - inner, 1e-9))
}

extra_bar_frames <- function(p, axis, tr) {
  r <- p$records
  s <- extra_slot(axis, r$node)
  r <- r[s$keep, , drop = FALSE]
  pos <- s$pos[s$keep]
  lim <- tr$limits
  a <- extra_unit(pmin(pmax(r$start, lim[1]), lim[2]), lim)
  b <- extra_unit(pmin(pmax(r$end, lim[1]), lim[2]), lim)
  span <- 2 * axis$half * .extra_defaults$bar_fill
  lo <- pos - span / 2 + r$slot0 * span
  hi <- pos - span / 2 + r$slot1 * span
  rr0 <- tr$r0 + pmin(a, b) * (tr$r1 - tr$r0)
  rr1 <- tr$r0 + pmax(a, b) * (tr$r1 - tr$r0)
  keep <- rr1 > rr0
  cells <- extra_cells(axis, lo[keep], hi[keep], rr0[keep], rr1[keep])
  node <- r$node[keep]
  cells$.node <- if (axis$kind == "polar") node[cells$group] else node
  if (!is.null(r$.fill)) {
    fill <- r$.fill[keep]
    cells$.fill <- if (axis$kind == "polar") fill[cells$group] else fill
  }
  extra_value_guides(p, axis, tr, list(main = cells))
}

extra_point_frames <- function(p, axis, tr) {
  r <- p$records
  s <- extra_slot(axis, r$node)
  r <- r[s$keep, , drop = FALSE]
  pos <- s$pos[s$keep]
  lim <- tr$limits
  inside <- r$value >= lim[1] & r$value <= lim[2]
  r <- r[inside, , drop = FALSE]
  pos <- pos[inside]
  rr <- tr$r0 + extra_unit(r$value, lim) * (tr$r1 - tr$r0)
  xy <- extra_project(axis, pos, rr)
  pts <- data.frame(x = xy$x, y = xy$y, .node = r$node)
  if (!is.null(r$.color)) pts$.color <- r$.color
  if (!is.null(r$.size)) pts$.size <- r$.size
  extra_value_guides(p, axis, tr, list(main = pts))
}

# Number of records outside the value scale (bars and boxes are clipped at the boundary; points, line vertices and outliers are not drawn).
extra_clipped <- function(p, tr) {
  if (!extra_track_kind(p$type) == "value") return(0L)
  r <- p$records
  lim <- tr$limits
  out <- function(v) sum(!is.na(v) & (v > lim[2] + 1e-12 | v < lim[1] - 1e-12))
  switch(p$type,
    extra_absolute_bar = , extra_relative_bar = sum(pmax(r$start, r$end) > lim[2] + 1e-12 | pmin(r$start, r$end) < lim[1] - 1e-12),
    extra_boxplot = sum(r$ymax > lim[2] + 1e-12 | r$ymin < lim[1] - 1e-12) +
      if (isTRUE(p$outliers)) out(p$outlier_values$value) else 0L,
    extra_violin = , extra_ridge = sum(r$ymax > lim[2] + 1e-12 | r$ymin < lim[1] - 1e-12),
    out(r$value)
  )
}

# Recompute coordinates of all peripheral layers and write them back to the ggplot layers; extend the range of equal-aspect layouts when needed.
extra_refresh <- function(x) {
  idx <- extra_entries(x)
  if (length(idx) == 0) return(x)
  axis <- if (x$layout %in% .extra_layouts) extra_tip_axis(x)
  tracks <- if (!is.null(axis)) extra_track_layout(x, axis)
  if (!is.null(axis) && length(tracks)) axis$mm_per_unit <- extra_mm_per_unit(x, axis, tracks)
  panel_axis <- NULL
  if (any(vapply(x$layers[idx], extra_in_panel, logical(1)))) {
    panel_axis <- extra_panel_axis(x)
    panel_tracks <- extra_track_layout(x, panel_axis, panel = TRUE)
  }
  xs <- c(x$layout_data$x, x$collapse_data$x)
  ys <- c(x$layout_data$y, x$collapse_data$y)
  for (i in idx) {
    entry <- x$layers[[i]]
    p <- entry$params
    p$type <- entry$type
    in_panel <- extra_in_panel(entry)
    tr <- if (in_panel) panel_tracks[[as.character(p$track)]] else tracks[[as.character(p$track)]]
    lay_axis <- if (in_panel) panel_axis else axis
    frames <- switch(entry$type,
      extra_heatmap = , extra_tile = extra_cell_frames(p, axis, tr),
      extra_absolute_bar = , extra_relative_bar = extra_bar_frames(p, axis, tr),
      extra_point = extra_point_frames(p, axis, tr),
      extra_line = extra_line_frames(p, axis, tr, x$layout),
      extra_boxplot = extra_box_frames(p, axis, tr),
      extra_violin = extra_violin_frames(p, axis, tr),
      extra_ridge = extra_ridge_frames(p, lay_axis, tr)
    )
    for (slot in names(p$layer_index)) {
      dat <- frames[[slot]]
      if (is.null(dat)) next
      li <- p$layer_index[[slot]]
      if (is.null(dat$.shade)) {
        x <- set_layer_fields(x, li, data = dat)
      } else {
        aes_params <- x$plot$layers[[li]]$aes_params
        aes_params$fill <- dat$.shade
        x <- set_layer_fields(x, li, data = dat, aes_params = aes_params)
      }
      xs <- c(xs, dat$x, dat$xmin, dat$xmax, dat$xend)
      ys <- c(ys, dat$y, dat$ymin, dat$ymax, dat$yend)
    }
    clipped <- extra_clipped(p, tr)
    if (clipped > (p$clipped %||% 0L)) {
      fn <- switch(entry$type, extra_line = "add_extra_tip_connect_line",
                   sub("^extra_", "add_extra_", entry$type))
      warning("`", fn, "()`: ", clipped,
              " values fall outside the track limits c(", format(tr$limits[1]),
              ", ", format(tr$limits[2]), "); ",
              switch(entry$type,
                extra_absolute_bar = , extra_relative_bar = "bars are cut at the limits.",
                extra_boxplot = "boxes and whiskers are cut at the limits; outliers beyond them are not drawn.",
                extra_violin = "violins are cut at the limits.",
                extra_ridge = "ridges are cut at the limits.",
                extra_line = "the line breaks at those tips.",
                "those points are not drawn."), call. = FALSE)
    }
    x$layers[[i]]$params$clipped <- clipped
    x$layers[[i]]$params$track_limits <- tr$limits
  }
  x$extra_extent <- list(x = range(xs, na.rm = TRUE), y = range(ys, na.rm = TRUE))
  if (x$layout %in% .isometric_layouts()) {
    rx <- range(c(xs, x$root_edge_extent$x, x$clade_label_extent$x), na.rm = TRUE)
    ry <- range(c(ys, x$root_edge_extent$y, x$clade_label_extent$y), na.rm = TRUE)
    half <- max(diff(rx), diff(ry)) / 2 * 1.05
    x$plot <- suppressMessages(x$plot + ggplot2::coord_fixed(
      ratio = 1, xlim = mean(rx) + c(-half, half), ylim = mean(ry) + c(-half, half),
      clip = "off"
    ))
  } else {
    has_axis <- any(vapply(idx, function(i) isTRUE(x$layers[[i]]$params$axis), logical(1)))
    if (axis$kind == "linear" && has_axis) {
      # Anchor the tree axis and every numeric track at the same tip-slot boundary.
      yr <- range(axis$pos) + c(-axis$half, axis$half)
      x$plot <- suppressMessages(x$plot + ggplot2::coord_cartesian(
        ylim = yr, expand = c(bottom = FALSE), clip = "off"
      ))
    } else {
      x$plot <- suppressMessages(x$plot + ggplot2::coord_cartesian(clip = "off"))
    }
  }
  x
}

# ---- Layer assembly ----

extra_cell_geom <- function(x, mapping_fill, static_fill, border_color, linewidth, alpha) {
  polar <- x$layout %in% c("circular", "fan", "radial", "inward_circular")
  border <- !is.na(border_color) && linewidth > 0
  args <- list(data = data.frame(), inherit.aes = FALSE, alpha = alpha,
               colour = if (border) border_color else NA,
               linewidth = if (border) linewidth else 0)
  if (polar) {
    mapping <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
    geom <- ggplot2::geom_polygon
  } else {
    mapping <- ggplot2::aes(xmin = .data$xmin, xmax = .data$xmax,
                            ymin = .data$ymin, ymax = .data$ymax)
    geom <- ggplot2::geom_rect
  }
  if (!is.null(mapping_fill)) {
    mapping$fill <- substitute(.data[[v]], list(v = mapping_fill))
  } else {
    args$fill <- static_fill
  }
  do.call(geom, c(list(mapping = mapping), args))
}

extra_text_geom <- function() {
  ggplot2::geom_text(
    data = data.frame(),
    mapping = ggplot2::aes(x = .data$x, y = .data$y, label = .data$label,
                           angle = .data$angle, hjust = .data$hjust),
    inherit.aes = FALSE, size = extra_text_size(), vjust = 0.5,
    colour = "black"
  )
}

extra_add_geom <- function(x, geom, slots, slot) {
  x$plot <- x$plot + geom
  slots[[slot]] <- length(x$plot$layers)
  list(x = x, slots = slots)
}

extra_guide_geoms <- function(x, slots, grid, axis, before) {
  if (before && grid) {
    r <- extra_add_geom(x, ggplot2::geom_path(
      data = data.frame(), mapping = ggplot2::aes(x = .data$x, y = .data$y, group = .data$group),
      inherit.aes = FALSE, colour = .extra_defaults$grid_color,
      linewidth = .extra_defaults$grid_linewidth), slots, "grid")
    x <- r$x
    slots <- r$slots
  }
  if (!before && axis) {
    r <- extra_add_geom(x, ggplot2::geom_segment(
      data = data.frame(), mapping = ggplot2::aes(x = .data$x, y = .data$y,
                                                  xend = .data$xend, yend = .data$yend),
      inherit.aes = FALSE, colour = .extra_defaults$axis_color,
      linewidth = .extra_defaults$axis_linewidth), slots, "axis")
    r <- extra_add_geom(r$x, extra_text_geom(), r$slots, "axis_text")
    x <- r$x
    slots <- r$slots
  }
  list(x = x, slots = slots)
}

extra_register <- function(x, type, params, slots) {
  params$layer_index <- unlist(slots)
  x <- register_layer(x, type, params)
  extra_refresh(x)
}

extra_common_args <- function(track, width, gap, alpha, legend) {
  list(track = extra_track_arg(track),
       width = extra_number(width, "width", min = 0, strict_min = TRUE),
       gap = extra_number(gap, "gap", min = 0),
       alpha = extra_number(alpha, "alpha", 0, 1, null = FALSE),
       legend = extra_flag(legend, "legend"))
}

# Tile layer shared by heatmap and tile.
extra_cell_layer <- function(x, type, caller, data, data_expr, by, columns, variable,
                             value, palette, limits, na_color, track, width, gap,
                             border_color, linewidth, alpha, show_colnames, legend,
                             discrete_only) {
  extra_check_layout(x, caller)
  common <- extra_common_args(track, width, gap, alpha, legend)
  palette_spec <- palette
  palette <- validate_palette(palette)
  na_color <- validate_static_color(na_color, arg = "na_color")
  limits <- extra_limits_arg(limits)
  border_color <- extra_border_arg(border_color)
  linewidth <- extra_number(linewidth, "linewidth", min = 0, null = FALSE)
  show_colnames <- extra_flag(show_colnames, "show_colnames")
  joined <- extra_layer_data(x, data, by, caller)
  dat <- joined$data
  columns <- extra_columns_arg(columns, dat)
  variable <- extra_column_arg(variable, dat, "variable")
  value <- extra_column_arg(value, dat, "value")
  rec <- extra_long_records(dat, columns, variable, value, caller,
                            tip_labels_by_id(x), allow_value_only = discrete_only)
  values <- rec$value
  if (discrete_only) {
    if (!is.factor(values)) values <- ifelse(is.na(values), NA_character_, as.character(values))
  }
  continuous <- is.numeric(values)
  if (!continuous && !is.null(limits)) {
    stop("`limits` only applies to a continuous (numeric) heatmap.", call. = FALSE)
  }
  track <- common$track %||% extra_next_track(x)
  extra_check_track(x, type, track, common$width, common$gap, NULL)

  # One tile per visible tip and variable; missing data are NA.
  axis <- extra_tip_axis(x)
  k <- length(rec$variables)
  grid_node <- rep(axis$node, times = k)
  grid_var <- rep(seq_len(k), each = length(axis$node))
  at <- match(paste(grid_node, grid_var), paste(rec$node, rec$var))
  cell_value <- values[at]
  records <- data.frame(node = grid_node, var = grid_var)
  records$value <- cell_value

  slots <- list()
  x <- extra_add_scale(x, "fill", extra_color_scale(
    "fill", rec$title, continuous, palette, na_color, limits, common$legend))
  r <- extra_add_geom(x, extra_cell_geom(x, ".value", NULL, border_color, linewidth,
                                         common$alpha), slots, "main")
  x <- r$x
  slots <- r$slots
  if (show_colnames) {
    r <- extra_add_geom(x, extra_text_geom(), slots, "colnames")
    x <- r$x
    slots <- r$slots
  }
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$cell_width * k,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    columns = columns, variable = variable, value = value,
    variables = rec$variables, title = rec$title, continuous = continuous,
    palette = palette_spec, limits = limits, na_color = na_color,
    border_color = border_color, linewidth = linewidth, alpha = common$alpha,
    show_colnames = show_colnames, legend = common$legend,
    records = records
  )
  extra_register(x, type, params, slots)
}

NULL

#' Draw a tip heatmap
#'
#' Map numeric values to cell colors in an outer annotation track.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param by Shared key or named mapping such as `c(label = "sample_id")`,
#'   inferred when `NULL`.
#' @param columns Columns to display from wide data.
#' @param variable Variable name column in long data.
#' @param value Numeric value column in long data.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param limits Lower and upper limits of the continuous color scale.
#' @param na_color Color for missing values.
#' @param track Positive outer annotation track number, or `NULL` to append a
#'   track.
#' @param width Track width relative to tree depth.
#' @param gap Space before the track relative to tree depth.
#' @param border_color Border color.
#' @param linewidth Line width.
#' @param alpha Opacity between 0 and 1.
#' @param show_colnames Whether to show column names.
#' @param legend Whether to show layer legends.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_heatmap(columns = c("dN", "dS"))
#'
#' @export
add_extra_heatmap <- function(x, data = NULL, by = NULL, columns = NULL,
                              variable = NULL, value = NULL, palette = NULL,
                              limits = NULL, na_color = "grey90", track = NULL,
                              width = NULL, gap = NULL, border_color = NA,
                              linewidth = 0, alpha = 1, show_colnames = TRUE,
                              legend = TRUE) {
  extra_cell_layer(x, "extra_heatmap", "add_extra_heatmap", data,
                   extra_data_expr(substitute(data)), by,
                   substitute(columns), substitute(variable), substitute(value),
                   palette, limits, na_color, track, width, gap, border_color,
                   linewidth, alpha, show_colnames, legend, discrete_only = FALSE)
}

#' Draw categorical tip tiles
#'
#' Map categories to cell colors in an outer annotation track.
#'
#' @inheritParams add_extra_heatmap
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param value Category column in long data.
#' @param alpha Opacity between 0 and 1.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_life_tree |> taijitree() |> add_fan_tree() |>
#'   add_extra_tile(columns = "domain")
#'
#' @export
add_extra_tile <- function(x, data = NULL, by = NULL, columns = NULL,
                           variable = NULL, value = NULL, palette = NULL,
                           na_color = "grey90", track = NULL, width = NULL,
                           gap = NULL, border_color = NA, linewidth = 0,
                           alpha = 1, show_colnames = TRUE, legend = TRUE) {
  extra_cell_layer(x, "extra_tile", "add_extra_tile", data,
                   extra_data_expr(substitute(data)), by,
                   substitute(columns), substitute(variable), substitute(value),
                   palette, NULL, na_color, track, width, gap, border_color,
                   linewidth, alpha, show_colnames = show_colnames, legend = legend,
                   discrete_only = TRUE)
}

# Relative bars: each tip's values are divided by its total so bars have length 1; tips with a non-positive total are not drawn.
extra_relative_values <- function(dat, value, caller) {
  v <- dat[[value]]
  if (any(v < 0)) {
    stop("`", caller, "()` needs non-negative values in `", value, "`.", call. = FALSE)
  }
  total <- stats::ave(v, extra_nodes(dat), FUN = sum)
  empty <- !(total > 0)
  if (any(empty)) {
    warning("`", caller, "()`: ", length(unique(extra_nodes(dat)[empty])),
            " tips whose `", value, "` sums to 0 are not drawn.", call. = FALSE)
  }
  dat[[value]] <- v / total
  dat[!empty, , drop = FALSE]
}

# Stacking or dodging: start and end of each record along the value axis and as fractions of the slot.
extra_bar_records <- function(node, value, group, levels, position) {
  n <- length(node)
  start <- end <- numeric(n)
  slot0 <- rep(0, n)
  slot1 <- rep(1, n)
  gi <- if (is.null(group)) rep(1L, n) else match(as.character(group), levels)
  if (identical(position, "dodge")) {
    m <- max(1L, length(levels) + anyNA(gi))
    gi[is.na(gi)] <- m
    key <- paste(node, gi, sep = "\r")
    if (anyDuplicated(key)) {
      stop("`position = \"dodge\"` needs one row per tip and category; some ",
           "tips have several rows of one category. Use `position = \"stack\"`.",
           call. = FALSE)
    }
    end <- value
    slot0 <- (gi - 1) / m
    slot1 <- gi / m
    return(data.frame(node = node, start = start, end = end, slot0 = slot0, slot1 = slot1))
  }
  # stack: within each tip by category level (missing last), then row order; positive and negative values accumulate separately.
  ord_g <- gi
  ord_g[is.na(ord_g)] <- length(levels) + 1L
  ord <- order(node, ord_g, seq_len(n))
  pos_acc <- neg_acc <- 0
  last <- NA
  for (i in ord) {
    if (!identical(node[i], last)) {
      pos_acc <- neg_acc <- 0
      last <- node[i]
    }
    if (value[i] >= 0) {
      start[i] <- pos_acc
      pos_acc <- pos_acc + value[i]
      end[i] <- pos_acc
    } else {
      start[i] <- neg_acc
      neg_acc <- neg_acc + value[i]
      end[i] <- neg_acc
    }
  }
  data.frame(node = node, start = start, end = end, slot0 = slot0, slot1 = slot1)
}

extra_discrete_levels <- function(v) {
  if (is.factor(v)) return(levels(droplevels(v)))
  if (is.logical(v)) v <- ifelse(v, "TRUE", "FALSE")
  sort(unique(as.character(v[!is.na(v)])))
}

extra_numeric_value <- function(dat, value, caller) {
  if (!is.numeric(dat[[value]])) {
    stop("`value = ", value, "` must be a numeric column for `", caller, "()`.",
         call. = FALSE)
  }
  v <- dat[[value]]
  miss <- !is.finite(v)
  if (any(miss)) {
    warning("`", caller, "()`: ", sum(miss), " rows with a missing `", value,
            "` are not drawn.", call. = FALSE)
  }
  !miss
}

#' Draw bars for tip values
#'
#' Show absolute values as bars in an outer annotation track.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param value Numeric value column.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param by Shared key or named mapping such as `c(label = "sample_id")`,
#'   inferred when `NULL`.
#' @param color Color or a data column.
#' @param position Use `"stack"` for stacked bars or `"dodge"` for adjacent
#'   bars.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param limits Lower and upper limits of the value axis.
#' @param na_color Color for missing values.
#' @param track Positive outer annotation track number, or `NULL` to append a
#'   track.
#' @param width Track width relative to tree depth.
#' @param gap Space before the track relative to tree depth.
#' @param border_color Border color.
#' @param linewidth Line width.
#' @param alpha Opacity between 0 and 1.
#' @param axis Whether to draw a value axis.
#' @param grid Whether to draw lines at axis breaks.
#' @param legend Whether to show layer legends.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_absolute_bar(value = dN)
#'
#' @export
add_extra_absolute_bar <- function(x, value, data = NULL, by = NULL, color = "steelblue",
                                   position = "stack", palette = NULL, limits = NULL,
                                   na_color = "grey90", track = NULL, width = NULL,
                                   gap = NULL, border_color = NA, linewidth = 0, alpha = 1,
                                   axis = FALSE, grid = FALSE, legend = TRUE) {
  if (!is.character(position) || length(position) != 1 ||
      !position %in% c("stack", "dodge")) {
    stop("`position` must be \"stack\" or \"dodge\".", call. = FALSE)
  }
  extra_bar_layer(x, "extra_absolute_bar", "add_extra_absolute_bar", substitute(value),
                  data, extra_data_expr(substitute(data)), by, substitute(color),
                  position, palette, extra_limits_arg(limits), na_color, track, width,
                  gap, border_color, linewidth, alpha, axis, grid, legend)
}

#' Draw proportional bars for tips
#'
#' Show each category as a proportion of its tip total in an outer annotation track.
#'
#' @inheritParams add_extra_absolute_bar
#' @param value Nonnegative numeric value column.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param color Color or a data column.
#' @param alpha Opacity between 0 and 1.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(node = rep(1:15, each = 2), group = c("A", "B"), count = 1:30)
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_relative_bar(data = d, by = "node", value = count, color = group)
#'
#' @export
add_extra_relative_bar <- function(x, value, data = NULL, by = NULL, color = "steelblue",
                                   palette = NULL, na_color = "grey90", track = NULL,
                                   width = NULL, gap = NULL, border_color = NA,
                                   linewidth = 0, alpha = 1, axis = FALSE, grid = FALSE,
                                   legend = TRUE) {
  extra_bar_layer(x, "extra_relative_bar", "add_extra_relative_bar", substitute(value),
                  data, extra_data_expr(substitute(data)), by, substitute(color),
                  "stack", palette, c(0, 1), na_color, track, width, gap, border_color,
                  linewidth, alpha, axis, grid, legend)
}

extra_bar_layer <- function(x, type, caller, value_expr, data, data_expr, by, color_expr,
                            position, palette, limits, na_color, track, width, gap,
                            border_color, linewidth, alpha, axis, grid, legend) {
  extra_check_layout(x, caller)
  common <- extra_common_args(track, width, gap, alpha, legend)
  na_color <- validate_static_color(na_color, arg = "na_color")
  border_color <- extra_border_arg(border_color)
  linewidth <- extra_number(linewidth, "linewidth", min = 0, null = FALSE)
  axis <- extra_flag(axis, "axis")
  grid <- extra_flag(grid, "grid")
  joined <- extra_layer_data(x, data, by, caller)
  dat <- joined$data
  value <- extra_column_arg(value_expr, dat, "value")
  keep <- extra_numeric_value(dat, value, caller)
  dat <- dat[keep, , drop = FALSE]
  if (identical(type, "extra_relative_bar")) dat <- extra_relative_values(dat, value, caller)
  spec <- extra_color_spec(color_expr, dat, palette, na_color)
  track <- common$track %||% extra_next_track(x)
  extra_check_track(x, type, track, common$width, common$gap, limits)

  mapped <- identical(spec$type, "mapped")
  group <- if (mapped) dat[[spec$value]] else NULL
  if (mapped && spec$continuous && identical(position, "dodge")) {
    stop("`position = \"dodge\"` needs a categorical `color` column.", call. = FALSE)
  }
  levels <- if (mapped && !spec$continuous) extra_discrete_levels(group) else character(0)
  records <- extra_bar_records(extra_nodes(dat), dat[[value]],
                               if (mapped && !spec$continuous) group, levels, position)
  if (mapped) records$.fill <- if (is.logical(group)) ifelse(group, "TRUE", "FALSE") else group

  slots <- list()
  g <- extra_guide_geoms(x, slots, grid, axis, before = TRUE)
  x <- g$x
  slots <- g$slots
  if (mapped) {
    x <- extra_add_scale(x, "fill", extra_color_scale(
      "fill", spec$value, spec$continuous, spec$palette, na_color, NULL, common$legend))
  }
  r <- extra_add_geom(x, extra_cell_geom(x, if (mapped) ".fill", spec$value,
                                         border_color, linewidth, common$alpha),
                      slots, "main")
  g <- extra_guide_geoms(r$x, r$slots, grid, axis, before = FALSE)
  x <- g$x
  slots <- g$slots
  span <- range(c(0, records$start, records$end))
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$value_width,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    value = value, color = spec, position = position, palette = spec$palette_spec,
    limits = limits, na_color = na_color, border_color = border_color,
    linewidth = linewidth, alpha = common$alpha, axis = axis, grid = grid,
    legend = common$legend, span = span, records = records
  )
  extra_register(x, type, params, slots)
}

#' Plot tip values as points
#'
#' Position points by numeric value in an outer annotation track.
#'
#' @inheritParams add_extra_absolute_bar
#' @param value Numeric value column.
#' @param data Data frame matched to tips, or `NULL` for previously joined
#'   annotations.
#' @param color Color or a data column.
#' @param size Point size or a numeric column.
#' @param size_range Minimum and maximum mapped sizes.
#' @param shape Numeric or named point shape.
#' @param alpha Opacity between 0 and 1.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_extra_point(value = dN)
#'
#' @export
add_extra_point <- function(x, value, data = NULL, by = NULL, color = "black",
                            size = 1.5, size_range = c(1, 5), shape = "dot",
                            palette = NULL, limits = NULL, na_color = "grey90",
                            track = NULL, width = NULL, gap = NULL, alpha = 1,
                            axis = FALSE, grid = FALSE, legend = TRUE) {
  caller <- "add_extra_point"
  extra_check_layout(x, caller)
  data_expr <- extra_data_expr(substitute(data))
  value_expr <- substitute(value)
  color_expr <- substitute(color)
  size_expr <- substitute(size)
  common <- extra_common_args(track, width, gap, alpha, legend)
  limits <- extra_limits_arg(limits)
  na_color <- validate_static_color(na_color, arg = "na_color")
  if (!is.numeric(size_range) || length(size_range) != 2 || any(!is.finite(size_range)) ||
      any(size_range < 0) || size_range[1] > size_range[2]) {
    stop("`size_range` must be two non-negative increasing numbers.", call. = FALSE)
  }
  shape <- standardize_point_shape(shape)
  axis <- extra_flag(axis, "axis")
  grid <- extra_flag(grid, "grid")
  joined <- extra_layer_data(x, data, by, caller)
  dat <- joined$data
  value <- extra_column_arg(value_expr, dat, "value")
  keep <- extra_numeric_value(dat, value, caller)
  dat <- dat[keep, , drop = FALSE]
  spec <- extra_color_spec(color_expr, dat, palette, na_color)
  size_spec <- extra_size_spec(size_expr, function() size, dat)
  track <- common$track %||% extra_next_track(x)
  extra_check_track(x, "extra_point", track, common$width, common$gap, limits)

  records <- data.frame(node = extra_nodes(dat), value = dat[[value]])
  mapped <- identical(spec$type, "mapped")
  if (mapped) {
    v <- dat[[spec$value]]
    records$.color <- if (is.logical(v)) ifelse(v, "TRUE", "FALSE") else v
  }
  if (identical(size_spec$type, "mapped")) records$.size <- dat[[size_spec$value]]

  slots <- list()
  g <- extra_guide_geoms(x, slots, grid, axis, before = TRUE)
  x <- g$x
  slots <- g$slots
  if (mapped) {
    x <- extra_add_scale(x, "colour", extra_color_scale(
      "colour", spec$value, spec$continuous, spec$palette, na_color, NULL, common$legend))
  }
  if (identical(size_spec$type, "mapped")) {
    x <- extra_add_scale(x, "size", ggplot2::scale_size_continuous(
      name = size_spec$value, range = size_range,
      guide = if (common$legend) "legend" else "none"))
  }
  mapping <- ggplot2::aes(x = .data$x, y = .data$y)
  args <- list(data = data.frame(), inherit.aes = FALSE, shape = shape, alpha = common$alpha)
  if (mapped) mapping$colour <- quote(.data$.color) else args$colour <- spec$value
  if (identical(size_spec$type, "mapped")) mapping$size <- quote(.data$.size) else args$size <- size_spec$value
  r <- extra_add_geom(x, do.call(ggplot2::geom_point, c(list(mapping = mapping), args)),
                      slots, "main")
  g <- extra_guide_geoms(r$x, r$slots, grid, axis, before = FALSE)
  x <- g$x
  slots <- g$slots
  params <- list(
    track = track, track_arg = common$track, width = common$width, gap = common$gap,
    default_width = .extra_defaults$value_width,
    data_expr = data_expr, data = if (!is.null(data)) as.data.frame(data, stringsAsFactors = FALSE),
    tree_by = joined$tree_by, data_by = joined$data_by,
    value = value, color = spec, size = size_spec, size_range = size_range,
    shape = shape, palette = spec$palette_spec, limits = limits,
    na_color = na_color, alpha = common$alpha, axis = axis, grid = grid,
    legend = common$legend, span = range(records$value), records = records
  )
  extra_register(x, "extra_point", params, slots)
}
