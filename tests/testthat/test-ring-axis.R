ring_overlaps <- function(b) {
  n <- 0
  if (nrow(b) > 1) for (i in 1:(nrow(b) - 1)) for (j in (i + 1):nrow(b)) {
    n <- n + (b$x0[i] < b$x1[j] && b$x0[j] < b$x1[i] && b$y0[i] < b$y1[j] && b$y0[j] < b$y1[i])
  }
  n
}

test_that("ring axes keep readable, correctly placed ticks on wide, narrow and stacked rings", {
  tr <- taiji_example_codeml_tree
  L <- taijitree(tr, verbose = FALSE)$layout_data
  tips <- L$label[L$isTip]
  set.seed(2)
  d <- data.frame(label = tips, v = round(stats::runif(length(tips), 0, 100)),
                  small = stats::runif(length(tips), 0.01, 0.09), neg = stats::runif(length(tips), -3, 5))
  base <- taijitree(tr, width = 80, height = 80, verbose = FALSE) |> add_extra_data(d, quiet = TRUE) |>
    add_circular_tree()
  cases <- list(
    single = base |> add_extra_absolute_bar(value = v, axis = TRUE),
    stacked = base |> add_extra_absolute_bar(value = v, axis = TRUE) |> add_extra_point(value = neg, axis = TRUE),
    narrow = base |> add_extra_absolute_bar(value = small, axis = TRUE, width = 0.3),
    negative = base |> add_extra_point(value = neg, axis = TRUE)
  )
  for (nm in names(cases)) {
    p <- cases[[nm]]
    m <- text_boxes(p)
    ax <- m$boxes[!m$boxes$label %in% tips, ]
    expect_gte(nrow(ax), 2)
    expect_equal(ring_overlaps(ax), 0, info = nm)
    for (k in extra_entries(p)) {
      e <- p$layers[[k]]
      lim <- e$params$track_limits
      i <- e$params$layer_index[["axis_text"]]
      txt <- p$plot$layers[[i]]$data
      vals <- as.numeric(txt$label)
      expect_true(all(vals >= lim[1] - 1e-9 & vals <= lim[2] + 1e-9))
      r <- sqrt(txt$x^2 + txt$y^2)
      expect_equal(order(r), order(vals), info = nm)
    }
  }
  expect_identical(extra_breaks(c(0, 99))$at, c(0, 25, 50, 75))
  expect_identical(extra_breaks(c(0, 99), room_mm = 4)$at, c(0, 75))
})
