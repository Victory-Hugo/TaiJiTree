#' Display an interactive tree
#'
#' Explore a tree or edit a figure in TaiJiTree Studio.
#'
#' @param tree A `phylo`, `treedata`, `taijitree`, or `taijifigure` with a tree first.
#' @param width Widget width or `NULL` to fill the container.
#' @param height Widget height or `NULL` to fill the container.
#' @param panel Whether to show the selected node panel outside Studio.
#' @param elementId Optional widget element ID.
#' @param layout Initial tree layout, inherited from a drawn tree when omitted.
#' @param collapse_nodes Internal node numbers to collapse initially.
#' @param collapse_shape Clade shape, `"max"`, `"min"`, or `"mixed"`.
#' @param collapse_isosceles Whether to center collapsed clades between their
#'   outermost tips in rooted layouts.
#' @param ladderize Whether to order branches by descendant tip count.
#' @param right Whether to ladderize to the right when `ladderize = TRUE`.
#' @param open_angle Angular gap in degrees.
#' @param color Branch color or annotation column, omitted for an already drawn tree.
#' @param code Whether to display reproducible R code.
#' @param gui Whether to open the Studio editor.
#' @param linewidth Branch line width or `"auto"` for one pixel.
#' @param geo_embed Size limit in MB per geographic layer, above which Studio
#'   receives a reduced copy.
#'
#' @return An interactive tree widget.
#'
#' @examples
#' show_webgl(taiji_example_codeml_tree)
#'
#' @export
show_webgl <- function(tree, width = NULL, height = NULL, panel = TRUE,
                       elementId = NULL,
                       layout = c("rectangular", "fan", "circular", "ape", "radial",
                                  "inward_circular", "slanted", "dendrogram"),
                       collapse_nodes = NULL,
                       collapse_shape = c("max", "min", "mixed"),
                       collapse_isosceles = NULL,
                       ladderize = NULL, right = NULL, open_angle = NULL,
                       color = NULL, code = FALSE, gui = FALSE, linewidth = NULL, geo_embed = 25) {
  for (pkg in c("htmlwidgets", "jsonlite")) {
    if (!requireNamespace(pkg, quietly = TRUE)) {
      stop("`show_webgl()` needs the '", pkg, "' package.", call. = FALSE)
    }
  }
  if (inherits(tree, "taijifigure")) {
    embed <- if (is.numeric(geo_embed) && length(geo_embed) == 1L && geo_embed > 0) geo_embed * 1e6
    doc <- figure_project(tree, paste(deparse(substitute(tree), width.cutoff = 500L), collapse = " "), embed)
    return(htmlwidgets::createWidget(
      "taijitree_webgl", list(figure = doc, gui = TRUE), width = width, height = height,
      package = "taijitree", elementId = elementId,
      sizingPolicy = htmlwidgets::sizingPolicy(defaultWidth = "100%", defaultHeight = 800, padding = 0, browser.fill = TRUE)
    ))
  }
  data <- webgl_widget_data(
    tree, webgl_tree_expr(substitute(tree), tree),
    color_expr = if (missing(color)) NULL else substitute(color),
    layout = if (missing(layout)) NULL else match.arg(layout),
    collapse_nodes = collapse_nodes,
    collapse_shape = if (missing(collapse_shape)) NULL else match.arg(collapse_shape),
    collapse_isosceles = collapse_isosceles,
    ladderize = ladderize, right = right, open_angle = open_angle,
    linewidth = linewidth
  )
  htmlwidgets::createWidget(
    "taijitree_webgl",
    c(data, list(panel = isTRUE(panel), code = isTRUE(code), gui = isTRUE(gui))),
    width = width,
    height = height,
    package = "taijitree",
    elementId = elementId,
    sizingPolicy = htmlwidgets::sizingPolicy(
      defaultWidth = "100%", defaultHeight = if (isTRUE(gui)) 800 else 600, padding = 0,
      browser.fill = TRUE
    )
  )
}

# Everything the WebGL side needs to rebuild a figure: the tree, its layout settings, layers, tables and styles. Shared by
# show_webgl() and export_studio_project().
webgl_widget_data <- function(tree, tree_expr, color_expr = NULL, layout = NULL,
                              collapse_nodes = NULL, collapse_shape = NULL,
                              collapse_isosceles = NULL,
                              ladderize = NULL, right = NULL, open_angle = NULL,
                              linewidth = NULL) {
  spec <- webgl_spec(
    tree, layout = layout, collapse_nodes = collapse_nodes,
    collapse_shape = collapse_shape, collapse_isosceles = collapse_isosceles,
    ladderize = ladderize, right = right, open_angle = open_angle, linewidth = linewidth
  )
  phylo <- webgl_phylo(tree)
  ids <- if (inherits(tree, "taijitree")) node_ids_of(tree)
  if (length(spec$collapse_nodes) > 0) {
    explicit_collapse_state(if (spec$ladderize) taiji_ladderize(phylo, right = spec$right) else phylo,
                            if (is.null(ids)) spec$collapse_nodes else collapse_node_index(tree, spec$collapse_nodes))
  }
  branch <- webgl_branch_color(tree, color_expr)
  length_mode <- webgl_branch_length(tree)
  payload <- webgl_payload(length_mode$phylo %||% phylo, branch$colors, ids,
                           if (!is.null(ids)) node_id_max_of(tree))
  layers <- webgl_layers(tree)
  # Old objects without a layer registry use annotations / styles.
  styles <- if (is.null(layers)) webgl_styles(tree)
  layer_params <- if (is.null(layers)) styles else lapply(layers, function(l) l$params)
  mapped <- branch$mapped || any(vapply(layer_params, function(st) isTRUE(st$mapped), logical(1)))
  tree_extra <- vapply(layers, function(l) l$type %in% webgl_extra_types && is.null(l$params$data), logical(1))
  collapse_style <- webgl_collapse_style(tree, spec$collapse_nodes)
  fill_fields <- unlist(lapply(collapse_style$wedgeColors, function(w) w$fillBy$field))
  uses_data <- mapped || any(tree_extra) || length(fill_fields) > 0 ||
    any(vapply(layers, function(l) l$type %in% c("annotation_text", "node_range"), logical(1)))
  data_expr <- if (uses_data && inherits(tree, "taijitree") && !is.null(tree$node_data)) {
    sub("\\$tree$", "$node_data", tree_expr)
  }
  webgl_compact(list(
    tree = payload, layout = spec$layout,
    collapse_nodes = as.list(spec$collapse_nodes),
    clades = webgl_clades(tree),
    collapse_shape = spec$collapse_shape,
    collapse_isosceles = spec$collapse_isosceles,
    collapse_style = webgl_nonempty(webgl_compact(collapse_style[c("style", "styleExplicit")])),
    ladderize = spec$ladderize, right = spec$right,
    local_styles = webgl_nonempty(webgl_compact(c(webgl_local_styles(tree), list(wedgeColors = collapse_style$wedgeColors)))),
    open_angle = spec$open_angle, linewidth = spec$linewidth, tree_expr = tree_expr,
    color_expr = branch$expr, data_expr = data_expr,
    branch_length = length_mode$mode,
    branch_line = webgl_branch_line(tree), theme = webgl_theme(tree), font = webgl_font(tree), orientation = webgl_orientation(tree),
    figure_panel = webgl_panel(tree),
    layers = layers, annotations = if (is.null(layers)) webgl_annotations(tree),
    styles = styles,
    meta = webgl_meta(tree, c(branch$spec$field, fill_fields, length_mode$mode$value[is.character(length_mode$mode$value)],
                              unlist(lapply(layer_params, function(st) st$colorBy$field)),
                              unlist(lapply(layers[tree_extra], function(l) webgl_extra_fields(l$params))))),
    extra_data = webgl_extra_data(tree),
    branch_spec = branch$spec,
    legend = webgl_legend(tree)
  ))
}

