read_studio_project <- function(file) {
  con <- gzfile(file, "rb")
  on.exit(close(con))
  jsonlite::fromJSON(rawToChar(readBin(con, "raw", 1e8)), simplifyVector = FALSE)
}

decode_ints <- function(b64) readBin(jsonlite::base64_dec(b64), "integer", n = 1e7, size = 4, endian = "little")
decode_floats <- function(b64) readBin(jsonlite::base64_dec(b64), "numeric", n = 1e7, size = 4, endian = "little")

studio_fixture <- function() {
  set.seed(7)
  tr <- ape::rtree(60)
  n <- 60 + tr$Nnode
  nd <- data.frame(node = seq_len(n), grp = sample(c("a", "b", NA), n, TRUE), val = runif(n))
  kids <- descendant_tip_counts(tr)
  inner <- (61:n)[kids[61:n] >= 3 & kids[61:n] <= 8]
  pick <- integer(0)
  x <- taijitree(tr, verbose = FALSE)
  for (v in inner) {
    if (all(vapply(pick, function(u) !(u %in% highlight_descendant_nodes(x, v)) && !(v %in% highlight_descendant_nodes(x, u)), logical(1)))) pick <- c(pick, v)
  }
  list(tr = tr, nd = nd, pick = pick)
}

test_that("export_studio_project() writes the tree, layers, tables and settings", {
  skip_if_not_installed("jsonlite")
  f <- studio_fixture()
  tips <- data.frame(label = f$tr$tip.label, score = seq_along(f$tr$tip.label) / 10, check.names = FALSE)
  p <- taijitree(f$tr, verbose = FALSE) |>
    add_extra_data(f$nd, by = "node", quiet = TRUE) |>
    add_rectangular_tree(color = grp, palette = c(a = "#1B9E77", b = "#D95F02"), na_color = "grey80",
                         collapse_nodes = f$pick[1:2], collapse_fill_color = c("red", NA), collapse_alpha = 0.6) |>
    add_highlight(node = f$pick[3], fill_color = "#CC6677", to_bottom = TRUE) |>
    add_highlight(node = f$pick[4]) |>
    add_clade_label(node = f$pick[5], label = "中文 \"label\"") |>
    add_tip_labels(fontsize = 3) |>
    add_tip_points(color = val, palette = "viridis") |>
    adjust_legend_title("Value", field = "val") |>
    adjust_legend_guide("grp", order = 1) |>
    adjust_legend_style(text_size = 8) |>
    adjust_legend_position("bottom") |>
    add_extra_heatmap(data = tips, by = "label", columns = "score")
  file <- tempfile(fileext = ".taijitree.gz")
  expect_identical(export_studio_project(p, file), character(0))
  j <- read_studio_project(file)
  expect_identical(j$format, "taijitree-studio-project")
  expect_identical(j$kind, "r-plot")
  expect_identical(j$version, 2L)
  x <- j$plot
  expect_identical(x$tree_expr, "p$tree")
  expect_identical(x$layout, "rectangular")

  # Topology, node numbers and branch lengths of the drawn tree.
  phylo <- ape::reorder.phylo(p$tree, "cladewise")
  id <- decode_ints(x$tree$id)
  parent <- decode_ints(x$tree$parent)
  branch <- decode_floats(x$tree$branch)
  expect_setequal(id, seq_len(60 + p$tree$Nnode))
  expect_identical(parent[1], -1L)
  child_parent <- stats::setNames(id[parent[-1] + 1L], id[-1])
  expect_identical(unname(child_parent[as.character(phylo$edge[, 2])]), phylo$edge[, 1])
  expect_equal(branch[-1], phylo$edge.length[match(id[-1], phylo$edge[, 2])], tolerance = 1e-6)
  expect_identical(unlist(x$tree$label)[match(seq_len(60), id)], p$tree$tip.label)

  # Layers in drawing order, with their own tables.
  types <- vapply(x$layers, `[[`, "", "type")
  expect_identical(types, vapply(p$layers, `[[`, "", "type"))
  expect_identical(types[1:3], c("highlight", "tree", "highlight"))
  expect_identical(x$layers[[4]]$params$label, "中文 \"label\"")
  expect_identical(length(x$extra_data), 1L)
  expect_identical(x$extra_data[[1]]$nrow, 60L)
  expect_identical(unlist(x$extra_data[[1]]$columns[[2]]$values), tips$score)

  # Collapsed clades, their colours, mappings and legends.
  expect_identical(sort(unlist(x$collapse_nodes)), sort(as.integer(f$pick[1:2])))
  expect_identical(x$collapse_style$style$alpha, 0.6)
  expect_identical(x$local_styles$wedgeColors[[1]]$fill, "#FF0000")
  expect_identical(x$branch_spec$field, "grp")
  expect_identical(x$branch_spec$naColor, "grey80")
  expect_identical(x$legend$titles$val, "Value")
  expect_identical(unlist(x$legend$order), "grp")
  expect_identical(x$legend$textSize, 8L)
  expect_identical(x$legend$position, "bottom")
  expect_true(all(c("grp", "val") %in% names(x$meta)))
})

