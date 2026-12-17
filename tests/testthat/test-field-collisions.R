field_tree <- function() {
  ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
}

field_plot <- function(values, field = "group", tree = field_tree()) {
  d <- data.frame(node = seq_along(values), group.1 = -seq_along(values))
  d[[field]] <- values
  taijitree(tree, verbose = FALSE) |> add_extra_data(d[rev(d$node), ], by = "node")
}

# Derive the expected values from the input tree and annotation vector,
# independently of the layer's color column and the order of the joined rows.
check_branch_fields <- function(p, tree, values, gradient = FALSE, palette = NULL) {
  built <- ggplot2::ggplot_build(p$plot)
  scale <- built$plot$scales$get_scales("colour")
  expect_identical(p$tree$edge, tree$edge)
  expect_identical(p$tree$edge.length, tree$edge.length)
  parent <- tree$edge[, 1][match(seq_along(values), tree$edge[, 2])]
  for (i in p$branch_layers) {
    layer <- p$plot$layers[[i]]
    d <- layer$data
    geom <- built$data[[i]]
    expect_equal(geom$x, d$x)
    expect_equal(geom$y, d$y)
    id <- d$node
    expected <- values[id]
    if (inherits(layer$geom, "GeomPath")) {
      expect_identical(d$group, id)
      expect_identical(as.integer(factor(geom$group)), as.integer(factor(id)))
      expect_false(anyDuplicated(rle(id)$values) > 0)
      if (gradient && (i == p$branch_layers[1L] || p$layout == "roundrect")) {
        expect_true(all(rle(id)$lengths == 50L))
        start <- values[parent[id]]
        start[is.na(start)] <- expected[is.na(start)]
        expected <- start + (expected - start) * rep(seq(0, 1, length.out = 50), length.out = length(id))
      }
    }
    colors <- if (is.null(palette)) scale$map(expected) else unname(palette[expected])
    expect_equal(geom$colour, colors, info = paste(p$layout, i))
  }
}

test_that("all layouts preserve path IDs and map categorical and numeric group by node", {
  tree <- field_tree()
  palette <- c(A = "#8120CF", B = "#31B762", C = "#C83220")
  groups <- rep(c("C", "A", "B"), 3)
  numeric_group <- c(0.2, 0.9, 0.5, 0.4, 0.7, 0, 1, 0.8, 0.1)
  a <- field_plot(groups)
  b <- field_plot(numeric_group)
  for (fn in list(add_tree, add_rectangular_tree, add_slanted_tree, add_fan_tree,
                  add_circular_tree, add_inward_circular_tree, add_radial_tree,
                  add_ellipse_tree, add_roundrect_tree, add_dendrogram_tree,
                  add_equal_angle_tree, add_ape_tree, add_daylight_tree)) {
    p <- fn(a, color = group, palette = palette)
    check_branch_fields(p, tree, groups, palette = palette)
    expect_identical(p$layout_data$group.1, -p$layout_data$node)
    for (gradient in c(TRUE, FALSE)) {
      p <- fn(b, color = "group", continuous = gradient)
      check_branch_fields(p, tree, numeric_group, gradient)
    }
    check_branch_fields(fn(b, color = group, collapse_nodes = 8), tree, numeric_group, TRUE)
    collapsed <- fn(a, color = group, palette = palette, collapse_nodes = 8)
    check_branch_fields(collapsed, tree, groups, palette = palette)
    expect_false(any(collapsed$layout_data$node %in% c(1, 2)))
    expect_setequal(collapse_fill_layer(collapsed)$data$.fill, unname(palette[groups[1:2]]))
  }
})

test_that("the installed fan example maps every arc and two-point segment", {
  path <- system.file("extdata", package = "taijitree")
  tree <- taijiread_tree(file.path(path, "example_tree.nwk"))
  meta <- read.csv(file.path(path, "tip_metadata.csv"))
  p <- taijitree(tree, verbose = FALSE) |>
    add_extra_data(meta, by = "node") |> add_fan_tree(color = group)
  check_branch_fields(p, tree, meta$group[match(seq_len(nrow(meta)), meta$node)])
  expect_identical(p$arcs$group, p$arcs$node)
  expect_identical(p$branch_color$value, "group")
  expect_identical(webgl_meta(p, "group")$group$values, meta$group)
  expect_equal(webgl_branch_color(p, NULL)$colors$rgba,
               matrix(webgl_rgba(ggplot2::ggplot_build(p$plot)$plot$scales$get_scales("colour")$map(meta$group)), nrow = 4))
  expect_error(add_fan_tree(taijitree(tree), color = group), "not available")
})

test_that("branch fields retain their values through geometry changes", {
  tree <- field_tree()
  values <- rep(c("A", "B", "C"), 3)
  for (field in c("color", "fill", "value", "type", "id", "xend", "yend",
                  "angle", "curvature", ".segment_type", "group")) {
    x <- field_plot(values, field)
    for (fn in list(add_fan_tree, add_ellipse_tree)) {
      p <- eval(bquote(fn(x, color = .(as.name(field)))))
      check_branch_fields(p, tree, values)
      expect_identical(p$layout_data[[field]], values[p$layout_data$node])
    }
  }
  for (fn in list(add_tree, add_dendrogram_tree, add_roundrect_tree, add_ellipse_tree)) {
    p <- fn(field_plot(values), color = group)
    bent <- adjust_branch_curvature(p, 0.6)
    check_branch_fields(bent, tree, values)
    check_branch_fields(adjust_branch_curvature(bent, 0), tree, values)
  }
})

