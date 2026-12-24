test_that("knitr shows a tree plot whole when the chunk's figure is smaller than the plot", {
  skip_if_not_installed("knitr")
  p <- taiji_example_codeml_tree |> taijitree(width = 120, height = 90, verbose = FALSE) |> add_tree() |>
    add_tip_labels()
  need <- get_layout_size(list(taijitree_plot(p)), "in")$max
  dir <- tempfile("knit-")
  on.exit(unlink(dir, recursive = TRUE), add = TRUE)
  small <- list(fig.width = 2, fig.height = 2, dpi = 72, fig.retina = 1, label = "small",
                fig.path = file.path(dir, "fig-"), dev.args = list(bg = "white"))
  local_mocked_bindings(is_html_output = function(...) TRUE, .package = "knitr")
  out <- knit_print.taijitree(p, options = small)
  html <- as.character(out)
  expect_match(html, "data:image/png;base64,")
  expect_match(html, sprintf('width="%d"', round(max(2, need[["width"]]) * 72)))
  png <- base64enc_png(html)
  dims <- dim(png::readPNG(png))
  expect_equal(dims[2], round(max(2, need[["width"]]) * 72), tolerance = 1)
  expect_equal(dims[1], round(max(2, need[["height"]]) * 72), tolerance = 1)
  expect_length(list.files(dir, pattern = "png$"), 0)

  big <- modifyList(small, list(fig.width = need[["width"]] + 1, fig.height = need[["height"]] + 1))
  local_mocked_bindings(normal_print = function(x, ...) "normal", .package = "knitr")
  expect_identical(knit_print.taijitree(p, options = big), "normal")
  expect_identical(knit_print.taijitree(taijitree(taiji_example_codeml_tree), options = small), "normal")
})
