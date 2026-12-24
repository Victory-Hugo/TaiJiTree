test_that("long track column names show whole over their own columns", {
  bac <- taijiread_tree(system.file("extdata", "bacteria_tree.nwk", package = "taijitree"))
  meta <- read.csv(system.file("extdata", "bacteria_metadata.csv", package = "taijitree"))
  set.seed(1)
  keep <- sample(meta$label, 30)
  p <- taijitree(ape::keep.tip(bac, keep), verbose = FALSE) |>
    add_extra_data(meta[meta$label %in% keep, ], quiet = TRUE) |> add_tree()
  cols <- c("checkm_completeness", "gc_percentage", "genome_size_mb")
  multi <- add_extra_heatmap(p, columns = c(checkm_completeness, gc_percentage, genome_size_mb))
  tracks <- p |> add_extra_heatmap(columns = c(checkm_completeness, gc_percentage)) |>
    add_extra_absolute_bar(value = genome_size_mb)
  for (q in list(multi, tracks)) expect_equal(outside(text_boxes(q)), 0)

  m <- text_boxes(multi)
  plot <- taijitree_plot(multi)
  b <- ggplot2::ggplot_build(plot)
  tile <- which(vapply(plot$layers, function(l) ".var" %in% names(l$data), logical(1)))[1]
  td <- plot$layers[[tile]]$data
  pp <- b$layout$panel_params[[1]]
  to_mm <- function(x) m$panel[["x0"]] + (x - pp$x.range[1]) / diff(pp$x.range) * (m$panel[["x1"]] - m$panel[["x0"]])
  for (v in cols) {
    k <- td$.var == match(v, cols)
    centre <- to_mm(mean(c(td$xmin[k][1], td$xmax[k][1])))
    box <- m$boxes[m$boxes$label == v, ]
    expect_equal(nrow(box), 1)
    expect_lt(abs((box$x0 + box$x1) / 2 - centre), 0.6)
  }
})
