# Device-mm box of the clade label text and the bar's position, from text_boxes() and the drawn bar layer.
clade_parts <- function(p) {
  m <- text_boxes(p)
  box <- m$boxes[m$boxes$label == "Clade A", ]
  plot <- taijitree_plot(p)
  b <- ggplot2::ggplot_build(plot)
  bar_i <- max(which(vapply(plot$layers, function(l) inherits(l$geom, c("GeomSegment", "GeomPath")), logical(1))))
  list(box = box, bar = b$data[[bar_i]], m = m, built = b)
}

to_mm <- function(parts, x, y) {
  pp <- parts$built$layout$panel_params[[1]]
  p <- parts$m$panel
  list(x = p[["x0"]] + (x - pp$x.range[1]) / diff(pp$x.range) * (p[["x1"]] - p[["x0"]]),
       y = p[["y0"]] + (y - pp$y.range[1]) / diff(pp$y.range) * (p[["y1"]] - p[["y0"]]))
}

test_that("clade labels stand clear of their bar unless justified by the user", {
  tr <- taiji_example_codeml_tree
  base <- taijitree(tr, verbose = FALSE)
  right <- base |> add_tree() |> add_clade_label(node = 21, label = "Clade A")
  parts <- clade_parts(right)
  bar <- to_mm(parts, parts$bar$x[1], parts$bar$y[1])
  expect_gte(parts$box$x0, bar$x + 0.9)

  aligned <- base |> add_tree() |> add_clade_label(node = 21, label = "Clade A", align = TRUE)
  parts <- clade_parts(aligned)
  expect_gte(parts$box$x0, to_mm(parts, parts$bar$x[1], 0)$x + 0.9)

  mirrored <- base |> adjust_tree_rotation(mirror = "horizontal") |> add_tree() |>
    add_clade_label(node = 21, label = "Clade A")
  parts <- clade_parts(mirrored)
  expect_lte(parts$box$x1, to_mm(parts, parts$bar$x[1], 0)$x - 0.9)

  vertical <- base |> add_tree() |> add_clade_label(node = 21, label = "Clade A", angle = 90)
  parts <- clade_parts(vertical)
  expect_gte(parts$box$x0, to_mm(parts, parts$bar$x[1], 0)$x + 0.9)

  for (draw in list(add_circular_tree, add_fan_tree)) {
    polar <- base |> draw() |> add_clade_label(node = 21, label = "Clade A", angle = "auto")
    parts <- clade_parts(polar)
    bar <- to_mm(parts, parts$bar$x, parts$bar$y)
    centre <- to_mm(parts, 0, 0)
    corners <- expand.grid(x = c(parts$box$x0, parts$box$x1), y = c(parts$box$y0, parts$box$y1))
    r_text <- min(sqrt((corners$x - centre$x)^2 + (corners$y - centre$y)^2))
    r_bar <- max(sqrt((bar$x - centre$x)^2 + (bar$y - centre$y)^2))
    expect_gt(r_text, r_bar - 0.5)
  }

  explicit <- base |> add_tree() |> add_clade_label(node = 21, label = "Clade A", hjust = 0.5)
  layer <- explicit$plot$layers[[length(explicit$plot$layers)]]
  expect_equal(layer$aes_params$hjust, 0.5)
  expect_equal(Filter(function(e) e$type == "clade_label", explicit$layers)[[1]]$params$hjust, 0.5)
  expect_null(Filter(function(e) e$type == "clade_label", right$layers)[[1]]$params$hjust)
})

test_that("a clade label saved with an explicit hjust replays it; one without keeps the automatic side", {
  p <- taijitree(taiji_example_codeml_tree, verbose = FALSE) |> add_tree()
  cfg <- function(hjust) {
    jsonlite::toJSON(list(
      version = 1,
      source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
      layout = "rectangular", openAngle = 15,
      collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
      annotations = list(c(list(type = "clade_label", nodes = list(21L), label = "Clade A"),
                           if (!is.null(hjust)) list(hjust = hjust))),
      styles = list(tipLabels = list(on = FALSE), tipPoints = list(on = FALSE), nodePoints = list(on = FALSE))
    ), auto_unbox = TRUE)
  }
  saved <- suppressWarnings(suppressMessages(apply_webgl_config(p, cfg(0.5))))
  layer <- saved$plot$layers[[length(saved$plot$layers)]]
  expect_equal(layer$aes_params$hjust, 0.5)
  auto <- suppressWarnings(suppressMessages(apply_webgl_config(p, cfg(NULL))))
  layer <- auto$plot$layers[[length(auto$plot$layers)]]
  expect_lt(layer$aes_params$hjust, 0)
})
