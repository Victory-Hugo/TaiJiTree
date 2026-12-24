# Physical (device mm) positions of data points as drawn in the panel of a taijitree plot.
device_mm <- function(p, xy, width = 250, height = 250) {
  plot <- taijitree_plot(p)
  grDevices::pdf(NULL, width / 25.4, height / 25.4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  gt <- ggplot2::ggplotGrob(plot)
  grid::grid.draw(gt)
  built <- ggplot2::ggplot_build(plot)
  npc <- built$layout$coord$transform(data.frame(x = xy$x, y = xy$y), built$layout$panel_params[[1]])
  panel <- gt$layout[gt$layout$name == "panel", , drop = FALSE][1, ]
  grid::pushViewport(grid::viewport(layout = grid::grid.layout(nrow(gt), ncol(gt), widths = gt$widths,
                                                               heights = gt$heights)))
  grid::pushViewport(grid::viewport(layout.pos.row = panel$t:panel$b, layout.pos.col = panel$l:panel$r))
  loc <- grid::deviceLoc(grid::unit(npc$x, "npc"), grid::unit(npc$y, "npc"), valueOnly = TRUE)
  list(x = loc$x * 25.4, y = loc$y * 25.4)
}

ring_spread <- function(p) {
  th <- seq(0, 2 * pi, length.out = 13)[-13]
  r <- max(p$layout_data$r) * 0.8
  pts <- device_mm(p, list(x = c(0, r * cos(th)), y = c(0, r * sin(th))))
  d <- sqrt((pts$x[-1] - pts$x[1])^2 + (pts$y[-1] - pts$y[1])^2)
  diff(range(d)) / mean(d)
}

test_that("polar layouts keep equal physical scales on any panel shape", {
  tr <- taiji_example_codeml_tree
  L <- taijitree(tr, verbose = FALSE)$layout_data
  d <- data.frame(label = L$label[L$isTip], v = seq_len(sum(L$isTip)))
  draw <- list(circular = add_circular_tree, fan = add_fan_tree, radial = add_radial_tree)
  for (layout in names(draw)) for (sz in list(c(90, 90), c(160, 90), c(90, 160))) {
    p <- taijitree(tr, width = sz[1], height = sz[2], verbose = FALSE) |> draw[[layout]]()
    expect_lt(ring_spread(p), 1e-6)
    q <- suppressMessages(add_extra_heatmap(add_extra_data(p, d), columns = v))
    expect_lt(ring_spread(q), 1e-6)
    expect_lt(ring_spread(adjust_size(p, width = sz[2], height = sz[1])), 1e-6)
    expect_lt(ring_spread(adjust_tree_rotation(p, angle = 90)), 1e-6)
  }
})

test_that("the user's panel size is kept while the range widens", {
  p <- taijitree(taiji_example_codeml_tree, width = 160, height = 90, verbose = FALSE) |> add_circular_tree()
  plot <- taijitree_plot(p)
  expect_equal(as.numeric(plot$theme$panel.widths), 160)
  expect_equal(as.numeric(plot$theme$panel.heights), 90)
  lim <- plot$coordinates$limits
  expect_equal(diff(lim$x) / diff(lim$y), 160 / 90)
  raw <- p$plot$coordinates$limits
  expect_true(lim$x[1] <= raw$x[1] && lim$x[2] >= raw$x[2])
  expect_equal(lim$y, raw$y)
  rect <- taijitree(taiji_example_codeml_tree, width = 160, height = 90, verbose = FALSE) |> add_tree()
  expect_identical(taijitree_plot(rect)$coordinates, rect$plot$coordinates)
})
