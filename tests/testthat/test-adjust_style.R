style_tree <- function() {
  ape::read.tree(text = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;")
}

# node ids of the example tree: tips a..i = 1..9, R = 10, 95 = 11, 99 = 12, 80 = 13, 70 = 14
clade_of <- function(tree, node) {
  descendant_nodes(tree, node, TRUE, tree_child_index(tree))
}

built_layers <- function(x) ggplot2::ggplot_build(x$plot)$data

test_that("adjust_clade_color paints the clade root's branch and everything below it", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |> adjust_clade_color(node = 12, color = "red")
  eff <- clade_color_values(p)
  expect_equal(which(!is.na(eff)), sort(clade_of(tr, 12)))
  expect_true(all(eff[clade_of(tr, 12)] == "red"))
  expect_false(any(c(10L, 11L, 9L) %in% which(!is.na(eff))))
  # selecting by tips gives the same clade
  q <- taijitree(tr, verbose = FALSE) |> adjust_clade_color(tips = c("c", "h"), color = "red")
  expect_equal(clade_color_values(q), eff)
})

test_that("several clades take one color or one color each", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |>
    adjust_clade_color(node = c(11, 13), color = c("red", "blue"))
  eff <- clade_color_values(p)
  expect_equal(unname(eff[c(1, 2, 11)]), rep("red", 3))
  expect_equal(unname(eff[c(4, 5, 13)]), rep("blue", 3))
  both <- taijitree(tr, verbose = FALSE) |>
    adjust_clade_color(tips = list(c("a", "b"), c("d", "e")), color = "green")
  expect_true(all(clade_color_values(both)[c(1, 2, 4, 5, 11, 13)] == "green"))
  expect_error(adjust_clade_color(p, node = c(11, 13), color = c("red", "blue", "green")),
               "length 1 or one color")
  expect_error(adjust_clade_color(p, node = 11, color = "notacolor"), "valid")
  tip <- adjust_clade_color(p, node = 1, color = "#E64B35")
  expect_equal(unname(clade_color_values(tip)[c(1, 2, 11)]), c("#E64B35", "red", "red"))
  by_label <- adjust_clade_color(p, tips = list("a", "d"), color = c("#E64B35", "#4DBBD5"))
  expect_equal(unname(clade_color_values(by_label)[c(1, 2, 4, 5, 13)]), c("#E64B35", "red", "#4DBBD5", "blue", "blue"))
  expect_error(adjust_clade_color(p, color = "red"), "exactly one")
})

test_that("an inner clade wins over the clade around it and clearing restores the outer color", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |>
    adjust_clade_color(node = 14, color = "green") |>
    adjust_clade_color(node = 12, color = "blue")
  eff <- clade_color_values(p)
  expect_equal(unname(eff[c(6, 7, 8, 14)]), rep("green", 4))
  expect_equal(unname(eff[c(3, 12, 13)]), rep("blue", 3))
  cleared <- adjust_clade_color(p, node = 14, color = NULL)
  expect_equal(unname(clade_color_values(cleared)[c(6, 7, 8, 14)]), rep("blue", 4))
  cleared_na <- adjust_clade_color(p, node = 14, color = NA)
  expect_equal(clade_color_values(cleared_na), clade_color_values(cleared))
  none <- adjust_clade_color(cleared, node = 12, color = NULL)
  expect_null(clade_color_values(none))
  expect_null(clade_color_values(adjust_clade_color(p, reset = TRUE)))
  # a later call for the same node replaces the earlier one
  again <- adjust_clade_color(p, node = 12, color = "orange")
  expect_equal(unname(clade_color_values(again)[3]), "orange")
  expect_equal(nrow(again$clade_colors), 2L)
})

test_that("clade colors are drawn over the mapping without changing it or the legend", {
  tr <- style_tree()
  data <- data.frame(label = tr$tip.label, grp = rep(c("x", "y", "z"), length.out = 9),
                     stringsAsFactors = FALSE)
  plain <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data, by = "label", quiet = TRUE) |>
    add_tree(color = grp, ladderize = FALSE)
  colored <- plain |> adjust_clade_color(node = 12, color = "red")
  limits <- function(x) ggplot2::ggplot_build(x$plot)$plot$scales$get_scales("colour")$get_limits()
  expect_equal(limits(colored), limits(plain))
  # the clade's rows are drawn in static red and left out of the mapped layer
  layers <- built_layers(colored)
  red <- Filter(function(d) "colour" %in% names(d) && all(d$colour == "red"), layers)
  expect_length(red, 1L)
  members <- clade_of(tr, 12)
  owned <- plain$segments[plain$segments$node %in% members, ]
  expect_equal(nrow(red[[1]]), nrow(owned))
  mapped <- layers[[colored$branch_layers[1]]]
  expect_equal(sum(!is.na(mapped$x)), nrow(plain$segments) - nrow(owned))
  # the layer registry still points at the right layers
  expect_equal(colored$branch_layers, seq_along(colored$branch_layers))
  # clearing restores the original drawing
  restored <- adjust_clade_color(colored, node = 12, color = NULL)
  expect_equal(length(restored$plot$layers), length(plain$plot$layers))
  expect_equal(lapply(built_layers(restored), nrow), lapply(built_layers(plain), nrow))
})

