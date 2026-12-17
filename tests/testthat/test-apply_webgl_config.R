widget_config <- function(...) {
  cfg <- list(
    version = 1,
    source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    annotations = list(),
    styles = list(tipLabels = list(on = TRUE, fontsize = "auto", color = "black", mapped = FALSE),
                  tipPoints = list(on = FALSE), nodePoints = list(on = FALSE))
  )
  args <- list(...)
  cfg[names(args)] <- args
  cfg
}

test_that("apply_webgl_config() rebuilds layout, collapse and layers", {
  set.seed(3)
  tr <- ape::rtree(40)
  x <- taijitree(tr)
  open <- 50L
  cfg <- widget_config(
    layout = "fan", openAngle = 40,
    collapse = list(nodes = list(open), shape = "max", height = list(rel = 1)),
    annotations = list(
      list(type = "highlight", node = 45L, shape = "auto", fill = "#CC6677",
           border = "#112233", alpha = 0.3, linewidth = 1.2, extend = 0, expand = 0, toBottom = FALSE),
      list(type = "clade_label", nodes = list(60L), label = "B", color = "#AA3377",
           barOffset = 0.05, labelOffset = 0.1, extend = 0, align = FALSE, angle = 90,
           fontsize = "auto", hjust = 0, box = FALSE, boxFill = "white", hidden = FALSE)
    ),
    styles = list(tipLabels = list(on = TRUE, fontsize = 4, color = "navy", mapped = FALSE, align = TRUE),
                  tipPoints = list(on = TRUE, size = 1, color = "#3366CC", mapped = FALSE, shape = 15),
                  nodePoints = list(on = FALSE))
  )
  g <- apply_webgl_config(x, jsonlite::toJSON(cfg, auto_unbox = TRUE))
  ref <- taijitree(tr) |>
    add_fan_tree(ladderize = TRUE, open_angle = 40, collapse_nodes = open) |>
    add_highlight(node = 45, fill_color = "#CC6677", border_color = "#112233", alpha = 0.3, linewidth = 1.2) |>
    add_tip_points(size = 1, color = "#3366CC", shape = 15) |>
    add_tip_labels(fontsize = 4, color = "navy", align = TRUE) |>
    add_clade_label(node = 60, label = "B", color = "#AA3377", bar_offset = 0.05,
                    label_offset = 0.1, angle = 90, hjust = 0)
  expect_identical(g$layout, "fan")
  expect_identical(g$layout_params$open_angle, 40)
  expect_identical(g$collapse_state$nodes, ref$collapse_state$nodes)
  expect_identical(g$annotations, ref$annotations)
  expect_identical(g$layout_data$label, ref$layout_data$label)
  expect_identical(g$point_params$tip[c("size", "shape", "color")],
                   ref$point_params$tip[c("size", "shape", "color")])
  expect_identical(g$tip_label_params[c("fontsize", "align", "color_spec")],
                   ref$tip_label_params[c("fontsize", "align", "color_spec")])

  shiny_like <- jsonlite::fromJSON(jsonlite::toJSON(cfg, auto_unbox = TRUE))
  expect_identical(apply_webgl_config(x, shiny_like)$annotations, g$annotations)
})

test_that("apply_webgl_config() resolves tip-label references and Newick sources", {
  tr <- ape::read.tree(text = "((A:1,B:1):1,((C:1,D:1):1,E:2):1);")
  cfg <- list(
    version = 1,
    source = list(kind = "newick", name = "t.nwk", newick = ape::write.tree(tr)),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(c("C", "D")), shape = "min", height = list(rows = 2)),
    annotations = list(list(type = "highlight", node = c("A", "B"), fill = "red"),
                       list(type = "clade_label", nodes = list(c("E", "E")), label = "tip E")),
    styles = list(tipLabels = list(on = FALSE))
  )
  expect_message(g <- apply_webgl_config(NULL, cfg), "collapse height")
  expect_identical(g$collapse_state$nodes, ape::getMRCA(g$tree, c("C", "D")))
  expect_identical(g$layout_params$collapse_shape, "min")
  expect_identical(g$annotations[[1]]$node, ape::getMRCA(g$tree, c("A", "B")))
  expect_identical(g$annotations[[2]]$nodes, which(g$tree$tip.label == "E"))
})

