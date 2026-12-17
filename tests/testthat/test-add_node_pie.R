pie_fixture <- function(seed = 4) {
  set.seed(seed)
  tree <- ape::rtree(12)
  tree$tip.label <- paste0("t", 1:12)
  tree$node.label <- paste0("n", 1:11)
  inner <- 13:23
  wide <- data.frame(node = inner, A = round(runif(11, 1, 9)), B = round(runif(11, 0, 9)),
                     C = round(runif(11, 0, 9)))
  long <- data.frame(clade = rep(c("n2", "n5", "n7"), each = 2),
                     state = rep(c("x", "y"), 3), n = c(1, 3, 2, 2, 5, 0))
  list(tree = tree, inner = inner, wide = wide, long = long)
}

pie_entry <- function(p, k = 1) {
  idx <- which(vapply(p$layers, function(l) identical(l$type, "node_pie"), logical(1)))[k]
  params <- p$layers[[idx]]$params
  list(params = params, raw = p$plot$layers[[params$layer_index]]$data,
       built = ggplot2::ggplot_build(p$plot)$data[[params$layer_index]])
}

# Polygons drawn by the pie grob on a device of the given size, in mm.
pie_polygons <- function(p, width = 8, height = 4) {
  f <- tempfile(fileext = ".pdf")
  grDevices::pdf(f, width = width, height = height)
  on.exit(grDevices::dev.off())
  grid::grid.newpage()
  grid::grid.draw(ggplot2::ggplotGrob(p$plot))
  grid::grid.force()
  forced <- grid::grid.grab()
  polys <- grid::getGrob(forced, "polygon", grep = TRUE, global = TRUE)
  if (inherits(polys, "grob")) polys <- list(polys)
  polys <- Filter(function(g) inherits(g, "polygon") && identical(grid::unitType(g$x)[1], "mm"),
                  polys)
  lapply(polys, function(g) list(x = as.numeric(g$x), y = as.numeric(g$y), id = g$id))
}

test_that("wide, long and MRCA data give normalised pies at the matched nodes", {
  fx <- pie_fixture()
  p <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_node_pie(fx$wide, columns = c("A", "B", "C"))
  e <- pie_entry(p)
  rec <- e$params$records
  expect_equal(sort(unique(rec$node)), fx$inner)
  totals <- tapply(rec$fraction, rec$node, sum)
  expect_equal(as.numeric(totals), rep(1, 11))
  row <- fx$wide[fx$wide$node == 15, ]
  expect_equal(rec$fraction[rec$node == 15],
               c(row$A, row$B, row$C) / (row$A + row$B + row$C))
  # Pies sit on their nodes and slices of a node add up to a full turn.
  ld <- p$layout_data
  at <- match(e$raw$.node, ld$node)
  expect_equal(e$raw$x, ld$x[at])
  expect_equal(e$raw$y, ld$y[at])
  span <- tapply(e$raw$.start - e$raw$.end, e$raw$.node, sum)
  expect_equal(as.numeric(span), rep(2 * pi, 11))

  # Row order does not matter.
  q <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_node_pie(fx$wide[rev(seq_len(11)), ], columns = c("A", "B", "C"))
  expect_equal(pie_entry(q)$raw, e$raw)

  l <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_node_pie(fx$long, by = c(label = "clade"), category = state, value = n)
  lr <- pie_entry(l)$params$records
  n5 <- 12 + 5
  expect_equal(lr$fraction[lr$node == n5], c(0.5, 0.5))
  expect_equal(levels(lr$category), c("x", "y"))
  # A zero value draws no slice.
  expect_false(any(pie_entry(l)$raw$.fraction == 0))

  mrca <- data.frame(tips = c("t1,t2", "t3; t5 ;t7", "t2|t11"), A = c(1, 2, 3), B = c(1, 0, 1))
  m <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_node_pie(mrca, tips = "tips", columns = c("A", "B"))
  want <- c(ape::getMRCA(fx$tree, c("t1", "t2")), ape::getMRCA(fx$tree, c("t3", "t5", "t7")),
            ape::getMRCA(fx$tree, c("t2", "t11")))
  expect_setequal(unique(pie_entry(m)$params$records$node), want)
  two <- data.frame(a = c("t1", "t4"), b = c("t2", "t9"), A = c(1, 1))
  m2 <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_node_pie(two, tips = c("a", "b"))
  expect_equal(unique(pie_entry(m2)$params$records$node),
               c(ape::getMRCA(fx$tree, c("t1", "t2")), ape::getMRCA(fx$tree, c("t4", "t9"))))
})

