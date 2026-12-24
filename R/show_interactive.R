# Downstream tips of each node: accumulate the tip sets of children in postorder; returns a list indexed by node number.
descendant_tips <- function(tree) {
  n_tip <- length(tree$tip.label)
  n_node <- tree$Nnode
  total <- n_tip + n_node

  desc <- vector("list", total)
  for (i in seq_len(n_tip)) desc[[i]] <- i

  edge <- ape::reorder.phylo(tree, "postorder")$edge
  for (e in seq_len(nrow(edge))) {
    parent <- edge[e, 1]
    child <- edge[e, 2]
    desc[[parent]] <- c(desc[[parent]], desc[[child]])
  }
  desc
}

# Truncated to "a, b, c ... (N total)" beyond max_tips.
format_tip_labels <- function(labels, max_tips) {
  n <- length(labels)
  if (n == 0) return("<none>")
  if (n <= max_tips) return(paste(labels, collapse = ", "))
  paste0(paste(labels[seq_len(max_tips)], collapse = ", "),
         " ... (", n, " total)")
}

build_tooltip <- function(nodes, fields, desc, tree, max_tips) {
  parts <- lapply(fields, function(f) {
    if (f == "n_tips") {
      val <- vapply(desc[as.character(nodes$node)], length, integer(1))
      paste0("n_tips=", val)
    } else if (f == "tip_labels") {
      val <- vapply(nodes$node, function(nd) {
        format_tip_labels(tree$tip.label[desc[[as.character(nd)]]], max_tips)
      }, character(1))
      paste0("tips: ", val)
    } else {
      col <- nodes[[f]]
      if (f == "branch.length") col <- round(col, 2)
      # NA is shown as <none>.
      col <- ifelse(is.na(col), "<none>", as.character(col))
      paste0(f, "=", col)
    }
  })
  do.call(function(...) paste(..., sep = " | "), parts)
}

# Collect the node numbers of drawn points; they serve directly as hover targets.
covered_nodes <- function(plot) {
  covered <- integer(0)
  for (ly in plot$layers) {
    is_point <- inherits(ly$geom, "GeomPoint")
    has_node <- is.data.frame(ly$data) && "node" %in% names(ly$data)
    if (is_point && has_node) covered <- c(covered, ly$data$node)
  }
  unique(covered)
}

#' Display tree tooltips
#'
#' Explore node annotations by hovering over an interactive tree.
#'
#' @param x A `taijitree` object.
#' @param ... Unquoted annotation columns to include in tooltips.
#' @param max_tips Maximum number of descendant tip labels per tooltip.
#' @param target_size Size of additional hover targets.
#' @param target_alpha Hover target opacity between 0 and 1.
#' @param target_color Hover target color.
#' @param zoom_max Maximum zoom factor.
#' @param width_svg SVG width in inches.
#' @param height_svg SVG height in inches.
#' @param options Optional list of additional widget settings.
#'
#' @return An interactive tree widget.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> show_interactive()
#'
#' @export
show_interactive <- function(x, ...,
                             max_tips = 5,
                             target_size = 2,
                             target_alpha = 0.3,
                             target_color = "grey50",
                             zoom_max = 10,
                             width_svg = NULL,
                             height_svg = NULL,
                             options = NULL) {
  check_taijitree(x)
  if (!requireNamespace("ggiraph", quietly = TRUE)) {
    stop("`show_interactive()` needs the 'ggiraph' package. ",
         "Install it with install.packages(\"ggiraph\").", call. = FALSE)
  }

  dots <- eval(substitute(alist(...)))
  fields <- vapply(dots, deparse, character(1))
  if (length(fields) == 0) fields <- c("node", "label", "branch.length")

  available <- c(colnames(x$layout_data), "n_tips", "tip_labels")
  bad <- setdiff(fields, available)
  if (length(bad) > 0) {
    stop("Unknown tooltip field(s): ", paste(bad, collapse = ", "),
         ". Available: ", paste(available, collapse = ", "), ".",
         call. = FALSE)
  }

  # Computed only when n_tips / tip_labels are needed.
  desc <- NULL
  if (any(fields %in% c("n_tips", "tip_labels"))) {
    desc <- descendant_tips(x$tree)[node_index_of(x, x$layout_data$node)]
    names(desc) <- x$layout_data$node
  }

  nodes <- x$layout_data
  nodes$.tooltip <- build_tooltip(nodes, fields, desc, x$tree, max_tips)
  nodes$.data_id <- as.character(nodes$node)

  # Nodes with points get fully transparent targets, other nodes semi-transparent ones.
  covered <- covered_nodes(x$plot)
  is_covered <- nodes$node %in% covered
  reused <- nodes[is_covered, ]
  filled <- nodes[!is_covered, ]

  p <- x$plot
  if (nrow(reused) > 0) {
    p <- p + ggiraph::geom_point_interactive(
      data = reused,
      mapping = ggplot2::aes(
        x = .data$x, y = .data$y,
        tooltip = .data[[".tooltip"]],
        data_id = .data[[".data_id"]]
      ),
      size = target_size,
      alpha = 0
    )
  }
  if (nrow(filled) > 0) {
    p <- p + ggiraph::geom_point_interactive(
      data = filled,
      mapping = ggplot2::aes(
        x = .data$x, y = .data$y,
        tooltip = .data[[".tooltip"]],
        data_id = .data[[".data_id"]]
      ),
      size = target_size,
      alpha = target_alpha,
      color = target_color
    )
  }

  default_options <- list(
    ggiraph::opts_sizing(rescale = TRUE),
    ggiraph::opts_zoom(min = 0.7, max = zoom_max),
    ggiraph::opts_toolbar(position = "topleft", saveaspng = FALSE),
    ggiraph::opts_tooltip(use_fill = TRUE)
  )
  # User options are appended last; for options of the same type the later one wins.
  girafe_options <- if (is.null(options)) default_options else
    c(default_options, options)

  args <- list(ggobj = p, options = girafe_options)
  if (!is.null(width_svg)) args$width_svg <- width_svg
  if (!is.null(height_svg)) args$height_svg <- height_svg
  do.call(ggiraph::girafe, args)
}