test_that("export_studio_project() keeps the branch-length mode and the real lengths", {
  skip_if_not_installed("jsonlite")
  tr <- ape::rtree(12)
  file <- tempfile(fileext = ".taijitree.gz")
  p <- taijitree(tr, branch.length = "none", verbose = FALSE) |> add_slanted_tree(show_all_tip = TRUE)
  export_studio_project(p, file)
  x <- read_studio_project(file)$plot
  expect_identical(x$branch_length$mode, "none")
  phylo <- ape::reorder.phylo(tr, "cladewise")
  id <- decode_ints(x$tree$id)
  expect_equal(decode_floats(x$tree$branch)[-1], phylo$edge.length[match(id[-1], phylo$edge[, 2])], tolerance = 1e-6)
  p <- taijitree(tr, branch.length = 2, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE)
  export_studio_project(p, file)
  expect_identical(read_studio_project(file)$plot$branch_length, list(mode = "fixed", value = 2L))
})

test_that("export_studio_project() reports what the project cannot represent", {
  skip_if_not_installed("jsonlite")
  tr <- ape::rtree(10)
  file <- tempfile(fileext = ".taijitree.gz")
  p <- taijitree(tr, verbose = FALSE) |> add_daylight_tree(show_all_tip = TRUE)
  expect_error(export_studio_project(p, file), "daylight")
  expect_false(file.exists(file))
  expect_error(export_studio_project(taijitree(tr, verbose = FALSE), file), "no tree layer")
  p <- taijitree(tr, verbose = FALSE) |> add_equal_angle_tree(show_all_tip = TRUE) |>
    adjust_tree_theme(panel.grid = ggplot2::element_blank())
  expect_warning(issues <- export_studio_project(p, file), "Not represented")
  expect_length(issues, 2L)
  expect_match(issues[1], "equal_angle")
  expect_match(issues[2], "panel.grid")
  expect_identical(unlist(read_studio_project(file)$issues), issues)
  p <- taijitree(tr, verbose = FALSE) |> add_rectangular_tree(show_all_tip = TRUE) |> adjust_legend_title("Title")
  expect_warning(issues <- export_studio_project(p, file), "Not represented")
  expect_match(issues, "without `field`")
})

test_that("legend settings are recorded on the object", {
  set.seed(1)
  tr <- ape::rtree(10)
  nd <- data.frame(node = 1:19, g = rep(c("a", "b"), length.out = 19))
  p <- taijitree(tr, verbose = FALSE) |> add_extra_data(nd, by = "node", quiet = TRUE) |>
    add_rectangular_tree(color = g, show_all_tip = TRUE) |>
    adjust_legend_guide("g", show = FALSE)
  expect_identical(p$legend_hidden, "g")
  p <- adjust_legend_guide(p, "g", order = 2)
  expect_identical(p$legend_hidden, character(0))
  expect_identical(p$legend_order, list(g = 2L))
  p <- adjust_legend_style(p, spacing = 3)
  expect_identical(p$legend_spacing, 3)
  expect_identical(webgl_legend(p)$order, I("g"))
  expect_null(webgl_legend(p)$shown)
  p <- adjust_legend_guide(p, "g")
  expect_identical(webgl_legend(p)$shown, I("g"))
  p <- adjust_legend_guide(p, "g", show = FALSE)
  expect_null(webgl_legend(p)$shown)
})

test_that("the argument table of the studio R script reader matches the package", {
  file <- testthat::test_path("..", "..", "webgl", "src", "rformals.js")
  skip_if_not(file.exists(file), "webgl sources are not part of the built package")
  lines <- grep("^  [A-Za-z_.]+: \\[", readLines(file, encoding = "UTF-8"), value = TRUE)
  table <- stats::setNames(lapply(sub("^[^[]*\\[(.*)\\],$", "\\1", lines), function(x) if (nzchar(x)) gsub('"', "", strsplit(x, ", ")[[1]])),
                           sub("^  ([^:]+):.*$", "\\1", lines))
  ns <- environment(export_studio_project)
  fns <- getNamespaceExports(ns)
  fns <- sort(fns[vapply(fns, function(f) is.function(get(f, envir = ns)), logical(1))])
  expect_identical(sort(names(table)), fns)
  for (f in fns) expect_identical(table[[f]], names(formals(get(f, envir = ns))), info = f)
})
