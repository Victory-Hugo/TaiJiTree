# Fill of collapsed clades. A collapsed clade is a polygon cut into pieces from its apex, so that the area of a piece is in proportion to
# the tips it stands for: a colour held by n of N tips takes n / N of the area, whatever the layout. The fill comes from the colours of the
# tip branches (default), from one colour, or from a data mapping.

.collapse_fill_summaries <- c("mean", "median", "min", "max")

# One colour, or one per collapsed clade; NA leaves the clade to the data mapping or to the colours of its tips.
validate_collapse_fill_color <- function(color) {
  if (is.null(color)) return(NULL)
  if (!is.character(color) || length(color) < 1) {
    stop("`collapse_fill_color` must be NULL, a static color name or hex ",
         "color, or one per collapsed clade.", call. = FALSE)
  }
  for (col in unique(color[!is.na(color)])) {
    validate_static_color(col, arg = "collapse_fill_color")
  }
  color
}

# `collapse_fill_by`: NULL, an annotation column, a list(column, from, summary, palette, na_color) for all clades,
# or one such entry (or NULL) per collapsed clade. Returns one entry per clade.
normalize_collapse_fill_by <- function(by, n, x) {
  one <- function(s) {
    if (is.null(s)) return(NULL)
    if (is.character(s) && length(s) == 1L && !is.na(s)) s <- list(column = s)
    if (!is.list(s) || !is.character(s$column) || length(s$column) != 1L ||
        is.na(s$column)) {
      stop("`collapse_fill_by` must be an annotation column name, a list ",
           "with `column`, or one of these per collapsed clade.", call. = FALSE)
    }
    from <- s$from %||% "tips"
    if (!from %in% c("tips", "node")) {
      stop("`collapse_fill_by$from` must be \"tips\" or \"node\".",
           call. = FALSE)
    }
    spec <- resolve_color_spec(s$column, list(x$node_data),
                               arg = "collapse_fill_by", palette = s$palette,
                               na_color = s$na_color)
    if (identical(spec$type, "static")) {
      stop("`collapse_fill_by` must name an annotation column.", call. = FALSE)
    }
    summary <- s$summary
    if (spec$continuous && from == "tips") {
      summary <- summary %||% "mean"
      if (!is.character(summary) || length(summary) != 1L ||
          !summary %in% .collapse_fill_summaries) {
        stop("`collapse_fill_by$summary` must be one of ",
             paste0("\"", .collapse_fill_summaries, "\"", collapse = ", "), ".",
             call. = FALSE)
      }
    } else {
      summary <- NULL
    }
    list(spec = spec, from = from, summary = summary)
  }
  if (is.null(by)) return(rep(list(NULL), n))
  per_clade <- is.list(by) && is.null(names(by)) && !is.null(by)
  if (per_clade) {
    if (length(by) != n) {
      stop("`collapse_fill_by` must be one entry or one per collapsed clade (",
           n, ").", call. = FALSE)
    }
    return(lapply(by, one))
  }
  rep(list(one(by)), n)
}

# Levels of a discrete colour scale: those of the values drawn and of `extra`, the values of the tips under collapsed clades whose
# fill is inherited. Their colours are drawn on the wedge, so they take part in the scale.
scale_levels_with <- function(values, extra = NULL) {
  if (length(extra) == 0L) return(scale_levels(values))
  if (is.factor(values)) {
    lv <- levels(values)
    return(lv[lv %in% union(as.character(values), as.character(extra))])
  }
  sort(unique(c(values[!is.na(values)], extra[!is.na(extra)])))
}

# Values of the mapped branch colour at the tips under collapsed clades with an inherited fill.
collapse_scale_extra <- function(x, spec, sources, nodes) {
  if (!identical(spec$type, "mapped")) return(NULL)
  auto <- nodes[vapply(sources, function(s) identical(s$mode, "auto"), logical(1))]
  if (length(auto) == 0L) return(NULL)
  tree <- x$layout_tree
  kids <- tree_child_index(tree)
  n <- length(tree$tip.label)
  auto <- node_index_of(x, auto)
  tips <- unique(unlist(lapply(auto, function(nd) {
    ids <- descendant_nodes(tree, nd, self_include = FALSE, kids = kids)
    ids[ids <= n]
  }), use.names = FALSE))
  node_values(x, spec$value)[tips]
}

