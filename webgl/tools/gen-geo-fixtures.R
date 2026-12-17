# Test data for the geographic layers: shapefiles and GeoTIFFs written by sf / terra (GDAL).
suppressMessages({library(sf); library(terra)})
out <- commandArgs(TRUE)[1]
dir.create(out, showWarnings = FALSE, recursive = TRUE)
p <- function(...) file.path(out, ...)
sq <- function(x0, y0, x1, y1) rbind(c(x0, y0), c(x0, y1), c(x1, y1), c(x1, y0), c(x0, y0))
ccw <- function(m) m[nrow(m):1, ]

# Polygons: a square with a hole, a two-part feature, an empty-attribute feature, Chinese names.
poly <- st_sf(
  id = 1:3, name = c("中国北部", "Alpha", "岛屿群"), value = c(1.5, 20, NA),
  geometry = st_sfc(
    st_polygon(list(sq(100, 30, 120, 50), ccw(sq(105, 35, 115, 45)))),
    st_polygon(list(sq(-10, -10, 0, 0))),
    st_multipolygon(list(list(sq(130, 20, 135, 25)), list(sq(140, 20, 145, 25), ccw(sq(141, 21, 143, 23))))),
    crs = 4326))
st_write(poly, p("polys.shp"), layer_options = "ENCODING=UTF-8", quiet = TRUE, delete_dsn = TRUE)
st_write(poly, p("polys_gbk.shp"), layer_options = "ENCODING=GBK", quiet = TRUE, delete_dsn = TRUE)
file.remove(p("polys_gbk.cpg"))
# GDAL here cannot write GBK; re-encode the character field of the DBF.
local({
  f <- p("polys_gbk.dbf"); b <- readBin(f, "raw", file.size(f))
  hl <- as.integer(b[9]) + 256L * as.integer(b[10]); rl <- as.integer(b[11]) + 256L * as.integer(b[12]); n <- as.integer(b[5]) + 256L * as.integer(b[6])
  nf <- (hl - 33L) %/% 32L; off <- 1L
  for (k in seq_len(nf)) {
    d <- 33L + 32L * (k - 1L); nm <- rawToChar(b[d:(d + 10L)][b[d:(d + 10L)] != as.raw(0)]); w <- as.integer(b[d + 16L])
    if (nm == "name") for (i in seq_len(n)) {
      a <- hl + (i - 1L) * rl + 1L + off
      g <- iconv(poly$name[i], "UTF-8", "GBK", toRaw = TRUE)[[1]]; b[a:(a + w - 1L)] <- as.raw(c(g, rep(32L, w - length(g))))
    }
    off <- off + w
  }
  b[30] <- as.raw(0); writeBin(b, f)
})
st_write(st_transform(poly, 3857), p("polys_3857.shp"), quiet = TRUE, delete_dsn = TRUE)
st_write(st_transform(poly, 32650), p("polys_utm.shp"), quiet = TRUE, delete_dsn = TRUE)
st_write(poly, p("polys_noprj.shp"), quiet = TRUE, delete_dsn = TRUE); file.remove(p("polys_noprj.prj"))

# Antimeridian: a polygon crossing 180 as a multipart feature split at the line, and one using lon > 180 coordinates.
dl <- st_sf(id = 1:2, geometry = st_sfc(
  st_multipolygon(list(list(sq(170, -10, 180, 10)), list(sq(-180, -10, -170, 10)))),
  st_polygon(list(sq(175, 20, 185, 30))), crs = 4326))
st_write(dl, p("dateline.shp"), quiet = TRUE, delete_dsn = TRUE)

pts <- st_sf(id = 1:4, kind = c("a", "b", "a", "c"), geometry = st_sfc(
  st_point(c(116.4, 39.9)), st_point(c(-77, -12)), st_point(c(36.8, -1.3)), st_point(c(179.5, 0)), crs = 4326))
st_write(pts, p("points.shp"), quiet = TRUE, delete_dsn = TRUE)
mp <- st_sf(id = 1, geometry = st_sfc(st_multipoint(rbind(c(10, 10), c(20, 20), c(30, 0))), crs = 4326))
st_write(mp, p("multipoints.shp"), quiet = TRUE, delete_dsn = TRUE)
ln <- st_sf(id = 1:2, geometry = st_sfc(
  st_linestring(rbind(c(0, 0), c(10, 10), c(20, 0))),
  st_multilinestring(list(rbind(c(30, 30), c(40, 40)), rbind(c(50, 0), c(60, 10)))), crs = 4326))
