# Local styles: clade branch colour, tip label colour and branch curvature. Each is stored as an independent rule in the object
# without rewriting the existing colour mappings and legends; affected layers are rebuilt in place if the skeleton or label layer is already drawn.

validate_rule_colors <- function(color, n, arg = "color") {
  if (is.null(color)) return(rep(NA_character_, n))
  if (is.logical(color) && length(color) > 0L && all(is.na(color))) {
    color <- rep(NA_character_, length(color))
  }
  if (!is.character(color) || length(color) == 0L ||
      !(length(color) == 1L || length(color) == n)) {
    stop("`", arg, "` must be a character vector of length 1 or one color ",
         "per selection.", call. = FALSE)
  }
  color <- rep_len(color, n)
  for (col in color[!is.na(color)]) validate_static_color(col, arg = arg)
  color
}

#' Color selected clades
#'
#' Set branch colors for individual tips or entire clades.
#'
#' @param x A `taijitree` object.
#' @param node Node numbers for clades or individual tips.
#' @param tips Tip labels identifying an MRCA, or a list of such vectors.
#' @param color One color or one per selection, with `NULL` or `NA` clearing
#'   colors.
#' @param reset Whether to clear all colors when no selection is given.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_clade_color(tips = c("E", "O"), color = "red")
#'
#' @export
adjust_clade_color <- function(x, node = NULL, tips = NULL, color = NULL,
                               reset = FALSE) {
  check_taijitree(x)
  if (!is.logical(reset) || length(reset) != 1L || is.na(reset)) {
    stop("`reset` must be TRUE or FALSE.", call. = FALSE)
  }
  if (reset && is.null(node) && is.null(tips)) {
    x$clade_colors <- NULL
  } else {
    nodes <- resolve_edit_nodes(x$tree, node, tips, internal = FALSE,
                                caller = "adjust_clade_color()")
    colors <- validate_rule_colors(color, length(nodes))
    rules <- x$clade_colors
    if (is.null(rules)) {
      rules <- data.frame(node = integer(0), color = character(0),
                          stringsAsFactors = FALSE)
    }
    rules <- rules[!rules$node %in% nodes, , drop = FALSE]
    set <- !is.na(colors)
    if (any(set)) {
      rules <- rbind(rules, data.frame(node = nodes[set], color = colors[set],
                                       stringsAsFactors = FALSE))
    }
    rownames(rules) <- NULL
    x$clade_colors <- rules
  }
  if (isTRUE(x$has_tree)) x <- redraw_branches(x, relayout = FALSE)
  x
}

build_tip_label_layers <- function(build, colors, renamed = NULL) {
  tips <- build$tips
  hit <- if (length(colors) > 0L) {
    !is.na(match(tips$label, names(colors)))
  } else {
    rep(FALSE, nrow(tips))
  }
  make <- function(dat, mapping, args) {
    dat$label <- display_tip_labels(dat$label, renamed)
    do.call(build$geom, c(list(data = dat, mapping = mapping), args))
  }
  if (!any(hit)) return(list(make(tips, build$mapping, build$args)))
  base <- tips
  base$label[hit] <- NA_character_
  out <- list(make(base, build$mapping, c(build$args, list(na.rm = TRUE))))
  assigned <- unname(colors[tips$label])
  static_args <- build$args[setdiff(names(build$args), c("color", "colour"))]
  per_row <- function(a, rows) {
    if (is.atomic(a) && length(a) == nrow(tips) && nrow(tips) > 1L) a[rows] else a
  }
  for (col in unique(assigned[hit])) {
    rows <- hit & assigned == col
    out[[length(out) + 1L]] <- make(tips[rows, , drop = FALSE],
                                    build$plain_mapping,
                                    c(lapply(static_args, per_row, rows = rows),
                                      list(color = col)))
  }
  out
}

# Replace layers first..last by new; the record indices of later layers move accordingly.
splice_layers <- function(x, first, last, new) {
  layers <- x$plot$layers
  x$plot$layers <- c(layers[seq_len(first - 1L)], new,
                     layers[seq_along(layers) > last])
  delta <- length(new) - (last - first + 1L)
  if (delta != 0L) x <- shift_layer_indices_after(x, last, delta)
  x
}

