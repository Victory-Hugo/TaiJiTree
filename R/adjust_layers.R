# width/height NA removes the absolute size and returns to a scalable panel.
.panel_size_theme <- function(width, height, unit) {
  panel_widths <- if (!is.na(width)) ggplot2::unit(width, unit) else NULL
  panel_heights <- if (!is.na(height)) ggplot2::unit(height, unit) else NULL

  ggplot2::theme(
    panel.widths = panel_widths,
    panel.heights = panel_heights
  )
}

# Replacing the base theme resets panel.widths/heights, so this function must be applied again after a theme change; all layouts are treated alike.
reapply_panel_size <- function(x) {
  .panel_size_theme(x$width, x$height, x$unit)
}

validate_plot_size <- function(value, arg) {
  if (is.null(value)) {
    return(value)
  }
  if (length(value) == 1 && is.na(value)) {
    return(NA_real_)
  }
  if (!is.numeric(value) || length(value) != 1 ||
      (!is.na(value) && value < 0)) {
    stop("`", arg, "` must be NULL, NA, or a single non-negative number.",
         call. = FALSE)
  }
  value
}

validate_plot_unit <- function(unit) {
  if (is.null(unit)) {
    return(unit)
  }
  if (!is.character(unit) || length(unit) != 1 || is.na(unit)) {
    stop("`unit` must be NULL or a single grid unit name.", call. = FALSE)
  }
  tryCatch(
    ggplot2::unit(1, unit),
    error = function(e) {
      stop("`unit` must be a valid grid unit name.", call. = FALSE)
    }
  )
  unit
}

validate_legend_position <- function(position) {
  choices <- c("right", "left", "bottom", "top", "none")
  if (!is.character(position) || length(position) != 1 ||
      is.na(position) || !position %in% choices) {
    stop("`position` must be one of \"right\", \"left\", \"bottom\", ",
         "\"top\", or \"none\".", call. = FALSE)
  }
  position
}

validate_legend_shift <- function(value, arg) {
  if (!is.numeric(value) || length(value) != 1 ||
      is.na(value) || !is.finite(value)) {
    stop("`", arg, "` must be a single finite number in millimetres.",
         call. = FALSE)
  }
  value
}

legend_shift_margin <- function(hjust, vjust) {
  top <- if (vjust < 0) abs(vjust) else 0
  right <- if (hjust < 0) abs(hjust) else 0
  bottom <- if (vjust > 0) vjust else 0
  left <- if (hjust > 0) hjust else 0

  ggplot2::margin(top, right, bottom, left, unit = "mm")
}

taijitree_mapped_aesthetics <- function(plot) {
  layer_aes <- unlist(lapply(plot$layers, function(layer) {
    names(layer$mapping)
  }), use.names = FALSE)
  unique(c(names(plot$mapping), layer_aes))
}

# A phylo object has no extra annotations; return an empty node table.
extract_treedata_node_data <- function(tree) {
  if (!inherits(tree, "treedata")) {
    return(data.frame(node = integer(0), stringsAsFactors = FALSE))
  }

  dat <- as.data.frame(treeio::as_tibble(tree))
  if (!"node" %in% names(dat)) {
    return(data.frame(node = integer(0), stringsAsFactors = FALSE))
  }

  dat <- dat[!is.na(dat$node), , drop = FALSE]
  dat$node <- as.integer(dat$node)
  dat <- dat[!duplicated(dat$node), , drop = FALSE]
  rownames(dat) <- NULL
  rename_conflicting_extra_cols(dat, "node", c("x", "y", "r", "theta", .collapse_fields),
                                c(".tree", ".extra"))$data
}

unused_plot_column <- function(data, name) {
  if (!name %in% names(data)) return(name)
  utils::tail(make.unique(c(names(data), name)), 1L)
}

