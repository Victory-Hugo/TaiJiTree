transparent_fixture <- function() {
  set.seed(3)
  n <- 20
  tree <- ape::rtree(n)
  tree$tip.label <- paste0("s", seq_len(n))
  md <- data.frame(sample_id = tree$tip.label, v = runif(n), grp = sample(c("A", "B", NA), n, TRUE),
                   a = runif(n), b = runif(n))
  list(tree = tree, md = md)
}

render_pixels <- function(p) {
  f <- tempfile(fileext = ".png")
  ragg::agg_png(f, 400, 400, background = "grey50")
  suppressWarnings(print(p))
  grDevices::dev.off()
  on.exit(unlink(f))
  png::readPNG(f)
}

# A layer drawn with `make(color)`: an opaque colour is drawn, and a transparent colour draws nothing whatever its RGB.
expect_transparent_draws_nothing <- function(make) {
  shown <- sum(abs(render_pixels(make("#123456")) - render_pixels(make("#FFFFFF"))) > 1e-6)
  clear <- sum(abs(render_pixels(make("#12345600")) - render_pixels(make("transparent"))) > 1e-6)
  expect_gt(shown, 0)
  expect_equal(clear, 0)
}

test_that("transparent colours draw nothing in layers with an alpha", {
  skip_if_not_installed("ragg")
  skip_if_not_installed("png")
  fx <- transparent_fixture()
  base <- function() {
    suppressMessages(taijitree(fx$tree, verbose = FALSE) |>
                       add_extra_data(fx$md, tree_by = "label", data_by = "sample_id")) |>
      add_rectangular_tree(color = "grey30")
  }
  mrca <- ape::getMRCA(fx$tree, fx$tree$tip.label[1:5])
  expect_transparent_draws_nothing(function(col) do.call(add_tip_labels, list(base(), color = col)))
  expect_transparent_draws_nothing(function(col) base() |> add_tip_labels(color = grp, na_color = col))
  expect_transparent_draws_nothing(function(col) base() |> add_tip_labels() |> adjust_tip_label_color(node = mrca, color = col))
  expect_transparent_draws_nothing(function(col) do.call(add_scale_grid, list(base(), color = col)))
  expect_transparent_draws_nothing(function(col) do.call(add_extra_point, list(base(), value = quote(v), color = col)))
  expect_transparent_draws_nothing(function(col) do.call(add_extra_absolute_bar, list(base(), value = quote(v), color = col)))
  expect_transparent_draws_nothing(function(col) do.call(add_extra_boxplot, list(base(), value = quote(v), fill = col)))
  expect_transparent_draws_nothing(function(col) {
    suppressMessages(taijitree(fx$tree, verbose = FALSE) |>
                       add_extra_data(fx$md, tree_by = "label", data_by = "sample_id")) |>
      add_rectangular_tree(color = "grey30", collapse_nodes = mrca, collapse_fill_color = col)
  })
})

test_that("clear_transparent() keeps other colours and NA", {
  expect_identical(clear_transparent(c("#12345600", "transparent", "#123456", "#12345680", NA, "red")),
                   c(NA, NA, "#123456", "#12345680", NA, "red"))
  expect_identical(clear_transparent(1:2), 1:2)
})

test_that("colours sent to Studio keep a transparent alpha", {
  expect_identical(webgl_hex("#12345600"), "#12345600")
  expect_identical(webgl_hex("transparent"), "#FFFFFF00")
  expect_identical(webgl_hex("red"), "#FF0000")
  expect_identical(collapse_hex(c("#12345680", "grey50")), c("#12345680", "#7F7F7F"))
})
