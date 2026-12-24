# Node pie charts (add_node_pie).
#
# Data are first reduced to layout-independent records: category, value and proportion (normalised per node) for each node,
# then one row per sector is generated from the node coordinates of the current layout. Sectors are written as polygons by a custom
# grob after conversion to physical size, so pies stay circular at any coordinate ratio.
#
# Convention (shared with Studio):
# - Size is the diameter. With size_unit = "mm" it is a fixed physical size; with "data" it is in branch-length units
# (x for linear layouts, y for dendrogram, both axes equal for polar and unrooted layouts) and changes with zoom.
# - Angles are in degrees, 0 points right and counter-clockwise is positive; start_angle = 90 starts at the top; sectors run clockwise in category order.
# - Category order: column order for wide tables; factor levels for long tables, otherwise the sorted values. Named palettes only pick colours by name.
# - size_by mapping: diameter = size_range[1] + sqrt(t) * diff(size_range), with t the linear position over all matched nodes
# (t = 0.5 if all values are equal), consistent with the ggplot2 area scale.

# Arcs are subdivided by physical radius: at least 32 and at most 360 points per full circle, arc step at most 0.5 mm (trade-off between vector output size and smoothness).
.pie_defaults <- list(arc_min = 32L, arc_max = 360L, arc_mm = 0.5)

pie_arc_points <- function(r_mm) {
  pmin(.pie_defaults$arc_max, pmax(.pie_defaults$arc_min,
                                   as.integer(ceiling(2 * pi * r_mm / .pie_defaults$arc_mm))))
}

pie_check_choice <- function(value, arg, choices) {
  if (!is.character(value) || length(value) != 1 || is.na(value) || !value %in% choices) {
    stop("`", arg, "` must be one of: ", paste0("\"", choices, "\"", collapse = ", "), ".",
         call. = FALSE)
  }
  value
}

# Column arguments: unquoted name, string or character vector (unquoted names inside c() also work).
pie_columns_arg <- function(expr, data, arg, single = FALSE) {
  if (is.null(expr)) return(NULL)
  names <- if (is.character(expr)) {
    expr
  } else if (is.symbol(expr)) {
    as.character(expr)
  } else if (is.call(expr) && identical(expr[[1]], as.name("c"))) {
    vapply(as.list(expr)[-1], function(e) {
      if (is.symbol(e)) as.character(e) else if (is.character(e) && length(e) == 1) e else
        stop("`", arg, "` must name data columns.", call. = FALSE)
    }, character(1))
  } else {
    stop("`", arg, "` must name data columns.", call. = FALSE)
  }
  if (length(names) == 0 || anyNA(names) || anyDuplicated(names) ||
      (single && length(names) != 1)) {
    stop("`", arg, "` must name ", if (single) "a single column" else
      "one or more distinct columns", ".", call. = FALSE)
  }
  missing <- setdiff(names, names(data))
  if (length(missing) > 0) {
    stop("`", arg, "` not found in the data: ", paste(missing, collapse = ", "),
         ". Available columns: ", paste(names(data), collapse = ", "), ".", call. = FALSE)
  }
  names
}

# Join mode: by (node number or node label) or tips (MRCA of tips); returns list(mode, data_by, tips).
pie_key_spec <- function(by, tips, data) {
  if (!is.null(tips)) {
    if (!is.null(by)) {
      stop("Use either `by` (node ids or labels) or `tips` (MRCA of tips), not both.",
           call. = FALSE)
    }
    return(list(mode = "mrca", data_by = NULL, tips = tips))
  }
  if (is.null(by)) {
    if ("node" %in% names(data)) by <- "node" else if ("label" %in% names(data)) by <- "label" else
      stop("Cannot tell how rows match nodes: give `by = \"node\"` / `by = \"label\"` ",
           "(or `by = c(node = \"col\")`, `by = c(label = \"col\")`), or `tips` for the MRCA ",
           "of two or more tips.", call. = FALSE)
  }
  if (!is.character(by) || length(by) != 1 || is.na(by)) {
    stop("`by` must be a single string such as \"node\", \"label\", ",
         "c(node = \"col\") or c(label = \"col\").", call. = FALSE)
  }
  nm <- names(by)
  mode <- if (!is.null(nm) && nzchar(nm)) nm else unname(by)
  if (!mode %in% c("node", "label")) {
    stop("`by` must match rows by \"node\" (node ids) or \"label\" (node labels); use ",
         "c(node = \"", by, "\") or c(label = \"", by, "\") for another column.", call. = FALSE)
  }
  data_by <- unname(by)
  if (!data_by %in% names(data)) {
    stop("`by` names data column `", data_by, "`, which `data` does not have.", call. = FALSE)
  }
  list(mode = mode, data_by = data_by, tips = NULL)
}

