# Generate reference colours of the branch gradient (continuous = TRUE) for segment-wise comparison in test/colormap.test.mjs.
# Each branch takes the colours of the first 49 points of the R gradient path (geom_path uses the start colour per segment; the 50th point is not shown).
# Usage (repository root): Rscript webgl/tools/gen-gradient-fixture.R
suppressMessages(devtools::load_all(".", quiet = TRUE))
set.seed(31)
tree <- ape::read.tree(text = ape::write.tree(ape::rtree(30)))
n <- ape::Ntip(tree) + tree$Nnode
dat <- data.frame(node = seq_len(n), val = round(runif(n, -2, 5), 3))
root <- ape::Ntip(tree) + 1L
dat$val[root] <- 9
kids <- tree$edge[tree$edge[, 1] == 40, 2]
dat$val[c(40, kids[1], 7, 52)] <- NA
# Extreme values inside a collapsed clade: the R colour scale trains only on drawn data, so they must not count.
collapse <- 45L
hidden <- descendant_nodes(tree, collapse, self_include = FALSE)
dat$val[hidden[1]] <- 50

cases <- list(
  list(layout = "rectangular"),
  list(layout = "circular", palette = "viridis"),
  list(layout = "ape", palette = c("#000000", "#FFFFFF"), na_color = "#00AA00"),
  list(layout = "slanted", na_color = "#FF00FF"),
  list(layout = "fan", palette = "blue2red"),
  list(layout = "rectangular", collapse = collapse),
  list(layout = "circular", collapse = collapse, palette = "magma")
)
out <- lapply(cases, function(cs) {
  drawer <- get(paste0("add_", cs$layout, "_tree"))
  args <- list(taijitree(tree, verbose = FALSE) |> add_extra_data(dat, quiet = TRUE),
               color = quote(val), show_all_tip = TRUE)
  if (!is.null(cs$palette)) args$palette <- cs$palette
  if (!is.null(cs$na_color)) args$na_color <- cs$na_color
  if (!is.null(cs$collapse)) args$collapse_nodes <- cs$collapse
  p <- suppressMessages(do.call(drawer, args))
  scale <- ggplot2::ggplot_build(p$plot)$plot$scales$get_scales("colour")
  layer <- Filter(function(l) inherits(l$geom, "GeomPath") &&
                    "node" %in% names(l$data), p$plot$layers)[[1]]
  d <- layer$data
  cols <- scale$map(d$val)
  cols[is.na(d$val)] <- scale$na.value
  hex <- toupper(substr(grDevices::rgb(t(grDevices::col2rgb(cols)), maxColorValue = 255), 1, 7))
  by_node <- split(hex, d$node)
  by_node <- lapply(by_node, function(h) h[seq_len(length(h) - 1L)])
  c(cs, list(colors = by_node))
})
jsonlite::write_json(list(newick = ape::write.tree(tree), data = dat, cases = out),
                     "webgl/test/fixtures/gradient.json", auto_unbox = TRUE,
                     digits = NA, na = "null")
cat("wrote", length(out), "cases\n")
