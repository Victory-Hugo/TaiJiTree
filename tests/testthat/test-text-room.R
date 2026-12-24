label_tree <- function() {
  tr <- ape::read.tree(text = "((a:1,b:1):1,(c:1,(d:1,e:1):1):1);")
  tr$tip.label <- c("Escherichia coli str. K-12 substr. MG1655", "B", "短",
                    "中文的长标签名字示例", "Bacillus subtilis subsp. spizizenii")
  tr
}

test_that("unaligned labels with the default margin stay whole on the page", {
  tr <- label_tree()
  base <- taijitree(tr, verbose = FALSE)
  cases <- list(
    plain = base |> add_tree() |> add_tip_labels(),
    italic = base |> add_tree() |> add_tip_labels(italic = TRUE),
    renamed = base |> add_tree() |>
      adjust_rename_label(data.frame(old = "B", new = "Bordetella pertussis Tohama I"), "old", "new") |>
      add_tip_labels(),
    mirrored = base |> adjust_tree_rotation(mirror = "horizontal") |> add_tree() |> add_tip_labels(),
    circular = base |> add_circular_tree() |> add_tip_labels(),
    fan = base |> add_fan_tree() |> add_tip_labels()
  )
  for (nm in names(cases)) {
    m <- text_boxes(cases[[nm]])
    expect_equal(outside(m), 0, info = nm)
    shown <- display_tip_labels(cases[[nm]]$layout_data$label[cases[[nm]]$layout_data$isTip],
                                cases[[nm]]$tip_label_names)
    expect_setequal(m$boxes$label, shown)
  }
  expect_true("Bordetella pertussis Tohama I" %in% text_boxes(cases$renamed)$boxes$label)
})

test_that("label room is added only on the side the labels need", {
  tr <- label_tree()
  right <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels(align = TRUE)
  s <- slack(text_boxes(right))
  expect_lt(s[["right"]], 2)
  expect_lt(s[["top"]], 2)
  expect_lt(s[["bottom"]], 2)
  margin <- taijitree_plot(right)$theme$plot.margin
  expect_equal(as.numeric(margin[c(1, 3, 4)]), c(0, 0, 0))
  expect_gt(as.numeric(margin[2]), 20)

  left <- taijitree(tr, verbose = FALSE) |> adjust_tree_rotation(mirror = "horizontal") |>
    add_tree() |> add_tip_labels(align = TRUE)
  lm <- taijitree_plot(left)$theme$plot.margin
  expect_equal(as.numeric(lm[c(1, 2, 3)]), c(0, 0, 0))
  expect_gt(as.numeric(lm[4]), 20)

  again <- taijitree_plot(right)$theme$plot.margin
  expect_equal(as.numeric(again), as.numeric(margin))

  fixed <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels(label_margin = 8)
  expect_equal(as.numeric(taijitree_plot(fixed)$theme$plot.margin), rep(8, 4))
})

test_that("a legend beside the labels moves out by the labels' width", {
  tr <- label_tree()
  d <- data.frame(label = tr$tip.label, g = c("x", "y", "x", "y", "x"))
  p <- taijitree(tr, verbose = FALSE) |> add_extra_data(d, quiet = TRUE) |>
    add_tree(color = g) |> add_tip_labels(align = TRUE)
  plot <- taijitree_plot(p)
  expect_gt(as.numeric(plot$theme$legend.box.spacing), 20)
  expect_equal(outside(text_boxes(p)), 0)
})

test_that("aligned labels export whole and a short page is reported with the size needed", {
  tr <- label_tree()
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels(align = TRUE)
  f <- withr::local_tempfile(fileext = ".png")
  expect_no_warning(suppressMessages(save_plot(p, f, view_plot = FALSE)))
  need <- get_layout_size(list(taijitree_plot(p)), "mm")$max
  expect_warning(suppressMessages(save_plot(p, f, width = 60, height = 50, view_plot = FALSE)),
                 paste0("needs ", round(need[["width"]]), " x ", round(need[["height"]]), " mm"))
  expect_no_warning(suppressMessages(save_plot(p, f, width = ceiling(need[["width"]]), height = 50,
                                               view_plot = FALSE)))
  img <- png::readPNG(f)
  expect_equal(ncol(img), round(ceiling(need[["width"]]) / 25.4 * 300), tolerance = 1)
})
