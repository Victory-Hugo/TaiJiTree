scale_names <- function(p) {
  b <- ggplot2::ggplot_build(taijitree_plot(p))
  vapply(Filter(function(s) !inherits(s, "ScaleContinuousPosition"), b$plot$scales$scales),
         function(s) as.character(s$name)[1], "")
}

test_that("editing a derived plot leaves the original and its siblings untouched", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree(color = dN)
  q <- adjust_legend_title(p, "Q", field = "dN")
  r <- adjust_legend_guide(p, "dN", order = 1)
  tmp <- withr::local_tempdir()
  for (round in 1:2) {
    save_plot(p, file.path(tmp, "p.png"))
    save_plot(q, file.path(tmp, "q.png"))
    expect_identical(scale_names(p), "dN")
    expect_identical(scale_names(q), "Q")
    expect_identical(scale_names(r), "dN")
  }
  q2 <- adjust_legend_title(q, "Q2", field = "Q")
  expect_identical(scale_names(q), "Q")
  expect_identical(scale_names(q2), "Q2")
  expect_identical(scale_names(p), "dN")

  s <- adjust_legend_guide(p, "dN", show = FALSE)
  expect_identical(s$plot$scales$scales[[1]]$guide, "none")
  expect_false(identical(p$plot$scales$scales[[1]]$guide, "none"))

  d <- adjust_branch_line(p, "dashed")
  expect_identical(d$plot$layers[[d$branch_layers[1]]]$aes_params$linetype, "dashed")
  expect_null(p$plot$layers[[p$branch_layers[1]]]$aes_params$linetype)
})

test_that("joining data to a derived plot does not rewrite the original's branch layers", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree()
  before <- names(p$plot$layers[[p$branch_layers[1]]]$data)
  extra <- data.frame(label = p$layout_data$label[p$layout_data$isTip], grp = "a")
  q <- add_extra_data(p, extra)
  expect_true("grp" %in% names(q$plot$layers[[q$branch_layers[1]]]$data))
  expect_identical(names(p$plot$layers[[p$branch_layers[1]]]$data), before)
})

test_that("a variable mapped by several layers can be renamed and keeps every layer", {
  d <- data.frame(label = LETTERS[1:15], grp = rep(c("a", "b", "c"), 5), v = 1:15)
  base <- suppressMessages(taiji_example_codeml_tree |> taijitree(verbose = FALSE) |>
    add_extra_data(d) |> add_tree() |> add_extra_tile(columns = grp) |>
    add_extra_point(value = v, color = grp))
  for (title in list(NULL, "Group")) {
    p <- if (is.null(title)) base else adjust_legend_title(base, title, field = "grp")
    built <- ggplot2::ggplot_build(taijitree_plot(p))
    legend_scales <- Filter(function(s) !inherits(s, "ScaleContinuousPosition"),
                            built$plot$scales$scales)
    aes <- vapply(legend_scales, function(s) sub("_.*$", "", s$aesthetics[1]), "")
    expect_setequal(aes, c("fill", "colour"))
    expect_true(all(vapply(legend_scales, function(s) as.character(s$name)[1], "") ==
                      (title %||% "grp")))
    tile <- which(vapply(p$plot$layers, function(l) inherits(l$geom, "GeomRect"), logical(1)))
    point <- which(vapply(p$plot$layers, function(l) inherits(l$geom, "GeomPoint"), logical(1)))
    expect_length(tile, 1)
    expect_length(point, 1)
    tile_fill <- built$data[[tile]][[grep("^fill", names(built$data[[tile]]), value = TRUE)[1]]]
    tile_grp <- p$plot$layers[[tile]]$data$.value
    point_col <- built$data[[point]][[grep("^colour", names(built$data[[point]]), value = TRUE)[1]]]
    point_data <- p$plot$layers[[point]]$data
    point_grp <- point_data$.color
    tips <- p$layout_data[match(point_data$.node, p$layout_data$node), ]
    expect_identical(as.character(point_grp), d$grp[match(tips$label, d$label)])
    expect_equal(nrow(built$data[[point]]), 15)
    expect_equal(lengths(lapply(split(tile_fill, tile_grp), unique)), c(a = 1, b = 1, c = 1))
    expect_equal(lengths(lapply(split(point_col, point_grp), unique)), c(a = 1, b = 1, c = 1))
    grDevices::pdf(NULL)
    expect_silent(print(p))
    grDevices::dev.off()
  }
})