test_that("dominant colors and local overrides preserve arc groups", {
  tree <- field_tree()
  values <- c("A", "A", "B", "B", "B", rep("C", 4))
  p <- field_plot(values) |> add_fan_tree(color = group, internal_dominant_color = TRUE)
  check_branch_fields(p, tree, c(values[1:5], "B", "A", "A", "B"))
  q <- adjust_clade_color(p, node = 8, color = "#FF00FF")
  expect_identical(q$arcs$group, p$arcs$group)
  built <- ggplot2::ggplot_build(q$plot)
  ids <- unlist(lapply(q$branch_layers, function(i) {
    d <- built$data[[i]]
    q$plot$layers[[i]]$data$node[d$colour == "#FF00FF"]
  }))
  expect_setequal(ids, c(1, 2, 8))
})

test_that("reserved columns receive unique suffixes without changing the input", {
  d <- data.frame(node = 1:9, label = LETTERS[1:9], x = 9:1, y = 31:39,
                  x.extra = 51:59, .is_collapsed = 61:69)
  original <- d
  expect_warning(x <- taijitree(field_tree()) |> add_extra_data(d, by = "node"), "x.extra2")
  p <- x |> add_fan_tree(color = x.extra2)
  expect_identical(d, original)
  expect_identical(p$layout_data$label[1:5], LETTERS[1:5])
  for (field in c("x", "y", "label", ".is_collapsed")) {
    expect_identical(p$layout_data[[paste0(field, ".extra2")]], d[[field]][p$layout_data$node])
  }
  expect_identical(p$layout_data$x.extra, d$x.extra[p$layout_data$node])
  check_branch_fields(p, field_tree(), d$x, TRUE)
  for (field in c("node", "x", "y")) {
    q <- eval(bquote(add_fan_tree(x, color = .(as.name(field)))))
    check_branch_fields(q, field_tree(), q$layout_data[[field]][order(q$layout_data$node)], TRUE)
  }
})

test_that("label geometry and layer-local temporary names do not shadow annotations", {
  vals <- rep(c("A", "B", "C"), 3)
  for (case in list(list(add_tip_labels, ".angle"), list(add_tip_point_lines, ".lab_x"),
                    list(add_node_labels, ".node_label"), list(add_branch_lengths, ".mid_x"))) {
    fn <- case[[1]]
    x <- field_plot(vals, case[[2]]) |> add_tree()
    p <- eval(bquote(fn(x, color = .(as.name(case[[2]])))))
    b <- ggplot2::ggplot_build(p$plot)
    d <- p$plot$layers[[2]]$data
    expect_equal(b$data[[2]]$colour, b$plot$scales$get_scales("colour")$map(vals[d$node]))
  }
  p <- field_plot(vals, ".annotation_label") |> add_tree() |>
    add_annotation_text(label = node, color = .annotation_label, data = filter_rows(!isTip))
  b <- ggplot2::ggplot_build(p$plot)
  expect_equal(b$data[[2]]$colour, b$plot$scales$get_scales("colour")$map(vals[p$plot$layers[[2]]$data$node]))
  p <- taijitree(field_tree()) |> add_tree() |> add_tip_labels(color = label) |>
    adjust_rename_label(data.frame(id = "A", display = "Z"), "id", "display")
  b <- ggplot2::ggplot_build(p$plot)
  expect_equal(b$data[[2]]$colour[b$data[[2]]$label == "Z"], b$plot$scales$get_scales("colour")$map("A"))
})

test_that("outer layers keep an annotation named .node separate from tip IDs", {
  d <- data.frame(label = rev(LETTERS[1:5]), .node = 31:35, .node.1 = 41:45)
  p <- taijitree(field_tree()) |> add_tree() |>
    add_extra_point(value = .node, color = .node.1, data = d, by = "label")
  r <- p$layers[[2]]$params$records
  expect_equal(r$node, 5:1)
  expect_equal(r$value, d$.node)
  expect_equal(r$.color, d$.node.1)
})

test_that("text maps the selected rows before assigning display labels", {
  selector <- function(d) transform(d[5:1, ], .annotation_label = letters[1:5])
  q <- taijitree(field_tree()) |> add_tree() |>
    add_annotation_text(label = node, color = .annotation_label, data = selector)
  b <- ggplot2::ggplot_build(q$plot)
  expect_equal(b$data[[2]]$label, as.character(5:1))
  expect_equal(b$data[[2]]$colour, b$plot$scales$get_scales("colour")$map(letters[1:5]))
})

test_that("rotation and late joins preserve existing mappings and path membership", {
  vals <- rep(c("A", "B", "C"), 3)
  p <- field_plot(vals, ".o_x") |> add_fan_tree(color = .o_x)
  q <- p |> add_extra_data(data.frame(node = 9:1, group = 9:1), by = "node") |>
    adjust_tree_rotation(angle = 65)
  expect_equal(q$layout_data$group, q$layout_data$node)
  b <- ggplot2::ggplot_build(taijitree_plot(q))
  original <- ggplot2::ggplot_build(p$plot)
  for (i in p$branch_layers) {
    expect_equal(b$data[[i]]$colour, original$data[[i]]$colour)
    expect_equal(b$data[[i]]$group, original$data[[i]]$group)
    expect_false(identical(b$data[[i]]$x, original$data[[i]]$x))
  }
})

test_that("treedata keeps user coordinates and group separate from fan geometry", {
  skip_if_not_installed("treeio")
  skip_if_not_installed("tibble")
  tree <- field_tree()
  d <- tibble::tibble(node = 9:1, x = 19:11, group = rep(c("A", "B", "C"), 3))
  td <- treeio::treedata(phylo = tree, data = d)
  expect_warning(x <- taijitree(td, verbose = FALSE), "x.extra")
  p <- add_fan_tree(x, color = group)
  expect_equal(p$layout_data$x.extra, p$layout_data$node + 10)
  check_branch_fields(p, tree, rev(d$group))
})