# taijitree(branch.length =): a cladogram, fixed lengths or an annotation column is drawn by Studio from the tree's own
# lengths (kept in `source_tree`), so changing the mode there shows the real lengths.
webgl_branch_length <- function(tree) {
  spec <- if (inherits(tree, "taijitree")) tree$branch_length_spec else NULL
  if (is.null(spec) || identical(spec, "branch.length")) return(list(mode = NULL, phylo = NULL))
  mode <- if (identical(spec, "none")) list(mode = "none") else if (is.numeric(spec)) list(mode = "fixed", value = as.numeric(spec)) else list(mode = "column", value = spec)
  src <- tree$source_tree
  same <- !is.null(src) && identical(unname(src$edge), unname(tree$tree$edge))
  list(mode = mode, phylo = if (same) webgl_phylo(src))
}

# Collapsed-clade colours (add_*_tree(collapse_fill_color, collapse_fill_by, collapse_border_color, collapse_alpha)):
# shared settings go to the collapse style, values that differ between clades to one entry per clade.
webgl_collapse_style <- function(tree, nodes) {
  p <- if (inherits(tree, "taijitree")) tree$layout_params else NULL
  if (is.null(p) || length(nodes) == 0L) return(NULL)
  n <- length(nodes)
  fill <- p$collapse_fill_color
  border <- p$collapse_border_color
  by <- if (!is.null(p$collapse_fill_by)) normalize_collapse_fill_by(p$collapse_fill_by, n, tree)
  style <- list(); explicit <- list()
  per_node <- rep(list(list()), n)
  shared <- function(v) length(v) == 1L && !is.na(v)
  if (shared(fill)) {
    style$fill <- explicit$fill <- webgl_hex(fill)
  } else if (length(fill) == n) {
    for (i in which(!is.na(fill))) per_node[[i]]$fill <- webgl_hex(fill[i])
  }
  if (shared(border)) {
    style$border <- webgl_hex(border)
    if (!identical(style$border, "#7F7F7F")) explicit$border <- style$border
  } else if (length(border) == n) {
    for (i in which(!is.na(border))) per_node[[i]]$border <- webgl_hex(border[i])
  }
  if (!is.null(p$collapse_alpha)) {
    style$alpha <- as.numeric(p$collapse_alpha)
    if (!identical(style$alpha, 0.8)) explicit$alpha <- style$alpha
  }
  for (i in seq_len(n)) {
    s <- by[[i]]
    if (is.null(s)) next
    per_node[[i]]$fillBy <- webgl_compact(list(
      data = NULL, field = s$spec$value, from = if (!identical(s$from, "tips")) s$from, summary = s$summary,
      palette = webgl_palette(s$spec$palette_spec), naColor = s$spec$na_color
    ))
    per_node[[i]]$fillBy["data"] <- list(NULL)
  }
  own <- which(lengths(per_node) > 0L)
  webgl_compact(list(
    style = if (length(style)) style, styleExplicit = if (length(explicit)) explicit,
    wedgeColors = if (length(own)) lapply(own, function(i) c(list(ref = as.integer(nodes[i])), per_node[[i]]))
  ))
}

# Rotation, clade branch colours, local tip label colours, tip label renaming and branch curvature; nodes are referenced by R node number and labels by label text.
webgl_local_styles <- function(tree) {
  if (!inherits(tree, "taijitree")) return(NULL)
  rot <- tree$rotations
  clade <- tree$clade_colors
  tips <- tree$tip_label_colors
  out <- list()
  if (length(rot) > 0L) {
    out$rotations <- lapply(seq_along(rot), function(i) {
      list(ref = node_id(tree, as.integer(names(rot)[i])), times = as.integer(rot[[i]]))
    })
  }
  if (!is.null(clade) && nrow(clade) > 0L) {
    out$cladeColors <- lapply(seq_len(nrow(clade)), function(i) {
      list(ref = node_id(tree, as.integer(clade$node[i])), color = webgl_hex(clade$color[i]))
    })
  }
  if (length(tips) > 0L) {
    hex <- vapply(tips, webgl_hex, character(1))
    out$tipLabelColors <- lapply(unique(hex), function(col) {
      list(labels = I(names(tips)[hex == col]), color = col)
    })
  }
  if (isTRUE((tree$branch_curvature %||% 0) > 0)) out$curvature <- tree$branch_curvature
  renamed <- tree$tip_label_names
  if (length(renamed) > 0L) {
    out$tipLabelNames <- list(ids = I(names(renamed)), names = I(unname(renamed)))
  }
  if (length(out) == 0L) NULL else out
}

