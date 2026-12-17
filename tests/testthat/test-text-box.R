test_that("shared text boxes retain data, alignment and independent border styling", {
  base <- taijitree(ape::read.tree(text = "((a:1,b:1)inner:1,c:2)root;")) |> add_tree()
  calls <- list(
    function(p, ...) add_tip_labels(p, ...),
    function(p, ...) add_node_labels(p, ...),
    function(p, ...) add_annotation_text(p, label = node, data = filter_rows(!isTip), ...)
  )
  for (call in calls) {
    plain <- call(base)
    boxed <- call(base, label_box = TRUE, fill_color = "#FFFFFF", border = FALSE,
                  border_linewidth = 0.6, alpha = 0.4, vjust = 0.8)
    d0 <- ggplot2::ggplot_build(plain$plot)$data[[2]]
    d1 <- ggplot2::ggplot_build(boxed$plot)$data[[2]]
    expect_equal(d1$x, d0$x)
    expect_equal(d1$y, d0$y)
    expect_equal(d1$label, d0$label)
    expect_true(all(d1$fill == "#FFFFFF"))
    expect_true(all(d1$linewidth == 0))
    expect_true(all(d1$alpha == 0.4))
    expect_true(all(d1$vjust == 0.8))
    expect_error(call(base, alpha = 2), "alpha")
    expect_error(call(base, border_linewidth = -1), "border_linewidth")
    expect_error(call(base, label_box = NA), "label_box")
  }
})

test_that("node label border remains independent of mapped text colors", {
  p <- taijitree(ape::read.tree(text = "((a:1,b:1):1,c:2);")) |> add_tree() |>
    add_node_labels(label_box = TRUE, border_color = "red", border_linewidth = 0.7)
  expect_equal(p$layer_params$node_labels$border_color, "red")
  expect_equal(p$plot$layers[[2]]$geom_params$border.colour, "red")
  expect_silent(ggplot2::ggplot_build(p$plot))
})

test_that("Studio effective colors and text boxes survive R configuration restoration", {
  x <- taijitree(ape::read.tree(text = "((a:1,b:1):1,c:2);"))
  cfg <- list(version = 4, source = list(kind = "widget"), layout = "rectangular",
              collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
              theme = list(preset = "void", bgcolor = "#24262B", fgcolor = "#F2F3F5", fontsize = 7),
              layers = list(list(id = "tree", type = "tree"),
                            list(id = "L1", type = "node_labels", visible = TRUE,
                                 params = list(fontsize = 7, color = "#F2F3F5", hjust = 0.7, vjust = 0.8,
                                               box = TRUE, boxFillEnabled = FALSE,
                                               boxBorder = FALSE, alpha = 0.6))))
  p <- apply_webgl_config(x, cfg)
  d <- ggplot2::ggplot_build(p$plot)$data[[2]]
  expect_true(all(d$colour == "#F2F3F5"))
  expect_true(all(d$fill == "transparent"))
  expect_true(all(d$linewidth == 0))
  expect_equal(p$branch_color$value, "#F2F3F5")
  expect_equal(p$theme_params$bgcolor, "#24262B")
  payload <- taijitree:::webgl_layers(p)[[2]]$params
  expect_false(payload$boxFillEnabled)
  expect_false(payload$boxBorder)
  expect_equal(payload$vjust, 0.8)
  expect_equal(payload$alpha, 0.6)
})