rebuild_tip_labels <- function(x) {
  for (i in seq_along(x$layers)) {
    entry <- x$layers[[i]]
    if (!identical(entry$type, "tip_labels")) next
    p <- entry$params
    new <- build_tip_label_layers(p$build, x$tip_label_colors, x$tip_label_names)
    first <- p$layer_span[1L]
    x <- splice_layers(x, first, p$layer_span[2L], new)
    p$layer <- new[[1L]]
    p$layer_index <- first
    p$layer_span <- c(first, first + length(new) - 1L)
    x$layers[[i]]$params <- p
    x$tip_label_params <- p
    if (isTRUE(p$align) && identical(p$label_margin, "auto")) {
      shown <- display_tip_labels(p$build$tips$label, x$tip_label_names)
      margin_mm <- measure_tip_label_margin(
        shown, p$build$args$size * ggplot2::.pt, p$build$args$family,
        p$build$args$fontface)
      x <- suppressMessages(apply_tip_label_margin(x, margin_mm))
    }
  }
  x
}

#' Color selected tip labels
#'
#' Set label colors for individual tips or entire clades.
#'
#' @param x A `taijitree` object.
#' @param label Exact tip labels.
#' @param node Internal node numbers.
#' @param tips Tip labels identifying an MRCA, or a list of such vectors.
#' @param color One color or one per selection, with `NULL` or `NA` clearing
#'   colors.
#' @param reset Whether to clear all colors when no selection is given.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_tip_labels() |>
#'   adjust_tip_label_color(label = "E", color = "red")
#'
#' @export
adjust_tip_label_color <- function(x, label = NULL, node = NULL, tips = NULL,
                                   color = NULL, reset = FALSE) {
  check_taijitree(x)
  if (!is.logical(reset) || length(reset) != 1L || is.na(reset)) {
    stop("`reset` must be TRUE or FALSE.", call. = FALSE)
  }
  rules <- x$tip_label_colors
  if (is.null(rules)) rules <- character(0)
  if (reset && is.null(label) && is.null(node) && is.null(tips)) {
    rules <- character(0)
  } else {
    if (!is.null(label)) {
      if (!is.null(node) || !is.null(tips)) {
        stop("Use only one of `label`, `node` or `tips`.", call. = FALSE)
      }
      if (!is.character(label) || length(label) == 0L || anyNA(label)) {
        stop("`label` must be tip labels.", call. = FALSE)
      }
      missing <- setdiff(label, x$tree$tip.label)
      if (length(missing) > 0L) {
        stop("`label` not found in the tree: ",
             paste(utils::head(missing, 5L), collapse = ", "), call. = FALSE)
      }
      groups <- as.list(unique(label))
    } else {
      clades <- resolve_edit_nodes(x$tree, node, tips, internal = TRUE,
                                   caller = "adjust_tip_label_color()")
      kids <- tree_child_index(x$tree)
      n <- length(x$tree$tip.label)
      groups <- lapply(clades, function(nd) {
        members <- descendant_nodes(x$tree, nd, kids = kids)
        x$tree$tip.label[members[members <= n]]
      })
    }
    colors <- validate_rule_colors(color, length(groups))
    for (i in seq_along(groups)) {
      rules <- rules[!names(rules) %in% groups[[i]]]
      if (!is.na(colors[i])) {
        rules <- c(rules, stats::setNames(rep(colors[i], length(groups[[i]])),
                                          groups[[i]]))
      }
    }
  }
  x$tip_label_colors <- rules
  if (any(vapply(x$layers, function(e) identical(e$type, "tip_labels"),
                 logical(1)))) {
    x <- rebuild_tip_labels(x)
  }
  x
}

curvature_layouts <- c("rectangular", "dendrogram", "roundrect", "ellipse")

check_curvature_layout <- function(curvature, layout) {
  if (curvature > 0 && !layout %in% curvature_layouts) {
    stop("Branch curvature is available for the ",
         paste(curvature_layouts, collapse = ", "), " layouts, not for \"",
         layout, "\".", call. = FALSE)
  }
  invisible(TRUE)
}

#' Adjust branch curvature
#'
#' Smooth branch corners in the tree layout.
#'
#' @param x A `taijitree` object.
#' @param curvature Curvature between 0 and 1.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_branch_curvature(0.5)
#'
#' @export
adjust_branch_curvature <- function(x, curvature = 0) {
  check_taijitree(x)
  if (!is.numeric(curvature) || length(curvature) != 1L || is.na(curvature) ||
      curvature < 0 || curvature > 1) {
    stop("`curvature` must be a single number between 0 and 1.", call. = FALSE)
  }
  if (isTRUE(x$has_tree)) check_curvature_layout(curvature, x$layout)
  x$branch_curvature <- curvature
  if (isTRUE(x$has_tree)) x <- redraw_branches(x)
  x
}