# Merge treedata annotations by node; the layout's own columns take precedence.
merge_node_data <- function(data, node_data, key = "node") {
  if (is.null(node_data) || nrow(node_data) == 0 ||
      !"node" %in% names(node_data)) {
    return(data)
  }

  extra_cols <- setdiff(names(node_data), names(data))
  if (length(extra_cols) == 0) {
    return(data)
  }

  if (!key %in% names(data)) return(data)
  idx <- match(data[[key]], node_data$node)
  for (col in extra_cols) {
    data[[col]] <- if (col == "node") data[[key]] else node_data[[col]][idx]
  }
  data
}

# Cladogram branch lengths: tips all end at the far right and an internal node is one step closer to the root than its deepest child.
set_cladogram_branch_length <- function(tree) {
  parent <- tree$edge[, 1]
  child <- tree$edge[, 2]
  post <- ape::reorder.phylo(tree, "postorder")$edge
  height <- numeric(length(tree$tip.label) + tree$Nnode)
  for (i in seq_len(nrow(post))) {
    h <- height[post[i, 2]] + 1
    if (h > height[post[i, 1]]) height[post[i, 1]] <- h
  }
  tree$edge.length <- height[parent] - height[child]
  tree
}

branch_length_error <- function() {
  stop(
    "`branch.length` must be \"branch.length\", \"none\", a single ",
    "non-negative number, or a numeric branch annotation column for ",
    "`treeio::treedata` objects.",
    call. = FALSE
  )
}

set_phylo_branch_length <- function(tree, branch.length) {
  if (is.character(branch.length)) {
    if (length(branch.length) > 1) {
      branch.length <- branch.length[1]
    }

    if (inherits(tree, "treedata")) {
      if (branch.length == "none") {
        phylo <- treeio::as.phylo(tree)
        return(set_cladogram_branch_length(phylo))
      }
      set_branch_length <- utils::getFromNamespace("set_branch_length",
                                                   "treeio")
      tree <- tryCatch(
        set_branch_length(tree, branch.length),
        error = function(e) {
          stop("Invalid `branch.length`: ", conditionMessage(e),
               call. = FALSE)
        }
      )
      return(treeio::as.phylo(tree))
    }

    if (!inherits(tree, "phylo")) {
      stop("`tree` must be an `ape::phylo` or `treeio::treedata` object.",
           call. = FALSE)
    }
    if (!branch.length %in% c("branch.length", "none")) {
      branch_length_error()
    }
    branch.length <- match.arg(branch.length, c("branch.length", "none"))
    if (branch.length == "branch.length") {
      return(tree)
    }
    return(set_cladogram_branch_length(tree))
  }

  if (inherits(tree, "treedata")) {
    tree <- treeio::as.phylo(tree)
  }
  if (!inherits(tree, "phylo")) {
    stop("`tree` must be an `ape::phylo` or `treeio::treedata` object.",
         call. = FALSE)
  }
  if (!is.numeric(branch.length) || length(branch.length) != 1 ||
      is.na(branch.length) || branch.length < 0) {
    branch_length_error()
  }

  tree$edge.length <- rep(branch.length, nrow(tree$edge))
  tree
}

standardize_branch_linetype <- function(type) {
  if (is.numeric(type)) {
    if (length(type) != 1 || is.na(type) || !type %in% 0:6) {
      stop("`type` must be one of 0:6 or a supported line type name.",
           call. = FALSE)
    }
    return(type)
  }

  if (!is.character(type)) {
    stop("`type` must be one of 0:6 or a supported line type name.",
         call. = FALSE)
  }

  choices <- c("solid", "dash", "dashed", "dot", "dotted", "dotdash",
               "longdash", "twodash", "blank", "none")
  if (length(type) != 1 || is.na(type) || !type %in% choices) {
    stop("`type` must be one of 0:6 or a supported line type name.",
         call. = FALSE)
  }
  switch(type,
    solid = "solid",
    dash = "dashed",
    dashed = "dashed",
    dot = "dotted",
    dotted = "dotted",
    dotdash = "dotdash",
    longdash = "longdash",
    twodash = "twodash",
    blank = "blank",
    none = "blank"
  )
}