pie_tip_lists <- function(data, tips) {
  if (length(tips) == 1) {
    v <- data[[tips]]
    if (is.list(v)) return(lapply(v, function(t) as.character(t[!is.na(t)])))
    v <- as.character(v)
    return(lapply(strsplit(ifelse(is.na(v), "", v), "[,;|]"), function(t) {
      t <- trimws(t)
      t[nzchar(t)]
    }))
  }
  cols <- lapply(tips, function(nm) as.character(data[[nm]]))
  lapply(seq_len(nrow(data)), function(i) {
    t <- trimws(vapply(cols, `[`, character(1), i))
    t[!is.na(t) & nzchar(t)]
  })
}

# ape number of each row's node in `tree` (NA if unmatched); `ids` are the stable numbers that `by = "node"` refers to.
pie_match_nodes <- function(tree, data, key, ids = NULL) {
  n_tip <- length(tree$tip.label)
  n_node <- n_tip + tree$Nnode
  if (key$mode == "node") {
    keys <- extra_key_chr(data[[key$data_by]])
    node <- match(keys, as.character(ids %||% seq_len(n_node)), incomparables = NA)
    return(list(node = node, keys = keys))
  }
  if (key$mode == "label") {
    labels <- c(tree$tip.label, if (is.null(tree$node.label)) rep(NA, tree$Nnode) else tree$node.label)
    labels[!is.na(labels) & !nzchar(labels)] <- NA
    keys <- extra_key_chr(data[[key$data_by]])
    dup <- unique(labels[!is.na(labels) & duplicated(labels)])
    hit <- intersect(keys, dup)
    if (length(hit) > 0) {
      stop("Node label is not unique in the tree (", extra_examples(hit), "), so rows ",
           "cannot be matched to one node. Use `by = \"node\"` or `tips`.", call. = FALSE)
    }
    return(list(node = match(keys, labels, incomparables = NA), keys = keys))
  }
  lists <- pie_tip_lists(data, key$tips)
  short <- which(lengths(lists) < 2)
  if (length(short) > 0) {
    stop("`tips` needs two or more tips per row to find their MRCA; rows ",
         paste(utils::head(short, 5), collapse = ", "),
         if (length(short) > 5) " ..." else "", " have fewer. Use `by` for single nodes.",
         call. = FALSE)
  }
  parent <- integer(n_node)
  parent[tree$edge[, 2]] <- tree$edge[, 1]
  dup <- unique(tree$tip.label[duplicated(tree$tip.label)])
  pos <- integer(n_node)
  node <- rep(NA_integer_, length(lists))
  keys <- vapply(lists, paste, character(1), collapse = ", ")
  for (i in seq_along(lists)) {
    t <- lists[[i]]
    if (any(t %in% dup)) {
      stop("Tip label is not unique in the tree (", extra_examples(intersect(t, dup)),
           "), so the MRCA in row ", i, " is ambiguous.", call. = FALSE)
    }
    id <- match(t, tree$tip.label)
    if (anyNA(id)) next
    path <- id[1]
    while (parent[path[length(path)]] > 0) path <- c(path, parent[path[length(path)]])
    pos[path] <- seq_along(path)
    best <- 1L
    for (v in id[-1]) {
      while (pos[v] == 0L) v <- parent[v]
      best <- max(best, pos[v])
    }
    node[i] <- path[best]
    pos[path] <- 0L
  }
  list(node = node, keys = keys)
}