st_write(ln, p("lines.shp"), quiet = TRUE, delete_dsn = TRUE)
st_write(st_zm(poly), p("polys_z.shp"), quiet = TRUE, delete_dsn = TRUE)
z <- st_sf(id = 1, geometry = st_sfc(st_polygon(list(cbind(sq(0, 0, 5, 5), 1))), crs = 4326))
st_write(z, p("polyz.shp"), layer_options = "SHPT=POLYGONZ", quiet = TRUE, delete_dsn = TRUE)

# Rasters on a 60 x 30 grid over (100..130E, 20..35N).
mk <- function(nl = 1, crs = "EPSG:4326", ext = c(100, 130, 20, 35), nr = 30, nc = 60) rast(nrows = nr, ncols = nc, nlyrs = nl, xmin = ext[1], xmax = ext[2], ymin = ext[3], ymax = ext[4], crs = crs)
dem <- mk(); xy <- xyFromCell(dem, 1:ncell(dem)); values(dem) <- as.numeric(100 * (xy[, 1] - 100) + xy[, 2] + 0.25)
names(dem) <- "elev"; NAflag(dem) <- -9999; dem[5, 5] <- NA
writeRaster(dem, p("dem.tif"), datatype = "FLT4S", gdal = c("TILED=YES", "BLOCKXSIZE=16", "BLOCKYSIZE=16", "COMPRESS=DEFLATE", "PREDICTOR=3"), overwrite = TRUE, NAflag = -9999)
writeRaster(dem, p("dem_strip.tif"), datatype = "FLT4S", gdal = c("COMPRESS=LZW"), overwrite = TRUE, NAflag = -9999)
cls <- mk(); values(cls) <- as.integer(1 + (cellFromRowCol(cls, rep(1:30, each = 60), rep(1:60, 30)) %% 3)) * 10L
cls[1:3, 1:3] <- NA
levels(cls) <- data.frame(value = c(10, 20, 30), label = c("forest", "water", "urban"))
writeRaster(cls, p("class.tif"), datatype = "INT1U", overwrite = TRUE, NAflag = 255, gdal = c("COMPRESS=PACKBITS"))
writeRaster(cls, p("class_rows.tif"), datatype = "INT1U", overwrite = TRUE, NAflag = 255, gdal = c("COMPRESS=DEFLATE", "BLOCKYSIZE=1"))
rgb <- mk(3); values(rgb) <- cbind(as.integer(255 * (xy[, 1] - 100) / 30), as.integer(255 * (xy[, 2] - 20) / 15), 128L)
RGB(rgb) <- 1:3
writeRaster(rgb, p("rgb.tif"), datatype = "INT1U", overwrite = TRUE, gdal = c("COMPRESS=DEFLATE"))
multi <- mk(5); for (i in 1:5) values(multi[[i]]) <- as.numeric(i * (xy[, 1] - 100))
writeRaster(multi, p("multiband.tif"), datatype = "FLT4S", overwrite = TRUE)
big <- mk(1, nr = 512, nc = 1024); xyb <- xyFromCell(big, 1:ncell(big)); values(big) <- as.numeric(xyb[, 1] + xyb[, 2])
writeRaster(big, p("cog.tif"), filetype = "COG", datatype = "FLT4S", gdal = c("COMPRESS=DEFLATE", "BLOCKSIZE=128", "OVERVIEW_RESAMPLING=AVERAGE"), overwrite = TRUE)
merc <- mk(1, crs = "EPSG:3857", ext = c(11131949, 14471533, 2273031, 4163881)); values(merc) <- as.numeric(seq_len(ncell(merc)))
writeRaster(merc, p("dem_3857.tif"), datatype = "FLT4S", overwrite = TRUE)
utm <- project(dem, "EPSG:32650"); writeRaster(utm, p("dem_utm.tif"), datatype = "FLT4S", overwrite = TRUE)
nogeo <- rast(nrows = 10, ncols = 10, vals = 1:100); crs(nogeo) <- ""; ext(nogeo) <- c(0, 10, 0, 10)
writeRaster(nogeo, p("nogeo.tif"), overwrite = TRUE)
world <- mk(1, ext = c(-180, 180, -90, 90), nr = 90, nc = 180); values(world) <- as.numeric(rep(seq_len(180), 90))
writeRaster(world, p("world.tif"), datatype = "FLT4S", overwrite = TRUE)
writeRaster(dem, p("dem_bigtiff.tif"), datatype = "FLT4S", gdal = c("BIGTIFF=YES", "COMPRESS=DEFLATE"), overwrite = TRUE, NAflag = -9999)
tiles <- mk(1, nr = 512, nc = 512); values(tiles) <- as.numeric(seq_len(ncell(tiles)) %% 1000)
writeRaster(tiles, p("tiles.tif"), datatype = "FLT4S", gdal = c("TILED=YES", "BLOCKXSIZE=64", "BLOCKYSIZE=64", "COMPRESS=DEFLATE"), overwrite = TRUE)
cat("ok\n")