#' Set branch line type
#'
#' Change the line pattern of existing branches.
#'
#' @param x A `taijitree` object with a tree layer.
#' @param type Numeric or named line type.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_branch_line("dashed")
#'
#' @export
adjust_branch_line <- function(x, type = c("solid", "dash", "dot", "dotdash",
                                           "longdash", "twodash", "blank")) {
  check_taijitree(x)
  if (!isTRUE(x$has_tree) || is.null(x$branch_layers) ||
      length(x$branch_layers) == 0) {
    stop("`adjust_branch_line()` requires an existing tree skeleton. ",
         "Call `add_tree()` or another `add_*_tree()` first.",
         call. = FALSE)
  }

  if (is.character(type) && length(type) > 1) {
    type <- match.arg(type)
  }
  linetype <- standardize_branch_linetype(type)
  for (idx in x$branch_layers) {
    aes_params <- x$plot$layers[[idx]]$aes_params
    aes_params$linetype <- linetype
    x <- set_layer_fields(x, idx, aes_params = aes_params)
  }
  x$branch_linetype <- linetype
  x
}

#' Resize the plot panel
#'
#' Change physical dimensions of the tree plot panel.
#'
#' @param x A `taijitree` object.
#' @param width Panel width, `NULL` to retain it, or `NA` for flexible sizing.
#' @param height Panel height, `NULL` to retain it, or `NA` for flexible
#'   sizing.
#' @param unit Measurement unit or `NULL` to retain the current unit.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_size(width = 80)
#'
#' @export
adjust_size <- function(x, width = NULL, height = NULL, unit = NULL) {
  check_taijitree(x)

  width <- validate_plot_size(width, "width")
  height <- validate_plot_size(height, "height")
  unit <- validate_plot_unit(unit)

  if (!is.null(width)) {
    x$width <- width
  }
  if (!is.null(height)) {
    x$height <- height
  }
  if (!is.null(unit)) {
    x$unit <- unit
  }

  x$plot <- x$plot + reapply_panel_size(x)
  x$size_adjusted <- TRUE
  x
}

# ggplot layers and the scale list are ggproto environments shared by every copy of a plot; edits go to a fresh child (layers)
# or a cloned list (scales) so the plot the copy came from keeps its own state.
# ggproto() reads its parent lazily: a parent given as `scales[[i]]` or a loop variable would resolve to whatever that expression
# holds when first used, so children are always made from a forced value.
ggproto_child <- function(parent, ...) {
  force(parent)
  ggplot2::ggproto(NULL, parent, ...)
}

set_layer_fields <- function(x, i, ...) {
  layer <- ggproto_child(x$plot$layers[[i]])
  fields <- list(...)
  for (name in names(fields)) layer[[name]] <- fields[[name]]
  x$plot$layers[[i]] <- layer
  x
}

own_scales <- function(x) {
  x$plot$scales <- x$plot$scales$clone()
  x
}

