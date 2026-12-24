rename_tree <- function() ape::read.tree(text = "((a:1,b:2)n1:3,(c:1,(d:1,e:2)n3:1)n2:2,f:4)root;")

tip_text <- function(p) {
  data <- p$plot$layers[[length(p$plot$layers)]]$data
  data$label[match(seq_along(p$tree$tip.label), data$node)]
}

test_that("adjust_rename_label() renames by exact ID and keeps the rest", {
  tr <- rename_tree()
  meta <- data.frame(id = c("a", "c", "zz", "e", "f"),
                     new = c("Alpha", NA, "Ghost", "  ", "Phi"))
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(meta, id = "id", name = "new")
  expect_equal(p$tip_label_names, c(a = "Alpha", f = "Phi"))
  expect_equal(tip_text(p), c("Alpha", "b", "c", "d", "e", "Phi"))
})

test_that("the tree, tip IDs and layout data are untouched", {
  tr <- rename_tree()
  base <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels()
  p <- adjust_rename_label(base, data.frame(id = "a", new = "Alpha"), "id", "new")
  expect_identical(p$tree, base$tree)
  expect_identical(p$layout_data, base$layout_data)
  expect_identical(p$tip_pos, base$tip_pos)
  expect_identical(tr$tip.label, c("a", "b", "c", "d", "e", "f"))
})

test_that("the call works before or after the tip labels and with other layers", {
  tr <- rename_tree()
  meta <- data.frame(id = c("a", "b"), new = c("A", "B"))
  early <- taijitree(tr, verbose = FALSE) |> adjust_rename_label(meta, "id", "new") |>
    add_tree() |> add_tip_labels()
  late <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(meta, "id", "new")
  expect_equal(tip_text(early), c("A", "B", "c", "d", "e", "f"))
  expect_equal(tip_text(late), tip_text(early))

  colored <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_tip_label_color(label = "a", color = "red") |>
    adjust_rename_label(meta, "id", "new")
  texts <- unlist(lapply(colored$plot$layers, function(l) l$data$label))
  expect_true(all(c("A", "B") %in% texts))
  expect_false(any(c("a", "b") %in% texts))
  colored <- adjust_tip_label_color(colored, label = "b", color = "blue")
  texts <- unlist(lapply(colored$plot$layers, function(l) l$data$label))
  expect_true(all(c("A", "B") %in% texts))
})