# Data format: explicit columns first; with format = "auto" infer only when unambiguous, otherwise error.
pie_format <- function(data, format, columns, category, value, reserved) {
  wide_args <- !is.null(columns)
  long_args <- !is.null(category) || !is.null(value)
  if (wide_args && long_args) {
    stop("Use either `columns` (wide data) or `category` and `value` (long data), not both.",
         call. = FALSE)
  }
  if (identical(format, "wide") && long_args) {
    stop("`format = \"wide\"` takes `columns`, not `category` / `value`.", call. = FALSE)
  }
  if (identical(format, "long") && wide_args) {
    stop("`format = \"long\"` takes `category` and `value`, not `columns`.", call. = FALSE)
  }
  if (long_args && (is.null(category) || is.null(value))) {
    stop("Long data needs both `category` and `value`.", call. = FALSE)
  }
  if (wide_args) return(list(format = "wide", columns = columns))
  if (long_args) return(list(format = "long", category = category, value = value))
  rest <- setdiff(names(data), reserved)
  num <- rest[vapply(data[rest], is.numeric, logical(1))]
  other <- setdiff(rest, num)
  wide_ok <- length(other) == 0 && length(num) >= 1
  long_ok <- length(other) == 1 && length(num) == 1
  if (identical(format, "wide") && length(num) >= 1) {
    if (length(other) > 0) {
      stop("`format = \"wide\"` found non-numeric columns (", paste(other, collapse = ", "),
           "); name the category columns with `columns`.", call. = FALSE)
    }
    return(list(format = "wide", columns = num))
  }
  if (identical(format, "long") && long_ok) {
    return(list(format = "long", category = other, value = num))
  }
  if (identical(format, "auto") && wide_ok) return(list(format = "wide", columns = num))
  if (identical(format, "auto") && long_ok) {
    return(list(format = "long", category = other, value = num))
  }
  stop("Cannot tell the data format from columns ", paste(rest, collapse = ", "),
       ": give `columns` for wide data (one numeric column per category) or `category` ",
       "and `value` for long data.", call. = FALSE)
}

pie_check_values <- function(v, what) {
  if (!is.numeric(v)) {
    stop(what, " must be numeric.", call. = FALSE)
  }
  bad <- is.na(v)
  if (any(bad)) {
    stop(what, " has ", sum(bad), " missing value", if (sum(bad) > 1) "s", "; every ",
         "category needs a value (use 0 for an absent category).", call. = FALSE)
  }
  if (any(!is.finite(v))) {
    stop(what, " has non-finite values.", call. = FALSE)
  }
  if (any(v < 0)) {
    stop(what, " has negative values (", extra_examples(format(v[v < 0])), "); pie ",
         "slices need non-negative values.", call. = FALSE)
  }
  invisible(v)
}

# Long records: node, category (factor) and value; a repeated category within a node is an error.
pie_records <- function(data, node, fmt, label_of) {
  if (fmt$format == "wide") {
    dup <- unique(node[duplicated(node)])
    if (length(dup) > 0) {
      stop("Wide data needs one row per node; several rows match node ",
           extra_examples(label_of(dup)), ". Use long data (`category`, `value`) or ",
           "remove the duplicates.", call. = FALSE)
    }
    for (col in fmt$columns) pie_check_values(data[[col]], paste0("Column `", col, "`"))
    k <- length(fmt$columns)
    return(list(
      node = rep(node, times = k),
      category = factor(rep(fmt$columns, each = length(node)), levels = fmt$columns),
      value = unlist(lapply(fmt$columns, function(col) as.numeric(data[[col]])), use.names = FALSE),
      title = "category"
    ))
  }
  cat_col <- data[[fmt$category]]
  if (anyNA(cat_col)) {
    stop("`category = ", fmt$category, "` has missing values; every row needs a category.",
         call. = FALSE)
  }
  pie_check_values(data[[fmt$value]], paste0("`value = ", fmt$value, "`"))
  levels <- extra_discrete_levels(cat_col)
  category <- factor(if (is.logical(cat_col)) ifelse(cat_col, "TRUE", "FALSE") else
    as.character(cat_col), levels = levels)
  key <- paste(node, as.integer(category), sep = "\r")
  dup <- duplicated(key)
  if (any(dup)) {
    cells <- paste0(label_of(node[dup]), " / ", as.character(category[dup]))
    stop("Several rows give the same node and category: ", extra_examples(cells),
         ". Each node takes one value per category.", call. = FALSE)
  }
  list(node = node, category = category, value = as.numeric(data[[fmt$value]]),
       title = fmt$category)
}

