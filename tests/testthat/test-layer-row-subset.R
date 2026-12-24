drawn_nodes <- function(p, type) {
  e <- Filter(function(l) identical(l$type, type), p$layers)[[1]]
  sort(p$plot$layers[[e$params$layer_index]]$data$node)
}

test_that("point and label layers draw only the rows `data` selects", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree()
  L <- p$layout_data
  keep_tips <- sort(L$node[L$isTip & !is.na(L$dN) & L$dN > 0.001])
  keep_nodes <- sort(L$node[!L$isTip & !is.na(L$dN) & L$dN > 0.001])
  q <- p |>
    add_tip_points(data = filter_rows(dN > 0.001)) |>
    add_node_points(color = "red", data = filter_rows(dN > 0.001)) |>
    add_tip_labels(data = filter_rows(dN > 0.001)) |>
    add_node_labels(data = filter_rows(dN > 0.001))
  expect_identical(drawn_nodes(q, "tip_points"), keep_tips)
  expect_identical(drawn_nodes(q, "node_points"), keep_nodes)
  expect_identical(drawn_nodes(q, "tip_labels"), keep_tips)
  expect_identical(drawn_nodes(q, "node_labels"), keep_nodes)
  expect_silent(ggplot2::ggplotGrob(taijitree_plot(q)))

  all <- p |> add_tip_points() |> add_node_labels()
  expect_identical(drawn_nodes(all, "tip_points"), sort(L$node[L$isTip]))
  expect_identical(drawn_nodes(all, "node_labels"), sort(L$node[!L$isTip]))
  expect_identical(drawn_nodes(p |> add_tip_points(data = all_rows()), "tip_points"), sort(L$node[L$isTip]))
  expect_length(drawn_nodes(p |> add_tip_points(data = filter_rows(dN > 1)), "tip_points"), 0)
  expect_error(p |> add_tip_points(data = "dN"), "row selector")
})

test_that("a row subset reaches TaiJiTree Studio and comes back through apply_webgl_config()", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree()
  q <- p |> add_tip_points(data = filter_rows(dN > 0.001)) |> add_node_labels()
  layers <- webgl_layers(q)
  pts <- Filter(function(l) identical(l$type, "tip_points"), layers)[[1]]$params
  lab <- Filter(function(l) identical(l$type, "node_labels"), layers)[[1]]$params
  expect_identical(pts$codeData, "filter_rows(dN > 0.001)")
  expect_identical(sort(as.integer(pts$nodes)), drawn_nodes(q, "tip_points"))
  expect_null(lab$nodes)
  expect_null(lab$codeData)

  ids <- drawn_nodes(q, "tip_points")[1:3]
  cfg <- list(
    version = 4, source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    layers = list(
      list(type = "tree"),
      list(type = "tip_points", visible = TRUE,
           params = list(size = "auto", shape = 16, color = "black", mapped = FALSE, nodes = as.list(ids)))
    )
  )
  g <- suppressMessages(apply_webgl_config(p, jsonlite::toJSON(cfg, auto_unbox = TRUE)))
  expect_identical(drawn_nodes(g, "tip_points"), sort(ids))
  cfg$layers[[2]]$params$codeData <- "filter_rows(dN > 0.001)"
  g <- suppressMessages(apply_webgl_config(p, jsonlite::toJSON(cfg, auto_unbox = TRUE)))
  expect_identical(drawn_nodes(g, "tip_points"), sort(ids))
})

test_that("row subsets treat NA as unselected, see local variables, keep colours and legends, and report bad selectors", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree()
  L <- p$layout_data
  root <- L$node[L$parent == L$node]
  expect_true(is.na(L$dN[L$node == root]))
  q <- p |> add_node_points(data = filter_rows(dN >= 0))
  expect_false(root %in% drawn_nodes(q, "node_points"))
  expect_identical(drawn_nodes(q, "node_points"), sort(L$node[!L$isTip & !is.na(L$dN)]))

  cut <- 0.002
  local_pick <- function(x) x |> add_tip_points(data = filter_rows(dN > cut))
  expect_identical(drawn_nodes(local_pick(p), "tip_points"),
                   sort(L$node[L$isTip & !is.na(L$dN) & L$dN > cut]))

  colored <- p |> add_tip_points(color = dS, data = filter_rows(dN > 0.001))
  full <- p |> add_tip_points(color = dS)
  b1 <- ggplot2::ggplot_build(taijitree_plot(colored))
  b2 <- ggplot2::ggplot_build(taijitree_plot(full))
  k <- length(b1$data)
  sub <- b1$data[[k]]
  ref <- b2$data[[k]]
  idx <- match(colored$plot$layers[[k]]$data$node, full$plot$layers[[k]]$data$node)
  expect_identical(sub$colour, ref$colour[idx])
  lim <- function(b) Filter(Negate(is.null), lapply(b$plot$scales$scales, function(s) if (!inherits(s, "ScaleContinuousPosition")) s$get_limits()))
  expect_identical(lim(b1), lim(b2))

  expect_error(p |> add_tip_points(data = filter_rows(no_such_column > 1)), "no_such_column")
  expect_error(p |> add_tip_points(data = filter_rows(dN)), "logical")
  expect_error(p |> add_tip_points(data = function(d) 1), "data frame")
  expect_error(p |> add_tip_points(data = function(d) d["label"]), "node")
  expect_identical(drawn_nodes(p |> add_tip_points(1, "red", "dot"), "tip_points"), sort(L$node[L$isTip]))
})