test_that("apply_webgl_config() skips settings without an R equivalent", {
  tr <- ape::rtree(10)
  cfg <- widget_config(layout = "ape", collapse = list(nodes = list(), shape = "mixed", height = list(rel = 1)),
                       annotations = list(list(type = "clade_label", nodes = list(12L), label = "x")))
  expect_message(g <- apply_webgl_config(tr, cfg), "collapse shape, clade label")
  expect_identical(g$layout, "ape")
  expect_length(g$annotations, 0)
  expect_error(apply_webgl_config(tr, list(a = 1)), "not a WebGL view configuration")
})

test_that("apply_webgl_config() restores mapped colors with palette and na_color", {
  set.seed(4)
  tr <- ape::rtree(15)
  n_node <- 15 + tr$Nnode
  dat <- data.frame(node = seq_len(n_node), v = runif(n_node),
                    g = rep(c("a", "b", "c"), length.out = n_node))
  src <- taijitree(tr) |> add_extra_data(dat, quiet = TRUE)
  cfg <- widget_config(
    version = 2,
    source = list(kind = "widget", expr = "x$tree", data = "x$node_data",
                  ladderize = TRUE, right = FALSE),
    branch = list(colorBy = list(field = "v", palette = "magma", naColor = "#00FF00"),
                  color = NULL),
    legend = list(position = "top", titles = list(v = "Rate", g = "Grp", gone = "X")),
    styles = list(tipLabels = list(on = FALSE),
                  tipPoints = list(on = TRUE, size = "auto", shape = 16, mapped = TRUE, color = "g",
                                   colorBy = list(field = "g", palette = c("#111111", "#222222", "#333333"),
                                                  naColor = NULL)),
                  nodePoints = list(on = FALSE))
  )
  g <- apply_webgl_config(src, jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  expect_equal(g$branch_color$value, "v")
  expect_equal(g$branch_color$palette_spec, "magma")
  expect_equal(g$branch_color$na_color, "#00FF00")
  expect_equal(g$point_params$tip$color$palette, c("#111111", "#222222", "#333333"))
  expect_equal(g$legend_position, "top")
  titles <- vapply(g$plot$scales$scales, function(s) format(s$name), "")
  expect_setequal(titles, c("Rate", "Grp"))
})

test_that("apply_webgl_config() passes the data key, join and sheet", {
  skip_if_not_installed("readxl")
  f <- test_path("fixtures", "extra.xlsx")
  tr <- ape::read.tree(test_path("fixtures", "extra.nwk"))
  cfg <- widget_config(
    source = list(kind = "newick", newick = ape::write.tree(tr), ladderize = FALSE, right = FALSE),
    data = list(name = f, treeBy = "label", dataBy = "taxon", join = "inner", sheet = "meta"),
    branch = list(colorBy = list(field = "score"), numeric = TRUE)
  )
  p <- apply_webgl_config(NULL, jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  want <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(f, tree_by = "label", data_by = "taxon", join = "inner",
                   sheet = "meta", quiet = TRUE)
  expect_identical(p$node_data, want$node_data)
  expect_equal(sum(!is.na(p$layout_data$score)), 4)
})

test_that("apply_webgl_config() reads data by path, from the package, or from the edited CSV", {
  tr <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);")
  dat <- data.frame(id = c("a", "b", "c", "d"), score = c(1, 2.5, NA, 4))
  dir <- tempfile("tt-data-")
  dir.create(dir)
  utils::write.csv(dat, file.path(dir, "scores.csv"), row.names = FALSE)
  edited <- transform(dat, score = c(9, 2.5, NA, 4))
  utils::write.csv(edited, file.path(dir, "scores_edited.csv"), row.names = FALSE)
  cfg_for <- function(data) widget_config(
    source = list(kind = "newick", newick = ape::write.tree(tr), ladderize = FALSE, right = FALSE),
    data = c(list(treeBy = "label", dataBy = "id", join = "left"), data),
    branch = list(colorBy = list(field = "score"), numeric = TRUE)
  )
  build <- function(data) apply_webgl_config(NULL, jsonlite::toJSON(cfg_for(data), auto_unbox = TRUE, null = "null"))
  scores <- function(p) p$layout_data$score[match(c("a", "b", "c", "d"), p$layout_data$label)]
  # absolute path wins over the file name
  expect_equal(scores(build(list(name = "scores.csv", path = file.path(dir, "scores.csv")))), dat$score)
  # edited table: the exported CSV next to the original
  expect_equal(scores(build(list(name = "scores.csv", path = file.path(dir, "scores.csv"), edited = TRUE, editedFile = "scores_edited.csv"))), edited$score)
  # data shipped with the package
  tree <- ape::read.tree(system.file("extdata", "example_tree.nwk", package = "taijitree"))
  cfg <- widget_config(
    source = list(kind = "newick", newick = ape::write.tree(tree), ladderize = FALSE, right = FALSE),
    data = list(name = "tip_metadata.csv", builtin = "tip_metadata.csv", treeBy = "node", dataBy = "node", join = "left"),
    branch = list(colorBy = list(field = "dnds"), numeric = TRUE)
  )
  p <- apply_webgl_config(NULL, jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  expect_true(any(!is.na(p$node_data$dnds)))
})

test_that("apply_webgl_config() joins every table the mappings read and maps each from its own table", {
  tr <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);")
  dir <- tempfile("tt-joins-")
  dir.create(dir)
  utils::write.csv(data.frame(label = c("a", "b", "c", "d"), group = c("x", "x", "y", "y")), file.path(dir, "one.csv"), row.names = FALSE)
  utils::write.csv(data.frame(id = c("a", "b", "c", "d"), group = c("p", "q", "p", "q"), score = 1:4), file.path(dir, "two.csv"), row.names = FALSE)
  cfg <- list(
    version = 5,
    source = list(kind = "newick", newick = ape::write.tree(tr), ladderize = FALSE, right = FALSE),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    joins = list(
      list(id = "t1", name = "one.csv", path = file.path(dir, "one.csv"), treeBy = "label", dataBy = "label", join = "left"),
      list(id = "t2", name = "two.csv", path = file.path(dir, "two.csv"), treeBy = "label", dataBy = "id", join = "left",
           fields = list(group = "group.extra"))
    ),
    branch = list(colorBy = list(data = "t1", field = "group"), numeric = FALSE),
    layers = list(
      list(id = "tree", type = "tree"),
      list(id = "L1", type = "tip_points", visible = TRUE,
           params = list(size = "auto", shape = 16, mapped = TRUE, colorBy = list(data = "t2", field = "group"))),
      list(id = "L2", type = "node_points", visible = TRUE,
           params = list(size = "auto", shape = 16, mapped = TRUE, colorBy = list(data = "gone", field = "group")))
    ),
    legend = list(position = "right", titles = list(), hidden = list(), order = list())
  )
  # R reports the renamed column of the second table; the mapping of a table that is gone is skipped with a message.
  expect_warning(expect_message(p <- apply_webgl_config(NULL, jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null")), "not available"), "renamed: group")
  at <- match(c("a", "b", "c", "d"), p$layout_data$label)
  expect_equal(p$layout_data$group[at], c("x", "x", "y", "y"))
  expect_equal(p$layout_data$group.extra[at], c("p", "q", "p", "q"))
  expect_equal(p$branch_color$value, "group")
  expect_equal(p$point_params$tip$color$value, "group.extra")
  expect_false(identical(p$point_params$node$color$type, "mapped"))
  titles <- vapply(p$plot$scales$scales, function(s) format(s$name), "")
  expect_true("group" %in% titles)
  expect_false("group.extra" %in% titles)
})

test_that("apply_webgl_config() hides the legends Studio hides for their many categories", {
  set.seed(6)
  tr <- ape::rtree(60)
  n_node <- 60 + tr$Nnode
  src <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data.frame(node = seq_len(n_node), g = sprintf("c%02d", seq_len(n_node) %% 55)), quiet = TRUE)
  cfg <- function(legend) {
    widget_config(
      version = 3,
      source = list(kind = "widget", expr = "x$tree", data = "x$node_data", ladderize = TRUE, right = FALSE),
      branch = list(colorBy = list(field = "g"), numeric = FALSE),
      legend = c(list(position = "right", titles = setNames(list(), character(0)), hidden = list(), order = list()), legend)
    )
  }
  guide_of <- function(p) {
    s <- Filter(function(s) identical(format(s$name), "g"), p$plot$scales$scales)[[1]]
    if (is.character(s$guide)) s$guide else class(s$guide)[1]
  }
  apply <- function(legend) apply_webgl_config(src, jsonlite::toJSON(cfg(legend), auto_unbox = TRUE, null = "null"))
  hidden <- apply(list(crowded = list("g")))
  expect_identical(guide_of(hidden), "none")
  expect_identical(hidden$legend_hidden, "g")
  shown <- apply(list(crowded = list("g"), shown = list("g")))
  expect_false(identical(guide_of(shown), "none"))
  expect_identical(shown$legend_shown, "g")
  expect_false(identical(guide_of(apply(list())), "none"))
})

test_that("apply_webgl_config() restores continuous for numeric branch colors", {
  set.seed(5)
  tr <- ape::rtree(12)
  n_node <- 12 + tr$Nnode
  src <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data.frame(node = seq_len(n_node), v = runif(n_node)), quiet = TRUE)
  cfg <- function(version, continuous) {
    widget_config(
      version = version,
      source = list(kind = "widget", expr = "x$tree", data = "x$node_data", ladderize = TRUE, right = FALSE),
      branch = list(colorBy = list(field = "v"), numeric = TRUE, continuous = continuous)
    )
  }
  gradient <- function(c) {
    g <- apply_webgl_config(src, jsonlite::toJSON(c, auto_unbox = TRUE, null = "null"))
    g$branch_color$gradient
  }
  expect_true(gradient(cfg(3, TRUE)))
  expect_false(gradient(cfg(3, FALSE)))
  expect_false(gradient(cfg(2, NULL)))
  expect_true(gradient(cfg(3, NULL)))
})

test_that("apply_webgl_config() restores guide lines, node labels, branch lengths, root point and root edge", {
  set.seed(11)
  tr <- ape::rtree(14)
  x <- taijitree(tr, verbose = FALSE)
  cfg <- widget_config(
    styles = list(
      tipLabels = list(on = TRUE, fontsize = "auto", color = "black", mapped = FALSE, align = TRUE, hjust = 0.2, vjust = 0.8),
      tipPoints = list(on = FALSE), nodePoints = list(on = FALSE),
      tipPointLines = list(on = TRUE, linetype = "dashed", linewidth = 0.4, inherit = TRUE),
      nodeLabels = list(on = TRUE, fontsize = 5, hjust = 0, color = "red", mapped = FALSE),
      branchLengths = list(on = TRUE, digits = 2, fontsize = "auto", vjust = -0.5, color = "black", mapped = FALSE),
      rootPoint = list(on = TRUE, size = 3, shape = 15, color = "navy", mapped = FALSE),
      rootEdge = list(on = TRUE, rootedge = 0.25, color = "blue", linewidth = 1, linetype = "dotted", alpha = 0.5, lineend = "round")
    )
  )
  g <- apply_webgl_config(x, jsonlite::toJSON(cfg, auto_unbox = TRUE))
  ref <- taijitree(tr, verbose = FALSE) |>
    add_rectangular_tree(ladderize = TRUE, show_all_tip = TRUE) |>
    add_tip_labels(align = TRUE, hjust = 0.2, vjust = 0.8) |>
    add_tip_point_lines(type = "dashed", linewidth = 0.4) |>
    add_node_labels(fontsize = 5, color = "red", hjust = 0) |>
    add_branch_lengths(digits = 2, vjust = -0.5) |>
    add_root_point(size = 3, shape = 15, color = "navy") |>
    add_root_edge(rootedge = 0.25, color = "blue", linewidth = 1, type = "dotted", alpha = 0.5)
  expect_equal(length(g$plot$layers), length(ref$plot$layers))
  strip <- function(p) lapply(p, function(e) e[setdiff(names(e), c("layer", "layer_index"))])
  expect_identical(strip(g$layer_params)[names(ref$layer_params)], strip(ref$layer_params))
  expect_identical(g$tip_label_params$hjust, 0.2)
  expect_identical(g$tip_label_params$vjust, 0.8)

  unsupported <- widget_config(
    layout = "fan",
    styles = list(tipLabels = list(on = FALSE), tipPoints = list(on = FALSE), nodePoints = list(on = FALSE),
                  branchLengths = list(on = TRUE, digits = 3, vjust = -0.3, color = "black", mapped = FALSE))
  )
  expect_message(apply_webgl_config(x, jsonlite::toJSON(unsupported, auto_unbox = TRUE)), "branch lengths")
})

layer_types <- function(x) vapply(x$layers, `[[`, "", "type")

test_that("apply_webgl_config() adds layers in configuration order, keeping several of one type", {
  set.seed(12)
  tr <- ape::rtree(30)
  cfg <- list(
    version = 4,
    source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    layers = list(
      list(id = "a", type = "highlight", visible = TRUE, params = list(node = 40L, alpha = 0.2)),
      list(id = "b", type = "highlight", visible = TRUE, params = list(node = 45L)),
      list(id = "tree", type = "tree"),
      list(id = "c", type = "tip_points", visible = TRUE, params = list(size = 1, shape = 16, color = "red", mapped = FALSE)),
      list(id = "d", type = "tip_labels", visible = TRUE, params = list(fontsize = "auto", color = "black", mapped = FALSE)),
      list(id = "e", type = "tip_points", visible = TRUE, params = list(size = 3, shape = 15, color = "blue", mapped = FALSE)),
      list(id = "f", type = "node_points", visible = FALSE, params = list(size = 2, color = "black", mapped = FALSE))
    )
  )
  g <- apply_webgl_config(taijitree(tr), jsonlite::toJSON(cfg, auto_unbox = TRUE))
  expect_equal(layer_types(g), c("highlight", "highlight", "tree", "tip_points", "tip_labels", "tip_points"))
  expect_equal(vapply(g$layers[1:2], function(l) l$params$node, integer(1)), c(40L, 45L))
  expect_equal(vapply(g$layers[c(4, 6)], function(l) l$params$size, numeric(1)), c(1, 3))
  ref <- taijitree(tr) |>
    add_rectangular_tree(ladderize = TRUE, show_all_tip = TRUE) |>
    add_highlight(node = 45, to_bottom = TRUE) |>
    add_highlight(node = 40, alpha = 0.2, to_bottom = TRUE) |>
    add_tip_points(size = 1, color = "red") |>
    add_tip_labels() |>
    add_tip_points(size = 3, shape = 15, color = "blue")
  expect_equal(layer_types(g), layer_types(ref))
  expect_equal(length(g$plot$layers), length(ref$plot$layers))
  geoms <- function(p) unname(vapply(p$layers, function(l) class(l$geom)[1], ""))
  expect_identical(geoms(g$plot), geoms(ref$plot))
})

test_that("a drawn object round-trips through show_webgl() layers and apply_webgl_config()", {
  set.seed(13)
  tr <- ape::rtree(30)
  x <- taijitree(tr, verbose = FALSE) |>
    add_rectangular_tree(show_all_tip = TRUE) |>
    add_tip_points(size = 1) |>
    add_highlight(node = 40, fill_color = "red") |>
    add_tip_points(size = 3, shape = "square", color = "blue") |>
    add_highlight(node = 45, to_bottom = TRUE) |>
    add_tip_labels()
  layers <- show_webgl(x)$x$layers
  cfg <- list(version = 4, source = list(kind = "widget", expr = "x$tree", ladderize = FALSE, right = FALSE),
              layout = "rectangular", openAngle = 15,
              collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
              layers = layers)
  g <- apply_webgl_config(x, jsonlite::fromJSON(jsonlite::toJSON(cfg, auto_unbox = TRUE), simplifyVector = FALSE))
  expect_equal(layer_types(g), layer_types(x))
  expect_equal(vapply(g$layers, function(l) l$params$node %||% NA_integer_, integer(1)),
               vapply(x$layers, function(l) l$params$node %||% NA_integer_, integer(1)))
  geoms <- function(p) unname(vapply(p$layers, function(l) class(l$geom)[1], ""))
  expect_identical(geoms(g$plot), geoms(x$plot))
})

test_that("apply_webgl_config() restores balance highlights, node text, links and node ranges in order", {
  skip_if_not_installed("treeio")
  skip_if_not_installed("dplyr")
  set.seed(10)
  tr <- ape::rtree(20)
  n_node <- 20 + tr$Nnode
  d <- dplyr::tibble(node = 21:n_node)
  d$height_0.95_HPD <- lapply(seq_along(d$node), function(i) c(0.1 * i, 0.1 * i + 0.4))
  d$support <- seq_along(d$node)
  td <- treeio::treedata(phylo = tr, data = d)
  x <- taijitree(td, verbose = FALSE) |>
    add_rectangular_tree(show_all_tip = TRUE) |>
    add_balance_highlight(node = 25, fill_color = "red", linetype = "dashed") |>
    add_annotation_text(label = support, data = filter_rows(support > 5), fontsize = 4, label_box = TRUE) |>
    add_link(begin = c("t1", "t2"), end = c("t7", "t9"), curve = -0.3, type = "dotted") |>
    add_node_range(range = height_0.95_HPD, linewidth = 2, alpha = 0.3)
  layers <- show_webgl(x)$x$layers
  expect_equal(show_webgl(x)$x$data_expr, "x$node_data")
  cfg <- list(version = 4, source = list(kind = "widget", expr = "x$tree", data = "x$node_data", ladderize = FALSE, right = FALSE),
              layout = "rectangular", openAngle = 15,
              collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
              layers = layers)
  g <- apply_webgl_config(x, jsonlite::fromJSON(jsonlite::toJSON(cfg, auto_unbox = TRUE), simplifyVector = FALSE))
  expect_equal(layer_types(g), layer_types(x))
  key <- function(p) lapply(p$layers, function(l) l$params[intersect(c("node", "nodes", "begin", "end", "curve", "range", "linewidth", "alpha", "linetype", "type", "label_expr", "data_expr", "fontsize"), names(l$params))])
  expect_equal(key(g), key(x))
  geoms <- function(p) unname(vapply(p$layers, function(l) class(l$geom)[1], ""))
  expect_identical(geoms(g$plot), geoms(x$plot))
})

test_that("apply_webgl_config() restores node ranges in the polar layouts and the time axis of the scale grid", {
  skip_if_not_installed("treeio")
  skip_if_not_installed("dplyr")
  set.seed(10)
  tr <- ape::rcoal(20)
  depth <- ape::node.depth.edgelength(tr)
  n_all <- length(depth)
  d_all <- dplyr::tibble(node = seq_len(n_all), height = max(depth) - depth)
  d_all$height_0.95_HPD <- lapply(d_all$height, function(h) c(max(0, h - 0.05), h + 0.05))
  td <- treeio::treedata(phylo = tr, data = d_all)
  x <- taijitree(td, verbose = FALSE) |>
    add_circular_tree(show_all_tip = TRUE, ladderize = FALSE) |>
    add_scale_grid(position = 2010, interval = 0.5, time = "calendar", reference = 2020, reverse = TRUE, unit = "yr",
                   label_offset_x = 3, label_offset_y = -5) |>
    add_node_range(range = height_0.95_HPD, linewidth = 2, alpha = 0.3)
  layers <- show_webgl(x)$x$layers
  grid <- Filter(function(l) l$type == "scale_grid", layers)[[1]]$params
  expect_identical(grid$time, "calendar")
  expect_equal(grid$interval, 0.5)
  expect_equal(grid$reference, 2020)
  expect_true(grid$reverse)
  expect_identical(grid$unit, "yr")
  expect_equal(c(grid$labelOffsetX, grid$labelOffsetY), c(3, -5))
  cfg <- list(version = 4, source = list(kind = "widget", expr = "x$tree", data = "x$node_data", ladderize = FALSE, right = FALSE),
              layout = "circular", openAngle = 15,
              collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
              layers = layers)
  g <- apply_webgl_config(x, jsonlite::fromJSON(jsonlite::toJSON(cfg, auto_unbox = TRUE), simplifyVector = FALSE))
  expect_equal(layer_types(g), layer_types(x))
  key <- function(p) lapply(p$layers, function(l) l$params[intersect(c("range", "linewidth", "alpha", "interval", "position", "time", "reference", "reverse", "unit", "label_offset_x", "label_offset_y"), names(l$params))])
  expect_equal(key(g), key(x))
  range_data <- function(p) Filter(function(l) l$type == "node_range", p$layers)[[1]]$params$layer$data
  expect_equal(range_data(g)[, c(".range_x", ".range_y", ".range_xend", ".range_yend")],
               range_data(x)[, c(".range_x", ".range_y", ".range_xend", ".range_yend")])
})

edit_newick <- "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;"

edit_config <- function(...) {
  widget_config(
    source = list(kind = "newick", newick = edit_newick, ladderize = FALSE, right = FALSE),
    ...
  )
}

as_config <- function(cfg) jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null")

test_that("apply_webgl_config() replays re-rooting, rotations, local colors and curvature", {
  tr <- ape::read.tree(text = edit_newick)
  cfg <- edit_config(
    source = list(kind = "newick", newick = edit_newick, ladderize = FALSE, right = FALSE,
                  reroots = list(list(ref = list("d", "e"), branch = FALSE, position = 0.5),
                                 list(ref = list("i", "i"), branch = TRUE, position = 0.3))),
    rotations = list(list(ref = list("g", "f"), times = 1)),
    cladeColors = list(list(ref = list("a", "b"), color = "#FF0000")),
    tipLabelColors = list(list(ref = list("c", "f"), color = "#445566"),
                          list(labels = list("c"), color = "#778899"),
                          list(labels = list("a"), color = NULL)),
    curvature = 0.6,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1))
  )
  g <- apply_webgl_config(NULL, as_config(cfg))
  ref <- taijitree(tr, verbose = FALSE) |>
    adjust_reroot(tips = c("d", "e")) |>
    adjust_reroot(tips = "i", branch = TRUE, position = 0.3) |>
    adjust_rotate(tips = c("g", "f")) |>
    add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE) |>
    adjust_branch_curvature(0.6) |>
    adjust_clade_color(tips = c("a", "b"), color = "#FF0000") |>
    adjust_tip_label_color(tips = c("c", "f"), color = "#445566") |>
    adjust_tip_label_color(label = "c", color = "#778899") |>
    add_tip_labels()
  expect_identical(g$tree, ref$tree)
  expect_identical(g$rotations, ref$rotations)
  expect_identical(g$clade_colors, ref$clade_colors)
  expect_identical(g$tip_label_colors, ref$tip_label_colors)
  expect_identical(g$branch_curvature, 0.6)
  expect_identical(g$layout_data[, c("node", "x", "y", "label")], ref$layout_data[, c("node", "x", "y", "label")])
  expect_identical(g$arcs, ref$arcs)
})