# Category colours: named palettes pick by name, otherwise k colours are taken from the palette in category order.
pie_colors <- function(palette, categories) {
  if (!is.null(palette) && !is.null(names(palette)) && all(nzchar(names(palette)))) {
    if (!is.character(palette) || anyNA(palette)) {
      stop("`palette` must be a character vector of colors.", call. = FALSE)
    }
    ok <- vapply(palette, is_static_color, logical(1))
    if (!all(ok)) {
      stop("`palette` contains invalid colors: ", paste(palette[!ok], collapse = ", "), ".",
           call. = FALSE)
    }
    missing <- setdiff(categories, names(palette))
    if (length(missing) > 0) {
      stop("Named `palette` has no color for categor", if (length(missing) > 1) "ies " else "y ",
           extra_examples(missing), ".", call. = FALSE)
    }
    return(stats::setNames(unname(palette[categories]), categories))
  }
  colors <- validate_palette(palette) %||% tidyplots_discrete_friendly()
  stats::setNames(extra_discrete_palette(colors)(length(categories)), categories)
}

pie_size_values <- function(data, node, size_by, size, size_range) {
  if (is.null(size_by)) return(list(node = unique(node), diameter = rep(size, length(unique(node)))))
  v <- data[[size_by]]
  if (!is.numeric(v)) stop("`size_by = ", size_by, "` must be a numeric column.", call. = FALSE)
  if (any(!is.finite(v))) {
    stop("`size_by = ", size_by, "` has missing or non-finite values.", call. = FALSE)
  }
  nodes <- unique(node)
  first <- match(nodes, node)
  per <- v[first]
  if (any(abs(v - per[match(node, nodes)]) > 0)) {
    stop("`size_by = ", size_by, "` must be the same on every row of a node.", call. = FALSE)
  }
  lo <- min(per)
  hi <- max(per)
  t <- if (hi > lo) (per - lo) / (hi - lo) else rep(0.5, length(per))
  list(node = nodes, diameter = size_range[1] + sqrt(t) * diff(size_range))
}

# One row per sector: node coordinates, start and end angle (radians, counter-clockwise positive) and radius.
pie_slices <- function(x, rec, diameter, start_angle) {
  ld <- x$layout_data
  at <- match(rec$node, ld$node)
  keep <- !is.na(at) & rec$fraction > 0
  if (!any(keep)) {
    return(data.frame(x = numeric(0), y = numeric(0), .node = integer(0),
                      .category = factor(character(0), levels = levels(rec$category)),
                      .value = numeric(0), .fraction = numeric(0), .start = numeric(0),
                      .end = numeric(0), .r = numeric(0)))
  }
  ord <- order(rec$node, as.integer(rec$category))
  node <- rec$node[ord]
  frac <- rec$fraction[ord]
  cum <- stats::ave(frac, node, FUN = cumsum)
  start <- start_angle * pi / 180 - (cum - frac) * 2 * pi
  end <- start_angle * pi / 180 - cum * 2 * pi
  out <- data.frame(
    x = ld$x[at[ord]], y = ld$y[at[ord]], .node = node, .category = rec$category[ord],
    .value = rec$value[ord], .fraction = frac, .start = start, .end = end,
    .r = diameter$diameter[match(node, diameter$node)] / 2
  )
  out[keep[ord], , drop = FALSE]
}

pie_axis <- function(layout) if (identical(layout, "dendrogram")) "y" else "x"

GeomTaijitreePie <- ggplot2::ggproto(
  "GeomTaijitreePie", ggplot2::Geom,
  required_aes = c("x", "y", "start", "end", "r"),
  default_aes = ggplot2::aes(fill = "grey50", colour = "white", linewidth = 0.2, alpha = 1,
                             linetype = 1),
  draw_key = ggplot2::draw_key_polygon,
  draw_panel = function(data, panel_params, coord, unit = "mm", axis = "x") {
    if (nrow(data) == 0) return(grid::nullGrob())
    xy <- coord$transform(data, panel_params)
    r <- data$r
    if (identical(unit, "data")) {
      range <- if (identical(axis, "y")) panel_params$y.range else panel_params$x.range
      r <- r / diff(range)
    }
    grid::gTree(
      cx = xy$x, cy = xy$y, r = r, start = data$start, end = data$end, unit = unit,
      axis = axis, fill = scales::alpha(data$fill, data$alpha), col = data$colour,
      lwd = data$linewidth * ggplot2::.pt, cl = "taijitree_pie"
    )
  }
)

