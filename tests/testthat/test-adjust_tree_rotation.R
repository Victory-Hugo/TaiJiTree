rot_tree <- function() {
  set.seed(7)
  ape::rtree(12)
}

draw <- function(layout = "rectangular", ...) {
  p <- taijitree(rot_tree(), verbose = FALSE)
  do.call(get(paste0("add_", layout, "_tree")), list(p, show_all_tip = TRUE, ladderize = FALSE, ...))
}

built <- function(p, i) ggplot2::ggplot_build(taijitree_plot(p))$data[[i]]

test_that("adjust_tree_rotation() stores the transformation and leaves the plot alone", {
  p <- taijitree(rot_tree(), verbose = FALSE) |> add_tree()
  q <- adjust_tree_rotation(p, angle = 90, mirror = "vertical")
  expect_equal(q$view_rotation, list(angle = 90, mirror = "vertical"))
  expect_identical(q$plot, p$plot)
  expect_null(adjust_tree_rotation(q, angle = 360)$view_rotation)
  expect_equal(adjust_tree_rotation(p, angle = -90)$view_rotation$angle, 270)
  expect_error(adjust_tree_rotation(p, angle = "a"), "single number")
  expect_error(adjust_tree_rotation(p, mirror = "diagonal"), "should be one of")
  expect_error(adjust_tree_rotation(p, angle = 45), "quarter turns")
  expect_silent(adjust_tree_rotation(draw("circular"), angle = 45))
  # the topology, branch lengths and node ids are untouched
  expect_identical(q$tree, p$tree)
  expect_identical(q$layout_data, p$layout_data)
})

test_that("rotation and mirror act on the plot coordinates as a clockwise turn followed by a mirror", {
  p <- draw()
  base <- built(p, 1)
  cases <- list(
    list(90, "none", function(x, y) cbind(y, -x)),
    list(180, "none", function(x, y) cbind(-x, -y)),
    list(270, "none", function(x, y) cbind(-y, x)),
    list(0, "horizontal", function(x, y) cbind(-x, y)),
    list(0, "vertical", function(x, y) cbind(x, -y)),
    list(90, "horizontal", function(x, y) cbind(-y, -x))
  )
  for (case in cases) {
    got <- built(adjust_tree_rotation(p, angle = case[[1]], mirror = case[[2]]), 1)
    want <- case[[3]](base$x, base$y)
    wend <- case[[3]](base$xend, base$yend)
    expect_equal(cbind(got$x, got$y), unname(want), ignore_attr = TRUE, info = paste(case[[1]], case[[2]]))
    expect_equal(cbind(got$xend, got$yend), unname(wend), ignore_attr = TRUE, info = paste(case[[1]], case[[2]]))
  }
})

test_that("a rectangular tree turned by 90 degrees is the dendrogram layout", {
  r <- built(adjust_tree_rotation(draw("rectangular"), angle = 90), 1)
  d <- built(draw("dendrogram"), 1)
  expect_equal(r$x, d$x)
  shift <- r$y - d$y
  expect_lt(diff(range(shift)), 1e-9)
})

test_that("rotation by any angle keeps radii and turns polar and unrooted layouts", {
  for (layout in c("circular", "fan", "radial", "equal_angle")) {
    p <- draw(layout)
    q <- adjust_tree_rotation(p, angle = 37)
    a <- built(p, 1)
    b <- built(q, 1)
    expect_equal(sqrt(a$x^2 + a$y^2), sqrt(b$x^2 + b$y^2), info = layout)
    turn <- atan2(b$y, b$x) - atan2(a$y, a$x)
    radius <- sqrt(a$x^2 + a$y^2)
    turn <- turn[radius > 1e-9] %% (2 * pi)
    expect_equal(turn, rep(2 * pi - 37 * pi / 180, length(turn)), tolerance = 1e-6, info = layout)
  }
})

test_that("tip labels turn with the tree and stay readable; other text stays upright", {
  p <- draw() |> add_tip_labels() |> add_node_labels()
  tip <- length(p$plot$layers) - 1L
  node <- length(p$plot$layers)
  text <- function(angle, mirror = "none", i = tip) {
    d <- built(adjust_tree_rotation(p, angle = angle, mirror = mirror), i)
    d[1, c("angle", "hjust", "vjust")]
  }
  expect_equal(unlist(text(0)), c(angle = 0, hjust = 0, vjust = 0.5))
  expect_equal(unlist(text(90)), c(angle = -90, hjust = 0, vjust = 0.5))
  expect_equal(unlist(text(180)), c(angle = 0, hjust = 1, vjust = 0.5))
  expect_equal(unlist(text(270)), c(angle = 90, hjust = 0, vjust = 0.5))
  expect_equal(unlist(text(0, "horizontal")), c(angle = 0, hjust = 1, vjust = 0.5))
  expect_equal(unlist(text(0, "vertical")), c(angle = 0, hjust = 0, vjust = 0.5))
  # node labels: upright, anchor mirrored with the flips of the picture
  expect_equal(unlist(text(0, i = node)), c(angle = 0, hjust = 1, vjust = 0.5))
  expect_equal(unlist(text(0, "horizontal", node)), c(angle = 0, hjust = 0, vjust = 0.5))
  expect_equal(unlist(text(180, i = node)), c(angle = 0, hjust = 0, vjust = 0.5))
  expect_equal(unlist(text(90, i = node)), c(angle = 0, hjust = 1, vjust = 0.5))
})

