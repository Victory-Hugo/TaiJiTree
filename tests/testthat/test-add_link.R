link_tree <- function() {
  ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
}

test_that("add_link() connects the two endpoints", {
  tree <- link_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE) |>
    add_link(begin = "A", end = "E")

  layer <- p$plot$layers[[length(p$plot$layers)]]
  a <- p$layout_data[which(p$layout_data$label == "A"), ]
  e <- p$layout_data[which(p$layout_data$label == "E"), ]

  expect_equal(nrow(layer$data), 1L)
  expect_equal(layer$data$x, a$x)
  expect_equal(layer$data$y, a$y)
  expect_equal(layer$data$xend, e$x)
  expect_equal(layer$data$yend, e$y)
  expect_s3_class(layer$geom, "GeomCurve")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_link() accepts node numbers and vectors", {
  tree <- link_tree()
  p <- taijitree(tree) |> add_tree(ladderize = FALSE)
  a <- p$layout_data$node[which(p$layout_data$label == "A")]

  by_label <- p |> add_link(begin = "A", end = "E")
  by_node <- p |> add_link(begin = a, end = "E")
  expect_equal(
    by_label$plot$layers[[length(by_label$plot$layers)]]$data,
    by_node$plot$layers[[length(by_node$plot$layers)]]$data
  )

  many <- p |> add_link(begin = c("A", "B"), end = c("D", "E"))
  expect_equal(nrow(many$plot$layers[[length(many$plot$layers)]]$data), 2L)
})

test_that("add_link() passes curve, smooth and style through", {
  tree <- link_tree()
  p <- taijitree(tree) |> add_tree() |>
    add_link(begin = "A", end = "E", curve = 0.8, smooth = 5,
             color = "red", linewidth = 1.5, alpha = 0.4, type = 2)

  layer <- p$plot$layers[[length(p$plot$layers)]]
  expect_equal(layer$geom_params$curvature, 0.8)
  expect_equal(layer$geom_params$ncp, 5)
  expect_equal(layer$aes_params$colour, "red")
  expect_equal(layer$aes_params$linewidth, 1.5)
  expect_equal(layer$aes_params$alpha, 0.4)
  expect_equal(layer$aes_params$linetype, 2)
})

test_that("add_link() bows toward or away from the center in polar layouts", {
  tree <- link_tree()
  p <- taijitree(tree) |> add_circular_tree(ladderize = FALSE)

  inward <- p |> add_link(begin = "A", end = "D", direction = "inward")
  outward <- p |> add_link(begin = "A", end = "D", direction = "outward")
  auto <- p |> add_link(begin = "A", end = "D")

  ci <- inward$plot$layers[[length(inward$plot$layers)]]$geom_params$curvature
  co <- outward$plot$layers[[length(outward$plot$layers)]]$geom_params$curvature
  ca <- auto$plot$layers[[length(auto$plot$layers)]]$geom_params$curvature

  expect_equal(ci, -co)
  expect_equal(ca, ci)  # auto equals inward in polar layouts
  expect_equal(abs(ci), 0.5)
})

test_that("add_link(direction) actually bows the curve the right way", {
  # grid convention: for curvature > 0 the curve bulges to the right of start -> end,
  # the right-hand side being (vy, -vx). inward requires the bulge to point toward the centre.
  tree <- link_tree()
  p <- taijitree(tree) |> add_circular_tree(ladderize = FALSE)

  bulges_toward_center <- function(layer) {
    d <- layer$data
    curvature <- layer$geom_params$curvature
    vx <- d$xend - d$x
    vy <- d$yend - d$y
    bulge_x <- if (curvature > 0) vy else -vy
    bulge_y <- if (curvature > 0) -vx else vx
    to_center_x <- -(d$x + d$xend) / 2
    to_center_y <- -(d$y + d$yend) / 2
    bulge_x * to_center_x + bulge_y * to_center_y > 0
  }

  for (pair in list(c("A", "D"), c("A", "E"), c("B", "D"), c("C", "E"))) {
    inward <- p |> add_link(begin = pair[1], end = pair[2],
                            direction = "inward")
    outward <- p |> add_link(begin = pair[1], end = pair[2],
                             direction = "outward")
    expect_true(
      bulges_toward_center(inward$plot$layers[[length(inward$plot$layers)]])
    )
    expect_false(
      bulges_toward_center(outward$plot$layers[[length(outward$plot$layers)]])
    )
  }
})

test_that("add_link() splits layers when curvature signs differ", {
  tree <- link_tree()
  p <- taijitree(tree) |> add_circular_tree(ladderize = FALSE)
  n <- length(p$plot$layers)

  # The two chords lie on different sides of the centre with opposite curvature signs, so two layers are drawn.
  p2 <- p |> add_link(begin = c("A", "D"), end = c("B", "E"),
                      direction = "inward")
  curvatures <- vapply(
    p2$plot$layers[seq(n + 1, length(p2$plot$layers))],
    function(l) l$geom_params$curvature, numeric(1)
  )
  expect_equal(sum(vapply(
    p2$plot$layers[seq(n + 1, length(p2$plot$layers))],
    function(l) nrow(l$data), numeric(1)
  )), 2)
  expect_true(all(abs(curvatures) == 0.5))
})

test_that("add_link() rejects bad arguments", {
  tree <- link_tree()
  p <- taijitree(tree) |> add_tree()

  expect_error(add_link(p, begin = "A"), "both `begin` and `end`")
  expect_error(add_link(p, begin = c("A", "B"), end = "E"), "same length")
  expect_error(add_link(p, begin = "ZZZ", end = "A"),
               "does not match any visible tip")
  expect_error(add_link(p, begin = "A", end = "E", smooth = 0), "smooth")
  expect_error(add_link(p, begin = "A", end = "E", curve = "a"), "curve")
  expect_error(add_link(p, begin = "A", end = "E", direction = "inward"),
               "only applies to the polar layouts")
  expect_error(taijitree(tree) |> add_link(begin = "A", end = "E"),
               "tree skeleton")
})
