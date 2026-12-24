#' Restore a tree view
#'
#' Apply a saved interactive view to a tree.
#'
#' @param tree Source tree or plot, or `NULL` when the configuration includes
#'   the tree.
#' @param config View configuration as a JSON string or list.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' cfg <- list(layout = "rectangular", source = list(kind = "widget"))
#' apply_webgl_config(taiji_example_codeml_tree, cfg)
#'
#' @export
apply_webgl_config <- function(tree, config) {
  if (!requireNamespace("jsonlite", quietly = TRUE)) {
    stop("`apply_webgl_config()` needs the 'jsonlite' package.", call. = FALSE)
  }
  cfg <- webgl_join_columns(webgl_read_config(config))
  source <- cfg$source
  widget <- identical(source$kind, "widget")
  if (is.null(tree)) {
    # a subtree view comes from the tree its source chain started with
    origin <- source
    while (identical(origin$kind, "subtree")) origin <- origin$parent$source
    if (!is.null(origin$example)) {
      path <- system.file("extdata", origin$example, package = "taijitree")
      if (!nzchar(path)) stop("Example tree is not installed: ", origin$example, call. = FALSE)
      tree <- ape::read.tree(path)
    } else if (!is.null(origin$newick)) {
      if (!is.null(origin$format)) {
        input <- tempfile(fileext = ".tree")
        on.exit(unlink(input), add = TRUE)
        writeLines(origin$newick, input)
        tree <- taijiread_tree(input, format = origin$format, tree_index = (origin$treeIndex %||% 0L) + 1L)
      } else tree <- ape::read.tree(text = origin$newick)
    } else {
      stop("`tree` is required: the configuration does not contain the tree.", call. = FALSE)
    }
  }
  layout <- cfg$layout
  if (!layout %in% webgl_layouts) {
    stop("Unknown layout in the configuration: '", layout, "'.", call. = FALSE)
  }

  tree_input <- if (inherits(tree, "taijitree")) tree$tree else tree
  node_in <- function(x, src, ref) {
    ref <- unlist(ref)
    if (identical(src$kind, "widget")) return(as.integer(ref))
    if (identical(ref[1], ref[2])) return(node_id(x, which(x$tree$tip.label == ref[1])))
    node_id(x, ape::getMRCA(x$tree, ref))
  }
  # The data of a taijitree object passed in (its node_data), without the layout columns it already has.
  join_tree_data <- function(x) {
    own <- c("parent", "x", "y", "r", "theta", "isTip", "label", "branch.length")
    add_extra_data(x, tree$node_data[, setdiff(names(tree$node_data), own), drop = FALSE], quiet = TRUE)
  }
  # One table: read from its file (modified tables from the exported CSV next to the original), else from its copy in
  # the configuration (e.g. a table sent from R).
  join_table <- function(x, d) {
    data_file <- d$name
    if (isTRUE(d$edited)) {
      data_file <- file.path(if (!is.null(d$path)) dirname(d$path) else ".", d$editedFile)
    } else if (!is.null(d$builtin)) {
      data_file <- system.file("extdata", d$builtin, package = "taijitree")
    } else if (!is.null(d$path)) {
      data_file <- d$path
    }
    embedded <- if (!is.null(d$id)) cfg$extraData[[d$id]]
    data <- if (is.character(data_file) && file.exists(data_file)) data_file else if (!is.null(embedded)) webgl_extra_frame(embedded)
    if (is.null(data)) return(x)
    data_args <- list(x, data, quiet = TRUE)
    if (!is.null(d$dataBy)) {
      data_args$tree_by <- d$treeBy %||% "label"
      data_args$data_by <- d$dataBy
    }
    if (!is.null(d$join)) data_args$join <- d$join
    if (!is.null(d$sheet) && is.character(data)) data_args$sheet <- d$sheet
    if (!is.null(d$suffix)) data_args$suffix <- c(".tree", d$suffix)
    do.call(add_extra_data, data_args)
  }
  # The object's own data first, then each table the field references read, in order (a table joined later may have
  # clashing columns renamed). Before version 5 the object's own data stood in for the joined table.
  join_all <- function(x, joins, widget_data) {
    own <- inherits(tree, "taijitree") && !is.null(tree$node_data) && (widget_data || length(joins) > 0L)
    if (own) x <- join_tree_data(x)
    if (own && (is.null(cfg$version) || cfg$version < 5)) return(x)
    for (d in joins) x <- join_table(x, d)
    x
  }
  # Build the tree object: data joining, rerooting and rotation; subtree views first build the source view and then extract.
  build_object <- function(src, bl, joins, rotations) {
    is_widget <- identical(src$kind, "widget")
    if (identical(src$kind, "subtree")) {
      parent_data <- src$parent$data
      parent <- build_object(src$parent$source, src$parent$branchLength,
                             if (!is.null(parent_data$name)) list(parent_data) else list(), src$parent$rotations)
      x <- adjust_prune(parent, node = node_in(parent, src$parent$source, src$ref),
                        keep_collapse = !identical(src$keepCollapse, FALSE))
      for (d in joins) x <- join_table(x, d)
    } else {
      branch_args <- if (identical(bl$mode, "none")) {
        list(branch.length = "none")
      } else if (identical(bl$mode, "fixed") && is.numeric(bl$value)) {
        list(branch.length = as.numeric(bl$value))
      }
      x <- do.call(taijitree, c(list(tree_input), branch_args))
      # Node numbers of an edited object (its tables and the widget's refs use them) stay those of its input tree.
      if (inherits(tree, "taijitree")) {
        x$node_ids <- node_ids_of(tree)
        x$node_id_max <- node_id_max_of(tree)
        x <- refresh_layout_state(x)
      }
      x <- join_all(x, joins, is_widget && !is.null(src$data))
    }
    for (step in src$reroots) {
      if (identical(step$remove, "tip")) {
        x <- remove_tip(x, tips = as.character(unlist(step$tips)), keep_collapse = !identical(step$keepCollapse, FALSE))
        next
      }
      if (identical(step$remove, "keep")) {
        x <- remove_tip_except(x, tips = as.character(unlist(step$tips)), keep_collapse = !identical(step$keepCollapse, FALSE))
        next
      }
      if (identical(step$remove, "clade")) {
        keep <- !identical(step$keepCollapse, FALSE)
        if (is.numeric(unlist(step$refs))) {
          x <- remove_clade(x, node = as.integer(unlist(step$refs)), keep_collapse = keep)
        } else {
          x <- remove_clade(x, tips = lapply(step$refs, function(r) as.character(unlist(r))), keep_collapse = keep)
        }
        next
      }
      node <- node_in(x, src, step$ref)
      x <- adjust_reroot(x, node = node, branch = isTRUE(step$branch),
                         position = num_or(step$position, 0.5))
    }
    for (r in rotations) {
      x <- adjust_rotate(x, node = node_in(x, src, r$ref), times = as.integer(r$times))
    }
    x
  }
  num_or <- function(value, default) if (is.numeric(value)) as.numeric(value) else default
  x <- build_object(source, cfg$branchLength, cfg$joins, cfg$rotations)
  if (isTRUE(cfg$lostMappings)) message("Mappings whose data table is not available were skipped.")
  color_by <- function(spec) {
    out <- list(color = as.name(spec$field))
    if (!is.null(spec$palette)) out$palette <- unlist(spec$palette)
    if (!is.null(spec$naColor)) out$na_color <- spec$naColor
    out
  }
  phylo <- x$tree
  node_of <- function(ref) {
    ref <- unlist(ref)
    if (widget) return(as.integer(ref))
    if (identical(ref[1], ref[2])) return(node_id(x, which(phylo$tip.label == ref[1])))
    node_id(x, ape::getMRCA(phylo, ref))
  }

  num <- function(value, default) if (is.numeric(value)) as.numeric(value) else value %||% default
  notes <- character(0)
  args <- list(ladderize = isTRUE(source$ladderize), right = isTRUE(source$right))
  branch <- cfg$branch
  if (!is.null(branch$colorBy)) {
    args <- c(args, color_by(branch$colorBy))
    # Configs from version 3 record continuous; earlier ones generate continuous = FALSE for numeric fields.
    continuous <- branch$continuous %||% !(is.null(cfg$version) || cfg$version < 3)
    if (isTRUE(branch$numeric) && !isTRUE(continuous)) args$continuous <- FALSE
    if (isTRUE(branch$colorBy$dominant) && !isTRUE(branch$numeric)) args$internal_dominant_color <- TRUE
  } else if (!is.null(branch$color)) {
    args$color <- branch$color
  } else if (!is.null(source$color)) {
    args$color <- str2lang(source$color)
  } else if (!is.null(cfg$theme$fgcolor)) {
    args$color <- cfg$theme$fgcolor
  }
  if (identical(layout, "fan")) args$open_angle <- as.numeric(cfg$openAngle)
  line <- cfg$branchLine
  if (!is.null(line$lineend) && !identical(line$lineend, "round")) args$lineend <- line$lineend
  if (is.numeric(cfg$lineWidth)) args$linewidth <- as.numeric(cfg$lineWidth)
  collapse <- cfg$collapse
  nodes <- vapply(collapse$nodes, node_of, numeric(1))
  if (length(nodes) == 0) args$show_all_tip <- TRUE else args$collapse_nodes <- nodes
  if (!identical(collapse$shape, "max")) {
    if (identical(layout, "rectangular")) args$collapse_shape <- collapse$shape
    else notes <- c(notes, "collapse shape")
  }
  if (isTRUE(collapse$isosceles)) {
    if (identical(layout, "ape")) notes <- c(notes, "collapse isosceles")
    else args$collapse_isosceles <- TRUE
  }
  wedge <- collapse$style
  if (length(nodes) > 0 && !is.null(wedge)) {
    # Independent colour of each collapsed clade: one value per clade, in the order of collapse_nodes.
    own <- cfg$wedgeColors
    own_nodes <- vapply(own, function(w) as.numeric(node_of(w$ref)), numeric(1))
    own_of <- function(i) {
      hit <- which(own_nodes == nodes[i])
      if (length(hit) > 0) own[[hit[1]]] else list()
    }
    per_clade <- function(key, base) {
      values <- vapply(seq_along(nodes), function(i) {
        value <- own_of(i)[[key]]
        if (is.null(value)) base else value
      }, character(1))
      if (length(unique(values)) == 1L) values[1] else values
    }
    # The shared fill only counts when it was set; otherwise a clade is filled with the colours of its tips.
    shared <- collapse$styleExplicit$fill
    if (is.null(collapse$styleExplicit) && !identical(toupper(wedge$fill), "#D9D9D9")) shared <- wedge$fill
    fill <- per_clade("fill", shared %||% NA_character_)
    if (!all(is.na(fill))) args$collapse_fill_color <- fill
    by <- lapply(seq_along(nodes), function(i) {
      spec <- own_of(i)$fillBy
      if (is.null(spec)) return(NULL)
      Filter(Negate(is.null), list(column = spec$field, from = spec$from %||% "tips",
                                   summary = spec$summary, palette = if (!is.null(spec$palette)) unlist(spec$palette),
                                   na_color = spec$naColor))
    })
    if (any(!vapply(by, is.null, logical(1)))) args$collapse_fill_by <- by
    border <- per_clade("border", wedge$border)
    if (!(length(border) == 1L && identical(toupper(border), "#7F7F7F"))) args$collapse_border_color <- border
    if (!identical(as.numeric(wedge$alpha), 0.8)) args$collapse_alpha <- as.numeric(wedge$alpha)
  }
  height <- collapse$height
  if (!is.null(height$rows) || !identical(as.numeric(height$rel %||% 1), 1)) {
    notes <- c(notes, "collapse height")
  }
  if (length(collapse$clades) > 0L) {
    x$clades <- data.frame(id = vapply(collapse$clades, function(c) as.character(c$id), character(1)),
                           node = node_index_of(x, vapply(collapse$clades, function(c) as.integer(node_of(c$ref)), integer(1))),
                           collapsed = vapply(collapse$clades, function(c) isTRUE(c$collapsed), logical(1)),
                           stringsAsFactors = FALSE)
  }
  x <- eval(as.call(c(as.name(paste0("add_", layout, "_tree")), list(x), args)))
  if (is.numeric(cfg$curvature) && cfg$curvature > 0) {
    if (layout %in% c("rectangular", "dendrogram")) x <- adjust_branch_curvature(x, as.numeric(cfg$curvature))
    else notes <- c(notes, "curvature")
  }
  clade_colors <- cfg$cladeColors
  for (color in unique(vapply(clade_colors, function(r) as.character(r$color), character(1)))) {
    hit <- Filter(function(r) identical(as.character(r$color), color), clade_colors)
    x <- adjust_clade_color(x, node = vapply(hit, function(r) as.numeric(node_of(r$ref)), numeric(1)),
                            color = color)
  }
  for (rule in cfg$tipLabelColors) {
    color <- if (is.null(rule$color)) NULL else as.character(rule$color)
    x <- if (!is.null(rule$labels)) {
      adjust_tip_label_color(x, label = as.character(unlist(rule$labels)), color = color)
    } else {
      adjust_tip_label_color(x, node = as.numeric(node_of(rule$ref)), color = color)
    }
  }
  rename <- cfg$rename
  if (!is.null(rename)) {
    table <- cfg$extraData[[rename$table]]
    if (is.null(table)) stop("The configuration does not contain table `", rename$table, "`.", call. = FALSE)
    x <- adjust_rename_label(x, webgl_extra_frame(table), id = rename$id, name = rename$name)
  }
  if (!is.null(line$linetype) && !identical(line$linetype, "solid")) x <- adjust_branch_line(x, line$linetype)
  theme <- cfg$theme
  if (!is.null(theme) && (!identical(theme$preset, "void") || !identical(toupper(theme$bgcolor %||% "#FFFFFF"), "#FFFFFF") ||
                          !identical(toupper(theme$fgcolor %||% "#000000"), "#000000") || !identical(as.numeric(theme$fontsize %||% 7), 7))) {
    x <- suppressMessages(adjust_tree_theme(x, theme$preset %||% "void", bgcolor = theme$bgcolor %||% "white",
                                            fgcolor = theme$fgcolor %||% "black", fontsize = as.numeric(theme$fontsize %||% 7)))
  }
  if (!is.null(theme$fgcolor) && !identical(toupper(theme$fgcolor), "#000000")) {
    x$plot <- x$plot + ggplot2::theme(
      legend.text = ggplot2::element_text(colour = theme$fgcolor),
      legend.title = ggplot2::element_text(colour = theme$fgcolor),
      legend.background = ggplot2::element_rect(fill = theme$bgcolor, colour = NA),
      legend.key = ggplot2::element_rect(fill = theme$bgcolor, colour = NA)
    )
  }
  orientation <- cfg$orientation
  if (!is.null(orientation) && (!identical(as.numeric(orientation$angle %||% 0) %% 360, 0) ||
                                !identical(orientation$mirror %||% "none", "none"))) {
    x <- adjust_tree_rotation(x, angle = as.numeric(orientation$angle %||% 0), mirror = orientation$mirror %||% "none")
  }
  panel <- cfg$panel
  if (!is.null(panel)) {
    x <- adjust_size(x, width = panel$width %||% NA, height = panel$height %||% NA, unit = panel$unit %||% "mm")
  }

  font <- cfg$font
  if (!is.null(font)) {
    font_args <- Filter(Negate(is.null), list(
      family = if (!identical(font$family, "sans")) font$family, fontsize = if (is.numeric(font$size)) as.numeric(font$size),
      color = font$color, bold = if (isTRUE(font$bold)) TRUE, italic = if (isTRUE(font$italic)) TRUE))
    if (length(font_args) > 0L) x <- do.call(adjust_font, c(list(x), font_args))
  }
  # Layer font: pass only the items set on the layer; font size "auto" follows the global setting and is not passed explicitly.
  text_args <- function(st) {
    out <- Filter(Negate(is.null), list(
      fontsize = if (is.numeric(st$fontsize)) as.numeric(st$fontsize),
      font_family = st$family, bold = st$bold, italic = st$italic))
    out
  }

  color_arg <- function(st) {
    if (!is.null(st$colorBy)) return(color_by(st$colorBy))
    list(color = if (isTRUE(st$mapped)) str2lang(st$color) else st$color %||% "black")
  }
  # The rows a point or label layer draws, by node: its R code (`codeData`) may name columns the rebuilt tree lacks.
  subset_arg <- function(st) {
    if (is.null(st$nodes)) return(NULL)
    ids <- as.integer(unlist(lapply(st$nodes, node_of)))
    list(data = bquote(filter_rows(node %in% .(ids))))
  }
  layer_call <- function(fn, st, ...) {
    eval(as.call(c(list(as.name(fn), x), list(...), color_arg(st), subset_arg(st))))
  }
  add_config_layer <- function(l, below = FALSE) {
    st <- l$params
    switch(
      l$type,
      highlight = add_highlight(
        x, node = node_of(st$node), shape = st$shape %||% "auto",
        fill_color = st$fill %||% "steelblue", border_color = st$border %||% NA,
        alpha = num(st$alpha, 0.5), linewidth = num(st$linewidth, 0.5),
        linetype = st$linetype %||% 1, extend = num(st$extend, 0),
        extendto = num(st$extendto, NULL), expand = num(st$expand, 0),
        gradient = isTRUE(st$gradient), gradient_direction = st$gradientDirection %||% "right",
        gradient_length = num(st$gradientLength, 2), to_bottom = below
      ),
      balance_highlight = add_balance_highlight(
        x, node = node_of(st$node), fill_color = st$fill %||% "steelblue",
        border_color = st$border %||% NA, alpha = num(st$alpha, 0.5),
        linewidth = num(st$linewidth, 0.5), linetype = st$linetype %||% 1,
        extend = num(st$extend, 0), extendto = num(st$extendto, NULL),
        expand = num(st$expand, 0), to_bottom = below
      ),
      annotation_text = {
        nodes <- if (identical(st$scope, "nodes")) unlist(lapply(st$nodes, node_of)) else NULL
        label <- if (!is.null(st$codeLabel)) {
          str2lang(st$codeLabel)
        } else {
          switch(st$source %||% "text", node = quote(node), label = quote(label),
                 field = as.name(st$field), annotation = as.name(webgl_annotation_column(st$annotation)),
                 st$text %||% "")
        }
        format_args <- if (identical(st$source, "annotation")) {
          list(digits = num(st$digits, 2), left = st$left %||% "[", right = st$right %||% "]", sep = st$sep %||% ", ")
        }
        data <- if (!is.null(st$codeData)) {
          str2lang(st$codeData)
        } else if (identical(st$scope, "tips")) {
          quote(filter_rows(isTip))
        } else if (identical(st$scope, "internal")) {
          quote(filter_rows(!isTip))
        } else if (identical(st$scope, "nodes")) {
          bquote(filter_rows(node %in% .(nodes)))
        } else {
          quote(all_rows())
        }
        eval(as.call(c(list(quote(add_annotation_text), x, label = label, data = data,
                            hjust = num(st$hjust, 0.5), vjust = num(st$vjust, 0.5)),
                       format_args, text_args(st), webgl_box_args(st), color_arg(st))))
      },
      link = if (length(st$pairs) > 0) {
        ends <- function(i) vapply(st$pairs, function(pair) as.integer(node_of(pair[[i]])), integer(1))
        polar <- layout %in% c("fan", "circular", "radial", "inward_circular")
        add_link(x, begin = ends(1), end = ends(2), curve = num(st$curve, 0.5),
                 smooth = num(st$smooth, 1), direction = if (polar) st$direction %||% "auto" else "auto",
                 color = st$color %||% "black", linewidth = num(st$linewidth, 0.5),
                 alpha = num(st$alpha, 1), type = st$linetype %||% 1)
      } else {
        x
      },
      node_range = if (is.character(st$range) && depth_layout_supported(layout) && branch_scale_is_native(x)) {
        eval(as.call(c(list(quote(add_node_range), x, range = as.name(st$range),
                            center = st$center %||% "auto", linewidth = num(st$linewidth, 1),
                            alpha = num(st$alpha, 0.5)),
                       if (!is.null(st$colorBy)) color_by(st$colorBy) else list(color = st$color %||% "#0072b2"))))
      } else {
        notes <<- c(notes, "node range")
        x
      },
      tip_points = layer_call("add_tip_points", st, size = num(st$size, "auto"), shape = num(st$shape, 16)),
      node_points = layer_call("add_node_points", st, size = num(st$size, "auto"), shape = num(st$shape, 16)),
      root_point = layer_call("add_root_point", st, size = num(st$size, "auto"), shape = num(st$shape, 16)),
      tip_labels = {
        label_args <- c(list(quote(add_tip_labels), x, align = isTRUE(st$align)), text_args(st))
        if (is.numeric(st$hjust)) label_args$hjust <- as.numeric(st$hjust)
        if (is.numeric(st$vjust)) label_args$vjust <- as.numeric(st$vjust)
        eval(as.call(c(label_args, webgl_box_args(st), color_arg(st), subset_arg(st))))
      },
      tip_point_lines = {
        line_args <- list(quote(add_tip_point_lines), x, type = st$linetype %||% "dotted",
                          linewidth = num(st$linewidth, "auto"))
        eval(as.call(c(line_args, if (!isTRUE(st$inherit)) color_arg(st))))
      },
      node_labels = do.call(layer_call, c(list("add_node_labels", st), text_args(st), list(
                               hjust = num(st$hjust, 1), vjust = num(st$vjust, 0.5),
                               label_box = isTRUE(st$box), fill_color = if (identical(st$boxFillEnabled, FALSE)) "transparent" else st$boxFill %||% "white",
                               border = !identical(st$boxBorder, FALSE), border_color = st$boxBorderColor,
                               border_linewidth = num(st$boxLinewidth, 0.25), alpha = num(st$alpha, 1)))),
      branch_lengths = if (layout %in% c("rectangular", "slanted")) {
        do.call(layer_call, c(list("add_branch_lengths", st), text_args(st),
                              list(digits = num(st$digits, 3), vjust = num(st$vjust, -0.3))))
      } else {
        notes <<- c(notes, "branch lengths")
        x
      },
      root_edge = if (layout != "ape" && is.numeric(st$rootedge) && st$rootedge > 0) {
        add_root_edge(x, rootedge = as.numeric(st$rootedge), color = st$color %||% "black",
                      linewidth = num(st$linewidth, "auto"), type = st$linetype %||% "solid",
                      alpha = num(st$alpha, 1), lineend = st$lineend %||% "round")
      } else {
        notes <<- c(notes, "root edge")
        x
      },
      scale_grid = if (layout %in% .scale_grid_layouts &&
                       !inherits(try(resolve_time_axis(
                         x, st$time %||% "auto", st$reference, isTRUE(st$reverse),
                         st$unit), silent = TRUE), "try-error")) {
        side <- st$labelPosition
        add_scale_grid(
          x, position = if (length(st$position) > 0) as.numeric(unlist(st$position)),
          interval = if (is.numeric(st$interval) && length(st$interval) == 1 &&
                         is.finite(st$interval) && st$interval > 0) st$interval,
          labels = if (is.list(st$labels)) as.character(unlist(st$labels)) else !isFALSE(st$labels),
          extent = st$extent %||% "tree", color = st$color %||% "grey80",
          linewidth = num(st$linewidth, 0.5), linetype = st$linetype %||% "dashed",
          alpha = num(st$alpha, 0.8),
          label_position = if (is.character(side) && side %in% scale_grid_sides(layout)) side,
          fontsize = num(st$fontsize, 6), label_color = st$labelColor %||% "grey40",
          font_family = st$family, bold = st$bold, italic = st$italic,
          label_offset_x = num(st$labelOffsetX, 0), label_offset_y = num(st$labelOffsetY, 0),
          to_bottom = below, time = st$time %||% "auto", reference = st$reference,
          reverse = isTRUE(st$reverse), unit = st$unit
        )
      } else {
        notes <<- c(notes, "scale grid")
        x
      },
      scale_bar = if (branch_scale_is_native(x)) {
        do.call(add_scale_bar, c(list(
          x, length = if (is.numeric(st$length)) as.numeric(st$length) else "auto",
          position = st$position %||% "bottom_left", unit = st$unit,
          linewidth = num(st$linewidth, 0.5)), text_args(st), color_arg(st)[1]))
      } else {
        notes <<- c(notes, "scale bar")
        x
      },
      extra_heatmap = , extra_tile = , extra_absolute_bar = , extra_relative_bar = , extra_point = , extra_line = , extra_boxplot = , extra_violin = , extra_ridge =
        if (layout %in% c(if (!identical(l$type, "extra_ridge")) "ape", "inward_circular")) {
          notes <<- c(notes, "outer track")
          x
        } else {
          webgl_add_extra(x, l$type, st, cfg$extraData)
        },
      node_pie = webgl_add_pie(x, st, cfg$extraData),
      clade_label = if (layout == "ape" || isTRUE(st$hidden)) {
        notes <<- c(notes, "clade label")
        x
      } else {
        ends <- lapply(st$nodes, node_of)
        where <- if (length(ends) == 1) list(node = ends[[1]]) else list(begin = ends[[1]], end = ends[[2]])
        do.call(add_clade_label, c(list(x), where, list(
          label = st$label, color = st$color %||% "black", bar_color = st$barColor,
          linewidth = num(st$linewidth, 0.5), bar_offset = num(st$barOffset, 0), label_offset = num(st$labelOffset, 0),
          extend = num(st$extend, 0), align = isTRUE(st$align), angle = num(st$angle, 0),
          hjust = if (is.numeric(st$hjust)) as.numeric(st$hjust), vjust = if (is.numeric(st$vjust)) as.numeric(st$vjust),
          label_box = isTRUE(st$box), fill_color = st$boxFill %||% "white"
        ), text_args(st)))
      },
      x
    )
  }
  # Layers are added strictly in the configured order; layers below the tree are added right after the tree in reverse order with to_bottom,
  # so each new layer lies below the previous one. Hidden layers are not drawn.
  layers <- Filter(function(l) !isFALSE(l$visible), cfg$layers %||% webgl_legacy_layers(cfg))
  at <- which(vapply(layers, function(l) identical(l$type, "tree"), logical(1)))[1]
  at <- if (is.na(at)) 0L else at
  for (l in rev(layers[seq_len(max(at - 1L, 0L))])) x <- add_config_layer(l, below = TRUE)
  for (l in layers[seq_along(layers)[seq_along(layers) > at]]) x <- add_config_layer(l)

  legend <- cfg$legend
  has_scale <- function(field) any(vapply(x$plot$scales$scales, function(s) identical(as.character(s$name)[1], field), logical(1)))
  # Legend visibility and order (order is set before titles because lookup uses the original variable names).
  # Studio hides a legend of many categories (`crowded`) unless it was shown by hand.
  shown_by_hand <- as.character(unlist(legend$shown))
  hidden <- union(as.character(unlist(legend$hidden)), setdiff(as.character(unlist(legend$crowded)), shown_by_hand))
  order <- as.character(unlist(legend$order))
  fields <- unique(vapply(x$plot$scales$scales, function(s) as.character(s$name)[1], character(1)))
  fields <- fields[!is.na(fields)]
  for (field in intersect(hidden, fields)) x <- adjust_legend_guide(x, field, show = FALSE)
  for (field in setdiff(intersect(shown_by_hand, fields), hidden)) x <- adjust_legend_guide(x, field)
  if (length(order) > 0L) {
    shown <- c(intersect(order, fields), setdiff(fields, order))
    shown <- setdiff(shown, hidden)
    for (k in seq_along(shown)) x <- adjust_legend_guide(x, shown[[k]], order = k)
  }
  for (field in names(legend$titles)) {
    title <- legend$titles[[field]]
    if (is.character(title) && length(title) == 1L && nzchar(title) &&
        has_scale(field)) {
      x <- adjust_legend_title(x, title, field = field)
    }
  }
  mapped_aes <- length(taijitree_mapped_aesthetics(x$plot)) > 0
  style <- legend$titleStyle
  if (mapped_aes && (isTRUE(!is.null(style$fontsize)) || !is.null(style$face) || !is.null(style$color))) {
    x <- do.call(adjust_legend_title, c(list(x), Filter(Negate(is.null), list(fontsize = style$fontsize, face = style$face, color = style$color))))
  }
  relative <- as.numeric(unlist(legend$relative %||% c(0, 0)))
  shift_h <- as.numeric(legend$hjust %||% 0)
  shift_v <- as.numeric(legend$vjust %||% 0)
  if (mapped_aes && ((!is.null(legend$position) && !identical(legend$position, "right")) || shift_h != 0 || shift_v != 0 || any(relative != 0))) {
    x <- adjust_legend_position(x, legend$position %||% "right", hjust = shift_h, vjust = shift_v, relative = relative)
  }

  if (mapped_aes && (!is.null(legend$textSize) || !is.null(legend$spacing))) {
    x <- adjust_legend_style(x, text_size = legend$textSize, spacing = legend$spacing)
  }

  if (length(notes) > 0) {
    message("Settings without an R equivalent were not applied: ",
            paste(unique(notes), collapse = ", "), ".")
  }
  x
}