webgl_layouts <- c("rectangular", "fan", "circular", "ape", "radial", "inward_circular", "slanted",
                   "dendrogram")

webgl_tree_expr <- function(expr, tree) {
  text <- paste(deparse(expr, width.cutoff = 500L), collapse = " ")
  if (nchar(text) > 200L || !nzchar(text)) text <- "tree"
  if (inherits(tree, "taijitree")) {
    if (!is.name(expr)) text <- paste0("(", text, ")")
    text <- paste0(text, "$tree")
  }
  text
}

webgl_spec <- function(tree, layout = NULL, collapse_nodes = NULL,
                       collapse_shape = NULL, collapse_isosceles = NULL,
                       ladderize = NULL, right = NULL, open_angle = NULL, linewidth = NULL) {
  drawn <- inherits(tree, "taijitree") && isTRUE(tree$has_tree)
  params <- if (drawn) tree$layout_params else list()
  if (is.null(layout)) {
    layout <- if (drawn) tree$layout else "rectangular"
    if (identical(layout, "equal_angle")) layout <- "ape"
    if (!layout %in% webgl_layouts) {
      stop("The '", layout, "' layout is not available in the WebGL renderer; ",
           "use one of: ", paste(webgl_layouts, collapse = ", "), ".",
           call. = FALSE)
    }
  }
  if (is.null(collapse_nodes) && drawn) collapse_nodes <- tree$collapse_state$nodes
  linewidth <- linewidth %||% params$linewidth %||% "auto"
  if (!identical(linewidth, "auto") &&
      (!is.numeric(linewidth) || length(linewidth) != 1 || is.na(linewidth) || linewidth < 0)) {
    stop("`linewidth` must be \"auto\" or a single non-negative number.", call. = FALSE)
  }
  list(
    layout = layout,
    collapse_nodes = if (is.null(collapse_nodes)) integer(0) else as.integer(collapse_nodes),
    collapse_shape = collapse_shape %||% params$collapse_shape %||% "max",
    collapse_isosceles = isTRUE(collapse_isosceles %||% params$collapse_isosceles %||% FALSE),
    ladderize = isTRUE(ladderize %||% params$ladderize %||% FALSE),
    right = isTRUE(right %||% params$right %||% FALSE),
    open_angle = as.numeric(open_angle %||% params$open_angle %||% 15),
    linewidth = linewidth
  )
}

# Every clade with its ID and state, also those a drawn tree does not show: nested ones and the ones expanded.
webgl_clades <- function(tree) {
  if (!inherits(tree, "taijitree")) return(NULL)
  clades <- clades_of(tree)
  if (nrow(clades) == 0L) return(NULL)
  lapply(seq_len(nrow(clades)), function(i) {
    list(ref = node_id(tree, clades$node[i]), id = clades$id[i], collapsed = clades$collapsed[i])
  })
}

webgl_branch_color <- function(tree, color_expr) {
  none <- list(colors = NULL, expr = NULL, mapped = FALSE, spec = NULL)
  drawn <- inherits(tree, "taijitree") && isTRUE(tree$has_tree)
  if (!is.null(color_expr)) {
    if (drawn) {
      stop("`color` cannot be combined with a drawn taijitree object; ",
           "the object's own branch color is used.", call. = FALSE)
    }
    base <- if (inherits(tree, "taijitree")) tree else taijitree(tree)
    tree <- suppressMessages(eval(bquote(
      add_rectangular_tree(base, color = .(color_expr), show_all_tip = TRUE)
    )))
  }
  spec <- if (inherits(tree, "taijitree")) tree$branch_color else NULL
  if (is.null(spec)) return(none)
  if (identical(spec$type, "static")) {
    if (identical(spec$value, "black")) return(none)
    return(list(colors = list(static = webgl_rgba(spec$value)),
                expr = paste(deparse(spec$value), collapse = ""),
                mapped = FALSE))
  }
  n_node <- webgl_id_top(tree)
  var <- spec$value
  data <- tree$node_data
  if (is.null(data) || !var %in% names(data)) data <- tree$layout_data
  values <- data[[var]][match(seq_len(n_node), data$node)]
  if (isTRUE(spec$dominant)) {
    dominant <- dominant_branch_values(tree, data, tree$layout_data[[var]], var, spec$extra)
    n <- length(tree$tree$tip.label)
    inner <- node_id(tree, seq.int(n + 1L, n + tree$tree$Nnode))
    values <- as.character(values)
    values[inner] <- dominant[inner]
  }
  # ggnewscale rewrites the aesthetic names of the branch layer when later layers map other fields, so the colour scale is located through the branch layer.
  aes_name <- "colour"
  for (layer in tree$plot$layers) {
    hit <- grep("^colour", names(layer$mapping), value = TRUE)
    if (length(hit) > 0) {
      aes_name <- hit[1]
      break
    }
  }
  scale <- ggplot2::ggplot_build(tree$plot)$plot$scales$get_scales(aes_name)
  mapped <- scale$map(values)
  mapped[is.na(values)] <- scale$na.value
  list(colors = list(rgba = matrix(webgl_rgba(mapped), nrow = 4L)),
       expr = deparse(as.name(var), backtick = TRUE), mapped = TRUE,
       spec = webgl_color_spec(spec))
}

