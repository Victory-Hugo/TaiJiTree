# Reference results of adjust_tree_rotation(): transformed node coordinates and tip label orientation, compared item by item in Studio unit tests.
suppressMessages(devtools::load_all(quiet = TRUE))
dir <- file.path("webgl", "data")
rect_layouts <- c("rectangular", "slanted", "dendrogram")
polar_layouts <- c("circular", "fan", "radial", "inward_circular", "equal_angle")
cases <- list()
for (tree_name in c("random", "multifurcating")) {
  tr <- ape::read.tree(file.path(dir, sprintf("ref-%s.nwk", tree_name)))
  for (layout in c(rect_layouts, polar_layouts)) {
    base <- taijitree(tr, verbose = FALSE)
    p <- do.call(get(paste0("add_", layout, "_tree")), list(base, show_all_tip = TRUE, ladderize = FALSE))
    p <- add_tip_labels(p)
    angles <- if (layout %in% rect_layouts) c(0, 90, 180, 270) else c(0, 37, 90, 200)
    for (angle in angles) for (mirror in c("none", "horizontal", "vertical")) {
      q <- adjust_tree_rotation(p, angle = angle, mirror = mirror)
      g <- taijitree_plot(q)
      scr <- if (layout %in% .rect_family_layouts) screen_turns(as.integer(round(angle / 90))) else screen_rotation(angle)
      m <- to_data_matrix(screen_mirror(mirror) %*% scr)
      ld <- q$layout_data
      pts <- m %*% rbind(ld$x, ld$y)
      lab <- ggplot2::ggplot_build(g)$data[[length(g$layers)]]
      tips <- order(match(lab$label, tr$tip.label))
      cases[[length(cases) + 1L]] <- list(
        tree = tree_name, layout = layout, angle = angle, mirror = mirror,
        nodes = unname(lapply(seq_len(nrow(ld)), function(i) c(ld$node[i], pts[1, i], pts[2, i]))),
        labels = unname(lapply(head(tips, 15L), function(i) list(label = lab$label[i], angle = lab$angle[i], hjust = lab$hjust[i]))))
    }
  }
}
jsonlite::write_json(cases, "webgl/test/fixtures/orient.json", digits = 8, auto_unbox = TRUE, null = "null")
cat("cases:", length(cases), "\n")
