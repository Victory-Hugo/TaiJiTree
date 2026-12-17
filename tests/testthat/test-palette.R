test_that("the continuous palette runs blue (low) to red (high)", {
  pal <- taijitree_continuous_palette()

  expect_equal(pal[1], "#2464ab")
  expect_equal(pal[length(pal)], "#660020")
  expect_length(pal, 8)
})

test_that("a mapped numeric column paints low values blue and high values red", {
  tree <- ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
  n <- ape::Ntip(tree) + tree$Nnode
  # trait is the node depth, equal to the x coordinate in the rectangular layout; after ggplot_build()
  # the original column has become colour, so the coordinate serves as a proxy to ask for the colour of the low end.
  dat <- data.frame(node = seq_len(n),
                    trait = ape::node.depth.edgelength(tree))

  p <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE) |>
    add_tree(color = trait, ladderize = FALSE)
  built <- ggplot2::ggplot_build(p$plot)$data[[1]]

  low <- built$colour[which.min(built$x)]
  high <- built$colour[which.max(built$x)]

  # The ends of the scale need not equal the palette ends exactly (gradientn resamples), but warm and cold must be distinct:
  # more blue than red at the low end, more red than blue at the high end.
  channels <- function(hex) as.vector(grDevices::col2rgb(hex))
  expect_gt(channels(low)[3], channels(low)[1])
  expect_gt(channels(high)[1], channels(high)[3])
})

test_that("palette and na_color control the mapped color scale", {
  tree <- ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
  n <- ape::Ntip(tree) + tree$Nnode
  dat <- data.frame(node = seq_len(n), trait = c(1:(n - 1), NA),
                    grp = c("a", "b", "c", NA, rep("a", n - 4)))

  low_high <- function(p) {
    built <- ggplot2::ggplot_build(p$plot)$data[[1]]
    built$colour[order(built$x)][c(1, nrow(built))]
  }
  base <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE)

  viridis <- base |> add_tree(color = trait, palette = "viridis",
                              ladderize = FALSE)
  default <- base |> add_tree(color = trait, ladderize = FALSE)
  expect_false(identical(low_high(viridis), low_high(default)))

  nas <- base |> add_tip_points(color = grp, palette = c("#111111", "#222222"),
                                na_color = "#ABCDEF")
  built <- ggplot2::ggplot_build(nas$plot)$data
  cols <- unlist(lapply(built, function(d) d$colour))
  expect_true("#ABCDEF" %in% toupper(cols))
})

test_that("invalid palette and na_color are rejected", {
  tree <- ape::rtree(5)
  expect_error(taijitree(tree) |> add_tree(palette = "nope"), "known palette")
  expect_error(taijitree(tree) |> add_tree(palette = c("red", "notacolor")),
               "invalid colors")
  expect_error(taijitree(tree) |> add_tree(na_color = "notacolor"), "na_color")
})

test_that("palette names are listed by type", {
  expect_true("viridis" %in% taijitree_palettes("continuous"))
  expect_true("friendly" %in% taijitree_palettes("discrete"))
  expect_true(all(c("blue2red", "friendly") %in% taijitree_palettes()))
})

test_that("Studio palette table matches the R palette table", {
  js <- file.path("..", "..", "webgl", "src", "palettes.js")
  skip_if_not(file.exists(js), "webgl sources are not available")
  skip_if_not_installed("jsonlite")
  txt <- paste(readLines(js, warn = FALSE), collapse = "\n")
  json <- sub("(?s)^.*?export const PALETTES = ", "", txt, perl = TRUE)
  json <- sub(";\\s*$", "", json)
  from_js <- jsonlite::fromJSON(json, simplifyVector = TRUE)
  from_r <- taijitree_palette_table()
  for (kind in names(from_r)) {
    expect_equal(lapply(from_js[[kind]], as.character),
                 lapply(from_r[[kind]], as.character))
  }
})

test_that("every MetBrewer palette is built in with upstream names, order and colors", {
  skip_if_not_installed("MetBrewer")
  up <- MetBrewer::MetPalettes
  mine <- taijitree_palette_table()$metbrewer
  expect_length(mine, 56)
  expect_identical(names(mine), names(up))
  for (nm in names(up)) {
    expect_identical(mine[[nm]], toupper(as.character(up[[nm]][[1]])), info = nm)
  }
})

test_that("every lisa palette is built in with upstream names, order and colors", {
  skip_if_not_installed("lisa")
  up <- lisa::lisa
  mine <- taijitree_palette_table()$lisa
  expect_length(mine, 128)
  expect_identical(names(mine), names(up))
  for (nm in names(up)) {
    expect_identical(mine[[nm]], toupper(as.character(unclass(up[[nm]]))), info = nm)
  }
})

test_that("palette names are unique across sets and set-qualified names resolve", {
  tab <- taijitree_palette_table()
  all_names <- unlist(lapply(tab, names), use.names = FALSE)
  expect_false(anyDuplicated(all_names) > 0)
  expect_identical(validate_palette("VanGogh1"), tab$metbrewer$VanGogh1)
  expect_identical(validate_palette("metbrewer::VanGogh1"), tab$metbrewer$VanGogh1)
  expect_identical(validate_palette("PabloPicasso"), tab$lisa$PabloPicasso)
  expect_identical(validate_palette("lisa::PabloPicasso"), tab$lisa$PabloPicasso)
  expect_identical(validate_palette("viridis"), tab$continuous$viridis)
  expect_error(validate_palette("metbrewer::PabloPicasso"), "known palette")
  expect_length(taijitree_palettes("metbrewer"), 56)
  expect_length(taijitree_palettes("lisa"), 128)
})

