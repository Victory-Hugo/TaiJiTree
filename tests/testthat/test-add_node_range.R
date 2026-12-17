hypot_ <- function(x, y) sqrt(x^2 + y^2)

beast_tree <- function() {
  testthat::skip_if_not_installed("treeio")
  file <- system.file("extdata/BEAST", "beast_mcc.tree", package = "treeio")
  testthat::skip_if(!nzchar(file), "beast_mcc.tree not found")
  treeio::read.beast(file)
}

test_that("add_node_range() anchors the interval on each node", {
  tree <- beast_tree()
  p <- taijitree(tree) |> add_tree() |> add_node_range(range = height_0.95_HPD)

  dat <- p$plot$layers[[length(p$plot$layers)]]$data
  expect_true(nrow(dat) > 0)

  hpd <- p$layout_data$height_0.95_HPD[match(dat$node, p$layout_data$node)]
  lower <- vapply(hpd, function(v) as.numeric(v[1]), numeric(1))
  upper <- vapply(hpd, function(v) as.numeric(v[2]), numeric(1))
  center <- (lower + upper) / 2

  expect_equal(dat$.range_x, center + dat$x - lower)
  expect_equal(dat$.range_xend, center + dat$x - upper)
  expect_equal(dat$y, dat$y)
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_node_range() accepts a center column", {
  tree <- beast_tree()
  p <- taijitree(tree) |> add_tree() |>
    add_node_range(range = height_0.95_HPD, center = "height_median")

  dat <- p$plot$layers[[length(p$plot$layers)]]$data
  idx <- match(dat$node, p$layout_data$node)
  hpd <- p$layout_data$height_0.95_HPD[idx]
  lower <- vapply(hpd, function(v) as.numeric(v[1]), numeric(1))
  median <- as.numeric(p$layout_data$height_median[idx])

  expect_equal(dat$.range_x, median + dat$x - lower)
})

test_that("add_node_range() honors static and mapped colors", {
  tree <- beast_tree()

  p <- taijitree(tree) |> add_tree() |>
    add_node_range(range = height_0.95_HPD, color = "blue", linewidth = 2,
                   alpha = 0.5)
  layer <- p$plot$layers[[length(p$plot$layers)]]
  expect_equal(layer$aes_params$colour, "blue")
  expect_equal(layer$aes_params$linewidth, 2)
  expect_equal(layer$aes_params$alpha, 0.5)

  p2 <- taijitree(tree) |> add_tree() |>
    add_node_range(range = height_0.95_HPD, color = posterior)
  expect_equal(p2$current_color_scale, "posterior")
})

test_that("add_node_range() rejects bad arguments", {
  tree <- beast_tree()
  p <- taijitree(tree) |> add_tree()

  expect_error(add_node_range(p), "`range` is required")
  expect_error(add_node_range(p, range = nonexistent), "not an available")
  expect_error(add_node_range(p, range = posterior), "no usable intervals")
  expect_error(add_node_range(p, range = height_0.95_HPD, center = "nope"),
               "center")
})

range_bounds <- function(p, dat) {
  hpd <- p$layout_data$height_0.95_HPD[match(dat$node, p$layout_data$node)]
  list(lower = vapply(hpd, function(v) as.numeric(v[1]), numeric(1)),
       upper = vapply(hpd, function(v) as.numeric(v[2]), numeric(1)))
}

test_that("add_node_range() places the end points by distance in every rooted layout", {
  tree <- beast_tree()
  builders <- list(
    rectangular = add_tree, slanted = add_slanted_tree,
    ellipse = add_ellipse_tree, roundrect = add_roundrect_tree,
    dendrogram = add_dendrogram_tree, circular = add_circular_tree,
    fan = add_fan_tree, radial = add_radial_tree,
    inward_circular = add_inward_circular_tree
  )
  for (layout in names(builders)) {
    p <- taijitree(tree, verbose = FALSE) |> builders[[layout]]() |>
      add_node_range(range = height_0.95_HPD)
    dat <- p$plot$layers[[length(p$plot$layers)]]$data
    expect_true(nrow(dat) > 0, info = layout)
    b <- range_bounds(p, dat)
    center <- (b$lower + b$upper) / 2
    d_from <- center + dat$r - b$lower
    d_to <- center + dat$r - b$upper
    r_max <- max(p$layout_data$r)
    if (layout %in% c("rectangular", "slanted", "ellipse", "roundrect")) {
      expect_equal(dat$.range_x, d_from, info = layout)
      expect_equal(dat$.range_xend, d_to, info = layout)
      expect_equal(dat$.range_y, dat$y, info = layout)
      expect_equal(dat$.range_yend, dat$y, info = layout)
    } else if (layout == "dendrogram") {
      expect_equal(dat$.range_y, r_max - d_from, info = layout)
      expect_equal(dat$.range_yend, r_max - d_to, info = layout)
      expect_equal(dat$.range_x, dat$x, info = layout)
      expect_equal(dat$.range_xend, dat$x, info = layout)
    } else {
      rho <- function(d) if (layout == "inward_circular") 1.25 * r_max - d else d
      rho_from <- pmax(rho(d_from), 0)
      rho_to <- pmax(rho(d_to), 0)
      expect_equal(hypot_(dat$.range_x, dat$.range_y), rho_from, info = layout)
      expect_equal(hypot_(dat$.range_xend, dat$.range_yend), rho_to, info = layout)
      on_ray <- rho_from > 1e-8 & rho_to > 1e-8
      expect_equal(atan2(dat$.range_y, dat$.range_x)[on_ray],
                   atan2(sin(dat$theta), cos(dat$theta))[on_ray], info = layout)
      expect_equal(atan2(dat$.range_yend, dat$.range_xend)[on_ray],
                   atan2(sin(dat$theta), cos(dat$theta))[on_ray], info = layout)
    }
    expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
  }
})

test_that("add_node_range() refuses layouts and branch lengths without a time axis", {
  tree <- beast_tree()
  for (builder in list(add_ape_tree, add_equal_angle_tree, add_daylight_tree)) {
    expect_error(
      taijitree(tree, verbose = FALSE) |> builder() |>
        add_node_range(range = height_0.95_HPD),
      "distance from the root is not a coordinate"
    )
  }
  expect_error(
    taijitree(tree, branch.length = "none", verbose = FALSE) |> add_tree() |>
      add_node_range(range = height_0.95_HPD),
    "own branch lengths"
  )
})
