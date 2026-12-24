corner_rgba <- function(f) {
  a <- png::readPNG(f)
  px <- a[2, 2, ]
  if (length(px) == 3) px <- c(px, 1)
  round(px * 255)
}

test_that("single plots and figures share the default page background and honour declared ones", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree()
  fig <- suppressWarnings(taijifigure() |> add_tree_panel(p, id = "a") |> add_tree_panel(p, id = "b"))
  themed <- adjust_tree_theme(p, bgcolor = "#DDEEFF")
  clear <- adjust_tree_theme(p, bgcolor = "transparent")
  save <- function(x, ...) {
    f <- tempfile(fileext = ".png")
    suppressMessages(save_plot(x, f, view_plot = FALSE, ...))
    corner_rgba(f)
  }
  expect_equal(save(p), c(255, 255, 255, 255))
  expect_equal(save(fig), c(255, 255, 255, 255))
  expect_equal(save(themed), c(221, 238, 255, 255))
  expect_equal(save(clear)[4], 0)
  for (bg in c("white", "#FFEEDD")) {
    want <- c(grDevices::col2rgb(bg)[, 1], 255)
    expect_equal(save(p, bg = bg), unname(want))
    expect_equal(save(fig, bg = bg), unname(want))
  }
  expect_equal(save(p, bg = "transparent")[4], 0)
  expect_equal(save(fig, bg = "transparent")[4], 0)
  f <- tempfile(fileext = ".png")
  suppressMessages(save_plot(list(p, p), f, view_plot = FALSE))
  expect_equal(corner_rgba(burst_filename(f, 2)[1]), c(255, 255, 255, 255))
})