test_that("clade colors do not reach points, labels or collapsed clades", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |>
    add_tree(collapse_nodes = 14, ladderize = FALSE, show_all_tip = FALSE) |>
    add_tip_points() |> add_tip_labels() |> add_node_points() |>
    adjust_clade_color(node = 12, color = "red")
  border <- collapse_border_layers(p)
  expect_length(border, 1L)
  expect_equal(border[[1]]$aes_params$colour, "grey50")
  fixed <- taijitree(tr, verbose = FALSE) |>
    add_tree(collapse_nodes = 14, ladderize = FALSE, collapse_fill_color = "grey85") |>
    adjust_clade_color(node = 14, color = "red")
  expect_equal(unique(collapse_fill_layer(fixed)$data$.fill), collapse_hex("grey85"))
  others <- Filter(function(l) inherits(l$geom, c("GeomPoint", "GeomText")), p$plot$layers)
  expect_true(all(vapply(others, function(l) !identical(l$aes_params$colour, "red"), logical(1))))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot2::ggplot_built")
})

test_that("clade colors set before or after drawing give the same drawing", {
  tr <- style_tree()
  before <- taijitree(tr, verbose = FALSE) |>
    adjust_clade_color(node = c(12, 14), color = c("red", "blue")) |>
    add_tree(ladderize = FALSE) |> add_tip_labels()
  after <- taijitree(tr, verbose = FALSE) |>
    add_tree(ladderize = FALSE) |> add_tip_labels() |>
    adjust_clade_color(node = c(12, 14), color = c("red", "blue"))
  expect_equal(lapply(built_layers(before), function(d) d[order(names(d))]),
               lapply(built_layers(after), function(d) d[order(names(d))]))
})

test_that("clade colors work in every layout and with curved or gradient branches", {
  tr <- style_tree()
  layouts <- c("rectangular", "dendrogram", "slanted", "ellipse", "roundrect", "fan",
               "circular", "inward_circular", "radial", "equal_angle", "ape", "daylight")
  data <- data.frame(label = tr$tip.label, v = seq_len(9), stringsAsFactors = FALSE)
  for (layout in layouts) {
    p <- taijitree(tr, verbose = FALSE) |>
      add_extra_data(data, by = "label", quiet = TRUE)
    p <- do.call(paste0("add_", layout, "_tree"), list(p, color = quote(v), ladderize = FALSE))
    p <- adjust_clade_color(p, node = 12, color = "red")
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot2::ggplot_built")
    red <- Filter(function(d) "colour" %in% names(d) && any(d$colour == "red"), built_layers(p))
    expect_gt(length(red), 0L)
  }
})

test_that("adjust_tip_label_color colors exactly the selected labels", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |>
    add_tree() |> add_tip_labels() |>
    adjust_tip_label_color(label = c("a", "c"), color = c("red", "blue"))
  expect_equal(p$tip_label_colors, c(a = "red", c = "blue"))
  layers <- built_layers(p)
  text <- Filter(function(d) "label" %in% names(d), layers)
  shown <- unlist(lapply(text, function(d) d$label[!is.na(d$label)]))
  expect_setequal(shown, tr$tip.label)
  labels <- unlist(lapply(text, function(d) d$label))
  colours <- unlist(lapply(text, function(d) d$colour))
  by_color <- split(labels[!is.na(labels)], colours[!is.na(labels)])
  expect_equal(by_color$red, "a")
  expect_equal(by_color$blue, "c")
  expect_setequal(by_color$black, setdiff(tr$tip.label, c("a", "c")))
  expect_error(adjust_tip_label_color(p, label = "zzz", color = "red"), "not found")
  expect_error(adjust_tip_label_color(p, label = "a", node = 11, color = "red"), "Use only one")
  expect_error(adjust_tip_label_color(p, label = "a", color = "nocolor"), "valid")
})

