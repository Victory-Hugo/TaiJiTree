test_that("all_rows() keeps every row and filter_rows() subsets", {
  dat <- data.frame(node = 1:4, isTip = c(TRUE, TRUE, FALSE, FALSE))

  expect_equal(all_rows()(dat), dat)
  expect_equal(filter_rows(!isTip)(dat)$node, 3:4)
  expect_equal(filter_rows(!isTip, node > 3)(dat)$node, 4L)
  expect_equal(filter_rows(node %in% c(1, 4))(dat)$node, c(1L, 4L))
})

test_that("filter_rows() sees variables from the calling environment", {
  dat <- data.frame(node = 1:4)
  cutoff <- 3
  expect_equal(filter_rows(node > cutoff)(dat)$node, 4L)
})

test_that("filter_rows() drops NA rows and rejects bad conditions", {
  dat <- data.frame(node = 1:3, support = c(90, NA, 10))

  expect_equal(filter_rows(support > 50)(dat)$node, 1L)
  expect_error(filter_rows(), "at least one condition")
  expect_error(filter_rows(node)(dat), "logical")
  expect_error(filter_rows(c(TRUE, FALSE))(dat), "length 1 or 3")
})

test_that("add_annotation_text() labels only the selected nodes", {
  tree <- ape::rtree(8)
  p <- taijitree(tree) |> add_tree() |>
    add_annotation_text(label = node, data = filter_rows(!isTip))

  dat <- p$plot$layers[[length(p$plot$layers)]]$data
  expect_equal(nrow(dat), tree$Nnode)
  expect_false(any(dat$isTip))
  expect_equal(dat$.annotation_label, as.character(dat$node))
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_annotation_text() defaults to all nodes", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree() |> add_annotation_text(label = node)

  dat <- p$plot$layers[[length(p$plot$layers)]]$data
  expect_equal(nrow(dat), nrow(p$layout_data))
})

test_that("add_annotation_text() accepts a constant string label", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree() |>
    add_annotation_text(label = "root", data = filter_rows(node == parent))

  dat <- p$plot$layers[[length(p$plot$layers)]]$data
  expect_equal(nrow(dat), 1L)
  expect_equal(dat$.annotation_label, "root")
})

test_that("add_annotation_text() honors label_box and fill_color", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree() |>
    add_annotation_text(label = node, label_box = TRUE,
                        fill_color = "grey90")

  layer <- p$plot$layers[[length(p$plot$layers)]]
  expect_s3_class(layer$geom, "GeomLabel")
  expect_equal(layer$aes_params$fill, "grey90")
})

test_that("add_annotation_text() maps a variable to color", {
  tree <- ape::rtree(6)
  p <- taijitree(tree) |> add_tree() |>
    add_annotation_text(label = node, color = branch.length)

  expect_equal(p$current_color_scale, "branch.length")
  expect_s3_class(ggplot2::ggplot_build(p$plot), "ggplot_built")
})

test_that("add_annotation_text() adds no layer when nothing is selected", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree()
  n <- length(p$plot$layers)

  p2 <- p |> add_annotation_text(label = node, data = filter_rows(node > 999))
  expect_equal(length(p2$plot$layers), n)
})

test_that("add_annotation_text() rejects bad arguments", {
  tree <- ape::rtree(5)
  p <- taijitree(tree) |> add_tree()

  expect_error(add_annotation_text(p), "`label` is required")
  expect_error(add_annotation_text(p, label = nonexistent), "not available")
  expect_error(add_annotation_text(p, label = node, data = "all"),
               "row selector")
  expect_error(add_annotation_text(p, label = node, label_box = NA),
               "label_box")
  expect_error(add_annotation_text(p, label = node, size = 3), "size")
})