# A named palette (colours by level) is sent as an object; other palettes stay a name or a vector of colours.
webgl_palette <- function(palette) {
  if (!is_level_palette(palette)) return(palette)
  as.list(stats::setNames(vapply(palette, webgl_hex, character(1), USE.NAMES = FALSE), names(palette)))
}

# continuous corresponds to add_*_tree(continuous =), default TRUE (gradient along the branch).
webgl_color_spec <- function(spec) {
  out <- list(field = spec$value, palette = webgl_palette(spec$palette_spec),
              naColor = spec$na_color, continuous = !isFALSE(spec$gradient))
  if (isTRUE(spec$dominant)) out$dominant <- TRUE
  out
}

# Branch line type (adjust_branch_line()) and line end (add_*_tree(lineend =)).
webgl_branch_line <- function(tree) {
  if (!inherits(tree, "taijitree") || !isTRUE(tree$has_tree)) return(NULL)
  list(linetype = webgl_linetype(tree$branch_linetype %||% "solid"),
       lineend = tree$layout_params$lineend %||% "round")
}

# adjust_tree_theme(): colours are converted to hex so Studio does not depend on R colour names.
webgl_theme <- function(tree) {
  p <- if (inherits(tree, "taijitree")) tree$theme_params else NULL
  if (is.null(p)) return(NULL)
  list(preset = p$preset, bgcolor = if (identical(p$bgcolor, "transparent")) "transparent" else collapse_hex(p$bgcolor), fgcolor = collapse_hex(p$fgcolor),
       fontsize = p$fontsize)
}

# adjust_tree_rotation(): rotation (degrees clockwise) and mirroring; Studio rebuilds the view with the same transform.
webgl_orientation <- function(tree) {
  p <- if (inherits(tree, "taijitree")) tree$view_rotation else NULL
  if (is.null(p)) NULL else list(angle = p$angle, mirror = p$mirror)
}

# adjust_font(): global text style; unset items are not sent and Studio uses its defaults.
webgl_font <- function(tree) {
  p <- if (inherits(tree, "taijitree")) tree$font else NULL
  if (is.null(p)) return(NULL)
  out <- list(family = if (!is.null(p$family) && p$family %in% c("sans", "serif", "mono")) p$family,
              size = p$fontsize,
              color = if (!is.null(p$color)) webgl_hex(p$color),
              bold = p$bold, italic = p$italic)
  webgl_compact(out)
}

# adjust_size(): sent only when called; otherwise Studio keeps the canvas that fills the window.
webgl_panel <- function(tree) {
  if (!inherits(tree, "taijitree") || !isTRUE(tree$size_adjusted)) return(NULL)
  list(width = if (is.na(tree$width)) NULL else tree$width,
       height = if (is.na(tree$height)) NULL else tree$height, unit = tree$unit)
}

# adjust_legend_position(), adjust_legend_title(), adjust_legend_guide() and adjust_legend_style(); legends are found by
# the mapped variable, and `order` lists the ordered legends first.
webgl_legend <- function(tree) {
  if (!inherits(tree, "taijitree")) return(NULL)
  order <- unlist(tree$legend_order)
  out <- webgl_compact(list(
    hjust = if (!is.null(tree$legend_shift)) unname(tree$legend_shift["hjust"]),
    vjust = if (!is.null(tree$legend_shift)) unname(tree$legend_shift["vjust"]),
    relative = tree$legend_relative, titleStyle = tree$legend_title_style,
    titles = if (length(tree$legend_titles)) tree$legend_titles,
    hidden = if (length(tree$legend_hidden)) I(tree$legend_hidden),
    shown = if (length(tree$legend_shown)) I(tree$legend_shown),
    order = if (length(order)) I(names(sort(order))),
    textSize = tree$legend_text_size, spacing = tree$legend_spacing
  ))
  if (!is.null(tree$legend_position)) out$position <- tree$legend_position
  if (length(out) == 0L) NULL else out
}

# Per-node arrays sent to Studio are indexed by stable node number (position = number - 1).
webgl_id_top <- function(tree) {
  max(node_ids_of(tree))
}

webgl_meta <- function(tree, fields) {
  if (!inherits(tree, "taijitree") || !isTRUE(tree$has_tree)) return(NULL)
  n_node <- webgl_id_top(tree)
  data <- tree$node_data
  cols <- union(setdiff(names(data), "node"), fields)
  if (length(cols) == 0) return(NULL)
  out <- list()
  for (nm in cols) {
    src <- if (!is.null(data) && nm %in% names(data)) data else tree$layout_data
    if (!nm %in% names(src)) next
    v <- src[[nm]][match(seq_len(n_node), src$node)]
    if (is.list(v) && any(lengths(v) >= 2)) {
      out[[nm]] <- list(kind = "range", lower = range_bound(v, 1L), upper = range_bound(v, 2L))
    } else if (is.numeric(v)) {
      out[[nm]] <- list(kind = "num", values = as.numeric(v))
    } else if (is.atomic(v)) {
      out[[nm]] <- list(
        kind = "cat", values = as.character(v),
        literalNA = if ("NA" %in% as.character(v)) I(which(as.character(v) == "NA")),
        levels = if (is.factor(v)) I(levels(v)) else NULL
      )
    }
  }
  if (length(out) == 0) NULL else out
}

webgl_annotations <- function(tree) {
  if (!inherits(tree, "taijitree") || !isTRUE(tree$has_tree)) return(list())
  color <- function(value) {
    if (is.null(value) || (length(value) == 1 && is.na(value))) return(NULL)
    value
  }
  rgba <- function(value) if (!is.null(color(value))) webgl_rgba(value)
  compact <- function(x) x[!vapply(x, is.null, logical(1))]
  lapply(tree$annotations, function(a) {
    if (identical(a$type, "highlight")) {
      return(compact(list(
        type = "highlight", node = a$node, shape = a$shape,
        fill = a$fill, fillRgba = rgba(a$fill),
        border = color(a$border), borderRgba = rgba(a$border),
        alpha = a$alpha, linewidth = a$linewidth, extend = a$extend, extendto = a$extendto,
        expand = a$expand, toBottom = a$to_bottom
      )))
    }
    compact(list(
      type = "clade_label", nodes = I(a$nodes), label = a$label,
      color = a$color, colorRgba = rgba(a$color),
      barColor = color(a$bar_color), barRgba = rgba(a$bar_color),
      linewidth = a$linewidth, barOffset = a$bar_offset, labelOffset = a$label_offset,
      extend = a$extend, align = a$align, angle = a$angle,
      fontsize = a$fontsize, hjust = a$hjust, box = a$label_box,
      boxFill = a$fill_color, boxRgba = rgba(a$fill_color)
    ))
  })
}

