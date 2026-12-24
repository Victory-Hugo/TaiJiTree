axis_title_grob <- function(p, name) {
  gt <- ggplot2::ggplotGrob(taijitree_plot(p))
  gt$grobs[[which(gt$layout$name == name)]]
}

grob_text <- function(g) {
  out <- character()
  walk <- function(z) {
    if (inherits(z, "text")) out <<- c(out, as.character(z$label))
    for (ch in z$children) walk(ch)
  }
  walk(g)
  out
}

test_that("axis presets show the distance axis without the internal column name", {
  p <- taiji_example_codeml_tree |> taijitree(verbose = FALSE) |> add_tree()
  for (preset in c("tree2", "dendrogram")) {
    q <- adjust_tree_theme(p, preset)
    expect_length(grob_text(axis_title_grob(q, "xlab-b")), 0)
    b <- ggplot2::ggplot_build(taijitree_plot(q))
    labels <- b$layout$panel_params[[1]]$x$get_labels()
    expect_true(length(stats::na.omit(labels)) >= 3)
  }
  back <- adjust_tree_theme(adjust_tree_theme(p, "tree2"), "void")
  for (nm in c("xlab-b", "ylab-l")) {
    expect_s3_class(axis_title_grob(back, nm), "zeroGrob")
    expect_s3_class(axis_title_grob(adjust_tree_theme(p, "void"), nm), "zeroGrob")
  }
  named <- p
  named$plot <- named$plot + ggplot2::labs(x = "Substitutions per site")
  expect_identical(unique(grob_text(axis_title_grob(adjust_tree_theme(named, "tree2"), "xlab-b"))),
                   "Substitutions per site")
  f <- withr::local_tempfile(fileext = ".svg")
  suppressMessages(save_plot(adjust_tree_theme(p, "tree2"), f, view_plot = FALSE))
  svg <- paste(readLines(f, warn = FALSE), collapse = "\n")
  expect_false(grepl(">x<", svg, fixed = TRUE))
})