#' Draw pie chart slices
#'
#' Size the pie chart for the current plot panel.
#'
#' @param x A `taijitree_pie` graphical object.
#'
#' @return A pie chart graphical object with its slices.
#'
#' @examples
#' d <- data.frame(node = 17, A = 3, B = 5)
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_node_pie(d, by = "node", columns = c("A", "B")) |> print()
#'
#' @keywords internal
#' @exportS3Method grid::makeContent
makeContent.taijitree_pie <- function(x) {
  cx <- grid::convertX(grid::unit(x$cx, "npc"), "mm", valueOnly = TRUE)
  cy <- grid::convertY(grid::unit(x$cy, "npc"), "mm", valueOnly = TRUE)
  r <- if (identical(x$unit, "mm")) x$r else if (identical(x$axis, "y")) {
    grid::convertHeight(grid::unit(x$r, "npc"), "mm", valueOnly = TRUE)
  } else {
    grid::convertWidth(grid::unit(x$r, "npc"), "mm", valueOnly = TRUE)
  }
  span <- x$end - x$start
  full <- abs(span) >= 2 * pi - 1e-9
  k <- pmax(2L, as.integer(ceiling(abs(span) / (2 * pi) * pie_arc_points(r))))
  m <- k + 1L + !full
  g <- rep.int(seq_along(k), m)
  j <- sequence(m) - 1L
  arc <- j <= k[g]
  theta <- x$start[g] + span[g] * pmin(j, k[g]) / k[g]
  px <- ifelse(arc, cx[g] + r[g] * cos(theta), cx[g])
  py <- ifelse(arc, cy[g] + r[g] * sin(theta), cy[g])
  border <- !is.na(x$col) & x$lwd > 0
  poly <- grid::polygonGrob(
    x = px, y = py, id = g, default.units = "mm",
    gp = grid::gpar(fill = x$fill, col = ifelse(border, x$col, NA), lwd = x$lwd,
                    linejoin = "round")
  )
  grid::setChildren(x, grid::gList(poly))
}