test_that("apply_webgl_config() takes widget node numbers for the edits", {
  tr <- ape::read.tree(text = edit_newick)
  cfg <- widget_config(
    source = list(kind = "widget", expr = "x$tree", ladderize = FALSE, right = FALSE,
                  reroots = list(list(ref = 13, branch = FALSE, position = 0.5))),
    rotations = list(list(ref = 14, times = 2)),
    cladeColors = list(list(ref = 12, color = "#00AA00")),
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1))
  )
  g <- apply_webgl_config(taijitree(tr, verbose = FALSE), as_config(cfg))
  ref <- taijitree(tr, verbose = FALSE) |>
    adjust_reroot(node = 13) |> adjust_rotate(node = 14, times = 2) |>
    add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE) |>
    adjust_clade_color(node = 12, color = "#00AA00")
  expect_identical(g$tree, ref$tree)
  expect_identical(g$rotations, ref$rotations)
  expect_identical(g$clade_colors, ref$clade_colors)
})

test_that("apply_webgl_config() rebuilds a subtree view from the view it was taken from", {
  tr <- ape::read.tree(text = edit_newick)
  parent <- list(source = list(kind = "newick", newick = edit_newick, ladderize = FALSE, right = FALSE,
                               reroots = list()),
                 branchLength = list(mode = "tree", value = NULL),
                 rotations = list(list(ref = list("f", "h"), times = 1)))
  cfg <- widget_config(
    source = list(kind = "subtree", ladderize = FALSE, right = FALSE, ref = list("c", "f"), parent = parent),
    rotations = list(list(ref = list("g", "f"), times = 1)),
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1))
  )
  g <- apply_webgl_config(NULL, as_config(cfg))
  ref <- taijitree(tr, verbose = FALSE) |>
    adjust_rotate(tips = c("f", "h")) |>
    adjust_prune(tips = c("c", "f")) |>
    adjust_rotate(tips = c("g", "f")) |>
    add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE)
  expect_identical(g$tree, ref$tree)
  expect_identical(g$rotations, ref$rotations)
  expect_setequal(g$tree$tip.label, c("c", "d", "e", "f", "g", "h"))
})