webgl_read_config <- function(config) {
  if (!is.character(config)) {
    config <- jsonlite::toJSON(config, auto_unbox = TRUE, null = "null", na = "null", digits = NA)
  }
  cfg <- jsonlite::fromJSON(config, simplifyVector = FALSE)
  if (!is.list(cfg) || is.null(cfg$layout) || is.null(cfg$source)) {
    stop("`config` is not a WebGL view configuration.", call. = FALSE)
  }
  cfg
}

# Configs before version 4 (annotations plus one styles object per type) are converted to layers in the usual add_*() order:
# bottom highlights, tree, other highlights, points, tip labels and later layers, root branch, branch labels; disabled styles produce no layer.
webgl_legacy_layers <- function(cfg) {
  annotations <- cfg$annotations %||% list()
  styles <- cfg$styles %||% list()
  as_layer <- function(type, params) list(type = type, visible = TRUE, params = params)
  highlights <- Filter(function(a) identical(a$type, "highlight"), annotations)
  below <- vapply(highlights, function(a) isTRUE(a$toBottom), logical(1))
  out <- c(
    lapply(highlights[below], function(a) as_layer("highlight", a)),
    list(list(type = "tree")),
    lapply(highlights[!below], function(a) as_layer("highlight", a))
  )
  styled <- function(type, key) {
    if (isTRUE(styles[[key]]$on)) list(as_layer(type, styles[[key]]))
  }
  out <- c(out, styled("tip_points", "tipPoints"), styled("node_points", "nodePoints"),
           styled("root_point", "rootPoint"), styled("tip_labels", "tipLabels"),
           styled("tip_point_lines", "tipPointLines"), styled("node_labels", "nodeLabels"),
           styled("branch_lengths", "branchLengths"), styled("root_edge", "rootEdge"))
  for (a in Filter(function(a) identical(a$type, "clade_label"), annotations)) {
    out <- c(out, list(as_layer("clade_label", a)))
  }
  out
}

