tip_layer <- function(x) x$tip_label_params$layer

polar_tree <- function(layout, ...) {
  set.seed(4)
  taijitree(ape::rtree(20), verbose = FALSE) |>
    (\(x) do.call(get(paste0("add_", layout, "_tree")), list(x, ...)))()
}

test_that("vjust is unchanged in rectangular layouts and without a value", {
  for (layout in c("rectangular", "slanted", "dendrogram")) {
    x <- polar_tree(layout) |> add_tip_labels(vjust = 0.2)
    expect_equal(tip_layer(x)$aes_params$vjust, 0.2, info = layout)
  }
  x <- polar_tree("circular") |> add_tip_labels()
  expect_null(tip_layer(x)$aes_params$vjust)
})

test_that("polar layouts mirror vjust on labels flipped to stay upright", {
  for (layout in c("circular", "fan", "radial", "inward_circular", "equal_angle", "ape", "daylight")) {
    x <- polar_tree(layout)
    tips <- tip_label_anchor_data(x)
    for (vj in c(0, 0.3, 1)) {
      y <- add_tip_labels(x, vjust = vj)
      got <- tip_layer(y)$aes_params$vjust
      expect_equal(got, ifelse(tips$.flip, 1 - vj, vj), info = paste(layout, vj))
      expect_true(any(tips$.flip) && any(!tips$.flip), info = layout)
    }
  }
})

test_that("flip follows the label angle: labels read left to right in every half", {
  for (layout in c("circular", "fan", "inward_circular", "ape")) {
    x <- polar_tree(layout)
    tips <- tip_label_anchor_data(x)
    deg <- tips$.angle %% 360
    expect_true(all(deg < 90 | deg > 270 | deg == 90 | deg == 270), info = layout)
    expect_equal(tips$.flip, (tips$theta * 180 / pi) %% 360 > 90 & (tips$theta * 180 / pi) %% 360 < 270)
  }
})

test_that("mirrored vjust puts the text on the same angular side all round", {
  # The dot product of the on-screen "up" vector of the text frame with the counter-clockwise tangent decides which side vjust = 0 text falls on.
  for (layout in c("circular", "inward_circular", "fan", "ape")) {
    x <- polar_tree(layout) |> add_tip_labels(vjust = 0, fontsize = 8)
    data <- ggplot2::ggplot_build(x$plot)$data[[x$tip_label_params$layer_index]]
    tips <- tip_label_anchor_data(x)
    rot <- data$angle * pi / 180
    up <- cbind(-sin(rot), cos(rot))
    tangent <- cbind(-sin(tips$theta), cos(tips$theta))
    side <- ifelse(data$vjust < 0.5, 1, -1) * rowSums(up * tangent)
    expect_true(all(side > 0.99), info = layout)
  }
})

test_that("a custom angle keeps plain justification", {
  x <- polar_tree("circular") |> add_tip_labels(vjust = 0, angle = 30)
  expect_equal(tip_layer(x)$aes_params$vjust, 0)
})

test_that("label boxes and rendering work with per-label vjust", {
  for (layout in c("circular", "inward_circular")) {
    x <- polar_tree(layout) |> add_tip_labels(vjust = 0.8, label_box = TRUE, align = TRUE)
    expect_silent(ggplot2::ggplot_build(x$plot))
  }
})
