fixture <- function(...) testthat::test_path("fixtures", "annotation", ...)

format_options <- function(options) {
  defaults <- list(digits = 2L, left = "[", right = "]", sep = ", ")
  utils::modifyList(defaults, options)
}

test_that("format_annotation follows the shared value cases", {
  cases <- jsonlite::fromJSON(fixture("values.json"), simplifyVector = FALSE)
  for (case in cases) {
    got <- do.call(format_annotation, c(list(list(case$value)), format_options(case$options)))
    expected <- if (is.null(case$expected)) NA_character_ else case$expected
    expect_identical(got, expected, info = jsonlite::toJSON(case, auto_unbox = TRUE, null = "null"))
  }
})

test_that("format_annotation formats a whole column and validates its options", {
  hpd <- list(c(1000.12345, 1500.67891), NA, c(1800.1, 2100.9))
  expect_identical(format_annotation(hpd), c("[1000.12, 1500.68]", NA, "[1800.10, 2100.90]"))
  expect_identical(format_annotation(c(0.98765, NA, 1)), c("0.99", NA, "1.00"))
  expect_error(format_annotation(1, digits = 16), "from 0 to 15")
  expect_error(format_annotation(1, digits = 1.5), "from 0 to 15")
  expect_error(format_annotation(1, left = NA_character_), "`left`")
})

annotation_texts <- function(plot) {
  layer <- Filter(function(l) identical(l$type, "annotation_text"), plot$layers)[[1]]
  stats::setNames(layer$params$labels, layer$params$nodes)
}

test_that("add_annotation_text reproduces the shared node texts of an annotated tree", {
  skip_if_not_installed("treeio")
  spec <- jsonlite::fromJSON(fixture("texts.json"), simplifyVector = FALSE)
  tree <- taijiread_tree(fixture(spec$tree))
  for (case in spec$cases) {
    column <- webgl_annotation_column(case$annotation)
    args <- c(list(taijitree(tree) |> add_tree(), label = as.name(column)), format_options(case$options))
    got <- annotation_texts(do.call(add_annotation_text, args))
    got <- got[order(as.integer(names(got)))]
    expected <- unlist(case$expected)
    expected <- expected[order(as.integer(names(expected)))]
    expect_identical(got, expected, info = case$annotation)
  }
})

test_that("add_annotation_text keeps its text unchanged without digits", {
  skip_if_not_installed("treeio")
  tree <- taijiread_tree(fixture("beast.nwk"))
  p <- taijitree(tree) |> add_tree() |> add_annotation_text(label = posterior, data = filter_rows(!isTip))
  expect_setequal(annotation_texts(p), c("1", "0.98765", NA))
})

test_that("a tree without node annotations reports the missing column", {
  tree <- taijiread_tree(fixture("plain.nwk"))
  expect_error(
    taijitree(tree) |> add_tree() |> add_annotation_text(label = height, digits = 2),
    "not available"
  )
})
