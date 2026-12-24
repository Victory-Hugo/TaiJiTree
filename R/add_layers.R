check_taijitree <- function(x) {
  if (!inherits(x, "taijitree")) {
    stop("`x` must be a `taijitree` object created by `taijitree()`.",
         call. = FALSE)
  }
  invisible(x)
}

# Ordered layer registry: `$layers` records the type and arguments of every add_*() layer in drawing order (bottom to top),
# matching the stacking order of `$plot$layers`; layers with `to_bottom = TRUE` are registered first.
register_layer <- function(x, type, params = list()) {
  x$layers <- c(x$layers, list(list(type = type, params = params)))
  x
}

# Move the last n registered layers to the bottom; `shift` is the number of ggplot layers moved to the front of `$plot$layers` at the same time,
# and the layer_index of the other records moves back accordingly.
move_registered_layers_to_bottom <- function(x, n, shift) {
  k <- length(x$layers)
  moved <- seq.int(k - n + 1L, k)
  rest <- lapply(x$layers[-moved], function(entry) {
    if (!is.null(entry$params$layer_index)) {
      entry$params$layer_index <- entry$params$layer_index + shift
      if (!is.null(entry$params$layer_span)) {
        entry$params$layer_span <- entry$params$layer_span + shift
      }
    }
    entry
  })
  total <- length(x$plot$layers)
  front <- lapply(x$layers[moved], function(entry) {
    if (!is.null(entry$params$layer_index)) {
      entry$params$layer_index <- entry$params$layer_index - total + shift
    }
    entry
  })
  x$layers <- c(front, rest)
  x
}

descendant_tip_counts <- function(tree) {
  taiji_descendant_tip_counts(tree)
}

# Descendants in breadth-first order; kids is tree_child_index() and should be precomputed for repeated calls.
descendant_nodes <- function(tree, node, self_include = TRUE,
                             kids = tree_child_index(tree)) {
  level <- as.integer(node)
  out <- list(if (self_include) level else integer(0))
  repeat {
    level <- unlist(kids[level], use.names = FALSE)
    if (length(level) == 0) break
    out[[length(out) + 1L]] <- level
  }
  unique(unlist(out, use.names = FALSE))
}

# An automatic collapse root is temporarily the anchor of a tip glyph and must not enter ordinary tip layers.
visible_tip_data <- function(nodes) {
  if (".original_isTip" %in% names(nodes)) {
    return(nodes[nodes$isTip & nodes$.original_isTip, , drop = FALSE])
  }
  nodes[nodes$isTip, , drop = FALSE]
}

# Outer first: choose non-nested clades by increasing root distance.
select_auto_collapse_nodes <- function(tree, collapse_min, collapse_max) {
  counts <- descendant_tip_counts(tree)
  n_tip <- length(tree$tip.label)
  n_total <- n_tip + tree$Nnode
  internal <- (n_tip + 1L):n_total
  candidates <- internal[counts[internal] >= collapse_min &
                           counts[internal] <= collapse_max]
  if (length(candidates) == 0) {
    return(integer(0))
  }

  unit_tree <- tree
  unit_tree$edge.length <- rep(1, nrow(tree$edge))
  depth <- taiji_depth_edgelength(unit_tree)

  kids <- tree_child_index(tree)
  candidates <- candidates[order(depth[candidates], decreasing = FALSE)]
  selected <- integer(0)
  covered <- logical(n_total)
  for (nd in candidates) {
    if (covered[nd]) next
    selected <- c(selected, nd)
    covered[descendant_nodes(tree, nd, self_include = FALSE, kids = kids)] <- TRUE
  }
  selected
}