#' Set a legend title
#'
#' Change legend title text and its appearance.
#'
#' @param x A `taijitree` object.
#' @param title Legend title or `NULL` to remove it.
#' @param fontsize Font size in points.
#' @param family Font family.
#' @param face Font face, `"plain"`, `"italic"`, `"bold"`, or `"bold.italic"`.
#' @param color Legend title color.
#' @param ... Additional text styling arguments.
#' @param field Current legend title or `NULL` to target mapped aesthetics.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
#'   adjust_legend_title("Nonsynonymous substitutions")
#'
#' @export
adjust_legend_title <- function(x, title = ggplot2::waiver(),
                                fontsize = NULL, family = NULL,
                                face = NULL, color = NULL, ..., field = NULL) {
  check_taijitree(x)

  if (!is.null(field)) {
    x <- own_scales(x)
    scales <- x$plot$scales$scales
    hit <- vapply(scales, function(s) identical(s$name, field), logical(1))
    if (!any(hit)) {
      stop("No legend is titled `", field, "`.", call. = FALSE)
    }
    for (i in which(hit)) {
      x$plot$scales$scales[[i]] <- ggproto_child(scales[[i]],
                                                    name = title)
    }
    if (is.character(title) && length(title) == 1L) x$legend_titles[[field]] <- title
    mapped <- character()
  } else {
    mapped <- taijitree_mapped_aesthetics(x$plot)
    if (!inherits(title, "waiver")) {
      # Without `field` every legend takes the title: a name set on its scale (as add_*() set them) would win over
      # labs(), so the scales are renamed too. Studio gets the titles by the legends' former names.
      x <- own_scales(x)
      unkeyed <- FALSE
      renamed <- 0L
      for (i in seq_along(x$plot$scales$scales)) {
        s <- x$plot$scales$scales[[i]]
        if (inherits(s, c("ScaleContinuousPosition", "ScaleDiscretePosition"))) next
        old <- s$name
        x$plot$scales$scales[[i]] <- ggproto_child(s, name = title)
        renamed <- renamed + 1L
        if (is.character(title) && length(title) == 1L && is.character(old) && length(old) == 1L) {
          x$legend_titles[[old]] <- title
        } else {
          unkeyed <- TRUE
        }
      }
      if (unkeyed || renamed == 0L) x$legend_title_unscoped <- TRUE
    }
  }
  legend_aes <- c("colour", "color", "fill", "size", "shape", "linetype",
                  "alpha")
  used_aes <- intersect(legend_aes, mapped)
  if (length(used_aes) > 0) {
    used_aes[used_aes == "colour"] <- "color"
    used_aes <- unique(used_aes)
    labs_args <- stats::setNames(rep(list(title), length(used_aes)), used_aes)
    x$plot <- x$plot + do.call(ggplot2::labs, labs_args)
  }
  x$plot <- x$plot +
    ggplot2::theme(
      legend.title = ggplot2::element_text(
        size = fontsize,
        family = family,
        face = face,
        colour = color,
        ...
      )
    )
  style <- Filter(Negate(is.null), list(fontsize = fontsize, family = family,
                                        face = face, color = color))
  if (length(style) > 0) x$legend_title_style <- utils::modifyList(x$legend_title_style %||% list(), style)
  x
}

#' Position plot legends
#'
#' Place legends around the plot panel and adjust their offsets.
#'
#' @param x A `taijitree` object.
#' @param position Legend location, `"right"`, `"left"`, `"top"`, `"bottom"`,
#'   or `"none"`.
#' @param hjust Horizontal shift in millimeters, positive to the right.
#' @param vjust Vertical shift in millimeters, positive upward.
#' @param relative Horizontal and vertical shifts as fractions of panel width
#'   and height.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
#'   adjust_legend_position("bottom")
#'
#' @export
adjust_legend_position <- function(x, position = "right", hjust = 0,
                                   vjust = 0, relative = c(0, 0)) {
  check_taijitree(x)
  position <- validate_legend_position(position)
  hjust <- validate_legend_shift(hjust, "hjust")
  vjust <- validate_legend_shift(vjust, "vjust")

  # Record the position set by the user so automatic colouring does not overwrite it; only the position changes, not the legend appearance.
  if (!is.numeric(relative) || length(relative) != 2L || any(!is.finite(relative))) {
    stop("`relative` must contain two finite numbers.", call. = FALSE)
  }
  x$legend_relative <- unname(relative)
  factor <- switch(x$unit %||% "mm", mm = 1, cm = 10, `in` = 25.4)
  effective_h <- hjust + relative[1] * x$width * factor
  effective_v <- vjust + relative[2] * x$height * factor
  x$legend_position <- position
  x$legend_shift <- c(hjust = hjust, vjust = vjust)
  x$plot <- x$plot +
    ggplot2::theme(
      legend.position = position,
      legend.box.margin = legend_shift_margin(effective_h, effective_v)
    )
  x
}