# Mapped colours are located in the ggplot_build() result by layer position (ggnewscale rewrites earlier layers, so object identity is not used).
webgl_color_fn <- function(tree) {
  n_node <- webgl_id_top(tree)
  built <- NULL
  function(spec, layer, index) {
    if (!identical(spec$type, "mapped")) {
      return(list(color = spec$value, colorRgba = webgl_rgba(spec$value), mapped = FALSE))
    }
    if (is.null(built)) built <<- ggplot2::ggplot_build(tree$plot)
    data <- built$data[[index]]
    col <- grep("^colour", names(data), value = TRUE)[1]
    rgba <- matrix(webgl_rgba("black"), 4L, n_node)
    rgba[, tree$plot$layers[[index]]$data$node] <- webgl_rgba(data[[col]])
    list(color = deparse(as.name(spec$value), backtick = TRUE),
         colorBy = webgl_color_spec(spec),
         colorRgba = webgl_rgba("black"), mapped = TRUE,
         rgba = jsonlite::base64_enc(as.raw(rgba)))
  }
}

webgl_linetype <- function(type) {
  if (is.numeric(type)) {
    c("blank", "solid", "dashed", "dotted", "dotdash", "longdash", "twodash")[type + 1]
  } else {
    type
  }
}

webgl_compact <- function(x) x[!vapply(x, is.null, logical(1))]
webgl_nonempty <- function(x) if (length(x) > 0L) x

# Ordered layer list (bottom to top), each { id, type, visible, params }, so the WebGL side draws in the same order.
webgl_layers <- function(tree) {
  if (!inherits(tree, "taijitree") || !isTRUE(tree$has_tree) || length(tree$layers) == 0) {
    return(NULL)
  }
  color <- webgl_color_fn(tree)
  compact <- webgl_compact
  paint <- function(value) {
    if (is.null(value) || (length(value) == 1 && is.na(value))) NULL else value
  }
  rgba <- function(value) if (!is.null(paint(value))) webgl_rgba(value)
  layers <- lapply(seq_along(tree$layers), function(i) {
    p <- tree$layers[[i]]$params
    type <- tree$layers[[i]]$type
    id <- paste0("r", i)
    if (identical(type, "tree")) return(list(id = id, type = type))
    spec <- p$color_spec %||% p$color
    params <- switch(
      type,
      highlight = compact(list(
        node = p$node, shape = p$shape, fill = p$fill, fillRgba = rgba(p$fill),
        border = paint(p$border), borderRgba = rgba(p$border), alpha = p$alpha,
        linewidth = p$linewidth, linetype = webgl_linetype(p$linetype),
        extend = p$extend, extendto = p$extendto, expand = p$expand,
        gradient = p$gradient, gradientDirection = p$gradient_direction,
        gradientLength = p$gradient_length
      )),
      balance_highlight = compact(list(
        node = p$node, fill = p$fill, fillRgba = rgba(p$fill),
        border = paint(p$border), borderRgba = rgba(p$border), alpha = p$alpha,
        linewidth = p$linewidth, linetype = webgl_linetype(p$linetype),
        extend = p$extend, extendto = p$extendto, expand = p$expand
      )),
      clade_label = compact(list(
        nodes = I(p$nodes), label = p$label, color = p$color, colorRgba = rgba(p$color),
        barColor = paint(p$bar_color), barRgba = rgba(p$bar_color),
        linewidth = p$linewidth, barOffset = p$bar_offset, labelOffset = p$label_offset, extend = p$extend,
        align = p$align, angle = p$angle, fontsize = p$fontsize, hjust = p$hjust, vjust = p$vjust,
        family = p$family, bold = p$bold, italic = p$italic,
        box = p$label_box, boxFill = p$fill_color, boxRgba = rgba(p$fill_color)
      )),
      tip_labels = c(
        compact(list(fontsize = p$fontsize, align = isTRUE(p$align),
                     hjust = p$hjust, vjust = p$vjust,
                     family = p$family, bold = p$bold, italic = p$italic)),
        webgl_text_box(p), color(spec, p$layer, p$layer_index), webgl_row_subset(p)
      ),
      annotation_text = c(
        list(scope = "nodes", nodes = I(as.integer(p$nodes)), source = "values",
             values = I(as.character(p$labels)), codeLabel = p$label_expr,
             codeData = if (!identical(p$data_expr, "all_rows()")) p$data_expr,
             codeFormat = if (!is.null(p$format)) annotation_format_code(p$format)),
        compact(list(fontsize = p$fontsize, hjust = p$hjust, vjust = p$vjust,
                     family = p$family, bold = p$bold, italic = p$italic)),
        webgl_text_box(p), color(spec, p$layer, p$layer_index)
      ),
      link = list(
        pairs = lapply(seq_along(p$begin), function(i) as.integer(c(p$begin[i], p$end[i]))),
        curve = p$curve, smooth = p$smooth, direction = p$direction,
        color = p$color, colorRgba = webgl_rgba(p$color), linewidth = p$linewidth,
        alpha = p$alpha, linetype = webgl_linetype(p$type)
      ),
      node_range = c(
        list(range = p$range, center = p$center, linewidth = p$linewidth, alpha = p$alpha),
        color(spec, p$layer, p$layer_index)
      ),
      tip_points = , node_points = , root_point = c(
        compact(list(size = p$size, shape = p$shape)),
        color(spec, p$layer, p$layer_index), webgl_row_subset(p)
      ),
      tip_point_lines = c(
        list(linetype = webgl_linetype(p$type), linewidth = p$linewidth,
             inherit = isTRUE(p$inherit)),
        if (!isTRUE(p$inherit)) color(spec, p$layer, p$layer_index)
      ),
      node_labels = c(compact(list(fontsize = p$fontsize, hjust = p$hjust, vjust = p$vjust,
                                   family = p$family, bold = p$bold, italic = p$italic)),
                      webgl_text_box(p), color(spec, p$layer, p$layer_index), webgl_row_subset(p)),
      branch_lengths = c(
        compact(list(digits = p$digits, fontsize = p$fontsize, vjust = p$vjust,
                     family = p$family, bold = p$bold, italic = p$italic)),
        color(spec, p$layer, p$layer_index)
      ),
      root_edge = list(
        rootedge = p$rootedge, color = p$color, colorRgba = webgl_rgba(p$color),
        mapped = FALSE, linewidth = p$linewidth, linetype = webgl_linetype(p$type),
        alpha = p$alpha, lineend = p$lineend
      ),
      scale_grid = compact(list(
        position = if (!is.null(p$position)) I(as.numeric(p$position)),
        interval = p$interval,
        labels = if (is.character(p$labels)) I(p$labels) else isTRUE(p$labels),
        extent = p$extent, color = webgl_hex(p$color), colorRgba = webgl_rgba(p$color),
        linewidth = p$linewidth, linetype = webgl_linetype(p$linetype), alpha = p$alpha,
        labelPosition = p$label_position, fontsize = p$fontsize,
        family = p$family, bold = p$bold, italic = p$italic,
        labelColor = webgl_hex(p$label_color), labelRgba = webgl_rgba(p$label_color),
        labelOffsetX = p$label_offset_x, labelOffsetY = p$label_offset_y,
        time = p$time, reference = p$reference, reverse = isTRUE(p$reverse), unit = p$unit
      )),
      scale_bar = compact(list(
        length = p$length, position = p$position, unit = p$unit,
        color = webgl_hex(p$color), colorRgba = webgl_rgba(p$color),
        linewidth = p$linewidth, fontsize = p$fontsize,
        family = p$family, bold = p$bold, italic = p$italic
      )),
      extra_heatmap = , extra_tile = , extra_absolute_bar = , extra_relative_bar = , extra_point = , extra_line = , extra_boxplot = , extra_violin = , extra_ridge =
        webgl_extra_params(type, p, webgl_extra_ids(tree)),
      node_pie = webgl_pie_params(p, webgl_extra_ids(tree)),
      NULL
    )
    if (is.null(params)) return(NULL)
    list(id = id, type = type, visible = TRUE, params = params)
  })
  layers[!vapply(layers, is.null, logical(1))]
}

