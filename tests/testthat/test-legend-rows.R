legend_rows_plot <- function(width, position = "bottom") {
  tr <- taiji_example_codeml_tree
  L <- taijitree(tr, verbose = FALSE)$layout_data
  tips <- L$label[L$isTip]
  set.seed(3)
  d <- data.frame(label = tips, grp = sample(paste("Category number", 1:9), length(tips), TRUE),
                  val = stats::runif(length(tips)))
  taijitree(tr, width = width, height = 60, verbose = FALSE) |> add_extra_data(d, quiet = TRUE) |>
    add_tree(color = val) |> add_tip_points(color = grp) |>
    adjust_legend_title("A rather long legend title for the groups", field = "grp") |>
    adjust_legend_position(position)
}

guide_box_fit <- function(plot, side) {
  gt <- ggplot2::ggplotGrob(plot)
  grDevices::pdf(NULL)
  on.exit(grDevices::dev.off())
  g <- gt$grobs[[grep(paste0("^guide-box-", side), gt$layout$name)[1]]]
  c(legend = grid::convertWidth(grid::grobWidth(g), "mm", TRUE),
    total = grid::convertWidth(sum(gt$widths), "mm", TRUE))
}

test_that("legends below the panel are arranged within the plot width, keeping titles, order and colours", {
  for (w in c(50, 80, 120)) {
    p <- legend_rows_plot(w)
    plot <- taijitree_plot(p)
    f <- guide_box_fit(plot, "bottom")
    expect_lte(f[["legend"]], f[["total"]] + 0.01)
    titles <- vapply(plot$scales$scales, function(s) gsub("\n", " ", as.character(s$name)[1]), "")
    expect_identical(titles, vapply(p$plot$scales$scales, function(s) as.character(s$name)[1], ""))
    fitted <- ggplot2::ggplot_build(plot)
    raw <- ggplot2::ggplot_build(p$plot)
    for (i in seq_along(raw$data)) {
      cols <- grep("^colour", names(raw$data[[i]]), value = TRUE)
      for (cc in cols) expect_identical(fitted$data[[i]][[cc]], raw$data[[i]][[cc]])
    }
    lim <- function(b) lapply(b$plot$scales$scales, function(s) s$get_limits())
    expect_identical(lim(fitted), lim(raw))
  }
})

test_that("legends on the right and hidden legends are left as they are", {
  right <- legend_rows_plot(50, "right")
  expect_null(taijitree_plot(right)$theme$legend.box)
  none <- legend_rows_plot(50, "none")
  expect_null(taijitree_plot(none)$theme$legend.box)
  wide <- legend_rows_plot(400)
  expect_null(taijitree_plot(wide)$theme$legend.box)
})
