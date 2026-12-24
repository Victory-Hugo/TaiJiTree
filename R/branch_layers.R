# Construction of the branch skeleton layers. `add_*_tree()`, `adjust_clade_color()` and `adjust_branch_curvature()`
# share one builder, so layers rebuilt after a colour or curvature change match the first drawing.

# Local colour of each node's clade: rules override from the largest clade to the smallest, so a child clade overrides its parent;
# nodes covered by no rule are NA. Indexed by stable node number. A rule covers the incoming branch of the clade root, all descendant branches and internal connectors.
clade_color_values <- function(x) {
  rules <- x$clade_colors
  if (is.null(rules) || nrow(rules) == 0L) return(NULL)
  tree <- x$tree
  total <- length(tree$tip.label) + tree$Nnode
  kids <- tree_child_index(tree)
  counts <- descendant_tip_counts(tree)
  unit_tree <- tree
  unit_tree$edge.length <- rep(1, nrow(tree$edge))
  depth <- taiji_depth_edgelength(unit_tree)
  eff <- rep(NA_character_, total)
  for (i in order(-counts[rules$node], depth[rules$node])) {
    nodes <- descendant_nodes(tree, rules$node[i], self_include = TRUE,
                              kids = kids)
    eff[nodes] <- rules$color[i]
  }
  ids <- node_ids_of(x)
  out <- rep(NA_character_, max(ids))
  out[ids] <- eff
  out
}

# Rows overridden by a local colour are no longer drawn by the original mapping: the base layer keeps all rows (colour scales and legends unchanged),
# the coordinates of overridden rows are set to NA and skipped via na.rm, and a static-colour layer is stacked on top per colour.
branch_geom_layers <- function(geom, data, key, color_spec, plain_mapping,
                               base_args, over, dots) {
  if (nrow(data) == 0L) return(list())
  mapping <- add_color_mapping(plain_mapping, color_spec, data)
  call_geom <- function(dat, map, args) {
    do.call(geom, c(list(data = dat, mapping = map), args, dots))
  }
  hit <- if (is.null(over)) rep(FALSE, nrow(data)) else !is.na(over[data[[key]]])
  if (!any(hit)) return(list(call_geom(data, mapping, base_args)))
  base <- data
  base$x[hit] <- NA_real_
  out <- list(call_geom(base, mapping, c(base_args, list(na.rm = TRUE))))
  colors <- over[data[[key]]]
  for (col in unique(colors[hit])) {
    rows <- hit & colors == col
    static_args <- base_args[setdiff(names(base_args), c("color", "colour"))]
    out[[length(out) + 1L]] <- call_geom(data[rows, , drop = FALSE],
                                         plain_mapping,
                                         c(static_args, list(color = col)))
  }
  out
}

# Convert arc groups with exactly two points (consecutive group IDs) to segment rows; other groups stay paths.
split_two_point_arcs <- function(arcs) {
  n <- nrow(arcs)
  group <- arcs$group
  starts <- which(c(TRUE, group[-1L] != group[-n]))
  size <- diff(c(starts, n + 1L))
  two <- size == 2L
  if (!any(two)) return(list(paths = arcs, segments = NULL))
  first <- starts[two]
  segments <- arcs[first, , drop = FALSE]
  segments$xend <- arcs$x[first + 1L]
  segments$yend <- arcs$y[first + 1L]
  rows <- rep(!two, size)
  list(paths = arcs[rows, , drop = FALSE], segments = segments)
}

