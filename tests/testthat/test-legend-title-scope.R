drawn_titles <- function(p) {
  b <- ggplot2::ggplot_build(taijitree_plot(p))
  scales <- Filter(function(s) !inherits(s, "ScaleContinuousPosition"), b$plot$scales$scales)
  vapply(scales, function(s) {
    n <- if (inherits(s$name, "waiver")) b$plot$labels[[s$aesthetics[1]]] else s$name
    if (is.null(n)) NA_character_ else as.character(n)
  }, "")
}

test_that("adjust_legend_title() without field retitles every legend, named or not", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree(color = dN)
  expect_identical(drawn_titles(adjust_legend_title(p, "Nonsyn")), "Nonsyn")
  two <- p |> add_tip_points(color = dS)
  both <- adjust_legend_title(two, "Both")
  expect_identical(drawn_titles(both), c("Both", "Both"))
  expect_identical(drawn_titles(adjust_legend_title(both, "Again")), c("Again", "Again"))
  one <- adjust_legend_title(two, "Only dS", field = "dS")
  expect_identical(drawn_titles(one), c("dN", "Only dS"))
  expect_identical(drawn_titles(adjust_legend_title(both, "Back", field = "Both")), c("Back", "Back"))
  expect_true(all(is.na(drawn_titles(adjust_legend_title(p, NULL)))))
  styled <- adjust_legend_title(p, fontsize = 12)
  expect_identical(drawn_titles(styled), "dN")
  expect_equal(styled$plot$theme$legend.title$size, 12)
  expect_identical(drawn_titles(p), "dN")
  expect_identical(drawn_titles(two), c("dN", "dS"))
})

test_that("a named retitle without field reaches TaiJiTree Studio by legend", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree(color = dN) |>
    add_tip_points(color = dS)
  q <- adjust_legend_title(p, "Rate")
  expect_identical(q$legend_titles, list(dN = "Rate", dS = "Rate"))
  expect_null(q$legend_title_unscoped)
  expect_false(any(grepl("without `field`", studio_project_issues(q))))
  r <- adjust_legend_title(p, NULL)
  expect_true(isTRUE(r$legend_title_unscoped))
  expect_true(any(grepl("without `field`", studio_project_issues(r))))
})