webgl_styles <- function(tree) {
  if (!inherits(tree, "taijitree") || !isTRUE(tree$has_tree)) return(NULL)
  n_node <- length(tree$tree$tip.label) + tree$tree$Nnode
  color <- webgl_color_fn(tree)
  compact <- webgl_compact
  labels <- tree$tip_label_params
  out <- list(tipLabels = list(on = FALSE))
  if (!is.null(labels$layer)) {
    out$tipLabels <- c(compact(list(on = TRUE, fontsize = labels$fontsize, align = isTRUE(labels$align),
                                    hjust = labels$hjust, vjust = labels$vjust)),
                       color(labels$color_spec, labels$layer, labels$layer_index))
  }
  for (key in c("tip", "node")) {
    p <- tree$point_params[[key]]
    name <- paste0(key, "Points")
    out[[name]] <- if (is.null(p)) list(on = FALSE) else
      c(list(on = TRUE, size = p$size, shape = p$shape), color(p$color, p$layer, p$layer_index))
  }

  lp <- tree$layer_params
  linetype <- webgl_linetype
  layer <- function(name, ...) {
    p <- lp[[name]]
    if (is.null(p)) return(list(on = FALSE))
    c(list(on = TRUE), compact(list(...)), color(p$color_spec, p$layer, p$layer_index))
  }
  p <- lp$tip_point_lines
  out$tipPointLines <- if (is.null(p)) list(on = FALSE) else if (isTRUE(p$inherit)) {
    list(on = TRUE, linetype = linetype(p$type), linewidth = p$linewidth, inherit = TRUE)
  } else {
    c(list(on = TRUE, linetype = linetype(p$type), linewidth = p$linewidth, inherit = FALSE),
      color(p$color_spec, p$layer, p$layer_index))
  }
  p <- lp$node_labels
  out$nodeLabels <- layer("node_labels", fontsize = p$fontsize, hjust = p$hjust)
  p <- lp$branch_lengths
  out$branchLengths <- layer("branch_lengths", digits = p$digits, fontsize = p$fontsize, vjust = p$vjust)
  p <- lp$root_point
  out$rootPoint <- layer("root_point", size = p$size, shape = p$shape)
  p <- lp$root_edge
  out$rootEdge <- if (is.null(p)) list(on = FALSE) else list(
    on = TRUE, rootedge = p$rootedge, color = p$color, colorRgba = webgl_rgba(p$color),
    mapped = FALSE, linewidth = p$linewidth, linetype = linetype(p$type),
    alpha = p$alpha, lineend = p$lineend
  )
  out
}

webgl_rgba <- function(colors) {
  as.vector(grDevices::col2rgb(colors, alpha = TRUE))
}


webgl_phylo <- function(tree) {
  if (inherits(tree, "taijitree")) tree <- tree$tree
  tree <- normalize_input_tree(tree)
  if (inherits(tree, "treedata")) tree <- treeio::as.phylo(tree)
  tree
}