# Colour of every node in `values` on the scale of the branch colour; the scale is trained on the nodes drawn, values outside
# its range take the nearest end and unknown levels the missing-value colour.
mapped_scale_hex <- function(spec, trained, values) {
  na <- spec$na_color %||% "grey50"
  if (isTRUE(spec$continuous)) {
    trained <- c(trained, spec$extra)
    trained <- trained[is.finite(trained)]
    if (length(trained) == 0L) return(rep(collapse_hex(na), length(values)))
    colors <- spec$palette %||% taijitree_continuous_palette()
    sc <- ggplot2::scale_color_gradientn(
      colours = grDevices::colorRampPalette(colors)(256), na.value = na,
      oob = scales::squish
    )
    sc$train(trained)
    return(collapse_hex(sc$map(values)))
  }
  colors <- spec$palette %||% tidyplots_discrete_friendly()
  sc <- discrete_color_scale(ggplot2::scale_color_discrete, colors, na.value = na)
  sc$train(as.character(scale_levels_with(trained, spec$extra)))
  collapse_hex(sc$map(as.character(values)))
}

# "#RRGGBB" ("#RRGGBBAA" when not opaque) of colours of any spelling, so that equal colours are counted together.
collapse_hex <- function(color) {
  rgb <- grDevices::col2rgb(color, alpha = TRUE)
  out <- sprintf("#%02X%02X%02X", rgb[1L, ], rgb[2L, ], rgb[3L, ])
  clear <- rgb[4L, ] < 255L
  out[clear] <- paste0(out[clear], sprintf("%02X", rgb[4L, clear]))
  out
}

# Values of `var` indexed by the ape numbers of `x$tree`.
node_values <- function(x, var) {
  x$node_data[[var]][match(node_ids_of(x), x$node_data$node)]
}

# The colour each tip branch is drawn with: a colour set on its clade, else the mapping or the fixed colour of the branches.
collapse_tip_hex <- function(x, tips) {
  spec <- x$branch_color
  out <- if (identical(spec$type, "mapped")) {
    mapped_scale_hex(spec, x$layout_data[[spec$value]],
                     node_values(x, spec$value)[tips])
  } else {
    rep(collapse_hex(spec$value), length(tips))
  }
  over <- clade_color_values(x)
  if (!is.null(over)) {
    tip_ids <- node_id(x, tips)
    hit <- !is.na(over[tip_ids])
    out[hit] <- collapse_hex(over[tip_ids][hit])
  }
  out
}

# Distinct codes in order of frequency, ties in order of first appearance, with the cumulative share of each.
composition_pieces <- function(codes) {
  key <- ifelse(is.na(codes), "\001", codes)
  first <- !duplicated(key)
  n <- tabulate(match(key, key[first]))
  ord <- order(-n, seq_along(n))
  cum <- cumsum(n[ord]) / sum(n)
  cum[length(cum)] <- 1
  list(code = codes[first][ord], n = n[ord], cum = cum)
}

summarize_tips <- function(values, how) {
  values <- values[is.finite(values)]
  if (length(values) == 0L) return(NA_real_)
  switch(how, mean = mean(values), median = stats::median(values),
         min = min(values), max = max(values))
}

# Tips of a clade in the order of the layout.
clade_tips <- function(tree, node, kids, rank) {
  ids <- descendant_nodes(tree, node, self_include = FALSE, kids = kids)
  ids <- ids[ids <= length(tree$tip.label)]
  ids[order(rank[ids])]
}

tip_rank <- function(tree) {
  n <- length(tree$tip.label)
  child <- ape::reorder.phylo(tree, "cladewise")$edge[, 2]
  rank <- integer(n)
  rank[child[child <= n]] <- seq_len(n)
  rank
}