test_that("apply_webgl_config() gives each collapsed clade its own colors", {
  tr <- ape::read.tree(text = edit_newick)
  cfg <- edit_config(
    collapse = list(nodes = list(list("a", "b"), list("f", "h")), shape = "max", height = list(rel = 1),
                    style = list(fill = "#D9D9D9", border = "#7F7F7F", alpha = 0.8)),
    wedgeColors = list(list(ref = list("a", "b"), fill = "#FF0000"),
                       list(ref = list("f", "h"), border = "#0000FF"))
  )
  g <- apply_webgl_config(NULL, as_config(cfg))
  fills <- collapse_fill_of(g)
  expect_equal(unname(fills), c("#FF0000", "#000000"))
  borders <- vapply(collapse_border_layers(g), function(l) l$aes_params$colour, character(1))
  expect_setequal(borders, c("#7F7F7F", "#0000FF"))
})

test_that("apply_webgl_config() restores the dominant internal branch color", {
  set.seed(5)
  tr <- ape::rtree(20)
  n_node <- 20 + tr$Nnode
  dat <- data.frame(node = seq_len(n_node), g = rep(c("a", "b", "c"), length.out = n_node))
  src <- taijitree(tr) |> add_extra_data(dat, quiet = TRUE)
  cfg <- function(dominant) {
    widget_config(
      version = 3,
      source = list(kind = "widget", expr = "x$tree", data = "x$node_data",
                    ladderize = TRUE, right = FALSE),
      branch = list(colorBy = list(field = "g", dominant = dominant), numeric = FALSE)
    )
  }
  on <- apply_webgl_config(src, jsonlite::toJSON(cfg(TRUE), auto_unbox = TRUE, null = "null"))
  off <- apply_webgl_config(src, jsonlite::toJSON(cfg(FALSE), auto_unbox = TRUE, null = "null"))
  ref <- src |> add_tree(color = g, internal_dominant_color = TRUE)
  expect_true(on$branch_color$dominant)
  expect_false(isTRUE(off$branch_color$dominant))
  expect_identical(on$segments$g, ref$segments$g)
  expect_false(identical(on$segments$g, off$segments$g))
})

