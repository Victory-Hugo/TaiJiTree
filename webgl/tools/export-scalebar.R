# Geometry reference of add_scale_bar() (segment end points, label position and text), compared item by item in Studio unit tests.
suppressMessages(devtools::load_all(quiet = TRUE))
dir <- file.path("webgl", "data")
layouts <- c("rectangular", "slanted", "dendrogram", "circular", "fan", "radial", "inward_circular")
cases <- list()
for (tree_name in c("random", "multifurcating", "left")) {
  tr <- ape::read.tree(file.path(dir, sprintf("ref-%s.nwk", tree_name)))
  for (layout in layouts) {
    x <- taijitree(tr, verbose = FALSE)
    args <- list(x, show_all_tip = TRUE, ladderize = FALSE)
    x <- do.call(get(paste0("add_", layout, "_tree")), args)
    for (position in c("bottom_left", "bottom_right", "top_left", "top_right")) {
      for (len in list("auto", 0.3)) {
        g <- scale_bar_geometry(x, len, position, if (position == "top_left") "subst/site")
        cases[[length(cases) + 1L]] <- list(
          tree = tree_name, layout = layout, position = position, length = len,
          unit = if (position == "top_left") "subst/site",
          barLength = g$length,
          segments = unname(lapply(seq_len(nrow(g$segments)), function(i) as.numeric(g$segments[i, c("x", "y", "xend", "yend")]))),
          label = list(x = g$label$x, y = g$label$y, text = g$label$label, hjust = g$label$hjust, vjust = g$label$vjust))
      }
    }
  }
}
jsonlite::write_json(cases, "webgl/test/fixtures/scalebar.json", digits = NA, auto_unbox = TRUE, null = "null")
cat("cases:", length(cases), "\n")