test_that("files are read and the format is detected only when clear", {
  fx <- pie_fixture()
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  csv <- tempfile(fileext = ".csv")
  utils::write.csv(fx$wide, csv, row.names = FALSE)
  tsv <- tempfile(fileext = ".tsv")
  utils::write.table(fx$long, tsv, sep = "\t", row.names = FALSE, quote = FALSE)
  a <- add_node_pie(base, csv)
  expect_equal(pie_entry(a)$params$format, "wide")
  expect_equal(pie_entry(a)$params$columns, c("A", "B", "C"))
  expect_equal(pie_entry(a)$params$data_expr, deparse(csv))
  b <- add_node_pie(base, tsv, by = c(label = "clade"))
  expect_equal(pie_entry(b)$params$format, "long")
  expect_equal(pie_entry(b)$params$category, "state")
  expect_equal(pie_entry(b)$params$value, "n")
  amb <- data.frame(node = 13:14, k = c("x", "y"), j = c("p", "q"), v = 1:2)
  expect_error(add_node_pie(base, amb), "Cannot tell the data format")
  amb2 <- data.frame(node = 13:14, k = c("x", "y"), v = 1:2, w = 3:4)
  expect_error(add_node_pie(base, amb2), "Cannot tell the data format")
  expect_error(add_node_pie(base, fx$wide, columns = "A", category = "B", value = "C"),
               "not both")
  expect_error(add_node_pie(base, fx$wide, format = "long"), "Cannot tell")
  expect_equal(pie_entry(add_node_pie(base, fx$wide, size_by = "C"))$params$columns, c("A", "B"))
})

test_that("invalid values, duplicates and ambiguous keys are errors; unmatched rows warn", {
  fx <- pie_fixture()
  base <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree()
  w <- fx$wide
  bad <- w
  bad$A[2] <- -1
  expect_error(add_node_pie(base, bad, columns = c("A", "B")), "negative")
  bad <- w
  bad$B[3] <- NA
  expect_error(add_node_pie(base, bad, columns = c("A", "B")), "missing value")
  bad <- w
  bad[4, c("A", "B", "C")] <- 0
  expect_error(add_node_pie(base, bad), "sum to zero")
  expect_error(add_node_pie(base, rbind(w, w[1, ])), "one row per node")
  expect_error(add_node_pie(base, rbind(fx$long, fx$long[1, ]), by = c(label = "clade")),
               "same node and category")
  bad <- fx$long
  bad$state[1] <- NA
  expect_error(add_node_pie(base, bad, by = c(label = "clade")), "missing values")
  bad <- w
  bad$A <- as.character(bad$A)
  expect_error(add_node_pie(base, bad, columns = c("A", "B")), "numeric")

  ghost <- rbind(w, data.frame(node = 99, A = 1, B = 1, C = 1))
  expect_warning(add_node_pie(base, ghost), "1 of 12 rows")
  expect_error(add_node_pie(base, data.frame(node = 99, A = 1)), "No row")

  dup <- fx$tree
  dup$node.label[c(1, 2)] <- "same"
  dbase <- taijitree(dup, verbose = FALSE) |> add_rectangular_tree()
  expect_error(add_node_pie(dbase, data.frame(label = "same", A = 1)), "not unique")
  expect_error(add_node_pie(base, data.frame(tips = "t1", A = 1), tips = "tips"),
               "two or more tips")
  expect_error(add_node_pie(base, w, by = "node", tips = "node"), "not both")
  expect_error(add_node_pie(base, data.frame(id = 13, A = 1)), "Cannot tell how rows match")
  expect_error(add_node_pie(base, w, by = "id"), "must match rows")
  expect_error(add_node_pie(base, w, palette = c(A = "red", B = "blue")), "no color")
  sz <- data.frame(clade = c("n2", "n2"), state = c("x", "y"), n = 1:2, w = c(1, 2))
  expect_error(add_node_pie(base, sz, by = c(label = "clade"), category = state, value = n,
                            size_by = w), "same on every row")
  expect_error(add_node_pie(base, w, size_unit = "cm"), "size_unit")
  expect_error(add_node_pie(base, w, size = 0), "size")
})

