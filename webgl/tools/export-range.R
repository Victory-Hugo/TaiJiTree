# BEAST-annotated time tree (NEXUS) and the interval end points of add_node_range() in each layout, compared per node (descendant tip set) in Studio unit tests.
suppressMessages(devtools::load_all(quiet = TRUE))
set.seed(11)
tr <- ape::rcoal(14)
tr$tip.label <- paste0("t", seq_len(14))
tips <- tr$edge[, 2] <= 14
tr$edge.length[tips][c(2, 5, 9)] <- tr$edge.length[tips][c(2, 5, 9)] * 0.7
tr$edge.length <- round(tr$edge.length, 6)
depth <- ape::node.depth.edgelength(tr)
height <- round(max(depth) - depth, 6)
n_total <- length(depth)
hpd_lo <- round(pmax(0, height - runif(n_total, 0.01, 0.08)), 6)
hpd_hi <- round(height + runif(n_total, 0.01, 0.08), 6)

# The R layout orders tips by the preorder of reorder.phylo(, "cladewise"); the file writes children in the same order.
edge_pre <- ape::reorder.phylo(tr, "cladewise")$edge
children <- split(edge_pre[, 2], edge_pre[, 1])
len <- numeric(n_total)
len[tr$edge[, 2]] <- tr$edge.length
note <- function(v) {
  if (v <= 14) return(sprintf("[&height=%s]", format(height[v])))
  sprintf("[&height=%s,height_0.95_HPD={%s,%s},height_median=%s]", format(height[v]),
          format(hpd_lo[v]), format(hpd_hi[v]), format(height[v]))
}
emit <- function(v, root = FALSE) {
  body <- if (v <= 14) tr$tip.label[v] else paste0("(", paste(vapply(children[[as.character(v)]], emit, ""), collapse = ","), ")")
  paste0(body, note(v), if (!root) paste0(":", format(len[v])) else "")
}
root <- 15L
nex <- c("#NEXUS", "begin taxa;", "  dimensions ntax=14;", paste0("  taxlabels ", paste(tr$tip.label, collapse = " "), ";"), "end;",
         "begin trees;", paste0("  tree TREE1 = [&R] ", emit(root, TRUE), ";"), "end;")
writeLines(nex, "webgl/data/ref-timetree.nex")

# The R side builds the treedata from the same tree and annotations without reading a file, so the reader cannot reorder children.
loadNamespace("treeio")
bt <- methods::new("treedata", phylo = tr, data = tibble::tibble(
  node = seq_len(n_total), height = height,
  height_0.95_HPD = lapply(seq_len(n_total), function(v) if (v <= 14) NULL else c(hpd_lo[v], hpd_hi[v])),
  height_median = height))
p1 <- taijitree(bt, verbose = FALSE) |> add_circular_tree(ladderize = FALSE)
text_tips <- regmatches(nex[7], gregexpr("t[0-9]+(?=\\[)", nex[7], perl = TRUE))[[1]]
tip_rows <- p1$layout_data[p1$layout_data$isTip, ]
stopifnot(identical(tip_rows$label[order(tip_rows$theta)], text_tips))
builders <- list(rectangular = add_tree, slanted = add_slanted_tree, dendrogram = add_dendrogram_tree,
                 circular = add_circular_tree, fan = add_fan_tree, radial = add_radial_tree,
                 inward_circular = add_inward_circular_tree)
key_of <- function(p, node) {
  tr <- p$tree
  tip_set <- function(n) if (n <= length(tr$tip.label)) n else unlist(lapply(tr$edge[tr$edge[, 1] == n, 2], tip_set))
  paste(sort(tr$tip.label[tip_set(node)]), collapse = "|")
}
out <- lapply(names(builders), function(layout) {
  p <- taijitree(bt, verbose = FALSE) |> builders[[layout]](ladderize = FALSE) |> add_node_range(range = height_0.95_HPD)
  d <- p$plot$layers[[length(p$plot$layers)]]$data
  list(layout = layout,
       depth = max(p$layout_data$r),
       segments = lapply(seq_len(nrow(d)), function(i) list(
         key = key_of(p, d$node[i]), x = d$.range_x[i], y = d$.range_y[i], xend = d$.range_xend[i], yend = d$.range_yend[i])))
})
jsonlite::write_json(out, "webgl/test/fixtures/range.json", digits = NA, auto_unbox = TRUE)
cat("layouts:", length(out), "segments:", length(out[[1]]$segments), "\n")

# Reference grid in the time coordinate (break values, geometry, unit label) for the same time tree.
settings <- list(
  list(time = "auto"),
  list(time = "auto", reverse = TRUE),
  list(time = "branch", reverse = TRUE),
  list(time = "calendar", reference = 2020, unit = "yr"),
  list(time = "age", reference = 100, reverse = TRUE, position = c(0.2, 0.4, 0.9)),
  list(time = "branch")
)
grid_cases <- list()
for (layout in names(builders)) {
  for (st in settings) {
    p <- taijitree(bt, verbose = FALSE) |> builders[[layout]](ladderize = FALSE)
    ax <- resolve_time_axis(p, st$time, st$reference, isTRUE(st$reverse), st$unit)
    g <- scale_grid_geometry(p, st$position, "tree", NULL, ax)
    grid_cases[[length(grid_cases) + 1L]] <- list(
      layout = layout, setting = st, mode = ax$mode, depth = ax$depth,
      lines = unname(lapply(seq_len(nrow(g$lines)), function(i) as.numeric(g$lines[i, c("x", "y", "xend", "yend")]))),
      radii = if (nrow(g$paths)) unname(tapply(sqrt(g$paths$x^2 + g$paths$y^2), g$paths$group, function(r) r[1])),
      labels = unname(lapply(seq_len(nrow(g$labels)), function(i) list(x = g$labels$x[i], y = g$labels$y[i], text = g$labels$label[i], value = g$labels$value[i]))),
      unit = if (!is.null(g$unit)) list(x = g$unit$x, y = g$unit$y, text = g$unit$label))
  }
}
jsonlite::write_json(grid_cases, "webgl/test/fixtures/timegrid.json", digits = NA, auto_unbox = TRUE, null = "null")
cat("time grid cases:", length(grid_cases), "\n")