# The scale's guide with its `order` set. A guide object keeps its other settings
# (new-scale aesthetics such as colour_ggnewscale_1 need their own available_aes).
guide_with_order <- function(scale, order) {
  guide <- scale$guide
  if (inherits(guide, "Guide")) {
    return(ggproto_child(guide, params = utils::modifyList(guide$params, list(order = order))))
  }
  aes <- scale$aesthetics[1]
  if (identical(guide, "colourbar") || identical(guide, "colorbar")) {
    return(ggplot2::guide_colourbar(order = order, available_aes = aes))
  }
  ggplot2::guide_legend(order = order)
}

#' Configure a legend
#'
#' Set visibility and display order for a mapped variable.
#'
#' @param x A `taijitree` object.
#' @param field Mapped variable identifying the legend.
#' @param show Whether to show the legend.
#' @param order Positive integer specifying legend order.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
#'   adjust_legend_guide("dN", show = FALSE)
#'
#' @export
adjust_legend_guide <- function(x, field, show = TRUE, order = NULL) {
  check_taijitree(x)
  if (!is.character(field) || length(field) != 1L || is.na(field)) {
    stop("`field` must be a single variable name.", call. = FALSE)
  }
  if (!is.logical(show) || length(show) != 1L || is.na(show)) {
    stop("`show` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.null(order) &&
      (!is.numeric(order) || length(order) != 1L || is.na(order) ||
       order < 1 || order != round(order))) {
    stop("`order` must be a positive whole number.", call. = FALSE)
  }
  x <- own_scales(x)
  scales <- x$plot$scales$scales
  hit <- which(vapply(scales, function(s) identical(as.character(s$name)[1], field), logical(1)))
  if (length(hit) == 0L) {
    stop("No legend is titled `", field, "`.", call. = FALSE)
  }
  for (i in hit) {
    s <- scales[[i]]
    guide <- if (!show) {
      "none"
    } else if (is.null(order)) {
      s$guide
    } else {
      guide_with_order(s, order)
    }
    x$plot$scales$scales[[i]] <- ggproto_child(s, guide = guide)
  }
  x$legend_hidden <- if (show) setdiff(x$legend_hidden, field) else union(x$legend_hidden, field)
  # Shown by name (not just reordered): TaiJiTree Studio then keeps it on even when it has many categories.
  if (!show) x$legend_shown <- setdiff(x$legend_shown, field)
  if (show && is.null(order)) x$legend_shown <- union(x$legend_shown, field)
  if (show && !is.null(order)) x$legend_order[[field]] <- as.integer(order)
  x
}

#' Style plot legends
#'
#' Adjust legend font size and spacing.
#'
#' @param x A `taijitree` object.
#' @param text_size Legend font size in points.
#' @param spacing Space between legends in points.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
#'   adjust_legend_style(text_size = 10)
#'
#' @export
adjust_legend_style <- function(x, text_size = NULL, spacing = NULL) {
  check_taijitree(x)
  if (!is.null(text_size) && (!is.numeric(text_size) || length(text_size) != 1L || is.na(text_size) || text_size <= 0)) {
    stop("`text_size` must be a positive number.", call. = FALSE)
  }
  if (!is.null(spacing) && (!is.numeric(spacing) || length(spacing) != 1L || is.na(spacing) || spacing < 0)) {
    stop("`spacing` must be a non-negative number.", call. = FALSE)
  }
  if (!is.null(text_size)) {
    x$plot <- x$plot + ggplot2::theme(legend.text = ggplot2::element_text(size = text_size))
    x$legend_text_size <- text_size
  }
  if (!is.null(spacing)) {
    x$plot <- x$plot + ggplot2::theme(
      legend.spacing.x = grid::unit(spacing, "pt"),
      legend.spacing.y = grid::unit(spacing, "pt")
    )
    x$legend_spacing <- spacing
  }
  x
}

#' Set the tree theme
#'
#' Control the panel background, axes, and text.
#'
#' @param x A `taijitree` object.
#' @param preset Tree theme.
#' @param bgcolor Plot panel background color.
#' @param fgcolor Axis, tick, and text color.
#' @param fontsize Font size in points.
#' @param ... Additional theme settings.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_tree_theme("tree2")
#'
#' @export
adjust_tree_theme <- function(x, preset = c("void", "tree2", "dendrogram"),
                              bgcolor = "white", fgcolor = "black",
                              fontsize = 7, ...) {
  check_taijitree(x)
  preset <- match.arg(preset)

  # Only layouts whose x axis is branch distance support the axis preset; others fall back to void.
  if (!x$layout %in% c("rectangular", "slanted", "ellipse", "roundrect") &&
      preset != "void") {
    message("adjust_tree_theme(): the distance axis of preset '", preset,
            "' is meaningless for the '", x$layout,
            "' layout; using 'void' instead.")
    preset <- "void"
  }

  base <- switch(preset,
    void = ggplot2::theme_void(),
    tree2 = ggplot2::theme_bw(),
    dendrogram = ggplot2::theme_bw()
  )

  bg <- ggplot2::element_rect(fill = bgcolor, colour = bgcolor)
  detail <- switch(preset,
    void = ggplot2::theme(
      panel.background = bg,
      plot.background = bg
    ),
    tree2 = ggplot2::theme(
      panel.grid = ggplot2::element_blank(),
      panel.border = ggplot2::element_blank(),
      panel.background = bg,
      axis.line.x = ggplot2::element_line(colour = fgcolor),
      axis.ticks.x = ggplot2::element_line(colour = fgcolor),
      axis.text.x = ggplot2::element_text(colour = fgcolor),
      axis.title.x = ggplot2::element_text(colour = fgcolor),
      axis.line.y = ggplot2::element_blank(),
      axis.ticks.y = ggplot2::element_blank(),
      axis.text.y = ggplot2::element_blank(),
      axis.title.y = ggplot2::element_blank()
    ),
    dendrogram = ggplot2::theme(
      panel.grid = ggplot2::element_blank(),
      panel.border = ggplot2::element_rect(colour = fgcolor, fill = NA),
      panel.background = bg,
      axis.line.x = ggplot2::element_line(colour = fgcolor),
      axis.ticks.x = ggplot2::element_line(colour = fgcolor),
      axis.text.x = ggplot2::element_text(colour = fgcolor),
      axis.title.x = ggplot2::element_text(colour = fgcolor),
      axis.line.y = ggplot2::element_blank(),
      axis.ticks.y = ggplot2::element_blank(),
      axis.text.y = ggplot2::element_blank(),
      axis.title.y = ggplot2::element_blank()
    )
  )

  # Axis text exists only in the axis presets; setting it under "void" would bring back the titles theme_void() hides.
  font <- if (preset == "void") {
    ggplot2::theme(text = ggplot2::element_text(size = fontsize))
  } else {
    ggplot2::theme(
      text = ggplot2::element_text(size = fontsize),
      axis.text = ggplot2::element_text(size = fontsize),
      axis.title = ggplot2::element_text(size = fontsize)
    )
  }

  x$theme_params <- list(preset = preset, bgcolor = bgcolor, fgcolor = fgcolor,
                         fontsize = fontsize, elements = names(list(...)))
  # Order of application: base -> detail/font -> fixed panel size -> user theme overrides.
  x$plot <- x$plot +
    base +
    detail +
    font +
    reapply_panel_size(x) +
    ggplot2::theme(...)
  # The layers map the internal column `x`, whose name ggplot2 would print as the axis title; an axis keeps only a title
  # the user set with labs().
  if (preset != "void" && is.null(x$plot$labels$x)) x$plot <- x$plot + ggplot2::labs(x = NULL)
  if (!is.null(x$font$family)) {
    x$plot <- x$plot + ggplot2::theme(text = ggplot2::element_text(family = family_name(x$font$family)))
  }
  x
}
