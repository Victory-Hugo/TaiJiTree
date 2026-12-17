clade_tree <- function(tips = 10) {
  newick <- paste0("((", paste0("t", seq_len(tips), ":1", collapse = ","),
                   "):1,(u1:1,u2:1):1);")
  ape::read.tree(text = newick)
}

clade_node <- function(tree) ape::getMRCA(tree, paste0("t", 1:10))

grouped <- function(tree, group) {
  skip_if_not_installed("treeio")
  data <- tibble::tibble(node = seq_along(group), group = group,
                         value = seq_along(group))
  taijitree(treeio::treedata(phylo = tree, data = data), verbose = FALSE)
}

fill_data <- function(p) {
  layer <- collapse_fill_layer(p)
  expect_false(is.null(layer))
  layer$data
}

area <- function(x, y) abs(sum(x * c(y[-1], y[1]) - c(x[-1], x[1]) * y)) / 2

# Share of the area of the first collapsed clade held by each fill colour.
shares <- function(dat) {
  by_piece <- split(dat, dat$group)
  a <- vapply(by_piece, function(d) area(d$x, d$y), numeric(1))
  col <- vapply(by_piece, function(d) d$.fill[1], character(1))
  tot <- tapply(a, col, sum) / sum(a)
  setNames(as.numeric(tot), names(tot))
}

all_layouts <- c("rectangular", "slanted", "ellipse", "roundrect", "dendrogram",
                 "circular", "fan", "radial", "inward_circular", "equal_angle",
                 "ape", "daylight")

draw <- function(p, layout, ...) {
  fn <- get(paste0("add_", layout, "_tree"), envir = asNamespace("taijitree"))
  tree <- p$tree
  nd <- ape::getMRCA(tree, paste0("t", 1:10))
  suppressMessages(fn(p, color = group, collapse_nodes = nd, ladderize = FALSE, ...))
}

pal <- function(n) tidyplots_downsample_evenly(tidyplots_discrete_friendly(), n)

test_that("colours take their tip share of the area in every layout", {
  tree <- clade_tree()
  cases <- list(
    list(group = c(rep("A", 5), rep("B", 5)), want = c(A = .5, B = .5)),
    list(group = c(rep("A", 7), rep("B", 3)), want = c(A = .7, B = .3)),
    list(group = c(rep("A", 2), rep("B", 3), rep("C", 5)), want = c(A = .2, B = .3, C = .5))
  )
  for (case in cases) {
    group <- c(case$group, "A", "A")
    for (layout in all_layouts) {
      p <- draw(grouped(tree, group), layout)
      got <- shares(fill_data(p))
      colors <- collapse_hex(pal(length(unique(group)))[seq_along(sort(unique(group)))])
      names(colors) <- sort(unique(group))
      expect_equal(unname(got[colors[names(case$want)]]), unname(case$want),
                   tolerance = 0.01, info = paste(layout, paste(case$want, collapse = ":")))
    }
  }
})

test_that("pieces are ordered by frequency, ties by first appearance", {
  tree <- clade_tree()
  p <- draw(grouped(tree, c("B", "A", "A", "C", "C", "C", "C", "C", "B", "B", "A", "A")),
            "rectangular")
  dat <- fill_data(p)
  pieces <- split(dat, dat$group)
  expect_length(pieces, 3L)
  hex <- collapse_hex(pal(3))
  expect_identical(unname(vapply(pieces, function(d) d$.fill[1], character(1))),
                   hex[c(3, 2, 1)])
  expect_equal(unname(vapply(pieces, function(d) area(d$x, d$y), numeric(1))) /
                 sum(vapply(pieces, function(d) area(d$x, d$y), numeric(1))),
               c(0.5, 0.3, 0.2), tolerance = 1e-8)
})

test_that("a single colour gives one piece and fixed colours override the inherited ones", {
  tree <- clade_tree()
  p <- suppressMessages(taijitree(tree) |>
    add_rectangular_tree(color = "red", collapse_nodes = clade_node(tree), ladderize = FALSE))
  dat <- fill_data(p)
  expect_equal(unique(dat$.fill), "#FF0000")
  expect_length(unique(dat$group), 1L)
  q <- suppressMessages(taijitree(tree) |>
    add_rectangular_tree(color = "red", collapse_nodes = clade_node(tree), ladderize = FALSE,
                         collapse_fill_color = "steelblue"))
  expect_equal(unique(fill_data(q)$.fill), collapse_hex("steelblue"))
  n <- suppressMessages(taijitree(tree) |>
    add_rectangular_tree(color = "red", collapse_nodes = clade_node(tree), ladderize = FALSE,
                         collapse_fill_color = NA_character_))
  expect_equal(unique(fill_data(n)$.fill), "#FF0000")
})