# Polygon of one collapsed clade: a triangle (apex first, then the two ends of its base) or a sector of a ring.
polygon_pieces <- function(shape, cum) {
  k <- length(cum)
  from <- c(0, cum[-k])
  if (identical(shape$kind, "triangle")) {
    v <- shape$v
    at <- function(t) cbind(v[2L, 1L] + (v[3L, 1L] - v[2L, 1L]) * t,
                            v[2L, 2L] + (v[3L, 2L] - v[2L, 2L]) * t)
    p0 <- at(from)
    p1 <- at(cum)
    return(data.frame(
      x = c(rbind(v[1L, 1L], p0[, 1L], p1[, 1L])),
      y = c(rbind(v[1L, 2L], p0[, 2L], p1[, 2L])),
      piece = rep(seq_len(k), each = 3L)
    ))
  }
  span <- shape$theta[2L] - shape$theta[1L]
  parts <- lapply(seq_len(k), function(i) {
    a <- shape$theta[1L] + span * c(from[i], cum[i])
    m <- max(2L, ceiling(abs(diff(a)) / (2 * pi) * 160))
    th <- seq(a[1L], a[2L], length.out = m)
    data.frame(x = c(shape$outer * cos(th), rev(shape$inner * cos(th))),
               y = c(shape$outer * sin(th), rev(shape$inner * sin(th))),
               piece = i)
  })
  do.call(rbind, parts)
}

# Where the fill of each collapsed clade comes from, in the order of the clades: priority fixed colour > data mapping > tips.
collapse_fill_sources <- function(color, by, nodes, x) {
  n <- length(nodes)
  if (length(color) > 1L && length(color) != n) {
    stop("`collapse_fill_color` must be one color or one per collapsed clade (",
         n, ").", call. = FALSE)
  }
  color <- if (is.null(color)) rep(NA_character_, n) else rep_len(color, n)
  by <- normalize_collapse_fill_by(by, n, x)
  lapply(seq_len(n), function(i) {
    if (!is.na(color[i])) {
      list(mode = "fixed", color = collapse_hex(color[i]))
    } else if (!is.null(by[[i]])) {
      c(list(mode = "mapped"), by[[i]])
    } else {
      list(mode = "auto")
    }
  })
}

# Pieces of all collapsed clades: `static` rows carry a colour, `mapped` rows (one table per mapping) a value of the scale.
collapse_fill_data <- function(x) {
  cf <- x$collapse_fill
  nodes <- x$collapse_state$nodes
  index <- node_index_of(x, nodes)
  tree <- x$layout_tree
  kids <- tree_child_index(tree)
  rank <- tip_rank(tree)
  tips <- lapply(seq_along(nodes), function(i) {
    if (identical(cf$sources[[i]]$mode, "fixed") ||
        identical(cf$sources[[i]]$from, "node")) {
      integer(0)
    } else {
      clade_tips(tree, index[i], kids, rank)
    }
  })
  auto <- vapply(cf$sources, function(s) identical(s$mode, "auto"), logical(1))
  need <- unique(unlist(tips[auto], use.names = FALSE))
  hex <- character(length(tree$tip.label))
  if (length(need) > 0L) hex[need] <- collapse_tip_hex(x, need)

  static <- list()
  mapped <- list()
  for (i in seq_along(nodes)) {
    src <- cf$sources[[i]]
    shape <- cf$shapes[[as.character(nodes[i])]]
    if (is.null(shape)) next
    if (identical(src$mode, "fixed")) {
      pieces <- list(code = src$color, cum = 1)
    } else if (identical(src$mode, "auto")) {
      pieces <- composition_pieces(hex[tips[[i]]])
    } else {
      var <- src$spec$value
      values <- node_values(x, var)
      if (src$from == "node") {
        raw <- values[index[i]]
        pieces <- list(code = if (isTRUE(src$spec$continuous)) raw else as.character(raw),
                       cum = 1)
      } else if (isTRUE(src$spec$continuous)) {
        pieces <- list(code = summarize_tips(values[tips[[i]]], src$summary), cum = 1)
      } else {
        pieces <- composition_pieces(as.character(values[tips[[i]]]))
      }
    }
    poly <- polygon_pieces(shape, pieces$cum)
    poly$group <- paste(nodes[i], poly$piece)
    code <- pieces$code[poly$piece]
    if (identical(src$mode, "mapped")) {
      key <- paste(color_scale_key(src$spec), src$from, src$summary, sep = "|")
      missing <- is.na(code)
      poly$.fill <- NA_character_
      poly$.value <- code
      poly$.fill[missing] <- collapse_hex(src$spec$na_color %||% "grey50")
      mapped[[key]]$spec <- src$spec
      mapped[[key]]$name <- var
      mapped[[key]]$rows <- c(mapped[[key]]$rows, list(poly))
    } else {
      poly$.fill <- code
      poly$.value <- NA
      static <- c(static, list(poly))
    }
  }
  list(static = static, mapped = mapped)
}