webgl_box_args <- function(st) {
  list(label_box = isTRUE(st$box), fill_color = if (identical(st$boxFillEnabled, FALSE)) "transparent" else st$boxFill %||% "white",
       border = !identical(st$boxBorder, FALSE), border_color = st$boxBorderColor,
       border_linewidth = st$boxLinewidth %||% 0.25, alpha = st$alpha %||% 1)
}

# Field references as R columns. Each reference names its table (`data`, NULL for the tree's own data); a table joined
# after others may have clashing columns renamed (`fields` of its join). Configurations before version 5 joined one
# table (`data`) that every reference read. References to a table that is not joined are dropped (`lostMappings`).
webgl_join_columns <- function(cfg) {
  legacy <- is.null(cfg$version) || cfg$version < 5
  joins <- cfg$joins
  if (legacy && is.null(joins)) joins <- if (!is.null(cfg$data$name)) list(cfg$data) else list()
  cfg$joins <- joins
  legacy_id <- if (legacy) cfg$data$id else NULL
  ids <- vapply(joins, function(j) as.character(j$id %||% ""), character(1))
  lost <- FALSE
  to <- function(ref) {
    if (is.null(ref$field)) {
      lost <<- TRUE
      return(NULL)
    }
    data <- if ("data" %in% names(ref)) ref$data else legacy_id
    if (is.null(data)) return(ref)
    k <- match(data, ids)
    if (is.na(k)) {
      lost <<- TRUE
      return(NULL)
    }
    renamed <- joins[[k]]$fields[[ref$field]]
    if (!is.null(renamed)) {
      title <- cfg$legend$titles[[ref$field]] %||% ref$field
      if (is.null(cfg$legend$titles[[renamed]])) cfg$legend$titles[[renamed]] <<- title
      if (ref$field %in% unlist(cfg$legend$hidden)) cfg$legend$hidden <<- c(cfg$legend$hidden, renamed)
      ref$field <- renamed
    }
    ref
  }
  if (!is.null(cfg$branch$colorBy)) {
    cfg$branch["colorBy"] <- list(to(cfg$branch$colorBy))
    if (is.null(cfg$branch$colorBy)) cfg$branch$numeric <- FALSE
  }
  keep <- rep(TRUE, length(cfg$layers))
  for (i in seq_along(cfg$layers)) {
    st <- cfg$layers[[i]]$params
    if (is.null(st)) next
    if (!is.null(st$colorBy)) {
      st["colorBy"] <- list(to(st$colorBy))
      if (is.null(st$colorBy)) st$mapped <- FALSE
    }
    if (identical(cfg$layers[[i]]$type, "annotation_text") && identical(st$source, "field") && is.null(st$codeLabel)) {
      ref <- to(list(data = if ("data" %in% names(st)) st$data else legacy_id, field = st$field))
      if (is.null(ref)) keep[i] <- FALSE else st$field <- ref$field
    }
    cfg$layers[[i]]["params"] <- list(st)
  }
  cfg$layers <- cfg$layers[keep]
  for (i in seq_along(cfg$wedgeColors)) {
    if (!is.null(cfg$wedgeColors[[i]]$fillBy)) cfg$wedgeColors[[i]]["fillBy"] <- list(to(cfg$wedgeColors[[i]]$fillBy))
  }
  cfg$lostMappings <- lost
  cfg
}

