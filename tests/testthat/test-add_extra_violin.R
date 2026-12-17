vi_fixture <- function(n = 14, seed = 11) {
  set.seed(seed)
  tree <- ape::rtree(n)
  tree$tip.label <- paste0("s", seq_len(n))
  raw <- data.frame(label = rep(tree$tip.label, each = 10), y = round(rnorm(10 * n), 3),
                    grp = rep(sample(c("A", "B"), n, TRUE), each = 10))
  grid <- seq(-3, 3, length.out = 21)
  curve <- data.frame(label = rep(tree$tip.label, each = 21), x = rep(grid, n),
                      d = rep(dnorm(grid), n), n = rep(seq_len(n) + 4, each = 21))
  list(tree = tree, raw = raw, curve = curve)
}

vi_base <- function(fx, layout = "rectangular") {
  x <- taijitree(fx$tree, verbose = FALSE)
  switch(layout,
    rectangular = add_rectangular_tree(x, show_all_tip = TRUE),
    circular = add_circular_tree(x, show_all_tip = TRUE),
    fan = add_fan_tree(x, show_all_tip = TRUE),
    radial = add_radial_tree(x, show_all_tip = TRUE))
}

vi_params <- function(p) p$layers[[length(p$layers)]]$params

test_that("raw density matches stats::density and ggplot2's width scaling", {
  fx <- vi_fixture()
  p <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw)
  cv <- vi_params(p)$curves
  one <- cv[cv$node == 1, ]
  y <- fx$raw$y[fx$raw$label == "s1"]
  ref <- stats::density(y, n = 128, from = min(y), to = max(y))
  expect_lt(max(abs(one$density - ref$y)) / max(ref$y), 5e-4)
  expect_equal(range(one$y), range(y))
  expect_equal(tapply(cv$violinwidth, cv$node, max), tapply(cv$violinwidth, cv$node, max)[1] * rep(1, 14),
               ignore_attr = TRUE)
  area <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, scale = "area")
  expect_equal(max(vi_params(area)$curves$violinwidth), 1)
  count <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, scale = "count")
  expect_equal(max(vi_params(count)$curves$violinwidth), max(vi_params(count)$curves$density) /
                 max(vi_params(count)$curves$density))
  wide <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, trim = FALSE, bw = 0.5)
  w <- vi_params(wide)$curves
  expect_equal(min(w$y[w$node == 1]), min(y) - 1.5)
})

test_that("precomputed curves use the given density and sample size", {
  fx <- vi_fixture()
  p <- vi_base(fx) |>
    add_extra_violin(data = fx$curve, stats = c(y = "x", density = "d", n = "n"), scale = "count")
  cv <- vi_params(p)$curves
  expect_equal(max(cv$violinwidth[cv$node == 14]), 1)
  expect_equal(max(cv$violinwidth[cv$node == 1]), 5 / 18)
  expect_error(vi_base(fx) |> add_extra_violin(data = fx$curve, stats = c(y = "x", density = "d"),
                                                scale = "count"), "sample size")
  expect_warning(vi_base(fx) |> add_extra_violin(data = fx$curve, stats = c(y = "x", density = "d"),
                                                  trim = FALSE), "ignored")
})

test_that("quantile lines come from the density curve and are off by default", {
  fx <- vi_fixture()
  none <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw)
  expect_false("quantile" %in% names(vi_params(none)$layer_index))
  p <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, draw_quantiles = c(0.25, 0.5, 0.75))
  q <- vi_params(p)$quantile_rows
  expect_equal(nrow(q), 14 * 3)
  expect_true(all(diff(q$y[q$node == 1]) > 0))
  cv <- vi_params(p)$curves
  one <- cv[cv$node == 1, ]
  cdf <- c(0, cumsum(diff(one$y) * (one$density[-1] + one$density[-nrow(one)]) / 2))
  cdf <- cdf / max(cdf)
  expect_equal(stats::approx(one$y, cdf, q$y[q$node == 1][2])$y, 0.5, tolerance = 1e-6)
  expect_true(all(is.finite(q$width)))
  expect_error(vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, draw_quantiles = 1.2),
               "strictly between")
})

test_that("tips with too little data are dropped with a warning", {
  fx <- vi_fixture()
  raw <- fx$raw[!(fx$raw$label == "s2" & seq_len(nrow(fx$raw)) %% 10 != 1), ]
  raw$y[raw$label == "s3"] <- 2
  expect_warning(p <- vi_base(fx) |> add_extra_violin(value = y, data = raw), "dropped")
  expect_false(any(vi_params(p)$curves$node %in% c(2, 3)))
  tiny <- data.frame(label = "s1", y = 1)
  expect_error(suppressWarnings(vi_base(fx) |> add_extra_violin(value = y, data = tiny)),
               "No tip has enough data")
})

test_that("invalid input gives clear errors", {
  fx <- vi_fixture()
  expect_error(vi_base(fx) |> add_extra_violin(data = fx$raw), "needs `value`")
  expect_error(vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, stats = c(y = "y", density = "y")),
               "not both")
  expect_error(vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, scale = "x"), "scale")
  expect_error(vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, bw = -1), "`bw`")
  neg <- fx$curve
  neg$d[3] <- -1
  expect_error(vi_base(fx) |> add_extra_violin(data = neg, stats = c(y = "x", density = "d")), "negative")
  expect_error(vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, fill = grp, color = "red",
                                               saturation = 2), "saturation")
})

test_that("saturation blends colours towards white", {
  expect_equal(extra_saturate("#0064FF", 0.5), "#80B2FF")
  fx <- vi_fixture()
  p <- vi_base(fx) |> add_extra_violin(value = y, data = fx$raw, fill = "#0064FF", saturation = 0.5)
  expect_equal(vi_params(p)$fill$value, "#80B2FF")
})

test_that("violins draw in every layout and share a track with other value layers", {
  fx <- vi_fixture()
  for (layout in c("rectangular", "circular", "fan", "radial")) {
    p <- vi_base(fx, layout) |>
      add_extra_violin(value = y, data = fx$raw, fill = grp, draw_quantiles = 0.5, axis = TRUE) |>
      add_extra_boxplot(value = y, data = fx$raw, track = 1)
    expect_no_error(ggplot2::ggplot_build(p$plot))
    violin <- Filter(function(l) l$type == "extra_violin", p$layers)[[1]]$params
    d <- p$plot$layers[[violin$layer_index[["main"]]]]$data
    expect_equal(length(unique(d$group)), 14)
  }
  expect_error(vi_base(fx) |> add_extra_heatmap(columns = "y", data = data.frame(label = fx$tree$tip.label, y = 1)) |>
                 add_extra_violin(value = y, data = fx$raw, track = 1), "value layers")
})

test_that("violin layers round-trip through the Studio configuration", {
  fx <- vi_fixture()
  p <- vi_base(fx) |>
    add_extra_violin(value = y, data = fx$raw, fill = grp, color = grp, scale = "area",
                     draw_quantiles = c(0.25, 0.75), saturation = 0.8, bw = "nrd", adjust = 1.2)
  w <- show_webgl(p)
  l <- Filter(function(z) z$type == "extra_violin", w$x$layers)[[1]]
  expect_equal(l$params$scale, "area")
  expect_equal(unlist(l$params$drawQuantiles), c(0.25, 0.75))
  expect_equal(l$params$saturation, 0.8)
  expect_equal(l$params$fillField, "grp")
  expect_equal(l$params$bw, "nrd")
})