bind_pieces <- function(parts, columns) {
  do.call(rbind, parts)[, columns, drop = FALSE]
}

# Adds the fill and border layers of the collapsed clades. Fixed and inherited colours share one layer; every data mapping has a layer
# and a colour scale of its own (missing values take the missing-value colour in the first layer); the borders come last.
draw_collapse_wedges <- function(x, sources, border_color, alpha, linewidth,
                                 lineend, shapes) {
  nodes <- x$collapse_state$nodes
  if (length(border_color) > 1L && length(border_color) != length(nodes)) {
    stop("`collapse_border_color` must be one color or one per collapsed ",
         "clade (", length(nodes), ").", call. = FALSE)
  }
  x$collapse_fill <- list(sources = sources, shapes = shapes, alpha = alpha)
  pieces <- collapse_fill_data(x)
  fill_map <- ggplot2::aes(x = .data$x, y = .data$y, group = .data$group)
  polygon <- function(dat, mapping, ...) {
    ggplot2::geom_polygon(data = dat, mapping = mapping, inherit.aes = FALSE,
                          alpha = alpha, ...)
  }

  static <- c(pieces$static, lapply(pieces$mapped, function(m) {
    do.call(rbind, lapply(m$rows, function(r) r[!is.na(r$.fill), , drop = FALSE]))
  }))
  static <- Filter(function(d) nrow(d) > 0L, static)
  if (length(static) > 0L) {
    dat <- bind_pieces(static, c("x", "y", "group", ".fill"))
    attr(dat, "taiji_collapse_fill") <- TRUE
    x <- extra_add_scale(x, "fill", ggplot2::scale_fill_identity())
    x$plot <- x$plot + polygon(dat, ggplot2::aes(
      x = .data$x, y = .data$y, group = .data$group, fill = .data$.fill),
      colour = NA)
  }
  for (m in pieces$mapped) {
    rows <- do.call(rbind, lapply(m$rows, function(r) r[is.na(r$.fill), , drop = FALSE]))
    if (nrow(rows) == 0L) next
    spec <- m$spec
    rows$.value <- if (isTRUE(spec$continuous)) as.numeric(rows$.value) else
      factor(rows$.value, levels = scale_levels(rows$.value))
    x <- extra_add_scale(x, "fill", extra_color_scale(
      "fill", m$name, isTRUE(spec$continuous), spec$palette, spec$na_color %||% "grey50"))
    x$plot <- x$plot + polygon(bind_pieces(list(rows), c("x", "y", "group", ".value")), ggplot2::aes(
      x = .data$x, y = .data$y, group = .data$group, fill = .data$.value),
      colour = NA)
  }
  border <- rep_len(border_color, length(nodes))
  for (col in unique(border)) {
    rows <- x$collapse_data$group %in% nodes[border == col]
    x$plot <- x$plot + ggplot2::geom_polygon(
      data = x$collapse_data[rows, , drop = FALSE], mapping = fill_map,
      inherit.aes = FALSE, fill = NA, color = col, linewidth = linewidth,
      lineend = lineend)
  }
  x
}

# After a colour change of clades the inherited fills follow: the data of the shared fill layer is replaced, its mapping stays.
refresh_collapse_fill <- function(x) {
  cf <- x$collapse_fill
  if (is.null(cf) ||
      !any(vapply(cf$sources, function(s) identical(s$mode, "auto"), logical(1)))) {
    return(x)
  }
  at <- which(vapply(x$plot$layers, function(l) {
    isTRUE(attr(l$data, "taiji_collapse_fill"))
  }, logical(1)))
  if (length(at) != 1L) return(x)
  pieces <- collapse_fill_data(x)
  static <- c(pieces$static, lapply(pieces$mapped, function(m) {
    do.call(rbind, lapply(m$rows, function(r) r[!is.na(r$.fill), , drop = FALSE]))
  }))
  static <- Filter(function(d) nrow(d) > 0L, static)
  dat <- bind_pieces(static, c("x", "y", "group", ".fill"))
  attr(dat, "taiji_collapse_fill") <- TRUE
  set_layer_fields(x, at, data = dat)
}