# Peripheral layers take their data from the tables embedded in the config (column vectors); column arguments are passed by name.
webgl_extra_frame <- function(d) {
  cols <- lapply(d$columns, function(c) {
    v <- lapply(c$values, function(x) if (is.null(x)) NA else x)
    v <- unlist(v)
    if (is.null(v)) v <- rep(NA, d$nrow %||% 0L)
    v <- switch(c$type, num = as.numeric(v), lgl = as.logical(v), as.character(v))
    if (!is.null(c$levels)) v <- factor(v, levels = unlist(c$levels))
    v
  })
  names(cols) <- vapply(d$columns, function(c) c$name, character(1))
  as.data.frame(cols, stringsAsFactors = FALSE, check.names = FALSE)
}

webgl_add_extra <- function(x, type, st, tables) {
  num <- function(v) if (is.null(v)) NULL else as.numeric(unlist(v))
  args <- list(x)
  expr <- NULL
  if (!is.null(st$data)) {
    d <- tables[[st$data]]
    if (is.null(d)) stop("The configuration does not contain table `", st$data, "`.", call. = FALSE)
    args$data <- webgl_extra_frame(d)
    expr <- d$expr %||% d$name
    if (!is.null(st$dataBy)) {
      tb <- st$treeBy %||% "label"
      args$by <- if (identical(tb, st$dataBy)) tb else stats::setNames(st$dataBy, tb)
    }
  }
  if (!is.null(st$palette)) args$palette <- unlist(st$palette)
  if (!type %in% c("extra_line", "extra_boxplot", "extra_violin", "extra_ridge")) args$na_color <- st$naColor %||% "grey90"
  args$track <- num(st$track)
  args$width <- num(st$width)
  args$gap <- num(st$gap)
  args$alpha <- num(st$alpha) %||% switch(type, extra_violin = 0.3, extra_ridge = 0.7, 1)
  args$legend <- !isFALSE(st$legend)
  fn <- if (identical(type, "extra_line")) "add_extra_tip_connect_line" else paste0("add_", type)
  if (identical(type, "extra_line")) {
    args$value <- st$value
    if (!is.null(st$group)) args$group <- as.name(st$group)
    args$color <- if (!is.null(st$colorField)) as.name(st$colorField) else st$color %||% "steelblue"
    args$linewidth <- num(st$linewidth) %||% 0.6
    args$linetype <- st$linetype %||% "solid"
    args$na_action <- st$naAction %||% "break"
    args$closed <- isTRUE(st$closed)
    args$limits <- num(st$limits)
    args$axis <- isTRUE(st$axis)
    args$grid <- isTRUE(st$grid)
  } else if (identical(type, "extra_boxplot")) {
    if (!is.null(st$stats)) args$stats <- unlist(st$stats) else args$value <- st$value
    args$box_width <- num(st$boxWidth) %||% 0.65
    args$coef <- num(st$coef) %||% 1.5
    args$outliers <- !isFALSE(st$outliers)
    args$fill <- if (!is.null(st$fillField)) as.name(st$fillField) else st$fill %||% "steelblue"
    args$color <- if (!is.null(st$colorField)) as.name(st$colorField) else st$color %||% "grey30"
    args$linewidth <- num(st$linewidth) %||% 0.4
    args$limits <- num(st$limits)
    args$axis <- isTRUE(st$axis)
    args$grid <- isTRUE(st$grid)
  } else if (identical(type, "extra_ridge")) {
    if (!is.null(st$stats)) {
      args$stats <- unlist(st$stats)
    } else {
      args$value <- st$value
      args$trim <- !isFALSE(st$trim)
      args$bw <- if (is.numeric(st$bw)) as.numeric(st$bw) else st$bw %||% "nrd0"
      args$adjust <- num(st$adjust) %||% 1
      args$points <- num(st$points) %||% 128
    }
    args$scale <- st$scale %||% "width"
    args$height <- num(st$height) %||% 0.85
    args$side <- st$side %||% "positive"
    args$baseline <- !isFALSE(st$baseline)
    args$draw_quantiles <- num(st$drawQuantiles)
    args$saturation <- num(st$saturation) %||% 1
    args$gradient <- st$gradient %||% "none"
    args$fill <- if (!is.null(st$fillField)) as.name(st$fillField) else st$fill %||% "steelblue"
    args$color <- if (!is.null(st$colorField)) as.name(st$colorField) else st$color %||% "grey30"
    args$linewidth <- num(st$linewidth) %||% 0.25
    args$linetype <- st$linetype %||% "solid"
    args$placement <- st$placement %||% "auto"
    args$limits <- num(st$limits)
    args$axis <- isTRUE(st$axis)
    args$grid <- isTRUE(st$grid)
  } else if (identical(type, "extra_violin")) {
    if (!is.null(st$stats)) {
      args$stats <- unlist(st$stats)
    } else {
      args$value <- st$value
      args$trim <- !isFALSE(st$trim)
      args$bw <- if (is.numeric(st$bw)) as.numeric(st$bw) else st$bw %||% "nrd0"
      args$adjust <- num(st$adjust) %||% 1
    }
    args$scale <- st$scale %||% "width"
    args$draw_quantiles <- num(st$drawQuantiles)
    args$box_width <- num(st$boxWidth) %||% 0.65
    args$saturation <- num(st$saturation) %||% 1
    args$fill <- if (!is.null(st$fillField)) as.name(st$fillField) else st$fill %||% "steelblue"
    args$color <- if (!is.null(st$colorField)) as.name(st$colorField) else st$color %||% "grey30"
    args$linewidth <- num(st$linewidth) %||% 0.25
    args$limits <- num(st$limits)
    args$axis <- isTRUE(st$axis)
    args$grid <- isTRUE(st$grid)
  } else if (type %in% c("extra_heatmap", "extra_tile")) {
    cols <- unlist(st$columns)
    if (length(cols) > 0) args$columns <- cols
    if (!is.null(st$variable)) args$variable <- st$variable
    if (!is.null(st$value)) args$value <- st$value
    if (identical(type, "extra_heatmap")) args$limits <- num(st$limits)
    args$show_colnames <- !isFALSE(st$showColnames)
  } else {
    args$value <- st$value
    args$color <- if (!is.null(st$colorField)) as.name(st$colorField) else st$color
    if (!identical(type, "extra_relative_bar")) args$limits <- num(st$limits)
    args$axis <- isTRUE(st$axis)
    args$grid <- isTRUE(st$grid)
    if (identical(type, "extra_point")) {
      args$size <- if (!is.null(st$sizeField)) as.name(st$sizeField) else num(st$size) %||% 1.5
      args$size_range <- num(st$sizeRange) %||% c(1, 5)
      args$shape <- num(st$shape) %||% 16
    } else if (identical(type, "extra_absolute_bar")) {
      args$position <- st$position %||% "stack"
    }
  }
  if (type %in% c("extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_relative_bar")) {
    args$border_color <- st$borderColor %||% NA
    args$linewidth <- num(st$linewidth) %||% 0
  }
  args <- args[!vapply(args, is.null, logical(1)) | names(args) == ""]
  x <- do.call(fn, args)
  k <- length(x$layers)
  x$layers[[k]]$params$data_expr <- expr
  x
}

