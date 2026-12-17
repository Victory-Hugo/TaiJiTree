bar_tree <- function() ape::read.tree(text = "((a:1,b:2):3,(c:4,d:5):6);")

test_that("the automatic length is 1, 2 or 5 times a power of ten, at most a fifth of the depth", {
  expect_equal(nice_scale_length(1), 0.2)
  expect_equal(nice_scale_length(2.5), 0.5)
  expect_equal(nice_scale_length(10), 2)
  expect_equal(nice_scale_length(3000), 500)
  for (d in c(0.013, 0.4, 7, 123, 98765)) {
    expect_lte(nice_scale_length(d), d / 5 + 1e-12)
    expect_gt(nice_scale_length(d), d / 10 - 1e-12)
  }
})

test_that("the bar is a real branch length in plot coordinates", {
  p <- taijitree(bar_tree(), verbose = FALSE) |> add_rectangular_tree() |> add_scale_bar(length = 2)
  g <- scale_bar_geometry(p, 2, "bottom_left", NULL)
  main <- g$segments[1, ]
  expect_equal(main$xend - main$x, 2)
  expect_equal(main$y, main$yend)
  expect_equal(g$label$label, "2")
  # a bar of 2 branch-length units spans the distance two tip branches of length 2 would
  expect_equal(min(p$layout_data$x), main$x)
  q <- taijitree(bar_tree(), verbose = FALSE) |> add_dendrogram_tree()
  v <- scale_bar_geometry(q, 2, "bottom_right", "u")$segments[1, ]
  expect_equal(v$x, v$xend)
  expect_equal(v$yend - v$y, 2)
})

test_that("layers, registration and options", {
  p <- taijitree(bar_tree(), verbose = FALSE) |> add_tree()
  q <- add_scale_bar(p, unit = "subst/site", color = "red", linewidth = 1, fontsize = 8,
                     font_family = "mono", bold = TRUE, position = "top_right")
  expect_length(q$plot$layers, length(p$plot$layers) + 2L)
  text <- q$plot$layers[[length(q$plot$layers)]]
  expect_s3_class(text$geom, "GeomText")
  expect_equal(text$aes_params$family, "mono")
  expect_equal(text$aes_params$fontface, "bold")
  expect_equal(text$aes_params$colour, "red")
  expect_equal(q$layers[[length(q$layers)]]$type, "scale_bar")
  expect_equal(q$layers[[length(q$layers)]]$params$position, "top_right")
  expect_length(add_scale_bar(p, linewidth = 0)$plot$layers, length(p$plot$layers) + 1L)
  expect_silent(ggplot2::ggplot_build(q$plot))
})

test_that("global colour and size apply when missing; auto size is 6 points", {
  p <- taijitree(bar_tree(), verbose = FALSE) |> adjust_font(color = "#112233", fontsize = 9) |> add_tree() |>
    add_scale_bar()
  text <- p$plot$layers[[length(p$plot$layers)]]
  expect_equal(text$aes_params$colour, "#112233")
  expect_equal(text$aes_params$size, 9 / ggplot2::.pt)
  plain <- taijitree(bar_tree(), verbose = FALSE) |> add_tree() |> add_scale_bar()
  expect_equal(plain$plot$layers[[length(plain$plot$layers)]]$aes_params$size, 6 / ggplot2::.pt)
})

test_that("works in every layout and is refused without real branch lengths", {
  for (layout in c("rectangular", "slanted", "ellipse", "roundrect", "dendrogram", "circular", "fan",
                   "radial", "inward_circular", "equal_angle", "ape", "daylight")) {
    p <- do.call(get(paste0("add_", layout, "_tree")), list(taijitree(bar_tree(), verbose = FALSE))) |> add_scale_bar()
    expect_silent(ggplot2::ggplot_build(p$plot))
  }
  expect_error(taijitree(bar_tree(), branch.length = "none", verbose = FALSE) |> add_tree() |> add_scale_bar(),
               "branch lengths")
  expect_error(taijitree(bar_tree(), verbose = FALSE) |> add_scale_bar(), "Draw the tree")
  p <- taijitree(bar_tree(), verbose = FALSE) |> add_tree()
  expect_error(add_scale_bar(p, length = -1), "positive")
  expect_error(add_scale_bar(p, position = "middle"), "should be one of")
})

test_that("show_webgl() sends the scale bar", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  p <- taijitree(bar_tree(), verbose = FALSE) |> add_tree() |> add_scale_bar(length = 0.5, unit = "s", italic = TRUE)
  w <- show_webgl(p)
  bar <- Filter(function(l) l$type == "scale_bar", w$x$layers)[[1]]$params
  expect_equal(bar$length, 0.5)
  expect_equal(bar$unit, "s")
  expect_equal(bar$italic, TRUE)
  expect_equal(bar$position, "bottom_left")
})
