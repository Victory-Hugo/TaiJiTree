# Synthetic benchmark data of the geographic layers (see bench/geo.mjs): shapefiles of hexagons, points and lines, and
# GeoTIFFs (a COG with overviews, tiled and striped files without overviews, RGB and classes). Usage:
#   Rscript webgl/tools/gen-geo-bench.R <output dir>
suppressMessages({library(sf); library(terra)})
out <- commandArgs(TRUE)[1]
dir.create(out, showWarnings = FALSE, recursive = TRUE)
p <- function(...) file.path(out, ...)
set.seed(1)
world <- st_bbox(c(xmin = -180, ymin = -85, xmax = 180, ymax = 85), crs = st_crs(4326))
hex <- function(n_target) {
  size <- sqrt((360 * 170) / n_target / 0.866)
  g <- st_make_grid(world, cellsize = size, square = FALSE)
  st_sf(id = seq_along(g), value = runif(length(g)), grp = sample(letters[1:8], length(g), TRUE), geometry = g)
}
for (n in c(10000, 100000, 400000)) {
  g <- hex(n)
  f <- p(sprintf("hex_%dk.shp", round(nrow(g) / 1000)))
  st_write(g, f, quiet = TRUE, delete_dsn = TRUE)
  cat(basename(f), nrow(g), file.size(f) / 1e6, "MB shp\n")
}
n <- 1e6
pts <- vect(cbind(runif(n, -180, 180), runif(n, -85, 85)), crs = "EPSG:4326")
pts$id <- seq_len(n)
writeVector(pts, p("points_1000k.shp"), overwrite = TRUE)
pts2 <- pts[seq_len(4e5)]
writeVector(pts2, p("points_400k.shp"), overwrite = TRUE)
nl <- 150000; nv <- 30
step <- matrix(rnorm(nl * nv * 2, 0, 0.1), ncol = 2)
x0 <- runif(nl, -170, 170); y0 <- runif(nl, -80, 80)
id <- rep(seq_len(nl), each = nv)
xy <- cbind(rep(x0, each = nv) + ave(step[, 1], id, FUN = cumsum), rep(y0, each = nv) + ave(step[, 2], id, FUN = cumsum))
lines <- vect(cbind(id, 1, xy), type = "lines", crs = "EPSG:4326")
writeVector(lines, p("lines_150k.shp"), overwrite = TRUE)
cat("lines", nl, nv, file.size(p("lines_150k.shp")) / 1e6, "MB shp\n")

mk <- function(nr, nc, nl = 1) rast(nrows = nr, ncols = nc, nlyrs = nl, xmin = -180, xmax = 180, ymin = -90, ymax = 90, crs = "EPSG:4326")
smooth <- function(r) {
  xy <- xyFromCell(r, seq_len(ncell(r)))
  v <- 2000 * sin(xy[, 1] / 20 * pi / 9) * cos(xy[, 2] / 15 * pi / 9) + 500 * sin(xy[, 1] / 3) + 20 * sin(xy[, 2] * 40)
  values(r) <- round(v, 1)
  r
}
big <- smooth(mk(8192, 16384))
writeRaster(big, p("cog_16384x8192.tif"), filetype = "COG", datatype = "FLT4S", gdal = c("COMPRESS=DEFLATE", "BLOCKSIZE=512", "OVERVIEW_RESAMPLING=AVERAGE", "PREDICTOR=3"), overwrite = TRUE)
cat("cog", file.size(p("cog_16384x8192.tif")) / 1e6, "MB\n")
mid <- smooth(mk(4096, 8192))
writeRaster(mid, p("tiled_8192x4096.tif"), datatype = "FLT4S", gdal = c("TILED=YES", "BLOCKXSIZE=256", "BLOCKYSIZE=256", "COMPRESS=DEFLATE", "PREDICTOR=3"), overwrite = TRUE)
writeRaster(mid, p("striped_8192x4096.tif"), datatype = "FLT4S", gdal = c("COMPRESS=LZW", "PREDICTOR=3"), overwrite = TRUE)
cat("tiled", file.size(p("tiled_8192x4096.tif")) / 1e6, "striped", file.size(p("striped_8192x4096.tif")) / 1e6, "MB\n")
rgb <- mk(4096, 8192, 3)
xy <- xyFromCell(rgb, seq_len(ncell(rgb)))
values(rgb) <- cbind(as.integer(127 + 120 * sin(xy[, 1] / 30)), as.integer(127 + 120 * cos(xy[, 2] / 20)), as.integer(127 + 120 * sin((xy[, 1] + xy[, 2]) / 50)))
writeRaster(rgb, p("rgb_8192x4096.tif"), datatype = "INT1U", gdal = c("TILED=YES", "COMPRESS=DEFLATE", "BLOCKXSIZE=256", "BLOCKYSIZE=256"), overwrite = TRUE)
cls <- mk(4096, 4096); values(cls) <- as.integer(1 + (floor(xyFromCell(cls, seq_len(ncell(cls)))[, 1] / 15) + floor(xyFromCell(cls, seq_len(ncell(cls)))[, 2] / 15)) %% 7)
writeRaster(cls, p("class_4096.tif"), datatype = "INT1U", gdal = c("TILED=YES", "COMPRESS=DEFLATE"), overwrite = TRUE)
cat("rgb", file.size(p("rgb_8192x4096.tif")) / 1e6, "class", file.size(p("class_4096.tif")) / 1e6, "MB\n")