test_that("named palettes colour by name; legend lists every category in order", {
  fx <- pie_fixture()
  pal <- c(C = "#0000FF", A = "#FF0000", B = "#00FF00")
  p <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_node_pie(fx$wide, palette = pal)
  e <- pie_entry(p)
  fills <- toupper(e$built$fill)
  cats <- as.character(e$raw$.category)
  expect_equal(fills, unname(pal[cats]))
  sc <- p$plot$scales$get_scales("fill")
  expect_equal(as.vector(sc$get_breaks()), c("A", "B", "C"))
  q <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_node_pie(fx$wide, palette = "Set2", legend = FALSE)
  expect_equal(unname(pie_entry(q)$params$colors),
               extra_discrete_palette(validate_palette("Set2"))(3))
  expect_equal(q$plot$scales$get_scales("fill")$guide, "none")
  # Two pie layers keep separate scales.
  r <- p |> add_node_pie(fx$long, by = c(label = "clade"), category = state, value = n)
  expect_equal(r$fill_scale_count, 2L)
  expect_no_error(ggplot2::ggplot_build(r$plot))
})

test_that("pies stay circular in every layout, in mm and in data units", {
  fx <- pie_fixture()
  layouts <- c("rectangular", "slanted", "dendrogram", "ellipse", "roundrect", "circular", "fan",
               "radial", "inward_circular", "equal_angle", "ape", "daylight")
  for (lay in layouts) {
    fn <- get(paste0("add_", lay, "_tree"))
    for (unit in c("mm", "data")) {
      p <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |> fn()) |>
        add_node_pie(fx$wide, size = if (unit == "mm") 6 else 0.2, size_unit = unit)
      polys <- pie_polygons(p)
      expect_true(length(polys) >= 1, info = paste(lay, unit))
      g <- polys[[1]]
      for (id in unique(g$id)) {
        x <- g$x[g$id == id]
        y <- g$y[g$id == id]
        n <- length(x)
        cx <- x[n]
        cy <- y[n]
        d <- sqrt((x[-n] - cx)^2 + (y[-n] - cy)^2)
        if (sd(d) / mean(d) > 1e-6) {
          # Full circle: no centre point, compare against the centroid instead.
          d <- sqrt((x - mean(x[-n]))^2 + (y - mean(y[-n]))^2)[-n]
        }
        expect_lt(sd(d) / mean(d), 1e-6)
        if (unit == "mm") expect_equal(mean(d), 3, tolerance = 1e-6)
      }
    }
  }
})

test_that("data-unit pies scale with the branch-length axis; size_by maps by area", {
  fx <- pie_fixture()
  w <- fx$wide
  w$total <- w$A + w$B + w$C
  p <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_node_pie(w, columns = c("A", "B", "C"), size_by = total, size_range = c(1, 4))
  d <- pie_entry(p)$params$diameter
  t <- (w$total - min(w$total)) / diff(range(w$total))
  expect_equal(d$diameter[match(w$node, d$node)], 1 + sqrt(t) * 3)
  r <- pie_entry(p)$raw
  expect_equal(r$.r, d$diameter[match(r$.node, d$node)] / 2)

  q <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |>
    add_node_pie(fx$wide, size = 0.5, size_unit = "data")
  narrow <- pie_polygons(adjust_size(q, width = 60, height = 60), width = 8, height = 8)[[1]]
  wide <- pie_polygons(adjust_size(q, width = 120, height = 60), width = 8, height = 8)[[1]]
  radius <- function(g) {
    x <- g$x[g$id == g$id[1]]
    y <- g$y[g$id == g$id[1]]
    max(abs(diff(range(x))), abs(diff(range(y))))
  }
  expect_equal(radius(wide) / radius(narrow), 2, tolerance = 0.02)
  fixed <- taijitree(fx$tree, verbose = FALSE) |> add_rectangular_tree() |> add_node_pie(fx$wide)
  expect_equal(radius(pie_polygons(adjust_size(fixed, width = 120, height = 60), 8, 8)[[1]]),
               radius(pie_polygons(adjust_size(fixed, width = 60, height = 60), 8, 8)[[1]]))
})

