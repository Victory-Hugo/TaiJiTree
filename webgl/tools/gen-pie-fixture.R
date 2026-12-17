# Reference results of the R node pies (add_node_pie): for each object, the tree, data and layer parameters sent by show_webgl(),
# plus node, category, start and end angle, radius, centre (R coordinates) and fill colour of each sector, and legend categories and colours.
# test/pie.test.mjs recomputes them with the Studio engine and compares item by item. Development only:
# Rscript webgl/tools/gen-pie-fixture.R
devtools::load_all(quiet = TRUE)

set.seed(21)
tree <- ape::rtree(16)
tree$tip.label <- paste0("s", seq_along(tree$tip.label))
tree$node.label <- paste0("n", seq_len(tree$Nnode))
n_tip <- length(tree$tip.label)
inner <- n_tip + seq_len(tree$Nnode)

wide <- data.frame(node = inner, A = round(runif(15, 0, 10)), B = round(runif(15, 0, 10)),
                   C = round(runif(15, 0, 10)))
wide$A[wide$A + wide$B + wide$C == 0] <- 1
wide$C[3] <- 0
long <- data.frame(
  clade = rep(tree$node.label[c(2, 5, 9, 12)], each = 3),
  state = factor(rep(c("low", "mid", "high"), 4), levels = c("high", "mid", "low")),
  p = c(0.2, 0.3, 0.5, 1, 0, 0, 0.1, 0.1, 0.8, 2, 3, 5),
  total = rep(c(10, 40, 25, 5), each = 3)
)
mrca <- data.frame(
  tips = c("s1,s2", "s3; s4 ; s5", "s6|s7", "s1,s16", "s9,ghost"),
  x = c(1, 2, 3, 4, 5), y = c(3, 1, 0, 2, 1)
)
pairs <- data.frame(a = c("s2", "s10"), b = c("s3", "s12"), red = c(1, 2), blue = c(2, 0.5))

build <- function(layout, kind, collapse = NULL) {
  x <- taijitree(tree, verbose = FALSE)
  args <- list(x, ladderize = FALSE, show_all_tip = is.null(collapse))
  if (!is.null(collapse)) args$collapse_nodes <- collapse
  if (layout == "fan") args$open_angle <- 40
  x <- suppressMessages(do.call(paste0("add_", layout, "_tree"), args))
  suppressWarnings(switch(kind,
    wide = x |> add_node_pie(wide, columns = c("A", "B", "C"), palette = "Set2", size = 5,
                             start_angle = 30, border_color = "black", linewidth = 0.3),
    long = x |> add_node_pie(long, by = c(label = "clade"), category = state, value = p,
                             size_by = total, size_range = c(0.1, 0.4), size_unit = "data",
                             alpha = 0.7),
    mrca = x |>
      add_node_pie(mrca, tips = "tips", columns = c("x", "y"),
                   palette = c(y = "#1B9E77", x = "#D95F02"), border_color = NA) |>
      add_node_pie(pairs, tips = c("a", "b"), palette = c("tomato", "steelblue"), size = 3,
                   start_angle = -45, legend = FALSE)
  ))
}

hexcol <- function(v) {
  m <- grDevices::col2rgb(v, alpha = TRUE)
  sprintf("#%02X%02X%02X%02X", m[1, ], m[2, ], m[3, ], m[4, ])
}

export <- function(x) {
  built <- ggplot2::ggplot_build(x$plot)
  pies <- Filter(function(l) identical(l$type, "node_pie"), x$layers)
  layers <- lapply(pies, function(l) {
    p <- l$params
    raw <- x$plot$layers[[p$layer_index]]$data
    main <- built$data[[p$layer_index]]
    list(
      unit = p$size_unit, axis = pie_axis(x$layout), categories = levels(raw$.category),
      colors = unname(hexcol(p$colors)),
      slices = list(node = raw$.node, category = as.character(raw$.category), x = raw$x, y = raw$y,
                    start = raw$.start, end = raw$.end, r = raw$.r,
                    fill = hexcol(scales::alpha(main$fill, p$alpha)))
    )
  })
  w <- show_webgl(x)
  list(layout = x$layout, open_angle = x$layout_params$open_angle,
       collapse = as.list(x$collapse_state$nodes), depth = extra_tree_depth(x),
       payload = w$x$tree, layers = w$x$layers, extra_data = w$x$extra_data, pies = layers)
}

counts <- descendant_tip_counts(tree)
cases <- list(
  rectangular_wide = build("rectangular", "wide"),
  circular_wide = build("circular", "wide"),
  fan_long = build("fan", "long"),
  radial_mrca = build("radial", "mrca"),
  inward_long = build("inward_circular", "long"),
  dendrogram_long = build("dendrogram", "long"),
  slanted_mrca = build("slanted", "mrca"),
  ape_wide = build("ape", "wide"),
  collapsed_wide = build("circular", "wide",
                         collapse = inner[counts[inner] >= 3 & counts[inner] <= 5][1])
)
out <- lapply(cases, export)
jsonlite::write_json(out, "webgl/test/fixtures/pie.json", auto_unbox = TRUE, digits = NA,
                     null = "null", na = "null")
