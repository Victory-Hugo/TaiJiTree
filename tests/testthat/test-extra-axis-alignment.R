test_that("numeric tracks and tree axis use the same tip-slot boundary", {
  set.seed(7)
  tree <- ape::rtree(12)
  dat <- data.frame(label = tree$tip.label, value = seq_len(12))
  for (layout in c("rectangular", "slanted")) {
    p <- taijitree(tree, verbose = FALSE)
    p <- if (layout == "slanted") add_slanted_tree(p) else add_rectangular_tree(p)
    p <- p |> add_extra_absolute_bar(value = value, data = dat, by = "label", axis = TRUE) |>
      add_extra_point(value = value, data = dat, by = "label", axis = TRUE) |>
      add_extra_tip_connect_line(value = value, data = dat, by = "label", axis = TRUE) |>
      add_extra_boxplot(value = value, data = dat, by = "label", axis = TRUE) |>
      adjust_tree_theme("tree2")
    built <- ggplot2::ggplot_build(p$plot)
    edge <- min(visible_tip_data(p$layout_data)$y) - 0.5
    expect_equal(built$layout$panel_params[[1]]$y.range[1], edge)
    for (entry in p$layers) {
      if (!startsWith(entry$type, "extra_")) next
      guide <- p$plot$layers[[entry$params$layer_index[["axis"]]]]$data
      expect_equal(guide$y[1], edge)
      expect_equal(guide$yend[1], edge)
    }
    expect_equal(sort(p$layout_data$label[p$layout_data$isTip]), sort(tree$tip.label))
    expect_equal(p$tree$edge, tree$edge)
    expect_equal(p$tree$edge.length, tree$edge.length)
  }
})