build_branch_layers <- function(x) {
  bd <- x$branch_draw
  color_spec <- bd$color_spec
  linewidth <- bd$linewidth
  lineend <- bd$lineend
  layout <- x$layout
  curved <- (x$branch_curvature %||% 0) > 0
  gradient <- use_branch_gradient(bd$continuous, color_spec) && !curved
  over <- clade_color_values(x)
  dots <- bd$dots
  layers <- list()
  push <- function(items) layers <<- c(layers, items)

  mapping_xy <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
  mapping_seg <- ggplot2::aes(x = .data$x, y = .data$y,
                              xend = .data$xend, yend = .data$yend)
  base_args <- c(list(linewidth = linewidth, lineend = lineend),
                 static_branch_color_arg(color_spec))

  seg_data <- x$segments
  if (gradient && nrow(seg_data) > 0) {
    is_branch <- seg_data$.segment_type == "branch"
    if (any(is_branch)) {
      push(branch_geom_layers(
        ggplot2::geom_path,
        gradient_segment_paths(seg_data[is_branch, , drop = FALSE],
                               x$layout_data, color_spec$value),
        "node", color_spec, mapping_xy,
        list(linewidth = linewidth, lineend = lineend), over, dots
      ))
      seg_data <- seg_data[!is_branch, , drop = FALSE]
    }
  }
  if (nrow(seg_data) > 0) {
    push(branch_geom_layers(ggplot2::geom_segment, seg_data, "node", color_spec,
                            mapping_seg, base_args, over, dots))
  }

  if (nrow(x$arcs) > 0) {
    roundrect_like <- identical(layout, "roundrect")
    arc_data <- if (gradient && roundrect_like) {
      gradient_roundrect_arcs(x$arcs, x$layout_data, color_spec$value)
    } else {
      x$arcs
    }
    key <- if (gradient && roundrect_like) "node" else "group"
    # A two-point arc is equivalent to a segment; drawing paths per group costs more with the number of groups, so only multi-point arcs remain in the path layer.
    two_point <- key == "group" && !gradient && !roundrect_like
    parts <- if (two_point) split_two_point_arcs(arc_data) else list(paths = arc_data)
    if (nrow(parts$paths) > 0L) {
      push(branch_geom_layers(ggplot2::geom_path, parts$paths, key, color_spec,
                              mapping_xy, base_args, over, dots))
    }
    if (!is.null(parts$segments) && nrow(parts$segments) > 0L) {
      push(branch_geom_layers(ggplot2::geom_segment, parts$segments, key, color_spec,
                              mapping_seg, base_args, over, dots))
    }
  }

  if (gradient && nrow(x$curves) > 0) {
    push(branch_geom_layers(
      ggplot2::geom_path,
      gradient_curve_paths(x$curves, x$layout_data, color_spec$value),
      "node", color_spec, mapping_xy,
      list(linewidth = linewidth, lineend = lineend), over, dots
    ))
  }

  # curvature/angle are layer-level arguments, so the layer is split by sign.
  if (!gradient && nrow(x$curves) > 0) {
    for (up in c(TRUE, FALSE)) {
      part <- x$curves[(x$curves$curvature > 0) == up, ]
      if (nrow(part) == 0) next
      push(branch_geom_layers(
        ggplot2::geom_curve, part, "node", color_spec, mapping_seg,
        c(list(curvature = part$curvature[1], angle = part$angle[1]), base_args),
        over, dots
      ))
    }
  }
  layers
}

# Replace the branch layer by new in `$plot$layers`; indices of later layers shift with the change in count.
replace_branch_layers <- function(x, new) {
  old <- x$branch_layers
  first <- old[1L]
  x <- splice_layers(x, first, old[length(old)], new)
  x$branch_layers <- if (length(new) > 0L) seq.int(first, length.out = length(new)) else integer(0)
  x
}

# Shift the positions of ggplot layers with index greater than after by delta.
shift_layer_indices_after <- function(x, after, delta) {
  shift <- function(v) ifelse(v > after, v + delta, v)
  fix_entry <- function(entry) {
    if (is.list(entry) && !is.null(entry$layer_index)) {
      entry$layer_index[] <- shift(unlist(entry$layer_index))
      if (!is.null(entry$layer_span)) entry$layer_span <- shift(entry$layer_span)
    }
    entry
  }
  for (field in c("tip_label_params", "layer_params", "point_params")) {
    entries <- x[[field]]
    if (is.null(entries)) next
    if (!is.null(entries$layer_index)) {
      x[[field]] <- fix_entry(entries)
    } else {
      x[[field]] <- lapply(entries, fix_entry)
    }
  }
  x$layers <- lapply(x$layers, function(entry) {
    entry$params <- fix_entry(entry$params)
    entry
  })
  x
}

# Rebuild branch layers after drawing (after a local colour or curvature change); the layout is not recomputed for colour-only changes.
redraw_branches <- function(x, relayout = TRUE) {
  if (relayout) {
    lay <- tree_to_layout(x$layout_tree, layout = x$layout,
                          open_angle = x$layout_params$open_angle,
                          daylight_max_iter = x$layout_params$daylight_max_iter,
                          daylight_tolerance = x$layout_params$daylight_tolerance,
                          curvature = x$branch_curvature %||% 0,
                          centered = if (isTRUE(x$layout_params$collapse_isosceles)) node_index_of(x, x$collapse_state$nodes) else integer(0))
    attr(lay, "layout") <- x$layout
    ids <- node_ids_of(x)
    lay <- apply_auto_collapse(relabel_layout(lay, ids), x$layout_tree, x$collapse_state,
                               x$layout_params$collapse_shape %||% "max", ids)
    x$segments <- merge_node_data(lay$segments, x$node_data)
    x$arcs <- merge_node_data(lay$arcs, x$node_data, "group")
    x$curves <- merge_node_data(lay$curves, x$node_data)
    x <- copy_branch_color_column(x, x$branch_draw$color_spec)
  }
  x <- replace_branch_layers(x, build_branch_layers(x))
  refresh_collapse_fill(x)
}