test_that("a clade selects all its tips, later rules win and clearing restores", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels()
  q <- p |>
    adjust_tip_label_color(node = 12, color = "blue") |>
    adjust_tip_label_color(tips = c("f", "h"), color = "green") |>
    adjust_tip_label_color(label = "c", color = "red")
  expect_equal(q$tip_label_colors[["c"]], "red")
  expect_equal(q$tip_label_colors[["d"]], "blue")
  expect_equal(q$tip_label_colors[["g"]], "green")
  expect_false("a" %in% names(q$tip_label_colors))
  cleared <- adjust_tip_label_color(q, tips = c("f", "h"), color = NULL)
  expect_false("g" %in% names(cleared$tip_label_colors))
  expect_equal(cleared$tip_label_colors[["d"]], "blue")
  expect_length(adjust_tip_label_color(q, reset = TRUE)$tip_label_colors, 0L)
  # tips given as a list: one clade each
  r <- p |> adjust_tip_label_color(tips = list(c("a", "b"), c("d", "e")), color = c("red", "blue"))
  expect_equal(r$tip_label_colors[c("a", "b", "d", "e")],
               c(a = "red", b = "red", d = "blue", e = "blue"))
})

test_that("tip label colors keep the mapping and legend and work before add_tip_labels", {
  tr <- style_tree()
  data <- data.frame(label = tr$tip.label, grp = rep(c("x", "y", "z"), length.out = 9),
                     stringsAsFactors = FALSE)
  base <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data, by = "label", quiet = TRUE) |>
    add_tree()
  mapped <- base |> add_tip_labels(color = grp)
  colored <- mapped |> adjust_tip_label_color(label = c("a", "b", "c"), color = "red")
  early <- base |>
    adjust_tip_label_color(label = c("a", "b", "c"), color = "red") |>
    add_tip_labels(color = grp)
  limits <- function(x) ggplot2::ggplot_build(x$plot)$plot$scales$get_scales("colour")$get_limits()
  expect_equal(limits(colored), limits(mapped))
  expect_equal(limits(early), limits(mapped))
  expect_equal(lapply(built_layers(colored), nrow), lapply(built_layers(early), nrow))
  # the layers after the labels are still found through the registry
  pts <- colored |> add_tip_points()
  expect_equal(pts$point_params$tip$layer_index, length(pts$plot$layers))
  expect_equal(colored$tip_label_params$layer_index, colored$tip_label_params$layer_span[1])
  back <- adjust_tip_label_color(colored, reset = TRUE)
  expect_equal(length(back$plot$layers), length(mapped$plot$layers))
  # boxed labels
  boxed <- base |> add_tip_labels(label_box = TRUE) |>
    adjust_tip_label_color(label = "a", color = "red")
  expect_s3_class(ggplot2::ggplot_build(boxed$plot), "ggplot2::ggplot_built")
})

test_that("adjust_branch_curvature validates and leaves positions and topology alone", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |> add_tree(ladderize = FALSE)
  expect_error(adjust_branch_curvature(p, -0.1), "between 0 and 1")
  expect_error(adjust_branch_curvature(p, 1.1), "between 0 and 1")
  expect_error(adjust_branch_curvature(p, NA), "between 0 and 1")
  expect_error(adjust_branch_curvature(p, c(0, 1)), "between 0 and 1")
  expect_error(adjust_branch_curvature(p, "a"), "between 0 and 1")
  for (k in c(0, 0.25, 0.7, 1)) {
    q <- adjust_branch_curvature(p, k)
    expect_equal(q$layout_data, p$layout_data)
    expect_equal(q$tree, p$tree)
    expect_s3_class(ggplot2::ggplot_build(q$plot), "ggplot2::ggplot_built")
  }
  # 0 is the original shape, exactly
  zero <- adjust_branch_curvature(adjust_branch_curvature(p, 0.6), 0)
  expect_equal(zero$segments, p$segments)
  expect_equal(zero$arcs, p$arcs)
  expect_equal(lapply(built_layers(zero), nrow), lapply(built_layers(p), nrow))
  # set before drawing it is the same
  early <- taijitree(tr, verbose = FALSE) |>
    adjust_branch_curvature(0.6) |> add_tree(ladderize = FALSE)
  late <- adjust_branch_curvature(p, 0.6)
  expect_equal(early$arcs, late$arcs)
  expect_equal(early$segments, late$segments)
})

test_that("curvature is available for the elbow layouts and refused elsewhere", {
  tr <- style_tree()
  for (layout in c("rectangular", "dendrogram", "roundrect", "ellipse")) {
    p <- do.call(paste0("add_", layout, "_tree"),
                 list(taijitree(tr, verbose = FALSE), ladderize = FALSE))
    q <- adjust_branch_curvature(p, 0.5)
    expect_gt(nrow(q$arcs), 0L)
    expect_equal(q$layout_data, p$layout_data)
  }
  for (layout in c("slanted", "fan", "circular", "inward_circular", "radial", "ape",
                   "equal_angle", "daylight")) {
    p <- do.call(paste0("add_", layout, "_tree"), list(taijitree(tr, verbose = FALSE)))
    expect_error(adjust_branch_curvature(p, 0.5), "not for")
    expect_s3_class(adjust_branch_curvature(p, 0), "taijitree")
  }
  early <- taijitree(tr, verbose = FALSE) |> adjust_branch_curvature(0.5)
  expect_error(add_slanted_tree(early), "not for")
})

