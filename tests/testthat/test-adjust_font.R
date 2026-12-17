font_tree <- function() {
  set.seed(2)
  ape::rtree(8)
}

layer_aes <- function(p, i = length(p$plot$layers)) p$plot$layers[[i]]$aes_params

test_that("adjust_font() stores the global style and validates its arguments", {
  p <- taijitree(font_tree(), verbose = FALSE)
  expect_null(p$font)
  p <- adjust_font(p, family = "serif", fontsize = 9, color = "red", italic = TRUE)
  expect_equal(p$font, list(family = "serif", fontsize = 9, color = "red", italic = TRUE))
  p <- adjust_font(p, bold = TRUE, fontsize = "auto")
  expect_equal(p$font$bold, TRUE)
  expect_equal(p$font$fontsize, "auto")
  expect_equal(p$font$family, "serif")
  expect_null(adjust_font(p, reset = TRUE)$font)
  expect_error(adjust_font(p, family = c("a", "b")), "single font family")
  expect_error(adjust_font(p, bold = "yes"), "bold")
  expect_error(adjust_font(p, fontsize = -1), "fontsize")
  expect_error(adjust_font(p, color = NA), "color")
  expect_error(adjust_font(1), "taijitree")
})

test_that("text layers follow the global style and a layer overrides it", {
  p <- taijitree(font_tree(), verbose = FALSE) |>
    adjust_font(family = "serif", fontsize = 9, color = "#CC0000", bold = TRUE, italic = TRUE) |>
    add_tree()
  tips <- add_tip_labels(p)
  a <- layer_aes(tips)
  expect_equal(a$family, "serif")
  expect_equal(a$fontface, "bold.italic")
  expect_equal(a$size, 9 / ggplot2::.pt)
  expect_equal(a$colour, "#CC0000")

  own <- add_tip_labels(p, fontsize = 4, font_family = "mono", color = "navy", bold = FALSE, italic = NULL)
  b <- layer_aes(own)
  expect_equal(b$family, "mono")
  expect_equal(b$fontface, "italic")
  expect_equal(b$size, 4 / ggplot2::.pt)
  expect_equal(b$colour, "navy")

  for (fn in list(add_node_labels, add_branch_lengths)) {
    out <- fn(p)
    expect_equal(layer_aes(out)$family, "serif")
    expect_equal(layer_aes(out)$fontface, "bold.italic")
  }
  note <- add_annotation_text(p, label = "node", data = filter_rows(isTip), italic = FALSE)
  expect_equal(layer_aes(note)$fontface, "bold")
  expect_equal(layer_aes(note)$family, "serif")
})

test_that("without a global style nothing changes", {
  p <- taijitree(font_tree(), verbose = FALSE) |> add_tree() |> add_tip_labels()
  a <- layer_aes(p)
  expect_equal(a$family, "")
  expect_equal(a$fontface, "plain")
  expect_equal(a$colour, "black")
  expect_null(p$tip_label_params$bold)
})

test_that("the clade label and the scale grid labels follow the global style", {
  p <- taijitree(font_tree(), verbose = FALSE) |>
    adjust_font(family = "mono", bold = TRUE) |>
    add_rectangular_tree()
  cl <- add_clade_label(p, node = 12, label = "A")
  expect_equal(layer_aes(cl)$family, "mono")
  expect_equal(layer_aes(cl)$fontface, "bold")
  grid <- add_scale_grid(p, position = c(0.5, 1), italic = TRUE)
  texts <- Filter(function(l) inherits(l$geom, "GeomText"), grid$plot$layers)
  expect_gt(length(texts), 0)
  expect_equal(texts[[1]]$aes_params$family, "mono")
  expect_equal(texts[[1]]$aes_params$fontface, "bold.italic")
})

test_that("a global style set after text layers warns and leaves them alone", {
  p <- taijitree(font_tree(), verbose = FALSE) |> add_tree() |> add_tip_labels()
  expect_warning(q <- adjust_font(p, family = "serif"), "already added")
  expect_equal(layer_aes(p)$family, "")
  expect_equal(q$font$family, "serif")
})

test_that("the family reaches the plot theme and survives adjust_tree_theme()", {
  p <- taijitree(font_tree(), verbose = FALSE) |> adjust_font(family = "serif") |> add_tree()
  expect_equal(p$plot$theme$text$family, "serif")
  q <- suppressMessages(adjust_tree_theme(p, "void", fgcolor = "grey20"))
  expect_equal(q$plot$theme$text$family, "serif")
})

test_that("show_webgl() sends the global style and the layer overrides", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  p <- taijitree(font_tree(), verbose = FALSE) |>
    adjust_font(family = "serif", fontsize = 8, color = "#112233", italic = TRUE) |>
    add_tree() |>
    add_tip_labels(bold = TRUE) |>
    add_node_labels(font_family = "mono")
  w <- show_webgl(p)
  expect_equal(w$x$font, list(family = "serif", size = 8, color = "#112233", italic = TRUE))
  tip <- Filter(function(l) l$type == "tip_labels", w$x$layers)[[1]]$params
  node <- Filter(function(l) l$type == "node_labels", w$x$layers)[[1]]$params
  expect_equal(tip$bold, TRUE)
  expect_null(tip$family)
  expect_equal(node$family, "mono")
  expect_null(show_webgl(taijitree(font_tree(), verbose = FALSE) |> add_tree())$x$font)
})

test_that("apply_webgl_config() rebuilds the global and layer styles of a Studio configuration", {
  set.seed(4)
  tr <- ape::rtree(12)
  cfg <- list(
    version = 4, source = list(kind = "widget", expr = "x$tree", ladderize = TRUE, right = FALSE),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    font = list(family = "serif", size = 8, color = "#AA0000", bold = FALSE, italic = TRUE),
    layers = list(
      list(id = "tree", type = "tree"),
      list(id = "L2", type = "tip_labels", visible = TRUE,
           params = list(fontsize = "auto", color = "#AA0000", mapped = FALSE, family = NULL, bold = TRUE, italic = NULL)),
      list(id = "L3", type = "node_labels", visible = TRUE,
           params = list(fontsize = 5, color = "#000000", mapped = FALSE, family = "mono", hjust = 1, vjust = 0.5))
    )
  )
  g <- apply_webgl_config(taijitree(tr, verbose = FALSE), jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  ref <- taijitree(tr, verbose = FALSE) |>
    adjust_font(family = "serif", fontsize = 8, color = "#AA0000", italic = TRUE) |>
    add_rectangular_tree(ladderize = TRUE) |>
    add_tip_labels(bold = TRUE) |>
    add_node_labels(fontsize = 5, color = "#000000", font_family = "mono")
  expect_equal(g$font, ref$font)
  la <- g$plot$layers
  lb <- ref$plot$layers
  expect_equal(la[[length(la) - 1L]]$aes_params[c("family", "fontface", "size", "colour")],
               lb[[length(lb) - 1L]]$aes_params[c("family", "fontface", "size", "colour")])
  expect_equal(la[[length(la)]]$aes_params[c("family", "fontface", "size", "colour")],
               lb[[length(lb)]]$aes_params[c("family", "fontface", "size", "colour")])
})