validate_auto_collapse_args <- function(show_all_tip, auto_collapse_min_tips,
                                        collapse_min, collapse_max) {
  if (!is.logical(show_all_tip) || length(show_all_tip) != 1 ||
      is.na(show_all_tip)) {
    stop("`show_all_tip` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.numeric(auto_collapse_min_tips) ||
      length(auto_collapse_min_tips) != 1 ||
      is.na(auto_collapse_min_tips) || auto_collapse_min_tips < 1) {
    stop("`auto_collapse_min_tips` must be a single positive number.",
         call. = FALSE)
  }
  if (!is.numeric(collapse_min) || length(collapse_min) != 1 ||
      is.na(collapse_min) || collapse_min < 1) {
    stop("`collapse_min` must be a single positive number.", call. = FALSE)
  }
  if (!is.numeric(collapse_max) || length(collapse_max) != 1 ||
      is.na(collapse_max) || collapse_max < collapse_min) {
    stop("`collapse_max` must be a single number greater than or equal to ",
         "`collapse_min`.", call. = FALSE)
  }
  invisible(TRUE)
}

auto_collapse_state <- function(tree, show_all_tip, auto_collapse_min_tips,
                                collapse_min, collapse_max) {
  validate_auto_collapse_args(show_all_tip, auto_collapse_min_tips,
                              collapse_min, collapse_max)
  n_tip <- length(tree$tip.label)
  empty <- list(nodes = integer(0), hidden = integer(0),
                hidden_to_collapsed = integer(0),
                counts = descendant_tip_counts(tree))
  if (isTRUE(show_all_tip) || n_tip <= auto_collapse_min_tips) {
    return(empty)
  }

  nodes <- select_auto_collapse_nodes(tree, collapse_min, collapse_max)
  if (length(nodes) == 0) {
    return(empty)
  }
  collapse_state_from_nodes(tree, nodes)
}

collapse_state_from_nodes <- function(tree, nodes) {
  counts <- descendant_tip_counts(tree)
  kids <- tree_child_index(tree)
  desc <- lapply(nodes, descendant_nodes, tree = tree, self_include = FALSE,
                 kids = kids)
  ids <- unlist(desc, use.names = FALSE)
  hidden <- unique(ids)
  # Equivalent to assigning map[ids] <- nd node by node: duplicate keys keep the first position and the last value.
  hidden_to_collapsed <- integer(0)
  if (length(ids) > 0) {
    key <- as.character(ids)
    owner <- rep(nodes, lengths(desc))
    first <- !duplicated(key)
    last_owner <- owner[length(key) + 1L - match(key[first], rev(key))]
    hidden_to_collapsed <- stats::setNames(last_owner, key[first])
  }
  list(nodes = nodes, hidden = hidden,
       hidden_to_collapsed = hidden_to_collapsed, counts = counts)
}

explicit_collapse_state <- function(tree, collapse_nodes) {
  n_tip <- length(tree$tip.label)
  root <- setdiff(tree$edge[, 1], tree$edge[, 2])
  if (!is.numeric(collapse_nodes) || anyNA(collapse_nodes) ||
      any(collapse_nodes != round(collapse_nodes))) {
    stop("`collapse_nodes` must be a vector of node numbers.", call. = FALSE)
  }
  nodes <- unique(as.integer(collapse_nodes))
  if (any(nodes <= n_tip | nodes > n_tip + tree$Nnode | nodes == root)) {
    stop("`collapse_nodes` must be internal, non-root node numbers.",
         call. = FALSE)
  }
  kids <- tree_child_index(tree)
  nested <- vapply(nodes, function(nd) {
    any(setdiff(nodes, nd) %in%
          descendant_nodes(tree, nd, self_include = FALSE, kids = kids))
  }, logical(1))
  if (any(nested)) {
    stop("`collapse_nodes` must not contain nested clades.", call. = FALSE)
  }
  collapse_state_from_nodes(tree, nodes)
}

# Stable numbers in `collapse_nodes` -> ape numbers; malformed values are passed on for explicit_collapse_state() to report.
collapse_node_index <- function(x, collapse_nodes) {
  if (!is.numeric(collapse_nodes) || anyNA(collapse_nodes) ||
      any(collapse_nodes != round(collapse_nodes)) || length(collapse_nodes) == 0L) {
    return(collapse_nodes)
  }
  node_index(x, collapse_nodes, "collapse_nodes")
}

collapse_tip_theta_range <- function(values) {
  values <- values[!is.na(values)]
  if (length(values) == 0) {
    return(c(NA_real_, NA_real_))
  }
  c(min(values), max(values))
}

collapsed_polygon_linear <- function(clade, root, layout, shape = "max") {
  tips <- clade[clade$.original_isTip, ]
  if (nrow(tips) == 0) tips <- clade

  if (layout == "dendrogram") {
    y_tip <- min(tips$y, na.rm = TRUE)
    data.frame(
      x = c(root$x, min(tips$x, na.rm = TRUE), max(tips$x, na.rm = TRUE)),
      y = c(root$y, y_tip, y_tip),
      stringsAsFactors = FALSE
    )
  } else {
    far <- max(tips$x, na.rm = TRUE)
    near <- min(tips$x, na.rm = TRUE)
    y_lo <- min(tips$y, na.rm = TRUE)
    y_hi <- max(tips$y, na.rm = TRUE)
    switch(shape,
      min = data.frame(x = c(root$x, near, near), y = c(root$y, y_lo, y_hi)),
      mixed = data.frame(x = c(root$x, near, far), y = c(root$y, y_hi, y_lo)),
      data.frame(x = c(root$x, far, far), y = c(root$y, y_lo, y_hi))
    )
  }
}

# Angular range and radii of the ring sector of a collapsed clade in the polar layouts; NULL when the clade has no angle.
collapsed_sector_shape <- function(clade, root, layout, r_max_tree) {
  tips <- clade[clade$.original_isTip & !is.na(clade$theta), ]
  theta_range <- collapse_tip_theta_range(tips$theta)
  if (any(is.na(theta_range))) {
    theta_range <- collapse_tip_theta_range(clade$theta)
  }
  if (any(is.na(theta_range))) {
    return(NULL)
  }

  outer_r <- max(clade$r, na.rm = TRUE)
  inner_r <- root$r
  if (layout == "inward_circular") {
    outer <- r_max_tree * 1.25 - inner_r
    inner <- r_max_tree * 1.25 - outer_r
  } else {
    inner <- inner_r
    outer <- outer_r
  }
  inner <- max(0, inner)
  outer <- max(inner, outer)
  list(kind = "sector", theta = theta_range, inner = inner, outer = outer)
}

collapsed_polygon_sector <- function(shape) {
  if (is.null(shape)) {
    return(data.frame(x = numeric(0), y = numeric(0)))
  }
  theta_range <- shape$theta
  n_arc <- max(16, ceiling(abs(diff(theta_range)) / (2 * pi) * 160))
  theta <- seq(theta_range[1], theta_range[2], length.out = n_arc)
  data.frame(
    x = c(shape$outer * cos(theta), rev(shape$inner * cos(theta))),
    y = c(shape$outer * sin(theta), rev(shape$inner * sin(theta))),
    stringsAsFactors = FALSE
  )
}

collapsed_polygon_unrooted <- function(clade, root) {
  tips <- clade[clade$.original_isTip, ]
  if (nrow(tips) == 0) tips <- clade
  cx <- mean(tips$x, na.rm = TRUE)
  cy <- mean(tips$y, na.rm = TRUE)
  vx <- cx - root$x
  vy <- cy - root$y
  len <- sqrt(vx^2 + vy^2)
  if (!is.finite(len) || len == 0) {
    len <- 1
    vx <- 1
    vy <- 0
  }
  ux <- vx / len
  uy <- vy / len
  px <- -uy
  py <- ux
  dx <- tips$x - root$x
  dy <- tips$y - root$y
  forward <- max(dx * ux + dy * uy, na.rm = TRUE)
  half_width <- max(abs(dx * px + dy * py), na.rm = TRUE)
  if (!is.finite(forward) || forward <= 0) forward <- len
  if (!is.finite(half_width) || half_width <= 0) half_width <- forward * 0.08
  apex_x <- root$x + ux * forward
  apex_y <- root$y + uy * forward
  data.frame(
    x = c(root$x, apex_x - px * half_width, apex_x + px * half_width),
    y = c(root$y, apex_y - py * half_width, apex_y + py * half_width),
    stringsAsFactors = FALSE
  )
}

build_collapsed_polygons <- function(nodes, tree, collapse_nodes,
                                     collapse_counts, layout,
                                     shape = "max", ids = NULL) {
  if (length(collapse_nodes) == 0) {
    return(data.frame(x = numeric(0), y = numeric(0), group = integer(0),
                      node = integer(0), n_tips = integer(0)))
  }
  kids <- tree_child_index(tree)
  # Node number -> row number; clade rows keep the order of nodes and only the columns needed for wedges are taken.
  row_of <- integer(max(nodes$node))
  row_of[nodes$node] <- seq_len(nrow(nodes))
  slim <- nodes[intersect(c("node", "x", "y", "r", "theta", ".original_isTip"),
                          names(nodes))]
  r_max_tree <- max(nodes$r, na.rm = TRUE)
  shapes <- list()
  out <- lapply(collapse_nodes, function(nd) {
    members <- descendant_nodes(tree, if (is.null(ids)) nd else match(nd, ids),
                                self_include = TRUE, kids = kids)
    if (!is.null(ids)) members <- ids[members]
    clade <- slim[sort(row_of[members]), , drop = FALSE]
    root <- nodes[match(nd, nodes$node), ]
    sector <- NULL
    poly <- if (layout %in% c("circular", "fan", "radial",
                              "inward_circular")) {
      sector <- collapsed_sector_shape(clade, root, layout, r_max_tree)
      collapsed_polygon_sector(sector)
    } else if (layout %in% c("equal_angle", "ape", "daylight")) {
      collapsed_polygon_unrooted(clade, root)
    } else {
      collapsed_polygon_linear(clade, root, layout, shape)
    }
    if (nrow(poly) == 0) {
      return(NULL)
    }
    shapes[[as.character(nd)]] <<- sector %||% list(kind = "triangle",
                                                    v = cbind(poly$x, poly$y))
    poly$group <- nd
    poly$node <- nd
    poly$n_tips <- collapse_counts[nd]
    poly
  })
  out <- out[!vapply(out, is.null, logical(1))]
  if (length(out) == 0) {
    return(data.frame(x = numeric(0), y = numeric(0), group = integer(0),
                      node = integer(0), n_tips = integer(0)))
  }
  out <- do.call(rbind, out)
  attr(out, "shapes") <- shapes
  out
}

# `lay` and `collapse_state` hold stable node numbers; `ids` maps the ape numbers of `tree` to them.
apply_auto_collapse <- function(lay, tree, collapse_state, shape = "max", ids = NULL) {
  nodes <- lay$nodes
  nodes$.original_isTip <- nodes$isTip
  nodes$.is_collapsed <- nodes$node %in% collapse_state$nodes
  nodes$.collapsed_n_tips <- ifelse(
    nodes$.is_collapsed,
    collapse_state$counts[nodes$node],
    NA_integer_
  )
  if (length(collapse_state$nodes) > 0) {
    idx <- match(collapse_state$nodes, nodes$node)
    fallback <- paste0("node ", nodes$node[idx], " (",
                       collapse_state$counts[nodes$node[idx]], " tips)")
    existing <- nodes$label[idx]
    nodes$label[idx] <- ifelse(
      is.na(existing) | existing == "",
      fallback,
      paste0(existing, " (", collapse_state$counts[nodes$node[idx]], " tips)")
    )
    nodes$isTip[idx] <- TRUE
  }

  hidden <- collapse_state$hidden
  connector_nodes <- collapse_state$nodes
  visible_nodes <- nodes[!nodes$node %in% hidden, ]
  lay$collapse_polygons <- build_collapsed_polygons(
    nodes, tree, collapse_state$nodes, collapse_state$counts,
    attr(lay, "layout"), shape, ids
  )
  lay$nodes <- visible_nodes

  filter_branch_table <- function(dat, node_col = "node") {
    if (nrow(dat) == 0 || !node_col %in% names(dat)) return(dat)
    keep <- !dat[[node_col]] %in% hidden
    if (".segment_type" %in% names(dat)) {
      keep <- keep & !(dat[[node_col]] %in% connector_nodes &
                         dat$.segment_type == "connector")
    }
    dat[keep, , drop = FALSE]
  }

  lay$segments <- filter_branch_table(lay$segments, "node")
  lay$curves <- filter_branch_table(lay$curves, "node")
  lay$arcs <- filter_branch_table(lay$arcs, "group")
  lay
}

check_removed_collapse_color_args <- function(...) {
  dot_names <- names(list(...))
  if (is.null(dot_names)) {
    return(invisible(TRUE))
  }
  if ("fill_color" %in% dot_names) {
    stop("`fill_color` has been removed; use `collapse_fill_color`.",
         call. = FALSE)
  }
  if ("border_color" %in% dot_names) {
    stop("`border_color` has been removed; use `collapse_border_color`.",
         call. = FALSE)
  }
  if ("collapse_color" %in% dot_names || "collapse_colour" %in% dot_names) {
    stop("`collapse_color` has been removed; use `collapse_border_color`.",
         call. = FALSE)
  }
  invisible(TRUE)
}

validate_tree_ladderize <- function(ladderize, right) {
  if (!is.logical(ladderize) || length(ladderize) != 1 || is.na(ladderize)) {
    stop("`ladderize` must be a single TRUE or FALSE.", call. = FALSE)
  }
  if (!is.logical(right) || length(right) != 1 || is.na(right)) {
    stop("`right` must be a single TRUE or FALSE.", call. = FALSE)
  }
  invisible(TRUE)
}

# Colours of collapsed glyphs: one colour, or one per collapsed clade in the order of collapse_nodes.
validate_collapse_colors <- function(color, arg) {
  if (!is.character(color) || length(color) < 1 || anyNA(color)) {
    stop("`", arg, "` must be a static color name or hex color, or one per ",
         "collapsed clade.", call. = FALSE)
  }
  for (col in unique(color)) validate_static_color(col, arg = arg)
  color
}

validate_branch_continuous <- function(continuous) {
  if (!is.logical(continuous) || length(continuous) != 1 ||
      is.na(continuous)) {
    stop("`continuous` must be a single TRUE or FALSE.", call. = FALSE)
  }
  invisible(TRUE)
}

# Interpolation points per branch; geom_path takes the colour of each segment start, so the number of points sets the gradient resolution.
.branch_gradient_n <- 50L

# A gradient only makes sense when color is mapped to a numeric annotation column; fixed colours and discrete columns fall back to a solid colour silently.
use_branch_gradient <- function(continuous, color_spec) {
  isTRUE(continuous) &&
    identical(color_spec$type, "mapped") &&
    isTRUE(color_spec$continuous)
}

# Use the parent value of each branch. The node column of the primitive table is the child, so the parent is looked up twice through layout_data;
# a missing parent value falls back to the child value and the branch stays solid.
branch_gradient_ends <- function(dat, nodes, var, key = "node") {
  child <- dat[[key]]
  parent <- nodes$parent[match(child, nodes$node)]
  v_child <- nodes[[var]][match(child, nodes$node)]
  v_parent <- nodes[[var]][match(parent, nodes$node)]
  v_parent[is.na(v_parent)] <- v_child[is.na(v_parent)]
  list(parent = v_parent, child = v_child)
}

# Subdivide straight parent -> child branches into interpolated paths; the colour variable changes linearly from the parent to the child value.
gradient_segment_paths <- function(seg, nodes, var, n = .branch_gradient_n) {
  ends <- branch_gradient_ends(seg, nodes, var)
  idx <- rep(seq_len(nrow(seg)), each = n)
  s <- rep(seq(0, 1, length.out = n), nrow(seg))
  out <- data.frame(
    x = seg$x[idx] + (seg$xend[idx] - seg$x[idx]) * s,
    y = seg$y[idx] + (seg$yend[idx] - seg$y[idx]) * s,
    group = seg$node[idx],
    node = seg$node[idx],
    stringsAsFactors = FALSE
  )
  set_plot_color(out, var, ends$parent[idx] + (ends$child[idx] - ends$parent[idx]) * s)
}

# The ellipse gradient places points on a quarter-ellipse parametrisation: centre (xend, y), horizontal semi-axis
# x - xend, vertical semi-axis yend - y, theta = 0 at the parent and theta = pi/2 at the child.
gradient_curve_paths <- function(crv, nodes, var, n = .branch_gradient_n) {
  ends <- branch_gradient_ends(crv, nodes, var)
  idx <- rep(seq_len(nrow(crv)), each = n)
  s <- rep(seq(0, 1, length.out = n), nrow(crv))
  theta <- s * pi / 2
  out <- data.frame(
    x = crv$xend[idx] + (crv$x[idx] - crv$xend[idx]) * cos(theta),
    y = crv$y[idx] + (crv$yend[idx] - crv$y[idx]) * sin(theta),
    group = crv$node[idx],
    node = crv$node[idx],
    stringsAsFactors = FALSE
  )
  set_plot_color(out, var, ends$parent[idx] + (ends$child[idx] - ends$parent[idx]) * s)
}

# Resample a polyline to n points equally spaced by cumulative arc length; all points lie on the original polyline.
resample_polyline <- function(px, py, n) {
  d <- cumsum(c(0, sqrt(diff(px)^2 + diff(py)^2)))
  total <- d[length(d)]
  if (!is.finite(total) || total <= 0) {
    return(list(x = rep(px[1], n), y = rep(py[1], n),
                s = seq(0, 1, length.out = n)))
  }
  s <- seq(0, 1, length.out = n)
  at <- s * total
  i <- findInterval(at, d, rightmost.closed = TRUE)
  i[i < 1] <- 1L
  i[i >= length(d)] <- length(d) - 1L
  frac <- (at - d[i]) / (d[i + 1] - d[i])
  list(x = px[i] + (px[i + 1] - px[i]) * frac,
       y = py[i] + (py[i + 1] - py[i]) * frac,
       s = s)
}

# The arcs of roundrect are complete parent -> child polylines (group is the child), resampled and coloured;
# in the circular family arcs are sibling arcs (group is the internal node) and do not come here.
gradient_roundrect_arcs <- function(arcs, nodes, var, n = .branch_gradient_n) {
  ends <- branch_gradient_ends(arcs, nodes, var, key = "group")
  groups <- unique(arcs$group)
  rows_by_group <- split(seq_len(nrow(arcs)), factor(arcs$group, levels = groups))
  parts <- lapply(seq_along(groups), function(i) {
    g <- groups[i]
    rows <- rows_by_group[[i]]
    pts <- resample_polyline(arcs$x[rows], arcs$y[rows], n)
    v0 <- ends$parent[rows[1]]
    v1 <- ends$child[rows[1]]
    out <- data.frame(x = pts$x, y = pts$y, group = g, node = g,
                      stringsAsFactors = FALSE)
    set_plot_color(out, var, v0 + (v1 - v0) * pts$s)
  })
  do.call(rbind, parts)
}

# Shared implementation of all add_*_tree(): recompute the coordinate table for the layout, store it in $layout and draw the branches.
draw_tree_impl <- function(x, layout, color = "black", color_expr = "black",
                           linewidth = "auto",
                           lineend = "round", open_angle = 15,
                           daylight_max_iter = 5,
                           daylight_tolerance = 0.05,
                           ladderize = TRUE,
                           right = FALSE,
                           show_all_tip = FALSE,
                           auto_collapse_min_tips = 20000,
                           collapse_min = 200,
                           collapse_max = 500,
                           collapse_fill_color = NULL,
                           collapse_fill_by = NULL,
                           collapse_border_color = "grey50",
                           collapse_alpha = 0.8,
                           collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                           collapse_isosceles = FALSE,
                           continuous = TRUE, palette = NULL, na_color = NULL,
                           internal_dominant_color = FALSE, ...) {
  check_taijitree(x)
  check_removed_collapse_color_args(...)
  validate_branch_continuous(continuous)
  linewidth <- validate_auto_size(linewidth, "linewidth")
  if (isTRUE(x$has_tree)) {
    stop(
      "A tree skeleton has already been drawn. A `taijitree` object holds ",
      "exactly one layout; rebuild from `taijitree()` to switch layout.",
      call. = FALSE
    )
  }
  validate_tree_ladderize(ladderize, right)
  collapse_fill_color <- validate_collapse_fill_color(collapse_fill_color)
  collapse_border_color <- validate_collapse_colors(
    collapse_border_color,
    arg = "collapse_border_color"
  )
  if (!is.numeric(collapse_alpha) || length(collapse_alpha) != 1 ||
      is.na(collapse_alpha) || collapse_alpha < 0 || collapse_alpha > 1) {
    stop("`collapse_alpha` must be a single number between 0 and 1.",
         call. = FALSE)
  }

  layout_tree <- if (isTRUE(ladderize)) {
    taiji_ladderize(x$tree, right = right)
  } else {
    x$tree
  }
  layout_tree <- reorder_children(layout_tree, x$rotations)
  curvature <- x$branch_curvature %||% 0
  check_curvature_layout(curvature, layout)
  collapse_shape <- match.arg(collapse_shape)
  linear_layouts <- c("rectangular", "slanted", "ellipse",
                      "roundrect")
  if (collapse_shape != "max" && !layout %in% linear_layouts) {
    stop("`collapse_shape` other than \"max\" is only available for ",
         "rectangular-family layouts.", call. = FALSE)
  }
  if (!is.logical(collapse_isosceles) || length(collapse_isosceles) != 1 ||
      is.na(collapse_isosceles)) {
    stop("`collapse_isosceles` must be a single TRUE or FALSE.", call. = FALSE)
  }
  if (collapse_isosceles && layout %in% c("equal_angle", "ape", "daylight")) {
    stop("`collapse_isosceles` is not available for unrooted layouts.",
         call. = FALSE)
  }
  collapse_index <- if (is.null(collapse_nodes)) {
    clade_draw_nodes(x)
  } else {
    collapse_node_index(x, collapse_nodes)
  }
  if (is.null(collapse_nodes) && !is.null(collapse_index)) {
    collapse_nodes <- node_id(x, collapse_index)
  }
  collapsed <- if (is.null(collapse_index)) {
    auto_collapse_state(layout_tree, show_all_tip, auto_collapse_min_tips,
                        collapse_min, collapse_max)
  } else {
    explicit_collapse_state(layout_tree, collapse_index)
  }
  lay <- tree_to_layout(layout_tree, layout = layout, open_angle = open_angle,
                        daylight_max_iter = daylight_max_iter,
                        daylight_tolerance = daylight_tolerance,
                        curvature = curvature,
                        centered = if (collapse_isosceles) collapsed$nodes else integer(0))
  attr(lay, "layout") <- layout
  ids <- node_ids_of(x)
  lay <- relabel_layout(lay, ids)
  collapsed <- relabel_collapse_state(collapsed, ids)
  lay <- apply_auto_collapse(lay, layout_tree, collapsed, collapse_shape, ids)
  lay$nodes <- merge_node_data(lay$nodes, x$node_data)
  lay$segments <- merge_node_data(lay$segments, x$node_data)
  lay$arcs <- merge_node_data(lay$arcs, x$node_data, "group")
  lay$curves <- merge_node_data(lay$curves, x$node_data)
  x$layout_data <- lay$nodes
  x$segments <- lay$segments
  x$arcs <- lay$arcs
  x$curves <- lay$curves
  x$collapse_data <- lay$collapse_polygons
  x$layout <- layout
  x$layout_params <- list(open_angle = open_angle,
                          daylight_max_iter = daylight_max_iter,
                          daylight_tolerance = daylight_tolerance,
                          ladderize = ladderize,
                          right = right,
                          show_all_tip = show_all_tip,
                          auto_collapse_min_tips = auto_collapse_min_tips,
                          collapse_min = collapse_min,
                          collapse_max = collapse_max,
                          collapse_nodes = collapse_nodes,
                          collapse_shape = collapse_shape,
                          collapse_isosceles = collapse_isosceles,
                          collapse_fill_color = collapse_fill_color,
                          collapse_fill_by = collapse_fill_by,
                          collapse_border_color = collapse_border_color,
                          collapse_alpha = collapse_alpha,
                          linewidth = linewidth,
                          lineend = lineend)
  x$collapse_state <- collapsed
  x$has_tree <- TRUE
  # auto depends on the layout and layout_data already written.
  linewidth <- resolve_auto_size(linewidth, x, .auto_size_reference$linewidth)
  tips <- visible_tip_data(lay$nodes)
  x$tip_pos <- tips[, intersect(c("label", "y", "theta"), names(tips))]
  x$layout_tree <- layout_tree
  fill_sources <- collapse_fill_sources(collapse_fill_color, collapse_fill_by,
                                        collapsed$nodes, x)
  color_spec <- resolve_branch_color(color_expr, lay, palette, na_color)
  color_spec$extra <- collapse_scale_extra(x, color_spec, fill_sources,
                                           collapsed$nodes)
  color_spec$dominant <- validate_internal_dominant(internal_dominant_color,
                                                    color_spec)
  x$branch_color <- c(color_spec, list(gradient = continuous))
  x <- copy_branch_color_column(x, color_spec)
  x <- add_mapped_color_scale(x, color_spec)
  gradient <- use_branch_gradient(continuous, color_spec)

  if (nrow(x$collapse_data) > 0) {
    x <- draw_collapse_wedges(x, fill_sources, collapse_border_color,
                              collapse_alpha, linewidth, lineend,
                              attr(lay$collapse_polygons, "shapes"))
    if (is.null(collapse_nodes)) {
      message("nodes with ", collapse_min, "-", collapse_max,
              " leaves have been automatically collapsed; use ",
              "`show_all_tip = TRUE` to draw all tips.")
    }
  }

  branch_start <- length(x$plot$layers) + 1L
  x$layout_tree <- layout_tree
  x$branch_draw <- list(color_spec = color_spec, linewidth = linewidth,
                        lineend = lineend, continuous = continuous,
                        dots = list(...))
  x$plot <- x$plot + build_branch_layers(x)

  # x and y of equal-aspect layouts must have the same scale. With absolute panel width and height coord_fixed cannot adjust the aspect ratio,
  # so x/y are set to a square range of equal span centred on the data; clip = "off" keeps outward tip labels from being cut.
  if (layout %in% .isometric_layouts()) {
    range_x <- range(c(x$layout_data$x, x$collapse_data$x), na.rm = TRUE)
    range_y <- range(c(x$layout_data$y, x$collapse_data$y), na.rm = TRUE)
    cx <- mean(range_x)
    cy <- mean(range_y)
    half <- max(diff(range_x), diff(range_y)) / 2 * 1.05
    x$plot <- x$plot +
      ggplot2::coord_fixed(
        ratio = 1,
        xlim = c(cx - half, cx + half),
        ylim = c(cy - half, cy + half),
        clip = "off"
      )
  }
  x$branch_layers <- seq_len(length(x$plot$layers))[seq_len(length(x$plot$layers)) >= branch_start]
  x <- register_layer(x, "tree")
  reproject_pretree_layers(x)
}

# Layers added before the skeleton were placed on the provisional layout of taijitree(). Once the final layout and tip order exist,
# highlights are rebuilt from their records and node ranges are projected again from their stored depths by node ID.
reproject_pretree_layers <- function(x) {
  for (k in seq_along(x$layers)) {
    entry <- x$layers[[k]]
    if (entry$type %in% c("highlight", "balance_highlight") && isTRUE(entry$params$pretree)) {
      build <- if (entry$type == "highlight") highlight_node_layer else balance_highlight_layer
      x$plot$layers[[entry$params$layer_index]] <- build(x, entry$params)
      x$layers[[k]]$params$pretree <- FALSE
      next
    }
    if (!identical(entry$type, "node_range")) next
    if (!depth_layout_supported(x$layout)) {
      stop("`add_node_range()` is not available for the `", x$layout,
           "` layout: distance from the root is not a coordinate there.",
           call. = FALSE)
    }
    i <- entry$params$layer_index
    layer <- ggproto_child(x$plot$layers[[i]])
    dat <- layer$data
    rows <- x$layout_data[match(dat$node, x$layout_data$node), , drop = FALSE]
    from <- depth_to_xy(x, rows, dat$.range_from)
    to <- depth_to_xy(x, rows, dat$.range_to)
    dat$.range_x <- from$x
    dat$.range_y <- from$y
    dat$.range_xend <- to$x
    dat$.range_yend <- to$y
    layer$data <- dat
    x$plot$layers[[i]] <- layer
    x$layers[[k]]$params$layer <- layer
  }
  x
}

# Layouts that need equal-aspect coordinates: the polar family and unrooted layouts.
.isometric_layouts <- function() {
  c("circular", "fan", "radial", "inward_circular", "equal_angle", "ape",
    "daylight")
}

# Unrooted layouts need wider label spacing than fan/circular.
.tip_label_radial_gap <- function(tips, layout) {
  r_max <- max(tips$r)
  multiplier <- if (layout %in% c("equal_angle", "ape", "daylight")) 0.10 else 0.05
  if (r_max > 0) multiplier * r_max else multiplier
}

# Tip label anchor shared by add_tip_labels() and add_tip_point_lines().
tip_label_anchor_data <- function(x, align = FALSE, hjust = NULL,
                                  nudge_x = NULL, nudge_y = NULL) {
  tips <- visible_tip_data(x$layout_data)
  if (!is.logical(align) || length(align) != 1 || is.na(align)) {
    stop("`align` must be TRUE or FALSE.", call. = FALSE)
  }

  tips$.tip_x <- tips$x
  tips$.tip_y <- tips$y
  if (nrow(tips) == 0) {
    tips$.lab_x <- numeric(0)
    tips$.lab_y <- numeric(0)
    tips$.angle <- numeric(0)
    tips$.hjust <- numeric(0)
    tips$.flip <- logical(0)
    return(tips)
  }

  if (x$layout %in% c("equal_angle", "ape", "daylight")) {
    gap <- .tip_label_radial_gap(tips, x$layout)
    radius <- sqrt(tips$x^2 + tips$y^2)
    extension <- if (isTRUE(align)) {
      pmax(0, max(radius, na.rm = TRUE) - radius) + gap
    } else {
      gap
    }
    tips$.lab_x <- tips$x + extension * cos(tips$theta)
    tips$.lab_y <- tips$y + extension * sin(tips$theta)

    deg <- tips$theta * 180 / pi
    flip <- (deg %% 360) > 90 & (deg %% 360) < 270
    tips$.angle <- ifelse(flip, deg + 180, deg)
    tips$.hjust <- ifelse(flip, 1, 0)
    tips$.flip <- flip
    return(tips)
  }

  if (x$layout %in% c("circular", "fan", "radial", "inward_circular")) {
    gap <- .tip_label_radial_gap(tips, x$layout)
    radius <- sqrt(tips$x^2 + tips$y^2)
    if (x$layout == "inward_circular") {
      target_radius <- if (isTRUE(align)) {
        max(0, min(radius, na.rm = TRUE) - gap)
      } else {
        pmax(0, radius - gap)
      }
    } else {
      target_radius <- if (isTRUE(align)) {
        max(radius, na.rm = TRUE) + gap
      } else {
        radius + gap
      }
    }
    tips$.lab_x <- target_radius * cos(tips$theta)
    tips$.lab_y <- target_radius * sin(tips$theta)

    deg <- tips$theta * 180 / pi
    flip <- (deg %% 360) > 90 & (deg %% 360) < 270
    tips$.angle <- ifelse(flip, deg + 180, deg)
    hj <- ifelse(flip, 1, 0)
    if (x$layout == "inward_circular") hj <- 1 - hj
    tips$.hjust <- hj
    tips$.flip <- flip
    return(tips)
  }

  if (x$layout == "dendrogram") {
    if (is.null(nudge_y)) {
      y_span <- diff(range(x$layout_data$y))
      nudge_y <- if (y_span > 0) 0.10 * y_span else 0.10
    }
    tips$.lab_x <- tips$x
    tips$.lab_y <- if (isTRUE(align)) {
      min(tips$y, na.rm = TRUE) - nudge_y
    } else {
      tips$y - nudge_y
    }
    tips$.angle <- -90
    tips$.hjust <- if (is.null(hjust)) 1 else hjust
    return(tips)
  }

  if (is.null(nudge_x)) {
    x_span <- diff(range(x$layout_data$x))
    nudge_x <- if (x_span > 0) 0.05 * x_span else 0.05
  }
  tips$.lab_x <- if (isTRUE(align)) {
    max(tips$x, na.rm = TRUE) + nudge_x
  } else {
    tips$x + nudge_x
  }
  tips$.lab_y <- tips$y
  tips$.angle <- 0
  tips$.hjust <- if (is.null(hjust)) 0 else hjust
  tips
}

# In polar layouts vjust is interpreted along the local angular direction (counter-clockwise positive): labels rotated with the radius are
# flipped by 180 degrees in the left half, so "up" in their text frame becomes clockwise and vjust is mirrored to 1 - vjust.
# The same vjust then shifts toward the same angular side around the whole circle. Cartesian layouts and custom angles keep the original behaviour.
polar_vjust <- function(vjust, flip, auto_angle) {
  if (is.null(flip) || !auto_angle || !any(flip, na.rm = TRUE)) return(vjust)
  ifelse(flip, 1 - vjust, vjust)
}

extract_tip_position_dots <- function(dots, names, caller) {
  values <- stats::setNames(vector("list", length(names)), names)
  used <- intersect(names(dots), names)
  if (length(used) > 0) {
    for (name in used) {
      values[[name]] <- dots[[name]]
      dots[[name]] <- NULL
    }
    warning(
      "Position arguments `", paste(used, collapse = "`, `"),
      "` are deprecated in `", caller,
      "()` and are no longer documented. ",
      "Use the automatic label spacing with `hjust`/`vjust` for text alignment.",
      call. = FALSE
    )
  }
  list(dots = dots, values = values)
}

# Text layers use `fontsize` (points). Passing `size` would collide with the internal size and trigger a
# "Duplicated aesthetics" warning, so it is rejected up front.
reject_size_dot <- function(dots, caller) {
  if ("size" %in% names(dots)) {
    stop(
      "`", caller, "()` sizes text with `fontsize` (in points), not `size`. ",
      "Use `fontsize = ", dots[["size"]], "` instead of `size = ",
      dots[["size"]], "`.",
      call. = FALSE
    )
  }
  invisible(NULL)
}

validate_label_margin <- function(label_margin) {
  if (is.character(label_margin) && length(label_margin) == 1 &&
      !is.na(label_margin) && label_margin == "auto") {
    return(label_margin)
  }
  if (!is.numeric(label_margin) || length(label_margin) != 1 ||
      is.na(label_margin) || label_margin < 0) {
    stop("`label_margin` must be \"auto\" or a single non-negative number in mm.",
         call. = FALSE)
  }
  label_margin
}

apply_tip_label_margin <- function(x, margin_mm) {
  margin <- ggplot2::margin(
    t = margin_mm,
    r = margin_mm,
    b = margin_mm,
    l = margin_mm,
    unit = "mm"
  )
  x$plot <- x$plot + ggplot2::theme(
    plot.margin = margin,
    # Labels overflow the panel; the legend gap is at least the reserved label width.
    legend.box.spacing = ggplot2::unit(margin_mm, "mm")
  )
  if (!(x$layout %in% .isometric_layouts())) {
    x$plot <- x$plot + ggplot2::coord_cartesian(clip = "off")
  }
  x
}

validate_tip_linewidth <- function(linewidth) {
  if (is.character(linewidth) && length(linewidth) == 1 &&
      !is.na(linewidth) && linewidth %in% c("none", "auto")) {
    return(linewidth)
  }
  if (!is.numeric(linewidth) || length(linewidth) != 1 ||
      is.na(linewidth) || linewidth < 0) {
    stop("`linewidth` must be \"auto\", \"none\", or a single non-negative ",
         "number.", call. = FALSE)
  }
  linewidth
}

validate_root_edge_length <- function(rootedge) {
  if (is.null(rootedge)) {
    return(NULL)
  }
  if (length(rootedge) == 1 && is.na(rootedge)) {
    return(NA_real_)
  }
  if (!is.numeric(rootedge) || length(rootedge) != 1 ||
      !is.finite(rootedge) || rootedge < 0) {
    stop("`rootedge` must be NULL, NA, or a single non-negative number.",
         call. = FALSE)
  }
  rootedge
}

validate_root_edge_alpha <- function(alpha) {
  if (!is.numeric(alpha) || length(alpha) != 1 ||
      is.na(alpha) || alpha < 0 || alpha > 1) {
    stop("`alpha` must be a single number between 0 and 1.",
         call. = FALSE)
  }
  alpha
}

resolve_root_edge_aliases <- function(dots, color, linewidth, type,
                                      color_missing, linewidth_missing,
                                      type_missing) {
  if ("colour" %in% names(dots)) {
    if (!color_missing) {
      stop("Use only one of `color` or `colour`.", call. = FALSE)
    }
    color <- dots$colour
    dots$colour <- NULL
  }
  if ("size" %in% names(dots)) {
    if (!linewidth_missing) {
      stop("Use only one of `linewidth` or `size`.", call. = FALSE)
    }
    linewidth <- dots$size
    dots$size <- NULL
  }
  if ("linetype" %in% names(dots)) {
    if (!type_missing) {
      stop("Use only one of `type` or `linetype`.", call. = FALSE)
    }
    type <- dots$linetype
    dots$linetype <- NULL
  }
  list(dots = dots, color = color, linewidth = linewidth, type = type)
}

validate_static_color <- function(color, arg = "color") {
  if (!is.character(color) || length(color) != 1 || is.na(color)) {
    stop("`", arg, "` must be a single static color name or hex color.",
         call. = FALSE)
  }
  tryCatch(
    grDevices::col2rgb(color),
    error = function(e) {
      stop("`", arg, "` must be a valid static color name or hex color.",
           call. = FALSE)
    }
  )
  color
}

color_expr_label <- function(color_expr) {
  paste(deparse(color_expr, width.cutoff = 60), collapse = "")
}

is_static_color <- function(color) {
  if (!is.character(color) || length(color) != 1 || is.na(color)) {
    return(FALSE)
  }
  tryCatch(
    {
      grDevices::col2rgb(color)
      TRUE
    },
    error = function(e) FALSE
  )
}

# Palettes and uniform sampling are taken from tidyplots (jbengler/tidyplots, MIT License).
tidyplots_discrete_friendly <- function() {
  c("#0072B2", "#56B4E9", "#009E73", "#F5C710", "#E69F00", "#D55E00")
}

# Default palette for continuous variables, low values first (blue -> red).
taijitree_continuous_palette <- function() {
  c("#2464ab", "#4792c4", "#91c5da", "#fddbc4",
    "#f2a584", "#d46153", "#b1182d", "#660020")
}

#' List color palettes
#'
#' Find available color palette names by category.
#'
#' @param type Color palette category.
#'
#' @return A character vector of color palette names.
#'
#' @examples
#' taijitree_palettes("discrete")
#'
#' @export
taijitree_palettes <- function(type = c("all", "discrete", "continuous",
                                        "diverging", "metbrewer", "lisa")) {
  type <- match.arg(type)
  tab <- taijitree_palette_table()
  if (identical(type, "all")) {
    return(unique(unlist(lapply(tab, names), use.names = FALSE)))
  }
  names(tab[[type]])
}

# Look up a built-in palette by name; "set::name" is supported, and a bare name present in several sets is an error rather than a silent choice.
lookup_palette <- function(name) {
  tab <- taijitree_palette_table()
  parts <- strsplit(name, "::", fixed = TRUE)[[1]]
  if (length(parts) == 2 && parts[1] %in% names(tab)) {
    if (parts[2] %in% names(tab[[parts[1]]])) {
      return(tab[[parts[1]]][[parts[2]]])
    }
    stop("`palette` \"", name, "\" is not a known palette.", call. = FALSE)
  }
  hits <- Filter(function(set) name %in% names(tab[[set]]), names(tab))
  if (length(hits) > 1) {
    stop("`palette` \"", name, "\" exists in several palette sets; use ",
         paste0("\"", hits, "::", name, "\"", collapse = " or "), ".",
         call. = FALSE)
  }
  if (length(hits) == 1) {
    return(tab[[hits]][[name]])
  }
  NULL
}

# A named colour vector fixes the colours of the levels it names; the other levels keep the default colour of their position among all levels.
is_level_palette <- function(palette) {
  !is.null(names(palette)) && length(palette) > 0L && all(nzchar(names(palette)))
}

level_colors <- function(palette, levels) {
  base <- extra_discrete_palette(tidyplots_discrete_friendly())(length(levels))
  hit <- match(levels, names(palette))
  stats::setNames(ifelse(is.na(hit), base, unname(palette)[hit]), levels)
}

# Discrete colour scale built by `fn` (scale_color_discrete or scale_fill_discrete); with a named palette colours are looked up by level.
discrete_color_scale <- function(fn, colors, ...) {
  if (!is_level_palette(colors)) {
    return(fn(palette = extra_discrete_palette(colors), ...))
  }
  scale <- fn(palette = extra_discrete_palette(tidyplots_discrete_friendly()), ...)
  ggproto_child(scale, map = function(self, x, limits = self$get_limits()) {
    limits <- limits[!is.na(limits)]
    out <- unname(level_colors(colors, limits)[match(as.character(x), limits)])
    out[is.na(out)] <- self$na.value
    out
  })
}

# palette: palette name, colour vector or named colour vector; returns the colour vector, NULL means the default palette.
validate_palette <- function(palette) {
  if (is.null(palette)) {
    return(NULL)
  }
  if (!is.character(palette) || length(palette) < 1 || anyNA(palette)) {
    stop("`palette` must be a palette name or a character vector of colors.",
         call. = FALSE)
  }
  if (!is.null(names(palette))) {
    if (!all(nzchar(names(palette))) || anyDuplicated(names(palette))) {
      stop("A named `palette` needs a unique, non-empty name for every color.",
           call. = FALSE)
    }
    ok <- vapply(palette, is_static_color, logical(1))
    if (!all(ok)) {
      stop("`palette` contains invalid colors: ",
           paste(palette[!ok], collapse = ", "), ".", call. = FALSE)
    }
    return(palette)
  }
  if (length(palette) == 1) {
    colors <- lookup_palette(palette)
    if (!is.null(colors)) {
      return(colors)
    }
    stop("`palette` \"", palette, "\" is not a known palette. ",
         "See taijitree_palettes() for the available names, ",
         "or supply a vector of at least two colors.", call. = FALSE)
  }
  ok <- vapply(palette, is_static_color, logical(1))
  if (!all(ok)) {
    stop("`palette` contains invalid colors: ",
         paste(palette[!ok], collapse = ", "), ".", call. = FALSE)
  }
  palette
}

validate_na_color <- function(na_color) {
  if (is.null(na_color)) {
    return(NULL)
  }
  validate_static_color(na_color, arg = "na_color")
}

tidyplots_downsample_evenly <- function(x, n) {
  if (length(x) <= n) {
    return(x)
  }
  if (n <= 1) {
    return(x[1])
  }
  by <- (length(x) / (n - 1)) - (1 / (n - 1))
  x[floor(cumsum(c(1, rep(by, n - 1))))]
}

resolve_color_spec <- function(color_expr, data_tables, arg = "color",
                               palette = NULL, na_color = NULL) {
  palette_spec <- palette
  palette <- validate_palette(palette)
  na_color <- validate_na_color(na_color)
  available <- unique(unlist(lapply(data_tables, names), use.names = FALSE))
  cols <- paste(sort(available), collapse = ", ")
  if (is.character(color_expr) && length(color_expr) == 1 &&
      !is.na(color_expr)) {
    if (is_static_color(color_expr)) {
      return(list(type = "static", value = color_expr))
    }
    if (color_expr %in% available) {
      values <- unlist(lapply(data_tables, function(dat) {
        if (color_expr %in% names(dat)) dat[[color_expr]] else NULL
      }), use.names = FALSE)
      return(list(type = "mapped", value = color_expr,
                  continuous = is.numeric(values),
                  palette = palette, palette_spec = palette_spec,
                  na_color = na_color))
    }
    stop("`", arg, "` must be a valid static color, such as \"red\" ",
         "or \"#30b47b\", or one of the available annotation columns: ",
         cols, ".", call. = FALSE)
  }

  if (is.symbol(color_expr)) {
    var <- as.character(color_expr)
    if (var %in% available) {
      values <- unlist(lapply(data_tables, function(dat) {
        if (var %in% names(dat)) dat[[var]] else NULL
      }), use.names = FALSE)
      return(list(type = "mapped", value = var,
                  continuous = is.numeric(values),
                  palette = palette, palette_spec = palette_spec,
                  na_color = na_color))
    }
    stop("`", arg, " = ", var, "` was interpreted as an annotation ",
         "column, but `", var, "` is not available. Use quoted strings for ",
         "static colors, e.g. `", arg, " = \"red\"`, or choose one of: ",
         cols, ".", call. = FALSE)
  }

  stop("`", arg, "` must be a quoted static color or an unquoted ",
       "annotation column. Got: ", color_expr_label(color_expr), ".",
       call. = FALSE)
}

resolve_branch_color <- function(color_expr, lay, palette = NULL,
                                 na_color = NULL) {
  # Only annotations determine the scale type. A partial layout may carry
  # annotations on segments alone.
  tables <- list(lay$nodes)
  if (!is.null(color_expr) && (is.symbol(color_expr) || is.character(color_expr)) &&
      length(color_expr) == 1L && !as.character(color_expr) %in% names(lay$nodes)) {
    cols <- setdiff(names(lay$segments), c("x", "y", "xend", "yend", "node", ".segment_type"))
    if (length(cols)) tables[[2L]] <- lay$segments[cols]
  }
  resolve_color_spec(color_expr, tables, arg = "color", palette = palette, na_color = na_color)
}

# Keep the public field name on the scale. Only a layer with a name
# collision needs a separate value column.
set_plot_color <- function(data, var, values) {
  column <- unused_plot_column(data, var)
  if (column != var) attr(data, "taiji_color_column") <- column
  data[[column]] <- values
  data
}

plot_color_column <- function(data, var) {
  attr(data, "taiji_color_column", exact = TRUE) %||% var
}

copy_color_column_from_nodes <- function(data, nodes, var, key, geometry) {
  if (!nrow(data) || !var %in% names(nodes)) return(data)
  if (var %in% names(data) && !var %in% geometry) return(data)
  set_plot_color(data, var, nodes[[var]][match(data[[key]], nodes$node)])
}

copy_branch_color_column <- function(x, color_spec) {
  if (!identical(color_spec$type, "mapped")) return(x)
  var <- color_spec$value
  ends <- c("x", "y", "xend", "yend")
  edges <- c(ends, "node", ".segment_type")
  x$segments <- copy_color_column_from_nodes(x$segments, x$layout_data, var, "node", edges)
  # Two-point arcs acquire endpoint columns when converted to segments.
  x$arcs <- copy_color_column_from_nodes(x$arcs, x$layout_data, var, "group", c(ends, "group"))
  x$curves <- copy_color_column_from_nodes(x$curves, x$layout_data, var, "node",
                                           c(edges, "curvature", "angle"))
  if (isTRUE(color_spec$dominant)) x <- apply_dominant_branch_color(x, var)
  x
}

# Coordinates and displayed text are computed on a layer-local copy.
# Recover a mapped annotation only if that layer writes the same field.
protect_layer_color <- function(data, source, spec, written) {
  if (!identical(spec$type, "mapped") || !spec$value %in% written) return(data)
  set_plot_color(data, spec$value, source[[spec$value]][match(data$node, source$node)])
}

add_color_mapping <- function(mapping, color_spec, data = NULL) {
  if (identical(color_spec$type, "mapped")) {
    column <- plot_color_column(data, color_spec$value)
    mapping$colour <- substitute(.data[[var]], list(var = column))
  }
  mapping
}

static_color_arg <- function(color_spec) {
  if (identical(color_spec$type, "static")) {
    list(color = color_spec$value)
  } else {
    list()
  }
}

static_branch_color_arg <- static_color_arg

# Legend appearance; position defaults to the right, in a separate column outside the panel.
.taijitree_legend_theme <- function(position = "right") {
  ggplot2::theme(
    legend.position = position,
    legend.key.size = ggplot2::unit(4, "mm"),
    legend.key = ggplot2::element_blank(),
    legend.background = ggplot2::element_blank(),
    legend.title = ggplot2::element_text(size = 8, face = "bold"),
    legend.text = ggplot2::element_text(size = 7),
    legend.ticks = ggplot2::element_blank()
  )
}

# Identity of a mapped colour scale: mappings of one column that draw the same colours share it (and its
# legend); an unset palette or missing-value colour stands for its default.
color_scale_key <- function(spec) {
  default <- if (isTRUE(spec$continuous)) {
    taijitree_continuous_palette()
  } else {
    tidyplots_discrete_friendly()
  }
  colors <- function(pal) {
    if (is.null(names(pal))) return(paste(collapse_hex(pal), collapse = ","))
    ord <- order(names(pal))
    paste(names(pal)[ord], collapse_hex(pal[ord]), sep = "=", collapse = ",")
  }
  pal <- colors(spec$palette %||% default)
  na <- collapse_hex(spec$na_color %||% "grey50")
  if (identical(pal, colors(default)) && identical(na, collapse_hex("grey50"))) {
    return(spec$value)
  }
  paste(spec$value, pal, na, sep = "|")
}

add_mapped_color_scale <- function(x, color_spec) {
  if (!identical(color_spec$type, "mapped")) {
    return(x)
  }
  if (is.null(x$color_scale_count)) {
    x$color_scale_count <- 0L
  }
  scale_key <- color_scale_key(color_spec)
  if (identical(x$current_color_scale, scale_key)) {
    if (is.null(x$legend_position)) {
      x$plot <- x$plot + .taijitree_legend_theme()
    }
    return(x)
  }
  if (x$color_scale_count > 0L) {
    x$plot <- x$plot + ggnewscale::new_scale_color()
  }
  na_value <- if (is.null(color_spec$na_color)) "grey50" else color_spec$na_color
  limits <- mapped_scale_limits(x, color_spec)
  if (isTRUE(color_spec$continuous)) {
    colors <- if (is.null(color_spec$palette)) {
      taijitree_continuous_palette()
    } else {
      color_spec$palette
    }
    x$plot <- x$plot + ggplot2::scale_color_gradientn(
      name = color_spec$value,
      colours = grDevices::colorRampPalette(colors)(256),
      limits = limits,
      na.value = na_value
    )
  } else {
    colors <- if (is.null(color_spec$palette)) {
      tidyplots_discrete_friendly()
    } else {
      color_spec$palette
    }
    x$plot <- x$plot + discrete_color_scale(
      ggplot2::scale_color_discrete, colors,
      name = color_spec$value,
      limits = limits,
      na.value = na_value
    )
  }
  # Position defaults to the right unless set with adjust_legend_position() (x$legend_position).
  pos <- if (is.null(x$legend_position)) "right" else x$legend_position
  x$plot <- x$plot + .taijitree_legend_theme(pos)
  x$color_scale_count <- x$color_scale_count + 1L
  x$current_color_scale <- scale_key
  x
}

# Limits of the branch colour scale when tips under collapsed clades take part in it (see scale_levels_with()); NULL lets the data decide.
mapped_scale_limits <- function(x, color_spec) {
  visible <- x$layout_data[[color_spec$value]]
  if (length(color_spec$extra) == 0L || is.null(visible)) return(NULL)
  if (isTRUE(color_spec$continuous)) {
    values <- c(visible, color_spec$extra)
    return(range(values[is.finite(values)]))
  }
  as.character(scale_levels_with(visible, color_spec$extra))
}

add_branch_color_scale <- function(plot, color_spec) {
  tmp <- list(plot = plot, color_scale_count = 0L,
              current_color_scale = NULL)
  tmp <- add_mapped_color_scale(tmp, color_spec)
  tmp$plot
}

standardize_point_shape <- function(shape) {
  if (is.numeric(shape)) {
    if (length(shape) != 1 || is.na(shape)) {
      stop("`shape` must be a single ggplot2 shape number or supported name.",
           call. = FALSE)
    }
    return(shape)
  }

  if (!is.character(shape)) {
    stop("`shape` must be a single ggplot2 shape number or supported name.",
         call. = FALSE)
  }
  choices <- c("dot", "circle", "open_circle", "triangle", "open_triangle",
               "square", "open_square", "plus", "cross")
  if (length(shape) != 1 || is.na(shape) || !shape %in% choices) {
    stop("`shape` must be a single ggplot2 shape number or supported name.",
         call. = FALSE)
  }
  switch(shape,
    dot = 16,
    circle = 16,
    open_circle = 1,
    triangle = 17,
    open_triangle = 2,
    square = 15,
    open_square = 0,
    plus = 3,
    cross = 4
  )
}

#' Draw a phylogenetic tree
#'
#' Draw branches in a rectangular tree layout.
#'
#' @param x A `taijitree` object without a tree layer.
#' @param color Branch color or an annotation column.
#' @param linewidth Branch line width or `"auto"` to scale by tip count.
#' @param lineend Line cap style, such as `"round"`, `"butt"`, or `"square"`.
#' @param ladderize Whether to order branches by descendant tip count.
#' @param right Whether to ladderize to the right when `ladderize = TRUE`.
#' @param show_all_tip Whether to disable automatic clade collapse.
#' @param auto_collapse_min_tips Tree tip count above which automatic collapse
#'   applies.
#' @param collapse_min Minimum descendant tip count for automatic collapse.
#' @param collapse_max Maximum descendant tip count for automatic collapse.
#' @param collapse_fill_color Fixed fill colors in node order, or `NULL` for
#'   mapped or inherited colors.
#' @param collapse_fill_by Annotation column or mapping list for collapsed
#'   clade fills.
#' @param collapse_border_color Border color shared by collapsed clades or
#'   supplied in node order.
#' @param collapse_alpha Collapsed clade fill opacity between 0 and 1.
#' @param collapse_nodes Nonoverlapping internal node numbers to collapse,
#'   excluding the root, overriding automatic selection.
#' @param collapse_shape Clade shape, with `"min"` and `"mixed"` restricted to
#'   rectangular layouts and `"max"` available throughout.
#' @param collapse_isosceles Whether to center collapsed clades between their
#'   outermost tips in rooted layouts.
#' @param continuous Whether to interpolate numeric colors along each branch.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param internal_dominant_color Whether to color internal branches by the
#'   most frequent descendant tip category.
#' @param ... Additional branch styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree()
#'
#' @export
add_tree <- function(x, color = "black", linewidth = "auto",
                     lineend = "round", ladderize = TRUE, right = FALSE,
                     show_all_tip = FALSE,
                     auto_collapse_min_tips = 20000,
                     collapse_min = 200, collapse_max = 500,
                     collapse_fill_color = NULL,
                     collapse_fill_by = NULL,
                     collapse_border_color = "grey50",
                     collapse_alpha = 0.8,
                     collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                     collapse_isosceles = FALSE,
                     continuous = TRUE, palette = NULL, na_color = NULL,
                     internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "rectangular", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a rectangular tree
#'
#' Connect nodes with right-angled branches.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_rectangular_tree()
#'
#' @export
add_rectangular_tree <- function(x, color = "black", linewidth = "auto",
                                 lineend = "round", ladderize = TRUE,
                                 right = FALSE, show_all_tip = FALSE,
                                 auto_collapse_min_tips = 20000,
                                 collapse_min = 200, collapse_max = 500,
                                 collapse_fill_color = NULL,
                                 collapse_fill_by = NULL,
                                 collapse_border_color = "grey50",
                                 collapse_alpha = 0.8,
                                 collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                                 collapse_isosceles = FALSE,
                                 continuous = TRUE, palette = NULL, na_color = NULL,
                                 internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "rectangular", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a slanted tree
#'
#' Connect each parent to its children with straight diagonal branches.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_slanted_tree()
#'
#' @export
add_slanted_tree <- function(x, color = "black", linewidth = "auto",
                             lineend = "round", ladderize = TRUE,
                             right = FALSE, show_all_tip = FALSE,
                             auto_collapse_min_tips = 20000,
                             collapse_min = 200, collapse_max = 500,
                             collapse_fill_color = NULL,
                             collapse_fill_by = NULL,
                             collapse_border_color = "grey50",
                             collapse_alpha = 0.8,
                             collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                             collapse_isosceles = FALSE,
                             continuous = TRUE, palette = NULL, na_color = NULL,
                             internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "slanted", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a circular tree
#'
#' Arrange tips around a full circle with the root at the center.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_circular_tree()
#'
#' @export
add_circular_tree <- function(x, color = "black", linewidth = "auto",
                              lineend = "round", ladderize = TRUE,
                              right = FALSE, show_all_tip = FALSE,
                              auto_collapse_min_tips = 20000,
                              collapse_min = 200, collapse_max = 500,
                              collapse_fill_color = NULL,
                              collapse_fill_by = NULL,
                              collapse_border_color = "grey50",
                              collapse_alpha = 0.8,
                              collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                              collapse_isosceles = FALSE,
                              continuous = TRUE, palette = NULL, na_color = NULL,
                              internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "circular", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a fan tree
#'
#' Arrange branches around a circle with an angular gap.
#'
#' @inheritParams add_tree
#' @param open_angle Angular gap in degrees.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_fan_tree()
#'
#' @export
add_fan_tree <- function(x, open_angle = 15, color = "black", linewidth = "auto",
                         lineend = "round", ladderize = TRUE,
                         right = FALSE, show_all_tip = FALSE,
                         auto_collapse_min_tips = 20000,
                         collapse_min = 200, collapse_max = 500,
                         collapse_fill_color = NULL,
                         collapse_fill_by = NULL,
                         collapse_border_color = "grey50",
                         collapse_alpha = 0.8,
                         collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                         collapse_isosceles = FALSE,
                         continuous = TRUE, palette = NULL, na_color = NULL,
                         internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "fan", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, open_angle = open_angle,
                 ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min,
                 collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a dendrogram
#'
#' Draw branches downward from the root.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_dendrogram_tree()
#'
#' @export
add_dendrogram_tree <- function(x, color = "black", linewidth = "auto",
                                lineend = "round", ladderize = TRUE,
                                right = FALSE, show_all_tip = FALSE,
                                auto_collapse_min_tips = 20000,
                                collapse_min = 200, collapse_max = 500,
                                collapse_fill_color = NULL,
                                collapse_fill_by = NULL,
                                collapse_border_color = "grey50",
                                collapse_alpha = 0.8,
                                collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                                collapse_isosceles = FALSE,
                                continuous = TRUE, palette = NULL, na_color = NULL,
                                internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "dendrogram", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a tree with elliptical branches
#'
#' Connect nodes with elliptical arcs.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_ellipse_tree()
#'
#' @export
add_ellipse_tree <- function(x, color = "black", linewidth = "auto",
                             lineend = "round", ladderize = TRUE,
                             right = FALSE, show_all_tip = FALSE,
                             auto_collapse_min_tips = 20000,
                             collapse_min = 200, collapse_max = 500,
                             collapse_fill_color = NULL,
                             collapse_fill_by = NULL,
                             collapse_border_color = "grey50",
                             collapse_alpha = 0.8,
                             collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                             collapse_isosceles = FALSE,
                             continuous = TRUE, palette = NULL, na_color = NULL,
                             internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "ellipse", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a tree with rounded corners
#'
#' Round the branch corners in a rectangular tree layout.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_roundrect_tree()
#'
#' @export
add_roundrect_tree <- function(x, color = "black", linewidth = "auto",
                               lineend = "round", ladderize = TRUE,
                               right = FALSE, show_all_tip = FALSE,
                               auto_collapse_min_tips = 20000,
                               collapse_min = 200, collapse_max = 500,
                               collapse_fill_color = NULL,
                               collapse_fill_by = NULL,
                               collapse_border_color = "grey50",
                               collapse_alpha = 0.8,
                               collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                               collapse_isosceles = FALSE,
                               continuous = TRUE, palette = NULL, na_color = NULL,
                               internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "roundrect", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw an inward circular tree
#'
#' Place the root on the outer ring with tips facing inward.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_inward_circular_tree()
#'
#' @export
add_inward_circular_tree <- function(x, color = "black", linewidth = "auto",
                                     lineend = "round", ladderize = TRUE,
                                     right = FALSE, show_all_tip = FALSE,
                                     auto_collapse_min_tips = 20000,
                                     collapse_min = 200, collapse_max = 500,
                                     collapse_fill_color = NULL,
                                     collapse_fill_by = NULL,
                                     collapse_border_color = "grey50",
                                     collapse_alpha = 0.8,
                                     collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                                     collapse_isosceles = FALSE,
                                     continuous = TRUE, palette = NULL, na_color = NULL,
                                     internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "inward_circular", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw a radial tree
#'
#' Connect nodes with straight branches in a circular tree layout.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_radial_tree()
#'
#' @export
add_radial_tree <- function(x, color = "black", linewidth = "auto",
                            lineend = "round", ladderize = TRUE,
                            right = FALSE, show_all_tip = FALSE,
                            auto_collapse_min_tips = 20000,
                            collapse_min = 200, collapse_max = 500,
                            collapse_fill_color = NULL,
                            collapse_fill_by = NULL,
                            collapse_border_color = "grey50",
                            collapse_alpha = 0.8,
                            collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                            collapse_isosceles = FALSE,
                            continuous = TRUE, palette = NULL, na_color = NULL,
                            internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "radial", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw an equal-angle tree
#'
#' Arrange unrooted branches with equal angular spacing between tips.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_equal_angle_tree()
#'
#' @export
add_equal_angle_tree <- function(x, color = "black", linewidth = "auto",
                                 lineend = "round", ladderize = TRUE,
                                 right = FALSE, show_all_tip = FALSE,
                                 auto_collapse_min_tips = 20000,
                                 collapse_min = 200, collapse_max = 500,
                                 collapse_fill_color = NULL,
                                 collapse_fill_by = NULL,
                                 collapse_border_color = "grey50",
                                 collapse_alpha = 0.8,
                                 collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                                 collapse_isosceles = FALSE,
                                 continuous = TRUE, palette = NULL, na_color = NULL,
                                 internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "equal_angle", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw an equal-angle tree
#'
#' Arrange unrooted branches with equal angular spacing between tips.
#'
#' @inheritParams add_tree
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_ape_tree()
#'
#' @export
add_ape_tree <- function(x, color = "black", linewidth = "auto",
                         lineend = "round", ladderize = TRUE,
                         right = FALSE, show_all_tip = FALSE,
                         auto_collapse_min_tips = 20000,
                         collapse_min = 200, collapse_max = 500,
                         collapse_fill_color = NULL,
                         collapse_fill_by = NULL,
                         collapse_border_color = "grey50",
                         collapse_alpha = 0.8,
                         collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                         collapse_isosceles = FALSE,
                         continuous = TRUE, palette = NULL, na_color = NULL,
                         internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "ape", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, ladderize = ladderize, right = right,
                 show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw an equal-daylight tree
#'
#' Spread unrooted clades to balance the angular gaps between them.
#'
#' @inheritParams add_tree
#' @param max_iter Maximum number of daylight iterations.
#' @param tolerance Stopping threshold for average maximum rotation in
#'   multiples of pi.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_daylight_tree()
#'
#' @export
add_daylight_tree <- function(x, max_iter = 5, tolerance = 0.05,
                              color = "black", linewidth = "auto",
                              lineend = "round", ladderize = TRUE,
                              right = FALSE, show_all_tip = FALSE,
                              auto_collapse_min_tips = 20000,
                              collapse_min = 200, collapse_max = 500,
                              collapse_fill_color = NULL,
                              collapse_fill_by = NULL,
                              collapse_border_color = "grey50",
                              collapse_alpha = 0.8,
                              collapse_nodes = NULL, collapse_shape = c("max", "min", "mixed"),
                              collapse_isosceles = FALSE,
                              continuous = TRUE, palette = NULL, na_color = NULL,
                              internal_dominant_color = FALSE, ...) {
  draw_tree_impl(x, "daylight", color = color, color_expr = substitute(color), linewidth = linewidth,
                 lineend = lineend, daylight_max_iter = max_iter,
                 daylight_tolerance = tolerance, ladderize = ladderize,
                 right = right, show_all_tip = show_all_tip,
                 auto_collapse_min_tips = auto_collapse_min_tips,
                 collapse_min = collapse_min, collapse_max = collapse_max,
                 collapse_fill_color = collapse_fill_color,
                 collapse_fill_by = collapse_fill_by,
                 collapse_border_color = collapse_border_color,
                 collapse_alpha = collapse_alpha,
                 collapse_nodes = collapse_nodes, collapse_shape = collapse_shape,
                 collapse_isosceles = collapse_isosceles,
                 continuous = continuous, palette = palette, na_color = na_color,
                 internal_dominant_color = internal_dominant_color, ...)
}

#' Draw tip labels
#'
#' Display tip names beside their branches.
#'
#' @param x A `taijitree` object.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param font_family Font family.
#' @param color Text color or an annotation column.
#' @param hjust Horizontal justification or `NULL` to follow the tree layout.
#' @param vjust Vertical justification.
#' @param align Whether to align tip labels.
#' @param label_margin Outer margin in millimeters or `"auto"` to measure
#'   aligned labels.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional text styling arguments.
#' @param label_box Whether to draw a background behind each label.
#' @param fill_color Background color when `label_box = TRUE`.
#' @param border Whether to outline the label background.
#' @param border_color Border color.
#' @param border_linewidth Nonnegative border width in millimeters.
#' @param alpha Opacity between 0 and 1.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#' @param data A row selector such as [filter_rows()] choosing which of the
#'   layer's rows to draw, or `NULL` for all of them.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_tip_labels()
#'
#' @export
add_tip_labels <- function(x, fontsize = "auto", font_family = NULL,
                           color = "black", hjust = NULL, vjust = NULL,
                           align = FALSE,
                           label_margin = "auto", palette = NULL, na_color = NULL, ...,
                           label_box = FALSE, fill_color = "white", border = TRUE,
                           border_color = NULL, border_linewidth = 0.25, alpha = 1,
                           bold = NULL, italic = NULL, data = NULL) {
  check_taijitree(x)
  data_expr <- layer_data_expr(substitute(data))
  box_args <- text_box_args(label_box, fill_color, border, border_color, border_linewidth, alpha)
  font <- resolve_text_font(x, font_family, bold, italic)
  if (missing(fontsize) && !is.null(x$font$fontsize)) fontsize <- x$font$fontsize

  color_expr <- if (missing(color) && !is.null(x$font$color)) x$font$color else substitute(color)
  auto_fontsize <- is_auto_size(fontsize)
  fontsize <- validate_auto_size(fontsize, "fontsize")
  fontsize_arg <- fontsize
  fontsize <- resolve_auto_size(fontsize, x, .auto_size_reference$fontsize)
  # Warn about a too small font size once, on the tip label layer only.
  if (auto_fontsize && fontsize < .auto_size_legible_fontsize &&
      isTRUE(x$verbose)) {
    message("add_tip_labels(): ", sum(x$layout_data$isTip, na.rm = TRUE),
            " tips leave room for only ", format(round(fontsize, 2)),
            "pt text on the default panel; pass `fontsize = ` to set the ",
            "size yourself.")
  }
  size <- fontsize / ggplot2::.pt
  label_margin <- validate_label_margin(label_margin)
  dots <- list(...)
  reject_size_dot(dots, "add_tip_labels")
  deprecated <- extract_tip_position_dots(
    dots,
    names = c("nudge_x", "nudge_y"),
    caller = "add_tip_labels"
  )
  dots <- deprecated$dots
  nudge_x <- deprecated$values$nudge_x
  nudge_y <- deprecated$values$nudge_y
  tips <- tip_label_anchor_data(
    x,
    align = align,
    hjust = hjust,
    nudge_x = nudge_x,
    nudge_y = nudge_y
  )
  tips <- select_layer_rows(tips, data)

  if (is.null(dots$vjust) && !is.null(vjust)) {
    dots$vjust <- polar_vjust(vjust, tips$.flip, is.null(dots$angle))
  }
  if (is.null(dots$angle)) dots$angle <- tips$.angle
  if (is.null(dots$hjust)) dots$hjust <- tips$.hjust
  color_spec <- resolve_color_spec(color_expr, list(x$layout_data), arg = "color",
                                   palette = palette, na_color = na_color)
  x <- add_mapped_color_scale(x, color_spec)

  mapping <- ggplot2::aes(
    x = .data$.lab_x,
    y = .data$.lab_y,
    label = .data$label
  )
  tips <- protect_layer_color(tips, x$layout_data, color_spec,
                               c("label", ".tip_x", ".tip_y", ".lab_x", ".lab_y", ".angle", ".hjust", ".flip"))
  mapping <- add_color_mapping(mapping, color_spec, tips)
  build <- list(
    geom = if (label_box) ggplot2::geom_label else ggplot2::geom_text,
    tips = tips, mapping = mapping,
    plain_mapping = ggplot2::aes(x = .data$.lab_x, y = .data$.lab_y,
                                 label = .data$label),
    args = c(list(size = size, family = font$family, fontface = font$face),
             static_color_arg(color_spec), box_args, dots)
  )
  first_layer <- length(x$plot$layers) + 1L
  x$plot <- x$plot + build_tip_label_layers(build, x$tip_label_colors,
                                            x$tip_label_names)
  label_layer <- x$plot$layers[[first_layer]]
  if (is.numeric(label_margin)) {
    x <- apply_tip_label_margin(x, label_margin)
    x$text_margin_fixed <- TRUE
  }
  x$tip_label_params <- list(
    color = color_spec$value,
    color_spec = color_spec,
    align = align,
    hjust = hjust,
    vjust = vjust,
    nudge_x = nudge_x,
    nudge_y = nudge_y,
    label_margin = label_margin,
    label_box = label_box, fill_color = fill_color, border = border,
    border_color = border_color, border_linewidth = border_linewidth, alpha = alpha,
    fontsize = fontsize_arg,
    family = font_family, bold = bold, italic = italic,
    nodes = if (!is.null(data)) tips$node, data_expr = data_expr,
    layer = label_layer,
    layer_index = first_layer,
    layer_span = c(first_layer, length(x$plot$layers)),
    build = build
  )
  x <- register_layer(x, "tip_labels", x$tip_label_params)
  x
}

#' Connect tips to labels
#'
#' Draw guide lines between tips and their aligned labels.
#'
#' @param x A `taijitree` plot with aligned tip labels.
#' @param type Numeric or named line type.
#' @param linewidth Line width, `"auto"` to match branches, or zero or `"none"`
#'   to omit lines.
#' @param color Line color or annotation column, inheriting the latest label
#'   color when `NULL`.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional line styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_tip_labels(align = TRUE) |> add_tip_point_lines()
#'
#' @export
add_tip_point_lines <- function(x, type = "dotted", linewidth = "auto",
                                color = NULL, palette = NULL, na_color = NULL, ...) {
  check_taijitree(x)

  color_expr <- substitute(color)
  linewidth <- validate_tip_linewidth(linewidth)
  if (identical(linewidth, "none") || identical(linewidth, 0)) {
    return(x)
  }
  linewidth_arg <- linewidth
  linewidth <- resolve_auto_size(linewidth, x, .auto_size_reference$linewidth)
  linetype <- standardize_branch_linetype(type)
  dots <- list(...)
  deprecated <- extract_tip_position_dots(
    dots,
    names = c("align", "hjust", "nudge_x", "nudge_y"),
    caller = "add_tip_point_lines"
  )
  dots <- deprecated$dots
  align <- deprecated$values$align
  hjust <- deprecated$values$hjust
  nudge_x <- deprecated$values$nudge_x
  nudge_y <- deprecated$values$nudge_y
  if (is.null(align)) {
    align <- if (!is.null(x$tip_label_params$align)) {
      x$tip_label_params$align
    } else {
      TRUE
    }
  }
  if (is.null(hjust) && !is.null(x$tip_label_params$hjust)) {
    hjust <- x$tip_label_params$hjust
  }
  if (is.null(nudge_x) && !is.null(x$tip_label_params$nudge_x)) {
    nudge_x <- x$tip_label_params$nudge_x
  }
  if (is.null(nudge_y) && !is.null(x$tip_label_params$nudge_y)) {
    nudge_y <- x$tip_label_params$nudge_y
  }
  tips <- tip_label_anchor_data(
    x,
    align = align,
    hjust = hjust,
    nudge_x = nudge_x,
    nudge_y = nudge_y
  )
  if (is.null(color_expr)) {
    color_spec <- if (!is.null(x$tip_label_params$color_spec)) {
      x$tip_label_params$color_spec
    } else {
      list(type = "static", value = "black")
    }
  } else {
    color_spec <- resolve_color_spec(color_expr, list(x$layout_data), arg = "color",
                                   palette = palette, na_color = na_color)
  }
  x <- add_mapped_color_scale(x, color_spec)

  mapping <- ggplot2::aes(
    x = .data$.tip_x,
    y = .data$.tip_y,
    xend = .data$.lab_x,
    yend = .data$.lab_y
  )
  tips <- protect_layer_color(tips, x$layout_data, color_spec,
                               c(".tip_x", ".tip_y", ".lab_x", ".lab_y", ".angle", ".hjust", ".flip"))
  mapping <- add_color_mapping(mapping, color_spec, tips)
  geom_args <- c(
    list(
      data = tips,
      mapping = mapping,
      linetype = linetype,
      linewidth = linewidth
    ),
    static_color_arg(color_spec),
    dots
  )
  x$plot <- x$plot + do.call(ggplot2::geom_segment, geom_args)
  x$layer_params$tip_point_lines <- list(
    type = linetype, linewidth = linewidth_arg, color_spec = color_spec,
    inherit = is.null(color_expr),
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  )
  x <- register_layer(x, "tip_point_lines", x$layer_params$tip_point_lines)
  x
}

#' Mark tips
#'
#' Draw point symbols at tips.
#'
#' @param x A `taijitree` object.
#' @param size Point size or `"auto"` to scale by tip count.
#' @param color Color or an annotation column.
#' @param shape Numeric or named point shape.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional point styling arguments.
#' @param data A row selector such as [filter_rows()] choosing which of the
#'   layer's rows to draw, or `NULL` for all of them.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_tip_points()
#'
#' @export
add_tip_points <- function(x, size = "auto", color = "black",
                           shape = "dot", palette = NULL, na_color = NULL, ..., data = NULL) {
  check_taijitree(x)
  data_expr <- layer_data_expr(substitute(data))
  size <- validate_auto_size(size, "size")
  size_arg <- size
  size <- resolve_auto_size(size, x, .auto_size_reference$point_size)

  color_expr <- substitute(color)
  tips <- visible_tip_data(x$layout_data)
  color_spec <- resolve_color_spec(color_expr, list(tips), arg = "color",
                                   palette = palette, na_color = na_color)
  tips <- select_layer_rows(tips, data)
  x <- add_mapped_color_scale(x, color_spec)
  shape <- standardize_point_shape(shape)
  mapping <- ggplot2::aes(
    x = .data$x,
    y = .data$y
  )
  mapping <- add_color_mapping(mapping, color_spec)

  geom_args <- c(
    list(
      data = tips,
      mapping = mapping,
      size = size,
      shape = shape
    ),
    static_color_arg(color_spec),
    list(...)
  )
  x$plot <- x$plot + do.call(ggplot2::geom_point, geom_args)
  x$point_params$tip <- list(
    size = size_arg, color = color_spec, shape = shape,
    nodes = if (!is.null(data)) tips$node, data_expr = data_expr,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  )
  x <- register_layer(x, "tip_points", x$point_params$tip)
  x
}

#' Mark internal nodes
#'
#' Draw point symbols at internal nodes.
#'
#' @inheritParams add_tip_points
#' @param color Color or an annotation column.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_node_points()
#'
#' @export
add_node_points <- function(x, size = "auto", color = "black",
                            shape = "dot", palette = NULL, na_color = NULL, ..., data = NULL) {
  check_taijitree(x)
  data_expr <- layer_data_expr(substitute(data))
  size <- validate_auto_size(size, "size")
  size_arg <- size
  size <- resolve_auto_size(size, x, .auto_size_reference$point_size)

  color_expr <- substitute(color)
  nodes <- x$layout_data[!x$layout_data$isTip, ]
  color_spec <- resolve_color_spec(color_expr, list(nodes), arg = "color",
                                   palette = palette, na_color = na_color)
  nodes <- select_layer_rows(nodes, data)
  x <- add_mapped_color_scale(x, color_spec)
  shape <- standardize_point_shape(shape)
  mapping <- ggplot2::aes(
    x = .data$x,
    y = .data$y
  )
  mapping <- add_color_mapping(mapping, color_spec)

  geom_args <- c(
    list(
      data = nodes,
      mapping = mapping,
      size = size,
      shape = shape
    ),
    static_color_arg(color_spec),
    list(...)
  )
  x$plot <- x$plot + do.call(ggplot2::geom_point, geom_args)
  x$point_params$node <- list(
    size = size_arg, color = color_spec, shape = shape,
    nodes = if (!is.null(data)) nodes$node, data_expr = data_expr,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  )
  x <- register_layer(x, "node_points", x$point_params$node)
  x
}

# label can be an unquoted column name or a constant string.
resolve_label_spec <- function(label_expr, data, arg = "label", format = NULL) {
  as_label <- function(column) {
    if (is.null(format)) as.character(column) else do.call(format_annotation, c(list(column), format))
  }
  available <- names(data)
  cols <- paste(sort(available), collapse = ", ")

  if (is.symbol(label_expr)) {
    var <- as.character(label_expr)
    if (!var %in% available) {
      stop("`", arg, " = ", var, "` was interpreted as an annotation column, ",
           "but `", var, "` is not available. Use a quoted string for a ",
           "constant label, or choose one of: ", cols, ".", call. = FALSE)
    }
    return(as_label(data[[var]]))
  }

  if (is.character(label_expr) && length(label_expr) == 1 &&
      !is.na(label_expr)) {
    if (label_expr %in% available) {
      return(as_label(data[[label_expr]]))
    }
    return(rep(label_expr, nrow(data)))
  }

  stop("`", arg, "` must be an unquoted annotation column or a single ",
       "string. Got: ", color_expr_label(label_expr), ".", call. = FALSE)
}

#' Label selected nodes
#'
#' Display annotation values beside selected tips or internal nodes.
#'
#' @param x A `taijitree` object.
#' @param label Text or an unquoted annotation column.
#' @param data Row selector from `all_rows()` or `filter_rows()`.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param font_family Font family.
#' @param color Text color or an annotation column.
#' @param hjust Horizontal justification.
#' @param vjust Vertical justification.
#' @param label_box Whether to draw a background behind each label.
#' @param fill_color Background color when `label_box = TRUE`.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional text styling arguments.
#' @param border Whether to outline the label background.
#' @param border_color Border color.
#' @param border_linewidth Nonnegative border width in millimeters.
#' @param alpha Opacity between 0 and 1.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#' @param digits Decimal places from 0 to 15, or `NULL` to preserve values.
#' @param left Opening delimiter for multiple values.
#' @param right Closing delimiter for multiple values.
#' @param sep Separator between values.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_annotation_text(label = node, data = filter_rows(!isTip))
#'
#' @export
add_annotation_text <- function(x, label, data = all_rows(),
                                fontsize = "auto", font_family = NULL,
                                color = "black", hjust = 0.5, vjust = 0.5,
                                label_box = FALSE, fill_color = "white", palette = NULL, na_color = NULL, ...,
                                border = TRUE, border_color = NULL, border_linewidth = 0.25, alpha = 1,
                                bold = NULL, italic = NULL,
                                digits = NULL, left = "[", right = "]", sep = ", ") {
  check_taijitree(x)
  box_args <- text_box_args(label_box, fill_color, border, border_color, border_linewidth, alpha)
  reject_size_dot(list(...), "add_annotation_text")
  format <- if (is.null(digits)) NULL else validate_annotation_format(digits, left, right, sep)
  font <- resolve_text_font(x, font_family, bold, italic)
  if (missing(fontsize) && !is.null(x$font$fontsize)) fontsize <- x$font$fontsize
  if (missing(label)) {
    stop("`label` is required.", call. = FALSE)
  }
  if (!is.logical(label_box) || length(label_box) != 1 || is.na(label_box)) {
    stop("`label_box` must be TRUE or FALSE.", call. = FALSE)
  }

  color_expr <- if (missing(color) && !is.null(x$font$color)) x$font$color else substitute(color)
  label_expr <- substitute(label)
  data_expr <- substitute(data)
  nodes <- apply_row_selector(data, x$layout_data, arg = "data")
  if (nrow(nodes) == 0) {
    return(x)
  }
  labels <- resolve_label_spec(label_expr, nodes, format = format)
  if (!is.null(format)) {
    keep <- !is.na(labels)
    nodes <- nodes[keep, , drop = FALSE]
    labels <- labels[keep]
    if (nrow(nodes) == 0) {
      return(x)
    }
  }
  fontsize <- validate_auto_size(fontsize, "fontsize")
  fontsize_arg <- fontsize
  fontsize <- resolve_auto_size(fontsize, x, .auto_size_reference$fontsize)
  size <- fontsize / ggplot2::.pt

  color_spec <- resolve_color_spec(color_expr, list(nodes), arg = "color",
                                   palette = palette, na_color = na_color)
  x <- add_mapped_color_scale(x, color_spec)
  source <- nodes
  nodes$.annotation_label <- labels
  mapping <- ggplot2::aes(
    x = .data$x,
    y = .data$y,
    label = .data$.annotation_label
  )
  nodes <- protect_layer_color(nodes, source, color_spec,
                               ".annotation_label")
  mapping <- add_color_mapping(mapping, color_spec, nodes)

  geom_args <- c(
    list(
      data = nodes,
      mapping = mapping,
      size = size,
      family = font$family,
      fontface = font$face,
      hjust = hjust,
      vjust = vjust
    ),
    box_args,
    static_color_arg(color_spec),
    list(...)
  )
  geom <- if (label_box) ggplot2::geom_label else ggplot2::geom_text
  x$plot <- x$plot + do.call(geom, geom_args)
  x <- register_layer(x, "annotation_text", list(
    nodes = nodes$node, labels = nodes$.annotation_label,
    label_expr = paste(deparse(label_expr, width.cutoff = 500L), collapse = ""),
    data_expr = paste(deparse(data_expr, width.cutoff = 500L), collapse = ""),
    fontsize = fontsize_arg, color_spec = color_spec, hjust = hjust, vjust = vjust,
    family = font_family, bold = bold, italic = italic,
    label_box = label_box, fill_color = fill_color, border = border,
    border_color = border_color, border_linewidth = border_linewidth, alpha = alpha,
    format = format,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  ))
  x
}

#' Draw internal node labels
#'
#' Display labels at internal nodes.
#'
#' @param x A `taijitree` object.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param font_family Font family.
#' @param color Text color or an annotation column.
#' @param hjust Horizontal justification of node labels.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional text styling arguments.
#' @param vjust Vertical justification.
#' @param label_box Whether to draw a background behind each label.
#' @param fill_color Background color when `label_box = TRUE`.
#' @param border Whether to outline the label background.
#' @param border_color Border color.
#' @param border_linewidth Nonnegative border width in millimeters.
#' @param alpha Opacity between 0 and 1.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#' @param data A row selector such as [filter_rows()] choosing which of the
#'   layer's rows to draw, or `NULL` for all of them.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_node_labels()
#'
#' @export
add_node_labels <- function(x, fontsize = "auto", font_family = NULL,
                            color = "black", hjust = 1, palette = NULL, na_color = NULL, ...,
                            vjust = 0.5, label_box = FALSE, fill_color = "white",
                            border = TRUE, border_color = NULL, border_linewidth = 0.25, alpha = 1,
                            bold = NULL, italic = NULL, data = NULL) {
  check_taijitree(x)
  data_expr <- layer_data_expr(substitute(data))
  box_args <- text_box_args(label_box, fill_color, border, border_color, border_linewidth, alpha)
  reject_size_dot(list(...), "add_node_labels")
  font <- resolve_text_font(x, font_family, bold, italic)
  if (missing(fontsize) && !is.null(x$font$fontsize)) fontsize <- x$font$fontsize

  color_expr <- if (missing(color) && !is.null(x$font$color)) x$font$color else substitute(color)
  nodes <- x$layout_data[!x$layout_data$isTip, ]
  fontsize <- validate_auto_size(fontsize, "fontsize")
  fontsize_arg <- fontsize
  fontsize <- resolve_auto_size(fontsize, x, .auto_size_reference$fontsize)
  size <- fontsize / ggplot2::.pt

  # Fall back to the node number when node.label is missing (NA).
  nodes$.node_label <- ifelse(
    is.na(nodes$label),
    as.character(nodes$node),
    nodes$label
  )
  color_spec <- resolve_color_spec(color_expr, list(x$layout_data), arg = "color",
                                   palette = palette, na_color = na_color)
  x <- add_mapped_color_scale(x, color_spec)
  mapping <- ggplot2::aes(
    x = .data$x,
    y = .data$y,
    label = .data$.node_label
  )
  nodes <- select_layer_rows(nodes, data)
  nodes <- protect_layer_color(nodes, x$layout_data, color_spec,
                               ".node_label")
  mapping <- add_color_mapping(mapping, color_spec, nodes)

  geom_args <- c(
    list(
      data = nodes,
      mapping = mapping,
      size = size,
      family = font$family,
      fontface = font$face,
      hjust = hjust, vjust = vjust
    ),
    static_color_arg(color_spec),
    box_args,
    list(...)
  )
  x$plot <- x$plot + do.call(if (label_box) ggplot2::geom_label else ggplot2::geom_text, geom_args)
  x$layer_params$node_labels <- list(
    fontsize = fontsize_arg, hjust = hjust, vjust = vjust, color_spec = color_spec,
    nodes = if (!is.null(data)) nodes$node, data_expr = data_expr,
    family = font_family, bold = bold, italic = italic,
    label_box = label_box, fill_color = fill_color, border = border,
    border_color = border_color, border_linewidth = border_linewidth, alpha = alpha,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  )
  x <- register_layer(x, "node_labels", x$layer_params$node_labels)
  x
}

root_edge_segment_data <- function(x, rootedge) {
  nodes <- x$layout_data
  root <- nodes[nodes$node == nodes$parent, , drop = FALSE]
  if (nrow(root) == 0) {
    stop("Could not find the root node in the taijitree layout data.",
         call. = FALSE)
  }
  root <- root[1, , drop = FALSE]

  xend <- root$x
  yend <- root$y
  if (x$layout %in% c("rectangular", "slanted", "ellipse", "roundrect",
                      "circular", "fan", "radial")) {
    xend <- root$x - rootedge
  } else if (x$layout == "dendrogram") {
    yend <- root$y + rootedge
  } else if (x$layout == "inward_circular") {
    radius <- sqrt(root$x^2 + root$y^2)
    if (!is.finite(radius) || radius == 0) {
      xend <- root$x - rootedge
    } else {
      xend <- root$x + rootedge * root$x / radius
      yend <- root$y + rootedge * root$y / radius
    }
  } else {
    stop("`add_root_edge()` does not support unrooted layouts: ",
         "`equal_angle`, `ape`, or `daylight`.", call. = FALSE)
  }

  data.frame(
    x = root$x,
    y = root$y,
    xend = xend,
    yend = yend,
    stringsAsFactors = FALSE
  )
}

apply_root_edge_isometric_limits <- function(x, dat) {
  if (!(x$layout %in% .isometric_layouts())) {
    return(x)
  }
  x$root_edge_extent <- list(x = c(dat$x, dat$xend), y = c(dat$y, dat$yend))
  range_x <- range(c(x$layout_data$x, x$collapse_data$x, dat$x, dat$xend,
                     x$extra_extent$x), na.rm = TRUE)
  range_y <- range(c(x$layout_data$y, x$collapse_data$y, dat$y, dat$yend,
                     x$extra_extent$y), na.rm = TRUE)
  cx <- mean(range_x)
  cy <- mean(range_y)
  half <- max(diff(range_x), diff(range_y)) / 2 * 1.05
  x$plot <- suppressMessages(
    x$plot +
      ggplot2::coord_fixed(
        ratio = 1,
        xlim = c(cx - half, cx + half),
        ylim = c(cy - half, cy + half),
        clip = "off"
      )
  )
  x
}

#' Draw the root branch
#'
#' Extend a branch from the root.
#'
#' @param x A `taijitree` plot with a rooted tree layer.
#' @param rootedge Root branch length or `NULL` to use the tree's root edge.
#' @param color Line color.
#' @param linewidth Line width or `"auto"` to scale by tip count.
#' @param type Numeric or named line type.
#' @param alpha Opacity between 0 and 1.
#' @param lineend Line cap style, such as `"round"`, `"butt"`, or `"square"`.
#' @param ... Additional line styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_root_edge(rootedge = 0.2)
#'
#' @export
add_root_edge <- function(x, rootedge = NULL, color = "black",
                          linewidth = "auto", type = 1, alpha = 1,
                          lineend = "round", ...) {
  check_taijitree(x)
  if (!isTRUE(x$has_tree)) {
    stop("`add_root_edge()` requires an existing tree skeleton. ",
         "Call `add_tree()` or another rooted `add_*_tree()` first.",
         call. = FALSE)
  }
  if (x$layout %in% c("equal_angle", "ape", "daylight")) {
    stop("`add_root_edge()` does not support unrooted layouts: ",
         "`equal_angle`, `ape`, or `daylight`.", call. = FALSE)
  }

  dots <- list(...)
  aliases <- resolve_root_edge_aliases(
    dots, color, linewidth, type,
    color_missing = missing(color),
    linewidth_missing = missing(linewidth),
    type_missing = missing(type)
  )
  dots <- aliases$dots
  color <- validate_static_color(aliases$color, arg = "color")
  linewidth <- validate_tip_linewidth(aliases$linewidth)
  if (identical(linewidth, "none") || identical(linewidth, 0)) {
    return(x)
  }
  linewidth_arg <- linewidth
  linewidth <- resolve_auto_size(linewidth, x, .auto_size_reference$linewidth)
  linetype <- standardize_branch_linetype(aliases$type)
  alpha <- validate_root_edge_alpha(alpha)

  if (is.null(rootedge)) {
    rootedge <- x$tree$root.edge
  }
  rootedge <- validate_root_edge_length(rootedge)
  if (is.null(rootedge) || is.na(rootedge)) {
    # Without branch lengths no layer is added and a message is shown.
    if (isTRUE(x$verbose)) {
      message("add_root_edge(): the tree has no root edge; ",
              "supply rootedge = to draw one.")
    }
    return(x)
  }

  dat <- root_edge_segment_data(x, rootedge)
  x <- apply_root_edge_isometric_limits(x, dat)
  geom_args <- c(
    list(
      data = dat,
      mapping = ggplot2::aes(
        x = .data$x,
        y = .data$y,
        xend = .data$xend,
        yend = .data$yend
      ),
      inherit.aes = FALSE,
      color = color,
      linewidth = linewidth,
      linetype = linetype,
      alpha = alpha,
      lineend = lineend
    ),
    dots
  )
  x$plot <- x$plot + do.call(ggplot2::geom_segment, geom_args)
  x$layer_params$root_edge <- list(
    rootedge = rootedge, color = color, linewidth = linewidth_arg,
    type = linetype, alpha = alpha, lineend = lineend
  )
  x <- register_layer(x, "root_edge", x$layer_params$root_edge)
  x
}

#' Label branch lengths
#'
#' Display each branch length beside its branch.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param digits Number of decimal places.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param color Text color or an annotation column.
#' @param vjust Vertical justification.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional text styling arguments.
#' @param font_family Font family.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_branch_lengths()
#'
#' @export
add_branch_lengths <- function(x, digits = 3, fontsize = "auto",
                               color = "black",
                               vjust = -0.3, palette = NULL, na_color = NULL, ...,
                               font_family = NULL, bold = NULL, italic = NULL) {
  check_taijitree(x)
  reject_size_dot(list(...), "add_branch_lengths")
  font <- resolve_text_font(x, font_family, bold, italic)
  if (missing(fontsize) && !is.null(x$font$fontsize)) fontsize <- x$font$fontsize

  color_expr <- if (missing(color) && !is.null(x$font$color)) x$font$color else substitute(color)
  nodes <- x$layout_data
  fontsize <- validate_auto_size(fontsize, "fontsize")
  fontsize_arg <- fontsize
  fontsize <- resolve_auto_size(fontsize, x, .auto_size_reference$fontsize)
  size <- fontsize / ggplot2::.pt

  # The root has no incoming edge (parent points to itself) and is excluded.
  branches <- nodes[nodes$node != nodes$parent, ]
  parent_x <- nodes$x[match(branches$parent, nodes$node)]

  # Position: midpoint of the horizontal branch (parent x -> node x).
  branches$.mid_x <- (parent_x + branches$x) / 2
  branches$.bl_label <- as.character(round(branches$branch.length, digits))
  color_spec <- resolve_color_spec(color_expr, list(x$layout_data), arg = "color",
                                   palette = palette, na_color = na_color)
  x <- add_mapped_color_scale(x, color_spec)
  mapping <- ggplot2::aes(
    x = .data$.mid_x,
    y = .data$y,
    label = .data$.bl_label
  )
  branches <- protect_layer_color(branches, x$layout_data, color_spec,
                               c(".mid_x", ".bl_label"))
  mapping <- add_color_mapping(mapping, color_spec, branches)

  geom_args <- c(
    list(
      data = branches,
      mapping = mapping,
      size = size,
      family = font$family,
      fontface = font$face,
      vjust = vjust
    ),
    static_color_arg(color_spec),
    list(...)
  )
  x$plot <- x$plot + do.call(ggplot2::geom_text, geom_args)
  x$layer_params$branch_lengths <- list(
    digits = digits, fontsize = fontsize_arg, vjust = vjust,
    family = font_family, bold = bold, italic = italic,
    color_spec = color_spec,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  )
  x <- register_layer(x, "branch_lengths", x$layer_params$branch_lengths)
  x
}

# The interval column is a list column; each element is a numeric vector of length 2, NULL or NA for missing nodes.
range_bound <- function(column, which) {
  vapply(column, function(value) {
    if (length(value) < 2) {
      return(NA_real_)
    }
    as.numeric(value[which])
  }, numeric(1), USE.NAMES = FALSE)
}

resolve_range_spec <- function(range_expr, center, data) {
  available <- names(data)
  if (is.symbol(range_expr)) {
    var <- as.character(range_expr)
  } else if (is.character(range_expr) && length(range_expr) == 1 &&
             !is.na(range_expr)) {
    var <- range_expr
  } else {
    stop("`range` must be an unquoted annotation column, e.g. ",
         "`range = height_0.95_HPD`.", call. = FALSE)
  }
  if (!var %in% available) {
    stop("`range = ", var, "` is not an available annotation column. ",
         "Interval columns come from a `treedata` tree (for example a BEAST ",
         "file read with `treeio::read.beast()`). Available columns: ",
         paste(sort(available), collapse = ", "), ".", call. = FALSE)
  }

  lower <- range_bound(data[[var]], 1L)
  upper <- range_bound(data[[var]], 2L)
  if (all(is.na(lower))) {
    stop("`range = ", var, "` holds no usable intervals; each entry must be ",
         "a pair of numbers.", call. = FALSE)
  }

  if (identical(center, "auto")) {
    mid <- (lower + upper) / 2
  } else {
    if (!is.character(center) || length(center) != 1 || is.na(center) ||
        !center %in% available) {
      stop("`center` must be \"auto\" or the name of a numeric annotation ",
           "column.", call. = FALSE)
    }
    mid <- as.numeric(data[[center]])
  }
  list(var = var, lower = lower, upper = upper, center = mid)
}

#' Draw node intervals
#'
#' Draw interval bars along the branch length axis.
#'
#' @param x A rooted `taijitree` plot with original branch lengths.
#' @param range Unquoted annotation column containing pairs of interval bounds.
#' @param center Numeric column to anchor at each node or `"auto"` for interval
#'   midpoints.
#' @param color Color or an annotation column.
#' @param linewidth Line width.
#' @param alpha Opacity between 0 and 1.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param ... Additional interval line styling arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(node = 1:28)
#' d$bounds <- rep(list(c(0.1, 0.2)), nrow(d))
#' taiji_example_codeml_tree |> taijitree() |> add_extra_data(d, by = "node") |> add_tree() |>
#'   add_node_range(bounds)
#'
#' @export
add_node_range <- function(x, range, center = "auto", color = "#0072b2",
                           linewidth = 1, alpha = 0.5, palette = NULL, na_color = NULL, ...) {
  check_taijitree(x)
  if (missing(range)) {
    stop("`range` is required.", call. = FALSE)
  }
  if (!depth_layout_supported(x$layout)) {
    stop("`add_node_range()` is not available for the `", x$layout,
         "` layout: distance from the root is not a coordinate there.",
         call. = FALSE)
  }
  if (!branch_scale_is_native(x)) {
    stop("`add_node_range()` needs the tree's own branch lengths: intervals ",
         "are in those units, but this tree uses `branch.length = ",
         x$branch_length_desc, "`.", call. = FALSE)
  }

  color_expr <- substitute(color)
  range_expr <- substitute(range)
  nodes <- x$layout_data
  spec <- resolve_range_spec(range_expr, center, nodes)

  # The interval is anchored at the node's own root distance: the centre lies at the node, the lower bound at the distal end and the upper bound
  # at the root side (larger height means closer to the root, i.e. smaller distance); the end points are then projected by the layout.
  nodes$.range_from <- spec$center + nodes$r - spec$lower
  nodes$.range_to <- spec$center + nodes$r - spec$upper
  from <- depth_to_xy(x, nodes, nodes$.range_from)
  to <- depth_to_xy(x, nodes, nodes$.range_to)
  nodes$.range_x <- from$x
  nodes$.range_y <- from$y
  nodes$.range_xend <- to$x
  nodes$.range_yend <- to$y
  keep <- stats::complete.cases(nodes[, c(".range_x", ".range_y",
                                          ".range_xend", ".range_yend")])
  nodes <- nodes[keep, , drop = FALSE]
  if (nrow(nodes) == 0) {
    return(x)
  }

  color_spec <- resolve_color_spec(color_expr, list(x$layout_data), arg = "color",
                                   palette = palette, na_color = na_color)
  x <- add_mapped_color_scale(x, color_spec)
  mapping <- ggplot2::aes(
    x = .data$.range_x,
    y = .data$.range_y,
    xend = .data$.range_xend,
    yend = .data$.range_yend
  )
  nodes <- protect_layer_color(nodes, x$layout_data, color_spec,
                               c(".range_x", ".range_y", ".range_xend", ".range_yend"))
  mapping <- add_color_mapping(mapping, color_spec, nodes)

  geom_args <- c(
    list(
      data = nodes,
      mapping = mapping,
      linewidth = linewidth,
      alpha = alpha
    ),
    static_color_arg(color_spec),
    list(...)
  )
  x$plot <- x$plot + do.call(ggplot2::geom_segment, geom_args)
  x <- register_layer(x, "node_range", list(
    range = spec$var, center = center, color_spec = color_spec,
    linewidth = linewidth, alpha = alpha,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  ))
  x
}

root_node_data <- function(x) {
  nodes <- x$layout_data
  root <- nodes[nodes$node == nodes$parent, , drop = FALSE]
  if (nrow(root) == 0) {
    stop("Could not find the root node in the taijitree layout data.",
         call. = FALSE)
  }
  root[1, , drop = FALSE]
}

#' Mark the root
#'
#' Draw point symbols at the root.
#'
#' @inheritParams add_tip_points
#' @param color Color or an annotation column.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_root_point()
#'
#' @export
add_root_point <- function(x, size = "auto", color = "black",
                           shape = "dot", palette = NULL, na_color = NULL, ...) {
  check_taijitree(x)
  size <- validate_auto_size(size, "size")
  size_arg <- size
  size <- resolve_auto_size(size, x, .auto_size_reference$point_size)

  color_expr <- substitute(color)
  root <- root_node_data(x)
  color_spec <- resolve_color_spec(color_expr, list(root), arg = "color",
                                   palette = palette, na_color = na_color)
  x <- add_mapped_color_scale(x, color_spec)
  shape <- standardize_point_shape(shape)
  mapping <- ggplot2::aes(
    x = .data$x,
    y = .data$y
  )
  mapping <- add_color_mapping(mapping, color_spec)

  geom_args <- c(
    list(
      data = root,
      mapping = mapping,
      size = size,
      shape = shape
    ),
    static_color_arg(color_spec),
    list(...)
  )
  x$plot <- x$plot + do.call(ggplot2::geom_point, geom_args)
  x$layer_params$root_point <- list(
    size = size_arg, shape = shape, color_spec = color_spec,
    layer = x$plot$layers[[length(x$plot$layers)]],
    layer_index = length(x$plot$layers)
  )
  x <- register_layer(x, "root_point", x$layer_params$root_point)
  x
}