test_that("clade colours repaint the inherited fill, also after the clade was drawn", {
  tree <- ape::read.tree(text = paste0(
    "(((t1:1,t2:1,t3:1):1,(", paste0("t", 4:10, ":1", collapse = ","),
    "):1):1,(u1:1,u2:1):1);"))
  p <- suppressMessages(taijitree(tree) |>
    add_rectangular_tree(collapse_nodes = clade_node(tree), ladderize = FALSE))
  expect_equal(unique(fill_data(p)$.fill), "#000000")
  q <- p |> adjust_clade_color(tips = c("t1", "t2", "t3"), color = "red") |>
    adjust_clade_color(tips = paste0("t", 4:10), color = "blue")
  sh <- shares(fill_data(q))
  expect_equal(sh[["#FF0000"]], 0.3, tolerance = 1e-8)
  expect_equal(sh[["#0000FF"]], 0.7, tolerance = 1e-8)
  expect_s3_class(ggplot2::ggplot_build(q$plot), "ggplot_built")
})

test_that("missing values keep their share in the missing-value colour", {
  tree <- clade_tree()
  group <- c("A", "A", NA, NA, NA, "B", "B", "B", "B", "B", "A", "A")
  p <- draw(grouped(tree, group), "rectangular", na_color = "#123456")
  sh <- shares(fill_data(p))
  expect_equal(sh[["#123456"]], 0.3, tolerance = 1e-8)
  expect_length(sh, 3L)
  all_na <- draw(grouped(tree, rep(NA_character_, 12)), "rectangular", na_color = "#123456")
  expect_equal(unique(fill_data(all_na)$.fill), "#123456")
})

test_that("many different colours are all kept", {
  set.seed(2)
  tree <- ape::rtree(400, br = 1)
  group <- paste0("g", sample(seq_len(150), 400, replace = TRUE))
  p <- grouped(tree, group)
  counts <- descendant_tip_counts(tree)
  inner <- seq.int(length(tree$tip.label) + 2L, length(tree$tip.label) + tree$Nnode)
  nd <- inner[counts[inner] >= 100][1]
  out <- suppressMessages(add_rectangular_tree(p, color = group, collapse_nodes = nd))
  dat <- fill_data(out)
  tips <- ape::extract.clade(tree, nd)$tip.label
  expect_equal(length(unique(dat$group)),
               length(unique(group[match(tips, tree$tip.label)])))
  expect_equal(sum(shares(dat)), 1, tolerance = 1e-8)
})

mapped_layers <- function(p) {
  Filter(function(l) inherits(l$geom, "GeomPolygon") && ".value" %in% names(l$data), p$plot$layers)
}

