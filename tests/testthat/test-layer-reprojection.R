range_tree <- function() {
  ape::read.tree(text = "((A:1,(B:1,C:1):2):1,((D:0.5,E:0.5):1,F:3):2);")
}

range_data <- function(x) {
  internal <- x$layout_data$node[!x$layout_data$isTip]
  d <- data.frame(node = internal)
  d$ci <- lapply(seq_along(internal), function(i) c(0.1 * i, 0.3 + 0.25 * i))
  d$age <- vapply(d$ci, function(v) v[1] + 0.05, numeric(1))
  d
}

range_layer_data <- function(p) {
  i <- which(vapply(p$plot$layers, function(l) ".range_x" %in% names(l$data), logical(1)))
  dat <- p$plot$layers[[i]]$data
  dat[order(dat$node), c("node", ".range_x", ".range_y", ".range_xend", ".range_yend")]
}

expected_range <- function(p, d) {
  L <- p$layout_data
  m <- match(d$node, L$node)
  lo <- vapply(d$ci, `[`, numeric(1), 1)
  hi <- vapply(d$ci, `[`, numeric(1), 2)
  near <- L$r[m] + d$age - lo
  far <- L$r[m] + d$age - hi
  if (p$layout == "rectangular") {
    return(cbind(near, L$y[m], far, L$y[m]))
  }
  near <- pmax(near, 0)
  far <- pmax(far, 0)
  th <- L$theta[m]
  cbind(near * cos(th), near * sin(th), far * cos(th), far * sin(th))
}

test_that("node ranges added before the skeleton follow the final layout", {
  tr <- range_tree()
  d <- range_data(taijitree(tr, verbose = FALSE))
  draw <- list(rectangular = add_rectangular_tree, circular = add_circular_tree,
               fan = add_fan_tree)
  for (layout in names(draw)) for (ladderize in c(TRUE, FALSE)) {
    base <- suppressWarnings(add_extra_data(taijitree(tr, verbose = FALSE), d, by = "node"))
    before <- base |> add_node_range(ci, center = "age") |> draw[[layout]](ladderize = ladderize)
    after <- base |> draw[[layout]](ladderize = ladderize) |> add_node_range(ci, center = "age")
    want <- unname(expected_range(after, d))
    expect_equal(unname(as.matrix(range_layer_data(before)[, -1])), want, tolerance = 1e-9,
                 info = paste(layout, ladderize))
    expect_equal(unname(as.matrix(range_layer_data(after)[, -1])), want, tolerance = 1e-9,
                 info = paste(layout, ladderize))
    expect_s3_class(ggplot2::ggplot_build(taijitree_plot(before)), "ggplot_built")
  }
})

test_that("a node range added before an unrooted skeleton is refused", {
  tr <- range_tree()
  d <- range_data(taijitree(tr, verbose = FALSE))
  p <- suppressWarnings(add_extra_data(taijitree(tr, verbose = FALSE), d, by = "node")) |>
    add_node_range(ci)
  expect_error(add_equal_angle_tree(p), "not available for the `equal_angle` layout")
})

highlight_layers <- function(p) {
  ls <- p$plot$layers
  idx <- which(vapply(ls, function(l) "clade_root_node" %in% names(l$data), logical(1)))
  lapply(idx, function(i) list(index = i, data = ls[[i]]$data, geom = class(ls[[i]]$geom)[1]))
}

test_that("highlights keep their shape, number, order and style wherever they are added", {
  tr <- taiji_example_codeml_tree
  draw <- list(rectangular = add_rectangular_tree, circular = add_circular_tree,
               fan = add_fan_tree)
  pairs <- list(disjoint = c(22L, 24L), nested = c(21L, 22L))
  for (layout in names(draw)) for (pair in pairs) {
    f <- draw[[layout]]
    base <- taijitree(tr, verbose = FALSE)
    hl <- function(p, i, ...) add_highlight(p, pair[i], fill_color = c("red", "blue")[i], ...)
    ref <- base |> f() |> hl(1) |> hl(2)
    variants <- list(
      before = base |> hl(1) |> hl(2) |> f(),
      split = base |> hl(1) |> f() |> hl(2)
    )
    want <- highlight_layers(ref)
    for (nm in names(variants)) {
      got <- highlight_layers(variants[[nm]])
      expect_length(got, 2)
      for (i in 1:2) {
        expect_identical(got[[i]]$geom, want[[i]]$geom, info = paste(layout, nm))
        expect_equal(got[[i]]$data, want[[i]]$data, info = paste(layout, nm))
      }
      expect_s3_class(ggplot2::ggplot_build(taijitree_plot(variants[[nm]])), "ggplot_built")
    }
    if (layout != "rectangular") {
      L <- ref$layout_data
      for (i in 1:2) {
        d <- want[[i]]$data
        tips <- L[L$isTip & L$node %in% highlight_descendant_nodes(ref, pair[i]), ]
        theta <- atan2(d$y, d$x) %% (2 * pi)
        rho <- sqrt(d$x^2 + d$y^2)
        expect_true(all(tips$r <= max(rho) + 1e-9))
        expect_true(all(tips$theta %% (2 * pi) >= min(theta) - 1e-9 &
                          tips$theta %% (2 * pi) <= max(theta) + 1e-9) ||
                      diff(range(theta)) > pi)
      }
    }
  }
})

test_that("highlights sent to the bottom before the skeleton stay below it", {
  p <- taijitree(taiji_example_codeml_tree, verbose = FALSE) |>
    add_highlight(22, fill_color = "red") |>
    add_highlight(24, fill_color = "blue", to_bottom = TRUE) |>
    add_circular_tree()
  got <- highlight_layers(p)
  expect_identical(unname(vapply(got, function(h) h$data$fill[1], "")), c("blue", "red"))
  expect_identical(unname(vapply(got, `[[`, 1L, "index")), 1:2)
  expect_true(all(vapply(got, function(h) h$geom == "GeomPolygon", logical(1))))
  idx <- vapply(Filter(function(e) e$type == "highlight", p$layers),
                function(e) e$params$layer_index, numeric(1))
  expect_identical(as.integer(idx), 1:2)
  expect_identical(vapply(Filter(function(e) e$type == "highlight", p$layers),
                          function(e) e$params$fill, ""), c("blue", "red"))
})