test_that("apply_webgl_config() draws a node annotation with the format chosen in Studio", {
  skip_if_not_installed("treeio")
  tree <- taijiread_tree(testthat::test_path("fixtures", "annotation", "beast.nwk"))
  x <- taijitree(tree, verbose = FALSE)
  layer <- list(type = "annotation_text", visible = TRUE,
                params = list(scope = "internal", source = "annotation", annotation = "height_95%_HPD",
                              digits = 1, left = "(", right = ")", sep = " | ", nodes = list(),
                              fontsize = "auto", hjust = 0.5, vjust = 0.5))
  cfg <- list(version = 4, source = list(kind = "widget", expr = "x$tree", data = "x$node_data", ladderize = FALSE, right = FALSE),
              layout = "rectangular", openAngle = 15,
              collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
              layers = list(layer))
  g <- apply_webgl_config(x, jsonlite::fromJSON(jsonlite::toJSON(cfg, auto_unbox = TRUE), simplifyVector = FALSE))
  p <- Filter(function(l) identical(l$type, "annotation_text"), g$layers)[[1]]$params
  expect_identical(stats::setNames(p$labels, p$nodes), c(`6` = "(1800.1 | 2100.9)", `7` = "(1000.1 | 1500.7)"))
  expect_identical(webgl_annotation_column("height_95%_HPD"), "height_0.95_HPD")
})