# `ids`: stable number of each node of `phylo` (default: its own numbers); `colors$rgba` is indexed by them.
webgl_payload <- function(phylo, colors = NULL, ids = NULL, id_max = NULL) {
  phylo <- ape::reorder.phylo(phylo, "cladewise")
  edge <- phylo$edge
  n_tip <- length(phylo$tip.label)
  root <- n_tip + 1L

  pos <- integer(n_tip + phylo$Nnode)
  pos[edge[, 2]] <- seq_len(nrow(edge))
  id <- c(root, edge[, 2])
  parent <- c(-1L, pos[edge[, 1]])
  length_edge <- if (is.null(phylo$edge.length)) rep(NA_real_, nrow(edge)) else phylo$edge.length
  branch <- c(0, length_edge)

  label <- character(length(id))
  is_tip <- id <= n_tip
  label[is_tip] <- phylo$tip.label[id[is_tip]]
  if (!is.null(phylo$node.label)) {
    node_label <- phylo$node.label[id[!is_tip] - n_tip]
    label[!is_tip] <- ifelse(is.na(node_label), "", node_label)
  }

  stable <- if (is.null(ids)) id else ids[id]
  out <- list(
    n = n_tip,
    parent = encode_raw(parent, 4L),
    branch = encode_raw(branch, 4L),
    id = encode_raw(as.integer(stable), 4L),
    label = I(label)
  )
  if (!is.null(id_max)) out$id_max <- as.integer(id_max)
  if (is.numeric(phylo$root.edge) && length(phylo$root.edge) == 1) out$root_edge <- phylo$root.edge
  if (!is.null(colors$static)) out$color_static <- colors$static
  if (!is.null(colors$rgba)) {
    out$color_rgba <- jsonlite::base64_enc(as.raw(colors$rgba[, stable]))
  }
  out
}

encode_raw <- function(x, size) {
  x <- if (size == 4L && is.integer(x)) x else as.numeric(x)
  jsonlite::base64_enc(writeBin(x, raw(), size = size, endian = "little"))
}

`%||%` <- function(x, y) if (is.null(x)) y else x

webgl_text_box <- function(p) {
  compact <- function(x) x[!vapply(x, is.null, logical(1))]
  compact(list(box = isTRUE(p$label_box), boxFillEnabled = !identical(p$fill_color, "transparent"), boxFill = p$fill_color,
               boxRgba = if (!is.null(p$fill_color)) webgl_rgba(p$fill_color),
               boxBorder = p$border, boxBorderColor = p$border_color,
               boxBorderRgba = if (!is.null(p$border_color)) webgl_rgba(p$border_color),
               boxLinewidth = p$border_linewidth, alpha = p$alpha))
}

webgl_extra_types <- c("extra_heatmap", "extra_tile", "extra_absolute_bar", "extra_relative_bar",
                       "extra_point", "extra_line", "extra_boxplot", "extra_violin", "extra_ridge")
# Layer types that reference an external table (peripheral layers and node pies).
webgl_table_types <- c(webgl_extra_types, "node_pie")

webgl_hex <- function(col) {
  if (is.null(col) || (length(col) == 1 && is.na(col))) return(NULL)
  collapse_hex(col)
}

# Tables referenced by peripheral layers: an identical data.frame is sent once, numbered d1, d2, ... in order of appearance.
webgl_extra_ids <- function(tree) {
  tables <- list()
  ids <- character(0)
  for (l in tree$layers) {
    d <- l$params$data
    if (!l$type %in% webgl_table_types || is.null(d)) next
    hit <- which(vapply(tables, identical, logical(1), d))
    if (length(hit) == 0) {
      tables[[length(tables) + 1L]] <- d
      ids <- c(ids, paste0("d", length(tables)))
    }
  }
  function(d) {
    if (is.null(d)) return(NULL)
    ids[which(vapply(tables, identical, logical(1), d))[1]]
  }
}

webgl_extra_data <- function(tree) {
  if (!inherits(tree, "taijitree") || length(tree$layers) == 0) return(NULL)
  id_of <- webgl_extra_ids(tree)
  out <- list()
  seen <- character(0)
  for (l in tree$layers) {
    d <- l$params$data
    if (!l$type %in% webgl_table_types || is.null(d)) next
    id <- id_of(d)
    if (id %in% seen) next
    seen <- c(seen, id)
    columns <- lapply(names(d), function(nm) {
      v <- d[[nm]]
      type <- if (is.numeric(v)) "num" else if (is.logical(v)) "lgl" else "chr"
      values <- if (type == "chr") as.character(v) else as.vector(v)
      webgl_compact(list(name = nm, type = type, values = I(values),
                         missing = if (type == "chr" && anyNA(v)) I(which(is.na(v))),
                         levels = if (is.factor(v)) I(levels(v))))
    })
    out[[length(out) + 1L]] <- webgl_compact(list(id = id, name = l$params$data_expr,
                                                  expr = l$params$data_expr,
                                                  nrow = nrow(d), columns = columns))
  }
  if (length(out) == 0) NULL else out
}

# Columns used by a layer with empty data (joined tree data), sent with meta.
webgl_extra_fields <- function(p) {
  c(unlist(p$columns), p$variable, p$value, p$colorField, p$sizeField, p$group, p$fillField,
    unlist(p$stats))
}