#' Draw pie charts at nodes
#'
#' Show category proportions at matched nodes.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param data Data frame or file path, with unmatched rows skipped.
#' @param by Shared or mapped key, inferred from `node` then `label` unless using `tips`.
#' @param columns Nonnegative category columns with positive row totals in wide data.
#' @param category Category column in long data.
#' @param value Nonnegative values with a positive total per node in long data.
#' @param tips Column of separated tip labels or multiple tip columns
#'   identifying each MRCA.
#' @param format Data format, `"auto"`, `"wide"`, or `"long"`.
#' @param size Pie diameter.
#' @param size_unit Diameter unit, `"mm"` or `"data"` for branch length units.
#' @param size_by Numeric column controlling pie diameter.
#' @param size_range Minimum and maximum mapped sizes.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param start_angle Angle of the first slice boundary in degrees.
#' @param border_color Border color.
#' @param linewidth Line width.
#' @param alpha Opacity between 0 and 1.
#' @param legend Whether to show layer legends.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(node = 17, A = 3, B = 5)
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_node_pie(d, by = "node", columns = c("A", "B"))
#'
#' @export
add_node_pie <- function(x, data, by = NULL, columns = NULL, category = NULL, value = NULL,
                         tips = NULL, format = "auto", size = 4, size_unit = "mm",
                         size_by = NULL, size_range = c(2, 8), palette = NULL,
                         start_angle = 90, border_color = "white", linewidth = 0.2,
                         alpha = 1, legend = TRUE) {
  check_taijitree(x)
  if (!isTRUE(x$has_tree)) {
    stop("`add_node_pie()` needs a tree skeleton; add one first, e.g. ",
         "`add_rectangular_tree()` or `add_circular_tree()`.", call. = FALSE)
  }
  data_arg <- substitute(data)
  data_expr <- if (is.character(data) && length(data) == 1) {
    paste(deparse(data), collapse = "")
  } else {
    extra_data_expr(data_arg)
  }
  columns_expr <- substitute(columns)
  category_expr <- substitute(category)
  value_expr <- substitute(value)
  tips_expr <- substitute(tips)
  size_by_expr <- substitute(size_by)
  format <- pie_check_choice(format, "format", c("auto", "wide", "long"))
  size_unit <- pie_check_choice(size_unit, "size_unit", c("mm", "data"))
  extra_number(size, "size", min = 0, null = FALSE, strict_min = TRUE)
  if (!is.numeric(size_range) || length(size_range) != 2 || any(!is.finite(size_range)) ||
      any(size_range <= 0) || size_range[1] > size_range[2]) {
    stop("`size_range` must be two positive increasing numbers.", call. = FALSE)
  }
  extra_number(start_angle, "start_angle", null = FALSE)
  border_color <- extra_border_arg(border_color)
  extra_number(linewidth, "linewidth", min = 0, null = FALSE)
  extra_number(alpha, "alpha", 0, 1, null = FALSE)
  legend <- extra_flag(legend, "legend")

  dat <- read_extra_data(data)
  if (nrow(dat) == 0) stop("`data` must contain at least one row.", call. = FALSE)
  table <- dat
  tips <- pie_columns_arg(tips_expr, dat, "tips")
  key <- pie_key_spec(by, tips, dat)
  columns <- pie_columns_arg(columns_expr, dat, "columns")
  category <- pie_columns_arg(category_expr, dat, "category", single = TRUE)
  value <- pie_columns_arg(value_expr, dat, "value", single = TRUE)
  size_by <- pie_columns_arg(size_by_expr, dat, "size_by", single = TRUE)
  fmt <- pie_format(dat, format, columns, category, value,
                    c(key$data_by, key$tips, size_by))

  tree <- x$tree
  n_tip <- length(tree$tip.label)
  all_labels <- c(tree$tip.label, if (is.null(tree$node.label)) rep("", tree$Nnode) else tree$node.label)
  label_of <- function(v) {
    lab <- all_labels[node_index_of(x, v)]
    ifelse(is.na(lab) | !nzchar(lab), paste0("node ", v), lab)
  }
  m <- pie_match_nodes(tree, dat, key, node_ids_of(x))
  miss <- is.na(m$node)
  if (all(miss)) {
    stop("No row of `data` matched a node (", switch(key$mode,
      node = paste0("node ids in `", key$data_by, "`"),
      label = paste0("node labels in `", key$data_by, "`"),
      mrca = "MRCA of `tips`"), ").", call. = FALSE)
  }
  if (any(miss)) {
    bad <- m$keys[miss]
    bad[is.na(bad)] <- "NA"
    warning("`add_node_pie()`: ", sum(miss), " of ", nrow(dat), " rows of `data` did not ",
            "match a node and are not drawn: ", extra_examples(bad), ".", call. = FALSE)
  }
  dat <- dat[!miss, , drop = FALSE]
  node <- node_id(x, m$node[!miss])

  rec <- pie_records(dat, node, fmt, label_of)
  totals <- tapply(rec$value, rec$node, sum)
  zero <- as.integer(names(totals)[totals <= 0])
  if (length(zero) > 0) {
    stop("The values of node ", extra_examples(label_of(zero)), " sum to zero; a pie ",
         "needs a positive total.", call. = FALSE)
  }
  rec$fraction <- rec$value / as.numeric(totals[as.character(rec$node)])
  categories <- levels(rec$category)
  colors <- pie_colors(palette, categories)
  diameter <- pie_size_values(dat, node, size_by, size, size_range)
  slices <- pie_slices(x, rec, diameter, start_angle)

  x <- extra_add_scale(x, "fill", ggplot2::scale_fill_manual(
    name = rec$title, values = colors, breaks = categories, limits = categories,
    drop = FALSE, guide = if (legend) "legend" else "none"
  ))
  x$plot <- x$plot + ggplot2::layer(
    geom = GeomTaijitreePie, stat = "identity", position = "identity", data = slices,
    mapping = ggplot2::aes(x = .data$x, y = .data$y, start = .data$.start, end = .data$.end,
                           r = .data$.r, fill = .data$.category),
    inherit.aes = FALSE, show.legend = legend,
    params = list(colour = if (is.na(border_color)) NA else border_color,
                  linewidth = linewidth, alpha = alpha, unit = size_unit,
                  axis = pie_axis(x$layout), na.rm = FALSE)
  )
  register_layer(x, "node_pie", list(
    data = table, data_expr = data_expr,
    key = key$mode, data_by = key$data_by, tips = key$tips,
    format = fmt$format, columns = fmt$columns, category = fmt$category, value = fmt$value,
    size = size, size_unit = size_unit, size_by = size_by, size_range = size_range,
    palette = palette, colors = colors, start_angle = start_angle,
    border_color = border_color, linewidth = linewidth, alpha = alpha, legend = legend,
    title = rec$title, records = data.frame(node = rec$node, category = rec$category,
                                            value = rec$value, fraction = rec$fraction),
    diameter = diameter, layer_index = length(x$plot$layers)
  ))
}