test_that("curved branches never cross: siblings use disjoint stretches of the connecting line", {
  set.seed(3)
  tr <- ape::di2multi(ape::rtree(80), tol = 0.25)
  expect_lt(tr$Nnode, 70)
  for (layout in c("rectangular", "dendrogram", "roundrect", "ellipse")) {
    for (k in c(0.3, 0.8, 1)) {
      p <- do.call(paste0("add_", layout, "_tree"),
                   list(taijitree(tr, verbose = FALSE), ladderize = FALSE, show_all_tip = TRUE))
      q <- adjust_branch_curvature(p, k)
      arcs <- q$arcs
      d <- q$layout_data
      parent <- d$parent[match(arcs$group, d$node)]
      ax <- if (layout == "dendrogram") "x" else "y"   # coordinate along the connecting line
      lo <- tapply(arcs[[ax]], arcs$group, min)
      hi <- tapply(arcs[[ax]], arcs$group, max)
      groups <- as.integer(names(lo))
      par_of <- d$parent[match(groups, d$node)]
      pos_p <- d[[ax]][match(par_of, d$node)]
      for (pr in unique(par_of)) {
        idx <- which(par_of == pr)
        for (side in c(-1, 1)) {
          s <- idx[sign(((lo[idx] + hi[idx]) / 2) - pos_p[idx]) == side]
          if (length(s) < 2) next
          ord <- s[order(abs(((lo[s] + hi[s]) / 2) - pos_p[s]))]
          for (i in seq_len(length(ord) - 1)) {
            outer <- ord[i + 1]
            inner <- ord[i]
            far_inner <- if (side > 0) hi[inner] else lo[inner]
            near_outer <- if (side > 0) lo[outer] else hi[outer]
            expect_true(side * (near_outer - far_inner) >= -1e-9,
                        info = paste(layout, k, "parent", pr))
          }
        }
      }
    }
  }
})

test_that("curvature 1 turns the nearest child branch into a quarter ellipse", {
  tr <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);")
  p <- taijitree(tr, verbose = FALSE) |> add_tree(ladderize = FALSE) |> adjust_branch_curvature(1)
  d <- p$layout_data
  for (nd in c(1, 2, 3, 4)) {
    a <- p$arcs[p$arcs$group == nd, ]
    parent <- d[d$node == d$parent[d$node == nd], ]
    expect_equal(c(a$x[1], a$y[1]), c(parent$x, parent$y))
    child <- d[d$node == nd, ]
    expect_equal(c(utils::tail(a$x, 1), utils::tail(a$y, 1)), c(child$x, child$y))
    expect_true(all(a$x >= parent$x - 1e-9 & a$x <= child$x + 1e-9))
  }
})

test_that("curvature and clade colors work together with a gradient", {
  tr <- style_tree()
  data <- data.frame(label = tr$tip.label, v = seq_len(9), stringsAsFactors = FALSE)
  p <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(data, by = "label", quiet = TRUE) |>
    add_tree(color = v, ladderize = FALSE)
  curved <- adjust_branch_curvature(p, 0.5) |> adjust_clade_color(node = 12, color = "red")
  expect_s3_class(ggplot2::ggplot_build(curved$plot), "ggplot2::ggplot_built")
  flat <- adjust_branch_curvature(curved, 0)
  expect_s3_class(ggplot2::ggplot_build(flat$plot), "ggplot2::ggplot_built")
  expect_equal(lapply(built_layers(adjust_clade_color(flat, node = 12, color = NULL)), nrow),
               lapply(built_layers(p), nrow))
})

test_that("collapse colors can be given per collapsed clade", {
  tr <- style_tree()
  p <- taijitree(tr, verbose = FALSE) |>
    add_tree(collapse_nodes = c(11, 14), ladderize = FALSE,
             collapse_fill_color = c("red", "blue"), collapse_border_color = c("black", "black"))
  expect_equal(unname(collapse_fill_of(p)), collapse_hex(c("red", "blue")))
  expect_equal(names(collapse_fill_of(p)), c("11", "14"))
  expect_length(collapse_border_layers(p), 1L)
  expect_error(add_tree(taijitree(tr, verbose = FALSE), collapse_nodes = c(11, 14),
                        collapse_fill_color = c("red", "blue", "green")), "one per collapsed")
  one <- taijitree(tr, verbose = FALSE) |>
    add_tree(collapse_nodes = c(11, 14), collapse_fill_color = "red")
  expect_equal(unname(collapse_fill_of(one)), rep(collapse_hex("red"), 2))
  # a fixed fill is independent of the clade branch colors
  both <- p |> adjust_clade_color(node = 11, color = "green")
  expect_equal(unname(collapse_fill_of(both)), collapse_hex(c("red", "blue")))
})
