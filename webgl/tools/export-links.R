# Reference link curves: geom_curve() constructed in the panel's real size (inches) from the built plot's ranges.
suppressMessages(devtools::load_all(quiet = TRUE))
suppressMessages(library(grid))
dir <- file.path("webgl", "data")
layouts <- c("rectangular", "slanted", "dendrogram", "fan", "circular", "inward_circular", "radial", "ape")
polar <- c("fan", "circular", "inward_circular", "radial")
tr <- ape::read.tree(file.path(dir, "ref-random.nwk"))
n <- length(tr$tip.label)
pairs <- list(c(3L, 150L), c(20L, 60L), c(100L, 101L), c(n + 5L, 120L), c(7L, n + 90L))
out <- list()
pdf(NULL)
for (layout in layouts) {
  fn <- get(paste0("add_", layout, "_tree"))
  for (curve in c(0.5, -0.3)) for (smooth in c(1L, 3L)) for (direction in if (layout %in% polar) c("inward", "outward") else "auto") {
    x <- suppressMessages(fn(taijitree(tr, verbose = FALSE), ladderize = FALSE, show_all_tip = TRUE))
    x <- add_link(x, begin = vapply(pairs, `[`, 1L, 1), end = vapply(pairs, `[`, 1L, 2),
                  curve = curve, smooth = smooth, direction = direction)
    b <- ggplot2::ggplot_build(x$plot)
    pp <- b$layout$panel_params[[1]]
    xr <- pp$x.range; yr <- pp$y.range
    width <- 50 / 25.4; height <- 50 / 25.4
    curves <- list()
    for (k in seq_along(x$plot$layers)) {
      layer <- x$plot$layers[[k]]
      if (!inherits(layer$geom, "GeomCurve")) next
      d <- b$data[[k]]
      for (i in seq_len(nrow(d))) {
        X <- function(v) (v - xr[1]) / diff(xr) * width
        Y <- function(v) (v - yr[1]) / diff(yr) * height
        g <- curveGrob(X(d$x[i]), Y(d$y[i]), X(d$xend[i]), Y(d$yend[i]), default.units = "inches",
                       curvature = layer$geom_params$curvature %||% layer$aes_params$curvature %||% curve, angle = 90,
                       ncp = layer$geom_params$ncp %||% smooth, square = FALSE, squareShape = 1, inflect = FALSE, open = TRUE)
        kid <- grid:::calcCurveGrob(g, FALSE)$children[[1]]
        pts <- xsplinePoints(kid)
        curves[[length(curves) + 1L]] <- list(
          from = d$x[i], fromY = d$y[i], to = d$xend[i], toY = d$yend[i],
          x = xr[1] + convertX(pts$x, "inches", valueOnly = TRUE) / width * diff(xr),
          y = yr[1] + convertY(pts$y, "inches", valueOnly = TRUE) / height * diff(yr)
        )
      }
    }
    out[[length(out) + 1L]] <- list(layout = layout, curve = curve, smooth = smooth, direction = direction,
                                    pairs = lapply(pairs, as.integer), curves = curves)
  }
}
dev.off()
jsonlite::write_json(out, file.path(dir, "links-random.json"), digits = NA, auto_unbox = TRUE)
