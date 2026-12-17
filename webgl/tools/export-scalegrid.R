# Geometry reference of add_scale_grid() (line end points, circle / arc polylines, break labels), compared item by item in Studio unit tests.
suppressMessages(devtools::load_all(quiet = TRUE))
dir <- file.path("webgl", "data")

layouts <- c("rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular")
draw <- function(tree, layout, open_angle = 15, branch.length = "branch.length") {
  x <- taijitree(tree, branch.length = branch.length, verbose = FALSE)
  args <- list(x, show_all_tip = TRUE)
  if (layout == "fan") args$open_angle <- open_angle
  do.call(get(paste0("add_", layout, "_tree")), args)
}

summarise <- function(g) {
  paths <- lapply(split(g$paths, g$paths$group), function(p) {
    n <- nrow(p)
    list(value = p$value[1], n = n, first = c(p$x[1], p$y[1]), mid = c(p$x[(n + 1) %/% 2], p$y[(n + 1) %/% 2]),
         last = c(p$x[n], p$y[n]), radius = sqrt(p$x[1]^2 + p$y[1]^2))
  })
  list(side = g$side, depth = g$depth,
       lines = unname(lapply(seq_len(nrow(g$lines)), function(i) as.numeric(g$lines[i, c("x", "y", "xend", "yend")]))),
       lineValues = g$lines$value, paths = unname(paths),
       labels = unname(lapply(seq_len(nrow(g$labels)), function(i) list(x = g$labels$x[i], y = g$labels$y[i], text = g$labels$label[i]))))
}

cases <- list()
add_case <- function(tree_name, layout, ..., open_angle = 15, branch = list(mode = "tree"),
                     position = NULL, extent = "tree", label_position = NULL) {
  tr <- ape::read.tree(file.path(dir, sprintf("ref-%s.nwk", tree_name)))
  bl <- switch(branch$mode, tree = "branch.length", none = "none", fixed = branch$value)
  x <- draw(tr, layout, open_angle, bl)
  g <- scale_grid_geometry(x, position, extent, label_position)
  cases[[length(cases) + 1L]] <<- c(
    list(tree = tree_name, layout = layout, openAngle = open_angle, branch = branch,
         position = position, extent = extent, labelPosition = label_position),
    summarise(g))
}

for (tree_name in c("random", "multifurcating", "left")) {
  for (layout in layouts) add_case(tree_name, layout)
}
for (layout in layouts) {
  add_case("random", layout, extent = "panel")
  add_case("random", layout, position = c(0.9, 0.1, 0.35, 0.35))
  add_case("random", layout, branch = list(mode = "none"))
  add_case("random", layout, branch = list(mode = "fixed", value = 2))
}
add_case("random", "fan", open_angle = 30)
add_case("random", "fan", open_angle = 30, extent = "panel")
for (side in c("bottom", "top")) add_case("random", "rectangular", label_position = side)
for (side in c("left", "right")) add_case("random", "dendrogram", label_position = side)
for (layout in c("circular", "fan", "radial", "inward_circular")) {
  for (side in c("top", "bottom", "left", "right")) add_case("random", layout, label_position = side)
}

jsonlite::write_json(cases, "webgl/test/fixtures/scalegrid.json", digits = NA, auto_unbox = TRUE, null = "null")
cat("cases:", length(cases), "\n")