validate_internal_dominant <- function(value, color_spec) {
  if (!is.logical(value) || length(value) != 1L || is.na(value)) {
    stop("`internal_dominant_color` must be a single TRUE or FALSE.",
         call. = FALSE)
  }
  if (value && (!identical(color_spec$type, "mapped") ||
                isTRUE(color_spec$continuous))) {
    stop("`internal_dominant_color = TRUE` requires `color` to map a ",
         "categorical annotation column.", call. = FALSE)
  }
  value
}

# Dominant level of each internal node: the level occurring most often among all descendant tips, ties going to the earlier level;
# internal nodes without a valid level are NA. Tips are contiguous in cladewise order, so one prefix sum per level
# gives the counts of all internal nodes without traversing each subtree.
dominant_node_values <- function(tree, values, lv) {
  n <- length(tree$tip.label)
  total <- n + tree$Nnode
  internal <- seq.int(n + 1L, total)
  best <- integer(total - n)
  best_count <- integer(total - n)
  child <- ape::reorder.phylo(tree, "cladewise")$edge[, 2]
  is_tip <- child <= n
  lo <- integer(total)
  lo[child] <- cumsum(is_tip) - is_tip
  lo_int <- lo[internal]
  hi_int <- lo_int + descendant_tip_counts(tree)[internal]
  tip_level <- match(as.character(values[child[is_tip]]), lv)
  for (l in seq_along(lv)) {
    hit <- which(tip_level == l)
    if (length(hit) == 0L) next
    prefix <- c(0L, cumsum(seq_len(n) %in% hit))
    count <- prefix[hi_int + 1L] - prefix[lo_int + 1L]
    better <- count > best_count
    best[better] <- l
    best_count[better] <- count[better]
  }
  out <- rep(NA_character_, total)
  out[internal] <- ifelse(best > 0L, lv[pmax(best, 1L)], NA_character_)
  out
}

# Order of the colour scale levels: factor levels, otherwise sorted unique values (as in ggplot2 discrete scales).
scale_levels <- function(values) {
  if (is.factor(values)) return(levels(droplevels(values)))
  sort(unique(values[!is.na(values)]))
}

# Dominant level of internal nodes, indexed by stable node number (NA for tips).
dominant_branch_values <- function(x, node_data, visible_values, var,
                                   extra = NULL) {
  if (!var %in% names(node_data)) {
    stop("`internal_dominant_color` needs the annotation column `", var,
         "` in the tree data.", call. = FALSE)
  }
  ids <- node_ids_of(x)
  full <- node_data[[var]][match(ids, node_data$node)]
  dominant <- dominant_node_values(x$tree, full, scale_levels_with(visible_values, extra))
  out <- rep(NA_character_, max(ids))
  out[ids] <- as.character(dominant)
  out
}

# Replace the mapped column of internal nodes in the branch table by the dominant level (tip rows unchanged).
apply_dominant_branch_color <- function(x, var) {
  dominant <- dominant_branch_values(x, x$node_data, x$layout_data[[var]],
                                     var, x$branch_color$extra)
  n <- length(x$tree$tip.label)
  internal <- node_id(x, seq.int(n + 1L, n + x$tree$Nnode))
  override <- function(dat, key) {
    column <- plot_color_column(dat, var)
    if (nrow(dat) == 0L || !column %in% names(dat) || !key %in% names(dat)) {
      return(dat)
    }
    id <- dat[[key]]
    inner <- id %in% internal
    col <- dat[[column]]
    new <- as.character(col)
    new[inner] <- dominant[id[inner]]
    dat[[column]] <- if (is.factor(col)) factor(new, levels = levels(col)) else new
    dat
  }
  x$segments <- override(x$segments, "node")
  x$curves <- override(x$curves, "node")
  x$arcs <- override(x$arcs, "group")
  x
}
