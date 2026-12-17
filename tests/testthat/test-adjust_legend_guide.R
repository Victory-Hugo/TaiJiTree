example_plot <- function() {
  tr <- ape::read.tree(system.file("extdata", "example_tree.nwk", package = "taijitree"))
  meta <- readr::read_csv(system.file("extdata", "tip_metadata.csv", package = "taijitree"), show_col_types = FALSE)
  comp <- readr::read_csv(system.file("extdata", "compositional_data.csv", package = "taijitree"), show_col_types = FALSE)
  pies <- readr::read_csv(system.file("extdata", "node_compositions.csv", package = "taijitree"), show_col_types = FALSE)
  taijitree(tr, verbose = FALSE) |>
    add_extra_data(meta, by = "node", quiet = TRUE) |>
    add_circular_tree(color = dnds) |>
    add_extra_absolute_bar(value = count, data = comp, by = c(label = "sample_id"), color = component, palette = "Set2") |>
    add_extra_point(value = abundance, color = group) |>
    add_node_pie(data = pies, by = "node", columns = c("human", "bird", "pig", "bat"))
}

scale_of <- function(x, field) {
  hit <- Filter(function(s) identical(as.character(s$name)[1], field), x$plot$scales$scales)
  hit[[1]]
}

test_that("adjust_legend_guide() hides a legend by its variable name", {
  x <- example_plot()
  expect_false(identical(scale_of(x, "component")$guide, "none"))
  group_guide <- scale_of(x, "group")$guide
  y <- adjust_legend_guide(x, "component", show = FALSE)
  expect_identical(scale_of(y, "component")$guide, "none")
  expect_s3_class(y, "taijitree")
  # the other legends are untouched
  expect_identical(scale_of(y, "group")$guide, group_guide)
  # the plot still draws
  expect_no_error(suppressWarnings(ggplot2::ggplotGrob(y$plot)))
})

test_that("adjust_legend_guide() orders legends, colourbars and key legends alike", {
  x <- example_plot() |>
    adjust_legend_guide("group", order = 1) |>
    adjust_legend_guide("dnds", order = 2) |>
    adjust_legend_guide("component", order = 3)
  expect_equal(scale_of(x, "group")$guide$params$order, 1)
  expect_equal(scale_of(x, "dnds")$guide$params$order, 2)
  expect_equal(scale_of(x, "component")$guide$params$order, 3)
  expect_s3_class(scale_of(x, "dnds")$guide, "GuideColourbar")
  expect_no_error(suppressWarnings(ggplot2::ggplotGrob(x$plot)))
})

test_that("adjust_legend_guide() reaches node pie legends and validates its input", {
  x <- example_plot()
  fields <- vapply(x$plot$scales$scales, function(s) as.character(s$name)[1], "")
  pie_field <- setdiff(fields, c("dnds", "component", "group"))
  expect_length(pie_field, 1)
  y <- adjust_legend_guide(x, pie_field, show = FALSE)
  expect_identical(scale_of(y, pie_field)$guide, "none")
  expect_error(adjust_legend_guide(x, "nope"), "No legend is titled")
  expect_error(adjust_legend_guide(x, "group", order = 0), "positive whole number")
  expect_error(adjust_legend_guide(x, c("a", "b")), "single variable name")
  expect_error(adjust_legend_guide(x, "group", show = NA), "TRUE or FALSE")
  expect_error(adjust_legend_guide(1, "group"))
})

test_that("adjust_legend_style() sets legend text size and spacing", {
  x <- example_plot() |> adjust_legend_style(text_size = 9, spacing = 4)
  th <- x$plot$theme
  expect_equal(th$legend.text$size, 9)
  expect_equal(as.numeric(th$legend.spacing.y), 4)
  expect_equal(as.numeric(th$legend.spacing.x), 4)
  expect_error(adjust_legend_style(x, text_size = 0), "positive")
  expect_error(adjust_legend_style(x, spacing = -1), "non-negative")
  y <- adjust_legend_style(example_plot())
  expect_false(identical(y$plot$theme$legend.text$size, 9))
})