webgl_add_pie <- function(x, st, tables) {
  num <- function(v) if (is.null(v)) NULL else as.numeric(unlist(v))
  d <- tables[[st$data %||% ""]]
  if (is.null(d)) stop("The configuration does not contain the table of a node pie layer.", call. = FALSE)
  args <- list(x, data = webgl_extra_frame(d))
  tb <- st$treeBy %||% "node"
  if (identical(tb, "mrca")) {
    args$tips <- as.character(unlist(st$tips))
  } else if (!is.null(st$dataBy)) {
    args$by <- if (identical(tb, st$dataBy)) tb else stats::setNames(st$dataBy, tb)
  }
  cols <- as.character(unlist(st$columns))
  if (length(cols) > 0) {
    args$columns <- cols
  } else if (!is.null(st$category) && !is.null(st$value)) {
    args$category <- st$category
    args$value <- st$value
  } else {
    args$format <- st$format %||% "auto"
  }
  args$size <- num(st$size) %||% 4
  args$size_unit <- st$sizeUnit %||% "mm"
  args$size_by <- st$sizeBy
  args$size_range <- num(st$sizeRange) %||% c(2, 8)
  pal <- st$palette
  args$palette <- if (is.null(pal)) NULL else if (is.list(pal) && !is.null(names(pal))) {
    unlist(pal)
  } else {
    as.character(unlist(pal))
  }
  args$start_angle <- num(st$startAngle) %||% 90
  args$border_color <- if (is.null(st$borderColor)) NA else st$borderColor
  args$linewidth <- num(st$linewidth) %||% 0.2
  args$alpha <- num(st$alpha) %||% 1
  args$legend <- !isFALSE(st$legend)
  args <- args[!vapply(args, is.null, logical(1)) | names(args) == ""]
  x <- do.call(add_node_pie, args)
  k <- length(x$layers)
  x$layers[[k]]$params$data_expr <- d$expr %||% d$name
  x
}

# Column of a node annotation in a tree read by treeio: "95%" becomes "0.95" and "(x)" becomes "_x".
webgl_annotation_column <- function(name) {
  name <- gsub("(\\d+)%", "0.\\1", name)
  gsub("\\(([^)]+)\\)", "_\\1", name)
}