test_that("a name present in two sets is reported instead of picked silently", {
  local_mocked_bindings(taijitree_palette_table = function() {
    list(a = list(X = c("#111111", "#222222")), b = list(X = c("#333333", "#444444")))
  })
  expect_error(validate_palette("X"), "a::X")
  expect_identical(validate_palette("b::X"), c("#333333", "#444444"))
})

build_plot <- function(p) ggplot2::ggplot_build(p$plot)

test_that("artist palettes map discrete, continuous and missing values", {
  set.seed(1)
  tree <- ape::rtree(12)
  n <- ape::Ntip(tree) + tree$Nnode
  grp <- c(letters[1:11], NA, letters[1:11], NA)[seq_len(n)]
  dat <- data.frame(node = seq_len(n), trait = c(seq_len(n - 1), NA), grp = grp)
  base <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE)
  # 11 categories exceed a 5-colour palette: interpolated extension, missing values take na_color.
  p <- base |> add_tip_points(color = grp, palette = "PabloPicasso", na_color = "#ABCDEF")
  cols <- unlist(lapply(build_plot(p)$data, function(d) d$colour))
  expect_true("#ABCDEF" %in% toupper(cols))
  expect_gt(length(setdiff(unique(toupper(cols)), "#ABCDEF")), 5)
  expect_no_error(build_plot(base |> add_tree(color = trait, palette = "VanGogh1", ladderize = FALSE)))
  expect_no_error(build_plot(base |> add_tip_labels(color = grp, palette = "lisa::PabloPicasso")))
  expect_no_error(build_plot(base |> add_tip_labels(color = grp, palette = "Hokusai1")))
})

test_that("category colors do not depend on layer order", {
  tree <- ape::read.tree(text = "(((A:1,B:1):1,C:3):1,(D:1,E:1):2);")
  n <- ape::Ntip(tree) + tree$Nnode
  dat <- data.frame(node = seq_len(n), grp = rep(c("a", "b", "c"), length.out = n))
  base <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE)
  colour_by_x <- function(p) {
    d <- build_plot(p)$data
    d <- d[[length(d)]]
    v <- stats::setNames(d$colour, paste(d$x, d$y))
    v[order(names(v))]
  }
  one <- base |> add_tip_points(color = grp, palette = "Klimt")
  two <- base |> add_tree(color = grp, palette = "Klimt") |>
    add_tip_points(color = grp, palette = "Klimt")
  expect_identical(colour_by_x(one), colour_by_x(two))
})

test_that("a named palette fixes the colors of the levels it names", {
  tree <- ape::read.tree(text = "(A:1,B:1,C:1,D:1,E:1);")
  dat <- data.frame(node = 1:5, grp = c("Han", "Yi", "Han", "Other", NA))
  pal <- c(Han = "#E64B35", Yi = "#00A087")
  p <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE) |>
    add_tip_points(color = grp, palette = pal, na_color = "#8491B4")
  built <- ggplot2::ggplot_build(p$plot)$data
  cols <- toupper(unlist(lapply(built, function(d) d$colour)))
  expect_true(all(c("#E64B35", "#00A087", "#8491B4") %in% cols))
  scale <- ggplot2::ggplot_build(p$plot)$plot$scales$get_scales("colour")
  default <- extra_discrete_palette(tidyplots_discrete_friendly())(3)
  expect_equal(toupper(scale$map(c("Han", "Yi", "Other", NA))),
               toupper(c("#E64B35", "#00A087", default[2], "#8491B4")))
})

test_that("named palettes are validated", {
  tree <- ape::rtree(5)
  expect_error(taijitree(tree) |> add_tree(palette = c(a = "red", "blue")),
               "non-empty name")
  expect_error(taijitree(tree) |> add_tree(palette = c(a = "red", a = "blue")),
               "unique")
  expect_error(taijitree(tree) |> add_tree(palette = c(a = "red", b = "nocolor")),
               "invalid colors")
})

test_that("a named palette reaches peripheral layers and collapsed-clade fills", {
  tree <- ape::read.tree(text = "((a1:1,a2:1):1,(b1:1,b2:1):1);")
  n <- ape::Ntip(tree) + tree$Nnode
  dat <- data.frame(node = seq_len(n), grp = c("x", "y", "x", "y", rep("x", n - 4)))
  pal <- c(x = "#112233", y = "#445566")
  p <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE) |>
    add_tree(ladderize = FALSE) |>
    add_extra_tile(columns = "grp", palette = pal)
  built <- ggplot2::ggplot_build(p$plot)
  fills <- toupper(unlist(lapply(built$data, function(d) d$fill)))
  expect_true(all(c("#112233", "#445566") %in% fills))
  expect_equal(webgl_palette(pal), list(x = "#112233", y = "#445566"))
  expect_equal(webgl_palette("viridis"), "viridis")
  expect_equal(webgl_palette(c("#111111", "#222222")), c("#111111", "#222222"))
})