test_that("collapse_fill_by maps the categories of the tips in proportion", {
  tree <- clade_tree()
  group <- c("A", "A", NA, NA, NA, "B", "B", "B", "B", "B", "C", "C")
  x <- grouped(tree, group)
  p <- suppressMessages(add_rectangular_tree(
    x, collapse_nodes = clade_node(tree), ladderize = FALSE,
    collapse_fill_by = list(column = "group", na_color = "#123456")))
  layer <- mapped_layers(p)[[1]]
  sh <- tapply(vapply(split(layer$data, layer$data$group), function(d) area(d$x, d$y), numeric(1)),
               vapply(split(layer$data, layer$data$group), function(d) as.character(d$.value[1]), ""), sum)
  expect_equal(sh[["B"]] / (sh[["B"]] + sh[["A"]]), 5 / 7, tolerance = 1e-8)
  na_rows <- collapse_fill_layer(p)$data
  expect_equal(unique(na_rows$.fill), "#123456")
  expect_equal(sum(vapply(split(na_rows, na_rows$group), function(d) area(d$x, d$y), numeric(1))) /
                 (sum(sh) + sum(vapply(split(na_rows, na_rows$group), function(d) area(d$x, d$y), numeric(1)))), 0.3,
               tolerance = 1e-8)
  scales <- Filter(function(s) identical(s$name, "group"), p$plot$scales$scales)
  expect_length(scales, 1L)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("a numeric field is summarised over the tips or read from the node", {
  tree <- clade_tree()
  x <- grouped(tree, rep("A", 12))
  value <- 1:12
  for (how in c("mean", "median", "min", "max")) {
    p <- suppressMessages(add_rectangular_tree(
      x, collapse_nodes = clade_node(tree), ladderize = FALSE,
      collapse_fill_by = list(column = "value", summary = how)))
    got <- unique(mapped_layers(p)[[1]]$data$.value)
    expect_equal(got, switch(how, mean = mean(1:10), median = median(1:10), min = 1, max = 10))
  }
  nd <- clade_node(tree)
  with_node <- taijitree(treeio::treedata(phylo = tree, data = tibble::tibble(
    node = c(1:12, nd), group = "A", value = c(1:12, 99))), verbose = FALSE)
  q <- suppressMessages(add_rectangular_tree(
    with_node, collapse_nodes = nd, ladderize = FALSE,
    collapse_fill_by = list(column = "value", from = "node")))
  expect_equal(unique(mapped_layers(q)[[1]]$data$.value), 99)
  expect_error(suppressMessages(add_rectangular_tree(
    x, collapse_nodes = clade_node(tree), collapse_fill_by = list(column = "value", summary = "sum"))),
    "summary")
})

test_that("fill priority is fixed colour, data mapping, colours of the tips", {
  tree <- ape::read.tree(text = "(((a1:1,a2:1):1,(a3:1,a4:1):1):1,((b1:1,b2:1):1,(b3:1,b4:1):1):1,((c1:1,c2:1):1,(c3:1,c4:1):1):1);")
  data <- tibble::tibble(node = 1:12, group = rep(c("p", "q"), 6))
  x <- taijitree(treeio::treedata(phylo = tree, data = data), verbose = FALSE)
  nodes <- vapply(c("a", "b", "c"), function(g) ape::getMRCA(tree, paste0(g, 1:4)), numeric(1))
  p <- suppressMessages(add_rectangular_tree(
    x, color = "red", collapse_nodes = nodes, ladderize = FALSE,
    collapse_fill_color = c("blue", NA, NA),
    collapse_fill_by = list(NULL, "group", NULL)))
  fixed <- collapse_fill_layer(p)$data
  by_clade <- split(fixed$.fill, sub(" .*$", "", fixed$group))
  expect_equal(unique(by_clade[[as.character(nodes[1])]]), collapse_hex("blue"))
  expect_equal(unique(by_clade[[as.character(nodes[3])]]), "#FF0000")
  expect_false(as.character(nodes[2]) %in% names(by_clade))
  expect_equal(length(unique(mapped_layers(p)[[1]]$data$group)), 2L)
  expect_error(suppressMessages(add_rectangular_tree(
    x, collapse_nodes = nodes, collapse_fill_by = list("group", "group"))), "one per collapsed")
  expect_error(suppressMessages(add_rectangular_tree(
    x, collapse_nodes = nodes, collapse_fill_by = "nope")), "annotation columns")
})

test_that("tips under collapsed clades take part in the colour scale", {
  tree <- clade_tree()
  group <- c(rep("only_inside", 10), "A", "B")
  x <- grouped(tree, group)
  p <- draw(x, "rectangular")
  scale <- Filter(function(s) identical(s$name, "group"), p$plot$scales$scales)[[1]]
  expect_setequal(scale$get_limits(), c("A", "B", "only_inside"))
  expect_equal(unique(fill_data(p)$.fill), collapse_hex(pal(3)[3]))
  fixed <- suppressMessages(add_rectangular_tree(
    x, color = group, collapse_nodes = clade_node(tree), ladderize = FALSE,
    collapse_fill_color = "grey85"))
  built <- ggplot2::ggplot_build(fixed$plot)
  scale2 <- Filter(function(s) identical(s$name, "group"), built$plot$scales$scales)[[1]]
  expect_setequal(setdiff(scale2$get_limits(), NA), c("A", "B"))
})

test_that("clades mapped with an unset palette and its default share one scale and legend", {
  tree <- ape::read.tree(text = "(((a1:1,a2:1):1,(a3:1,a4:1):1):1,((b1:1,b2:1):1,(b3:1,b4:1):1):1,((c1:1,c2:1):1,(c3:1,c4:1):1):1);")
  data <- tibble::tibble(node = 1:12, group = c("p", "q", "r", "s", "p", "p", "q", "q", "r", "r", "p", "p"))
  x <- taijitree(treeio::treedata(phylo = tree, data = data), verbose = FALSE)
  nodes <- vapply(c("a", "b", "c"), function(g) ape::getMRCA(tree, paste0(g, 1:4)), numeric(1))
  p <- suppressMessages(add_rectangular_tree(
    x, collapse_nodes = nodes, ladderize = FALSE,
    collapse_fill_by = list(list(column = "group", palette = "friendly"),
                            list(column = "group", na_color = "#7F7F7F"),
                            "group")))
  expect_length(mapped_layers(p), 1L)
  expect_length(Filter(function(s) identical(s$name, "group"), p$plot$scales$scales), 1L)
  expect_setequal(as.character(unique(mapped_layers(p)[[1]]$data$.value)), c("p", "q", "r", "s"))
  # a different palette keeps a scale of its own
  q <- suppressMessages(add_rectangular_tree(
    x, collapse_nodes = nodes, ladderize = FALSE,
    collapse_fill_by = list("group", "group", list(column = "group", palette = c("#000000", "#FFFFFF")))))
  expect_length(mapped_layers(q), 2L)
})

test_that("mapped colour scales of equivalent specs are shared", {
  spec <- list(type = "mapped", value = "g", continuous = FALSE, palette = NULL, na_color = NULL)
  expect_identical(color_scale_key(spec),
                   color_scale_key(modifyList(spec, list(palette = validate_palette("friendly"), na_color = "grey50"))))
  expect_false(identical(color_scale_key(spec), color_scale_key(modifyList(spec, list(na_color = "black")))))
  named <- modifyList(spec, list(palette = c(b = "#00FF00", a = "red")))
  expect_identical(color_scale_key(named), color_scale_key(modifyList(spec, list(palette = c(a = "#FF0000", b = "green")))))
  cont <- modifyList(spec, list(continuous = TRUE))
  expect_identical(color_scale_key(cont), color_scale_key(modifyList(cont, list(palette = taijitree_continuous_palette()))))
})