test_that("different tips may share a name and duplicated tree labels are all renamed", {
  tr <- rename_tree()
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(data.frame(id = c("a", "b"), new = c("same", "same")), "id", "new")
  expect_equal(tip_text(p)[1:2], c("same", "same"))

  dup <- ape::read.tree(text = "((a:1,a:1):1,b:1);")
  q <- taijitree(dup, verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(data.frame(id = "a", new = "X"), "id", "new")
  expect_equal(tip_text(q), c("X", "X", "b"))
})

test_that("a duplicated mapping key is an error", {
  p <- taijitree(rename_tree(), verbose = FALSE) |> add_tree()
  expect_error(adjust_rename_label(p, data.frame(id = c("a", "a"), new = c("p", "q")), "id", "new"),
               "Duplicated tip IDs")
  expect_error(adjust_rename_label(p, data.frame(id = c("a", "b", "a"), new = c("p", NA, NA)), "id", "new"),
               "Duplicated tip IDs")
})

test_that("invalid input is rejected", {
  p <- taijitree(rename_tree(), verbose = FALSE) |> add_tree()
  meta <- data.frame(id = "a", new = "A")
  expect_error(adjust_rename_label(1, meta, "id", "new"), "taijitree")
  expect_error(adjust_rename_label(p), "data")
  expect_error(adjust_rename_label(p, list(id = "a"), "id", "new"), "data frame")
  expect_error(adjust_rename_label(p, meta, "nope", "new"), "`id` column")
  expect_error(adjust_rename_label(p, meta, "id", "nope"), "`name` column")
  expect_error(adjust_rename_label(p, meta, "id"), "`name` must be")
  expect_error(adjust_rename_label(p, meta, c("id", "new"), "new"), "`id` must be")
  expect_error(adjust_rename_label(p, meta, "id", "new", reset = NA), "reset")
})

test_that("rows that match nothing leave the labels alone, and reset restores them", {
  p <- taijitree(rename_tree(), verbose = FALSE) |> add_tree() |> add_tip_labels()
  none <- adjust_rename_label(p, data.frame(id = "zz", new = "ZZ"), "id", "new")
  expect_null(none$tip_label_names)
  expect_equal(tip_text(none), p$tree$tip.label)

  named <- adjust_rename_label(p, data.frame(id = "a", new = "A"), "id", "new")
  expect_equal(tip_text(named)[1], "A")
  expect_equal(tip_text(adjust_rename_label(named, reset = TRUE)), p$tree$tip.label)
  # a second call replaces the first
  second <- adjust_rename_label(named, data.frame(id = "b", new = "B"), "id", "new")
  expect_equal(tip_text(second)[1:2], c("a", "B"))
})

test_that("numeric and factor columns match by their text", {
  tr <- ape::read.tree(text = "((1:1,2:1):1,(3:1,4:1):1);")
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(data.frame(id = c(1, 3), new = factor(c("one", "three"))), "id", "new")
  expect_equal(tip_text(p), c("one", "2", "three", "4"))
})

test_that("aligned labels reserve space for the new names", {
  tr <- rename_tree()
  base <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels(align = TRUE)
  long <- adjust_rename_label(base, data.frame(id = "a", new = strrep("W", 40)), "id", "new")
  margin <- function(p) as.numeric(taijitree_plot(p)$theme$plot.margin[2])
  expect_gt(margin(long), margin(base))
  expect_equal(margin(adjust_rename_label(long, reset = TRUE)), margin(base))
})

test_that("tree files keep the original tip IDs", {
  p <- taijitree(rename_tree(), verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(data.frame(id = "a", new = "Alpha"), "id", "new")
  file <- tempfile(fileext = ".nwk")
  taijiwrite_tree(p, file, format = "newick")
  expect_match(paste(readLines(file), collapse = ""), "\\(\\(a:1,b:2\\)")
  expect_false(grepl("Alpha", paste(readLines(file), collapse = "")))
})

test_that("show_webgl() sends the names and apply_webgl_config() replays them", {
  skip_if_not_installed("htmlwidgets")
  skip_if_not_installed("jsonlite")
  p <- taijitree(rename_tree(), verbose = FALSE) |> add_tree() |> add_tip_labels() |>
    adjust_rename_label(data.frame(id = c("a", "f"), new = c("Alpha", "Phi")), "id", "new")
  sent <- show_webgl(p)$x$local_styles$tipLabelNames
  expect_equal(as.character(unlist(sent$ids)), c("a", "f"))
  expect_equal(as.character(unlist(sent$names)), c("Alpha", "Phi"))
  expect_null(show_webgl(taijitree(rename_tree(), verbose = FALSE) |> add_tree())$x$local_styles)

  cfg <- list(
    version = 1,
    source = list(kind = "widget", expr = "x$tree", ladderize = FALSE, right = FALSE),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    annotations = list(),
    styles = list(tipLabels = list(on = TRUE, fontsize = "auto", color = "black", mapped = FALSE),
                  tipPoints = list(on = FALSE), nodePoints = list(on = FALSE)),
    rename = list(table = "t1", id = "id", name = "new"),
    extraData = list(t1 = list(id = "t1", nrow = 2L, columns = list(
      list(name = "id", type = "chr", values = list("a", "f")),
      list(name = "new", type = "chr", values = list("Alpha", "Phi")))))
  )
  g <- apply_webgl_config(taijitree(rename_tree(), verbose = FALSE),
                          jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  expect_equal(g$tip_label_names, c(a = "Alpha", f = "Phi"))
  expect_equal(tip_text(g), c("Alpha", "b", "c", "d", "e", "Phi"))
})

test_that("results match the reference cases shared with TaiJiTree Studio", {
  skip_if_not_installed("jsonlite")
  path <- file.path("..", "..", "webgl", "test", "fixtures", "rename.json")
  skip_if_not(file.exists(path))
  for (case in jsonlite::read_json(path)) {
    data <- as.data.frame(lapply(case$columns, function(col) {
      unlist(lapply(col$values, function(v) if (is.null(v)) NA else v))
    }), stringsAsFactors = FALSE)
    names(data) <- vapply(case$columns, function(col) col$name, character(1))
    p <- taijitree(ape::read.tree(text = case$newick), verbose = FALSE) |> add_tree() |> add_tip_labels()
    if (!is.null(case$error)) {
      expect_error(adjust_rename_label(p, data, case$id, case$nameColumn), case$error, fixed = TRUE, info = case$name)
    } else {
      q <- adjust_rename_label(p, data, case$id, case$nameColumn)
      expect_equal(tip_text(q), unlist(case$expected), info = case$name)
    }
  }
})

test_that("100,000 tips are renamed quickly", {
  skip_on_cran()
  n <- 100000L
  tips <- paste0("t", seq_len(n))
  tr <- ape::rtree(n, tip.label = tips)
  map <- data.frame(id = tips, new = paste0("New ", tips))
  elapsed <- system.time(named <- rename_label_map(tr$tip.label, map, "id", "new"))[["elapsed"]]
  expect_length(named, n)
  expect_equal(named[["t77"]], "New t77")
  expect_lt(elapsed, 2)
})