test_that("collapsed clades hide their pies; the collapsed node keeps its own", {
  fx <- pie_fixture()
  counts <- descendant_tip_counts(fx$tree)
  node <- fx$inner[counts[fx$inner] >= 3 & counts[fx$inner] <= 5][1]
  kids <- setdiff(descendant_nodes(fx$tree, node), node)
  p <- suppressMessages(taijitree(fx$tree, verbose = FALSE) |>
                          add_circular_tree(collapse_nodes = node)) |>
    add_node_pie(fx$wide)
  drawn <- unique(pie_entry(p)$raw$.node)
  expect_true(node %in% drawn)
  expect_false(any(kids %in% drawn))
  expect_equal(length(unique(pie_entry(p)$params$records$node)), 11)
})

test_that("show_webgl() sends pie layers; apply_webgl_config() rebuilds them", {
  skip_if_not_installed("jsonlite")
  skip_if_not_installed("htmlwidgets")
  fx <- pie_fixture()
  wide <- fx$wide
  long <- fx$long
  p <- taijitree(fx$tree, verbose = FALSE) |> add_fan_tree() |>
    add_node_pie(wide, palette = c(A = "red", B = "navy", C = "gold"), size = 3,
                 start_angle = 0, border_color = NA) |>
    add_node_pie(long, by = c(label = "clade"), category = state, value = n,
                 size_unit = "data", size = 0.3, alpha = 0.6, legend = FALSE)
  w <- show_webgl(p)
  pies <- Filter(function(l) l$type == "node_pie", w$x$layers)
  expect_equal(length(pies), 2)
  a <- pies[[1]]$params
  expect_equal(a$treeBy, "node")
  expect_equal(a$palette, list(A = "#FF0000", B = "#000080", C = "#FFD700"))
  expect_null(a$borderColor)
  expect_equal(pies[[2]]$params$dataBy, "clade")
  expect_equal(pies[[2]]$params$category, "state")
  expect_equal(length(w$x$extra_data), 2)
  expect_equal(w$x$extra_data[[2]]$name, "long")

  cfg <- list(
    version = 4, layout = "fan", openAngle = 15, lineWidth = "auto",
    source = list(kind = "widget", ladderize = TRUE, right = FALSE),
    collapse = list(nodes = list(), shape = "max"),
    layers = lapply(w$x$layers, function(l) list(id = l$id, type = l$type, visible = TRUE,
                                                params = l$params)),
    extraData = setNames(lapply(w$x$extra_data, function(d) {
      d$columns <- lapply(d$columns, function(c) {
        c$values <- as.list(unclass(c$values))
        c
      })
      d
    }), vapply(w$x$extra_data, function(d) d$id, character(1)))
  )
  json <- jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null", digits = NA)
  q <- apply_webgl_config(p, json)
  for (k in 1:2) {
    expect_equal(pie_entry(q, k)$raw, pie_entry(p, k)$raw, info = paste(k))
    expect_equal(grDevices::col2rgb(pie_entry(q, k)$built$fill),
                 grDevices::col2rgb(pie_entry(p, k)$built$fill), info = paste(k))
  }
  expect_equal(pie_entry(q, 2)$params$data_expr, "long")
})

test_that("pies are written as vector polygons to SVG and PDF", {
  skip_if_not_installed("svglite")
  fx <- pie_fixture()
  p <- taijitree(fx$tree, verbose = FALSE) |> add_circular_tree() |>
    add_node_pie(fx$wide, palette = c(A = "#E41A1C", B = "#377EB8", C = "#4DAF4A"))
  svg <- tempfile(fileext = ".svg")
  suppressMessages(save_plot(p, svg, width = 120, height = 120))
  txt <- paste(readLines(svg, warn = FALSE), collapse = "\n")
  expect_match(txt, "#E41A1C", ignore.case = TRUE)
  expect_gte(lengths(regmatches(txt, gregexpr("<polygon", txt))), 30)
  pdf <- tempfile(fileext = ".pdf")
  suppressMessages(save_plot(p, pdf, width = 120, height = 120))
  expect_gt(file.size(pdf), 1000)
})
