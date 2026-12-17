# Reference curves of geom_curve(): grid's curve control points and X-spline points for random chords.
suppressMessages(library(grid))
set.seed(7)
pdf(NULL)
out <- list()
for (i in 1:40) {
  x1 <- runif(1, 0.2, 3); y1 <- runif(1, 0.2, 3); x2 <- runif(1, 0.2, 3); y2 <- runif(1, 0.2, 3)
  curvature <- sample(c(0.5, -0.5, 0.2, 1, -1.3), 1)
  ncp <- sample(c(1, 1, 3, 5), 1)
  g <- curveGrob(x1, y1, x2, y2, default.units = "inches", curvature = curvature, angle = 90, ncp = ncp,
                 square = FALSE, squareShape = 1, inflect = FALSE, open = TRUE)
  kid <- grid:::calcCurveGrob(g, FALSE)$children[[1]]
  pts <- xsplinePoints(kid)
  cps <- grid:::calcControlPoints(x1, y1, x2, y2, curvature, 90, ncp)
  out[[i]] <- list(x1 = x1, y1 = y1, x2 = x2, y2 = y2, curvature = curvature, ncp = ncp,
                   cx = cps$x, cy = cps$y,
                   px = convertX(pts$x, "inches", valueOnly = TRUE), py = convertY(pts$y, "inches", valueOnly = TRUE))
}
dev.off()
jsonlite::write_json(out, "webgl/test/fixtures/xspline.json", digits = NA, auto_unbox = TRUE)