webgl_extra_params <- function(type, p, id_of) {
  compact <- webgl_compact
  base <- list(
    data = id_of(p$data), treeBy = p$tree_by %||% "label", dataBy = p$data_by,
    palette = if (is_level_palette(p$palette)) webgl_palette(p$palette) else if (length(p$palette) > 1) I(p$palette) else p$palette,
    naColor = webgl_hex(p$na_color), track = p$track_arg, width = p$width, gap = p$gap,
    alpha = p$alpha, legend = isTRUE(p$legend)
  )
  extra <- switch(
    type,
    extra_heatmap = , extra_tile = list(
      columns = if (!is.null(p$columns)) I(p$columns),
      variable = p$variable, value = p$value,
      limits = if (!is.null(p$limits)) I(p$limits),
      borderColor = webgl_hex(p$border_color), linewidth = p$linewidth,
      showColnames = isTRUE(p$show_colnames)
    ),
    extra_relative_bar = list(
      value = p$value,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      borderColor = webgl_hex(p$border_color), linewidth = p$linewidth,
      axis = isTRUE(p$axis), grid = isTRUE(p$grid)
    ),
    extra_absolute_bar = list(
      value = p$value, position = p$position,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      limits = if (!is.null(p$limits)) I(p$limits),
      borderColor = webgl_hex(p$border_color), linewidth = p$linewidth,
      axis = isTRUE(p$axis), grid = isTRUE(p$grid)
    ),
    extra_point = list(
      value = p$value,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      size = if (identical(p$size$type, "static")) p$size$value,
      sizeField = if (identical(p$size$type, "mapped")) p$size$value,
      sizeRange = I(p$size_range), shape = p$shape,
      limits = if (!is.null(p$limits)) I(p$limits),
      axis = isTRUE(p$axis), grid = isTRUE(p$grid)
    ),
    extra_line = list(
      value = p$value, group = p$group,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      linewidth = p$linewidth, linetype = webgl_linetype(p$linetype), naAction = p$na_action,
      closed = isTRUE(p$closed), limits = if (!is.null(p$limits)) I(p$limits),
      axis = isTRUE(p$axis), grid = isTRUE(p$grid), naColor = "#7F7F7F"
    ),
    extra_boxplot = list(
      value = p$value, stats = if (!is.null(p$stats)) as.list(p$stats),
      boxWidth = p$box_width, coef = p$coef, outliers = isTRUE(p$outliers),
      fill = if (identical(p$fill$type, "static")) webgl_hex(p$fill$value),
      fillField = if (identical(p$fill$type, "mapped")) p$fill$value,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      linewidth = p$linewidth, limits = if (!is.null(p$limits)) I(p$limits),
      axis = isTRUE(p$axis), grid = isTRUE(p$grid), naColor = "#7F7F7F"
    ),
    extra_ridge = list(
      value = p$value, stats = if (!is.null(p$stats)) as.list(p$stats),
      scale = p$scale, trim = isTRUE(p$trim),
      bw = if (is.character(p$bw)) p$bw else as.numeric(p$bw), adjust = p$adjust,
      points = p$points, height = p$height, side = p$side, baseline = isTRUE(p$baseline),
      drawQuantiles = if (!is.null(p$draw_quantiles)) I(p$draw_quantiles),
      saturation = p$saturation, gradient = p$gradient, placement = p$placement_arg %||% p$placement,
      fill = if (identical(p$fill$type, "static")) webgl_hex(p$fill$value),
      fillField = if (identical(p$fill$type, "mapped")) p$fill$value,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      linewidth = p$linewidth, linetype = webgl_linetype(p$linetype),
      limits = if (!is.null(p$limits)) I(p$limits),
      axis = isTRUE(p$axis), grid = isTRUE(p$grid), naColor = "#7F7F7F"
    ),
    extra_violin = list(
      value = p$value, stats = if (!is.null(p$stats)) as.list(p$stats),
      scale = p$scale, trim = isTRUE(p$trim),
      bw = if (is.character(p$bw)) p$bw else as.numeric(p$bw), adjust = p$adjust,
      drawQuantiles = if (!is.null(p$draw_quantiles)) I(p$draw_quantiles),
      boxWidth = p$box_width, saturation = p$saturation,
      fill = if (identical(p$fill$type, "static")) webgl_hex(p$fill$value),
      fillField = if (identical(p$fill$type, "mapped")) p$fill$value,
      color = if (identical(p$color$type, "static")) webgl_hex(p$color$value),
      colorField = if (identical(p$color$type, "mapped")) p$color$value,
      linewidth = p$linewidth, limits = if (!is.null(p$limits)) I(p$limits),
      axis = isTRUE(p$axis), grid = isTRUE(p$grid), naColor = "#7F7F7F"
    )
  )
  out <- compact(c(base, extra))
  # Unset optional items are explicitly null so values other than the Studio defaults are not inherited.
  for (nm in c("data", "dataBy", "track", "width", "gap", "limits", "borderColor",
               "colorField", "sizeField", "palette", "variable", "value", "group", "stats",
               "fillField", "drawQuantiles")) {
    if (is.null(out[[nm]])) out[nm] <- list(NULL)
  }
  out
}

# Node pies: columns and join keys are sent as resolved on the R side; colours are hex and named palettes are objects.
webgl_pie_params <- function(p, id_of) {
  hex <- function(cols) vapply(cols, webgl_hex, character(1), USE.NAMES = FALSE)
  palette <- p$palette
  palette <- if (is.null(palette)) NULL else if (!is.null(names(palette)) && all(nzchar(names(palette)))) {
    as.list(stats::setNames(hex(palette), names(palette)))
  } else if (length(palette) > 1) I(hex(palette)) else palette
  out <- list(
    data = id_of(p$data), treeBy = p$key, dataBy = p$data_by,
    tips = I(as.character(p$tips %||% character(0))), format = p$format,
    columns = I(as.character(p$columns %||% character(0))), category = p$category, value = p$value,
    size = p$size, sizeUnit = p$size_unit, sizeBy = p$size_by, sizeRange = I(p$size_range),
    palette = palette, startAngle = p$start_angle, borderColor = webgl_hex(p$border_color),
    linewidth = p$linewidth, alpha = p$alpha, legend = isTRUE(p$legend)
  )
  for (nm in c("dataBy", "category", "value", "sizeBy", "palette", "borderColor")) {
    if (is.null(out[[nm]])) out[nm] <- list(NULL)
  }
  out
}

# The nodes a point or label layer drew when its `data` selected rows, with that R code.
webgl_row_subset <- function(p) {
  if (is.null(p$data_expr)) return(NULL)
  list(nodes = I(as.integer(p$nodes)), codeData = p$data_expr)
}