test_that("no label is mirrored or upside down in any orientation", {
  p <- draw("circular") |> add_tip_labels() |> add_node_labels()
  for (angle in c(0, 40, 100, 200, 310)) {
    for (mirror in c("none", "horizontal", "vertical")) {
      if (angle == 0 && mirror == "none") next
      d <- built(adjust_tree_rotation(p, angle = angle, mirror = mirror), length(p$plot$layers) - 1L)
      expect_true(all(d$angle > -90 - 1e-9 & d$angle <= 90 + 1e-9), info = paste(angle, mirror))
    }
  }
})

test_that("every layer of a drawing follows the transformation", {
  skip_if_not_installed("tibble")
  ex <- data.frame(label = rot_tree()$tip.label, v = seq_len(12))
  for (layout in c("rectangular", "circular", "dendrogram")) {
    p <- taijitree(rot_tree(), verbose = FALSE) |> add_extra_data(ex)
    p <- suppressMessages(do.call(get(paste0("add_", layout, "_tree")), list(p, show_all_tip = TRUE))) |>
      add_tip_labels() |> add_tip_points() |> add_highlight(node = 14) |>
      add_clade_label(node = 15, label = "A") |> add_extra_heatmap(columns = c(v)) |> add_link(begin = 1, end = 5)
    q <- adjust_tree_rotation(p, angle = 180)
    b0 <- ggplot2::ggplot_build(p$plot)
    b1 <- ggplot2::ggplot_build(taijitree_plot(q))
    for (i in seq_along(p$plot$layers)) {
      d0 <- b0$data[[i]]
      d1 <- b1$data[[i]]
      for (a in intersect(c("x", "y"), names(d0))) {
        expect_equal(range(d1[[a]], na.rm = TRUE), -rev(range(d0[[a]], na.rm = TRUE)), info = paste(layout, i, a))
      }
    }
  }
})

test_that("a scale bar keeps its corner of the picture and lies along the distance axis", {
  p <- draw() |> add_tip_labels() |> add_scale_bar(length = 0.3, position = "bottom_left")
  last <- length(p$plot$layers)
  seg <- function(angle, mirror = "none") built(adjust_tree_rotation(p, angle = angle, mirror = mirror), last - 1L)[1, ]
  box <- function(angle, mirror = "none") {
    q <- adjust_tree_rotation(p, angle = angle, mirror = mirror)
    d <- built(q, 1)
    list(x = range(c(d$x, d$xend)), y = range(c(d$y, d$yend)))
  }
  for (angle in c(0, 90, 180, 270)) {
    s <- seg(angle)
    b <- box(angle)
    len <- sqrt((s$xend - s$x)^2 + (s$yend - s$y)^2)
    expect_equal(len, 0.3, info = angle)
    if (angle %% 180 == 0) expect_equal(s$y, s$yend) else expect_equal(s$x, s$xend)
    # bottom_left: on the lower-left of the tree's bounding box
    if (angle %% 180 == 0) {
      expect_lt(max(s$y, s$yend), b$y[1] + 1e-9)
    } else {
      expect_lt(max(s$x, s$xend), b$x[1] + 1e-9)
    }
  }
  expect_gt(max(seg(90)$y, seg(90)$yend) - min(seg(90)$y, seg(90)$yend), 0.29)
})

test_that("limits of an isometric panel follow the picture", {
  p <- draw("circular") |> add_tip_labels()
  q <- adjust_tree_rotation(p, angle = 50)
  g <- taijitree_plot(q)
  lim <- g$coordinates$limits
  expect_equal(diff(lim$x), diff(lim$y))
  r <- suppressWarnings(ggplot2::ggplot_build(g))
  d <- r$data[[1]]
  expect_true(all(d$x >= lim$x[1] - 1e-9 & d$x <= lim$x[2] + 1e-9))
  expect_true(all(d$y >= lim$y[1] - 1e-9 & d$y <= lim$y[2] + 1e-9))
})

test_that("printing and saving use the transformed plot", {
  p <- draw() |> add_tip_labels() |> adjust_tree_rotation(angle = 90)
  file <- tempfile(fileext = ".png")
  expect_message(save_plot(p, file), "saved")
  expect_true(file.exists(file))
  pdf(NULL)
  on.exit(dev.off())
  expect_silent(print(p))
})

test_that("show_webgl() sends the orientation and apply_webgl_config() restores it", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  p <- draw() |> adjust_tree_rotation(angle = 90, mirror = "horizontal")
  expect_equal(show_webgl(p)$x$orientation, list(angle = 90, mirror = "horizontal"))
  expect_null(show_webgl(draw())$x$orientation)
  cfg <- list(version = 4, source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
              layout = "rectangular", openAngle = 15,
              collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
              orientation = list(angle = 90, mirror = "horizontal"),
              layers = list(list(id = "tree", type = "tree")))
  g <- apply_webgl_config(taijitree(rot_tree(), verbose = FALSE), jsonlite::toJSON(cfg, auto_unbox = TRUE))
  expect_equal(g$view_rotation, list(angle = 90, mirror = "horizontal"))
})
