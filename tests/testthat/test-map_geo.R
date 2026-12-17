skip_if_not_installed("terra")

# Test data written by terra into a temporary directory: shapefiles (one with a hole and a second part, Chinese
# attributes), the same in UTM, one without a coordinate system, and rasters over lon 100-130, lat 20-35.
geo_files <- local({
  cache <- NULL
  function() {
    if (!is.null(cache) && file.exists(cache$poly)) return(cache)
    dir <- tempfile("geo-test-")
    dir.create(dir)
    p <- function(...) file.path(dir, ...)
    ring <- function(x0, y0, x1, y1) rbind(c(x0, y0), c(x0, y1), c(x1, y1), c(x1, y0), c(x0, y0))
    wkt <- c("POLYGON ((100 30, 100 50, 120 50, 120 30, 100 30), (105 35, 115 35, 115 45, 105 45, 105 35))",
             "POLYGON ((-10 -10, -10 0, 0 0, 0 -10, -10 -10))",
             "MULTIPOLYGON (((130 20, 130 25, 135 25, 135 20, 130 20)), ((140 20, 140 25, 145 25, 145 20, 140 20), (141 21, 143 21, 143 23, 141 23, 141 21)))")
    v <- terra::vect(wkt, crs = "EPSG:4326")
    v$name <- c("中国北部", "Alpha", "岛屿群")
    v$value <- c(1.5, 20, NA)
    terra::writeVector(v, p("polys.shp"), overwrite = TRUE, options = "ENCODING=UTF-8")
    terra::writeVector(terra::project(v[c(1, 3)], "EPSG:32650"), p("polys_utm.shp"), overwrite = TRUE, options = "ENCODING=UTF-8")
    a <- seq(0, 2 * pi, length.out = 20001)
    r <- 5 + 0.05 * sin(60 * a)
    noisy <- terra::vect(paste0("POLYGON ((", paste(sprintf("%.6f %.6f", 110 + r * cos(a), 30 + r * sin(a)), collapse = ", "), "))"), crs = "EPSG:4326")
    noisy$id <- 1
    terra::writeVector(noisy, p("noisy.shp"), overwrite = TRUE)
    terra::writeVector(v, p("polys_noprj.shp"), overwrite = TRUE, options = "ENCODING=UTF-8")
    file.remove(p("polys_noprj.prj"))
    pts <- terra::vect(cbind(c(116.4, -77, 36.8, 179.5), c(39.9, -12, -1.3, 0)), crs = "EPSG:4326")
    pts$kind <- c("a", "b", "a", "c")
    terra::writeVector(pts, p("points.shp"), overwrite = TRUE)
    ln <- terra::vect(c("LINESTRING (0 0, 10 10, 20 0)", "LINESTRING (170 0, 190 10)"), crs = "EPSG:4326")
    terra::writeVector(ln, p("lines.shp"), overwrite = TRUE)
    mk <- function(nl = 1, crs = "EPSG:4326", ext = c(100, 130, 20, 35), nr = 30, nc = 60) {
      terra::rast(nrows = nr, ncols = nc, nlyrs = nl, xmin = ext[1], xmax = ext[2], ymin = ext[3], ymax = ext[4], crs = crs)
    }
    dem <- mk()
    xy <- terra::xyFromCell(dem, seq_len(terra::ncell(dem)))
    terra::values(dem) <- as.numeric(100 * (xy[, 1] - 100) + xy[, 2] + 0.25)
    dem[5, 5] <- NA
    terra::writeRaster(dem, p("dem.tif"), datatype = "FLT4S", overwrite = TRUE, gdal = c("COMPRESS=DEFLATE", "TILED=YES"))
    terra::writeRaster(terra::project(dem, "EPSG:32650"), p("dem_utm.tif"), datatype = "FLT4S", overwrite = TRUE)
    cls <- mk()
    terra::values(cls) <- as.integer(1 + (seq_len(terra::ncell(cls)) %% 3)) * 10L
    cls[1:3, 1:3] <- NA
    terra::writeRaster(cls, p("class.tif"), datatype = "INT1U", overwrite = TRUE, NAflag = 255)
    rgb <- mk(3)
    terra::values(rgb) <- cbind(as.integer(255 * (xy[, 1] - 100) / 30), as.integer(255 * (xy[, 2] - 20) / 15), 128L)
    terra::writeRaster(rgb, p("rgb.tif"), datatype = "INT1U", overwrite = TRUE)
    multi <- mk(5)
    for (i in 1:5) terra::values(multi[[i]]) <- as.numeric(i * (xy[, 1] - 100))
    terra::writeRaster(multi, p("multi.tif"), datatype = "FLT4S", overwrite = TRUE)
    world <- mk(1, ext = c(-180, 180, -90, 90), nr = 90, nc = 180)
    terra::values(world) <- as.numeric(rep(seq_len(180), 90))
    terra::writeRaster(world, p("world.tif"), datatype = "FLT4S", overwrite = TRUE)
    big <- mk(1, nr = 400, nc = 800)
    set.seed(1)
    terra::values(big) <- stats::runif(terra::ncell(big)) * 1000
    terra::writeRaster(big, p("big.tif"), datatype = "FLT4S", overwrite = TRUE)
    nogeo <- terra::rast(nrows = 10, ncols = 10, vals = 1:100)
    terra::crs(nogeo) <- ""
    terra::ext(nogeo) <- c(0, 10, 0, 10)
    terra::writeRaster(nogeo, p("nogeo.tif"), overwrite = TRUE)
    cache <<- list(dir = dir, noisy = p("noisy.shp"), poly = p("polys.shp"), utm = p("polys_utm.shp"), noprj = p("polys_noprj.shp"), points = p("points.shp"),
                   lines = p("lines.shp"), dem = p("dem.tif"), dem_utm = p("dem_utm.tif"), cls = p("class.tif"), rgb = p("rgb.tif"),
                   multi = p("multi.tif"), world = p("world.tif"), big = p("big.tif"), nogeo = p("nogeo.tif"))
    cache
  }
})

geo_fig <- function() {
  taijifigure() |> add_map_panel(id = "map1")
}
geo_layer <- function(fig, i = 1L) fig$panels[[length(fig$panels)]]$layers[[i]]

# A view over lon 100-130, lat 20-35 in the equirectangular projection: one 0.5 degree cell is 10 x 10 pixels at 200 dpi.
geo_ctx <- function(projection = "equirectangular", lon0 = 115, centre = c(115, 27.5), width_deg = 30, vp_w = 3, vp_h = 1.5) {
  c0 <- map_project(map_wrap(centre[1], lon0), centre[2], projection)
  list(projection = projection, lon0 = lon0, vp_w = vp_w, vp_h = vp_h, cx = c0$x, cy = c0$y, s = vp_w / (width_deg * pi / 180))
}
withr_dpi <- function(code, dpi = 200) {
  old <- options(taijitree.raster_dpi = dpi)
  on.exit(options(old))
  force(code)
}

test_that("add_map_vector_layer() 只读元数据：范围、要素数、字段、文件标识，图层加在最上", {
  f <- geo_files()
  fig <- geo_fig() |> add_map_vector_layer(f$poly, color_by = "category", field = "name") |> add_map_raster_layer(f$dem, name = "elevation")
  layers <- fig$panels[[1]]$layers
  expect_equal(vapply(layers, `[[`, "", "type"), c("raster", "vector"))
  expect_equal(vapply(layers, `[[`, "", "id"), c("layer2", "layer1"))
  g <- layers[[2]]$geo
  expect_equal(g$summary$n, 3L)
  expect_equal(g$summary$geometry, "polygon")
  expect_equal(g$summary$fields$name, c("name", "value"))
  expect_equal(g$summary$fields$type, c("character", "numeric"))
  expect_equal(g$extent, c(-10, -10, 145, 50))
  expect_equal(g$crs$kind, "geographic")
  expect_equal(g$crs$epsg, 4326L)
  expect_equal(layers[[1]]$geo$summary[c("width", "height", "bands", "dtype")], list(width = 60L, height = 30L, bands = 1L, dtype = "float32"))
  expect_equal(layers[[1]]$name, "elevation")
  expect_equal(unname(layers[[1]]$geo$extent), c(100, 20, 130, 35))
  expect_true(is.null(g$data) && is.null(layers[[2]]$data), "数据不在图层对象中")
  expect_lt(as.numeric(object.size(fig)), 2e5)
})

test_that("文件标识与 Studio 的算法一致（首尾各 64 KiB 的 Adler-32 与大小）", {
  f <- geo_files()
  ref <- function(path) {
    size <- file.size(path)
    con <- file(path, "rb")
    on.exit(close(con))
    head <- readBin(con, "raw", min(65536, size))
    seek(con, max(min(65536, size), size - 65536))
    tail <- readBin(con, "raw", size - max(min(65536, size), size - 65536))
    a <- 1; b <- 0
    for (x in as.integer(c(head, tail))) { a <- (a + x) %% 65521; b <- (b + a) %% 65521 }
    sprintf("%d-%08x", size, bitwShiftL(as.integer(b), 16L) + as.integer(a))
  }
  for (path in c(sub("\\.shp$", ".shp", f$poly), f$dem, f$big)) expect_equal(map_geo_fingerprint(path), ref(path))
  fig <- geo_fig() |> add_map_vector_layer(f$poly)
  expect_equal(geo_layer(fig)$geo$fingerprint, map_geo_fingerprint(f$poly))
  big <- file.path(f$dir, "pad.bin")
  writeBin(as.raw(rep(1:250, length.out = 300000)), big)
  expect_equal(map_geo_fingerprint(big), ref(big))
})

test_that("参数校验：不存在的文件、没有地图画板、缺坐标系、字段与波段、无效取值", {
  f <- geo_files()
  expect_error(geo_fig() |> add_map_vector_layer(file.path(f$dir, "nope.shp")), "not found")
  expect_error(taijifigure() |> add_map_vector_layer(f$poly), "no map panel")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, panel = "zzz"), "map panel")
  expect_error(geo_fig() |> add_map_vector_layer(f$noprj), "declares no coordinate system")
  expect_error(geo_fig() |> add_map_vector_layer(f$noprj, crs = "not-a-crs"), "valid coordinate system")
  expect_s3_class(geo_fig() |> add_map_vector_layer(f$noprj, crs = "EPSG:4326"), "taijifigure")
  expect_warning(geo_fig() |> add_map_vector_layer(f$poly, crs = "EPSG:3857"), "ignored")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, color_by = "category"), "needs `field`")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, color_by = "category", field = "nope"), "not a column")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, color_by = "value", field = "name"), "numeric")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, alpha = "x"), "alpha")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, color = 5), "colour")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, name = c("a", "b")), "single string")
  expect_error(geo_fig() |> add_map_vector_layer(f$poly, legend_hidden = "size"), "legend_hidden")
  expect_error(geo_fig() |> add_map_raster_layer(f$dem, bands = 2), "file has 1")
  expect_error(geo_fig() |> add_map_raster_layer(f$dem, bands = c(1, 2)), "one band number or three")
  expect_error(geo_fig() |> add_map_raster_layer(f$dem, range = c(5, 1)), "lower first")
  expect_error(geo_fig() |> add_map_raster_layer(f$nogeo), "declares no coordinate system")
  expect_s3_class(geo_fig() |> add_map_raster_layer(f$nogeo, crs = "EPSG:4326"), "taijifigure")
  expect_error(geo_fig() |> add_map_raster_layer(f$poly), "Cannot read")
  expect_error(geo_fig() |> add_map_vector_layer(f$dem), "Cannot read")
  txt <- file.path(f$dir, "notes.shp")
  writeLines("this is not a shapefile", txt)
  expect_error(geo_fig() |> add_map_vector_layer(txt), "Cannot read")
  expect_error(add_map_vector_layer(list(), f$poly), "taijifigure")
})

test_that("add_map_layer() 与 add_map_panel() 的行为不变，GIS 图层与散点图层可混合", {
  f <- geo_files()
  s <- data.frame(site = c("A", "B"), lon = c(110, 120), lat = c(30, 31))
  fig <- taijifigure() |> add_map_panel(s, longitude = "lon", latitude = "lat", site = "site") |>
    add_map_vector_layer(f$poly) |> add_map_layer(s, longitude = "lon", latitude = "lat", site = "site", glyph = "bubble")
  expect_equal(vapply(fig$panels[[1]]$layers, `[[`, "", "id"), c("layer3", "layer2", "layer1"))
  expect_equal(length(map_panel_sites(fig$panels[[1]])), 2L, info = "GIS 图层不产生采样点，不影响 ID 对应")
  expect_equal(fig$panels[[1]]$layers[[3]]$glyph, "point")
})

test_that("矢量读取：孔洞、多部件、属性，按经纬度返回；投影坐标系的文件被转换", {
  f <- geo_files()
  x <- map_geo_read_vector(geo_layer(geo_fig() |> add_map_vector_layer(f$poly))$geo)
  expect_equal(x$kind, "polygon")
  rings <- map_geo_rings(x)
  expect_equal(length(rings), 3L)
  expect_equal(unname(vapply(rings, length, 1L)), c(2L, 1L, 3L), info = "要素 1 有外环与孔洞，要素 3 有三个环")
  expect_equal(x$attrs$name, c("中国北部", "Alpha", "岛屿群"))
  u <- map_geo_read_vector(geo_layer(geo_fig() |> add_map_vector_layer(f$utm))$geo)
  expect_equal(map_geo_rings(u)[[1]][[1]], rings[[1]][[1]], tolerance = 1e-6, info = "UTM 文件按其坐标系转回经纬度")
  utm <- geo_layer(geo_fig() |> add_map_vector_layer(f$utm))$geo
  expect_equal(utm$crs$epsg, 32650L)
  expect_true(utm$extent[1] <= 100 && utm$extent[2] <= 20 && utm$extent[3] >= 145 && utm$extent[4] >= 50, info = "范围转为经纬度，覆盖要素")
  expect_lt(max(abs(utm$extent - c(100, 20, 145, 50))), 15)
})

test_that("日期变更线：跨越地图边缘的要素在边缘切开，线与面一致", {
  f <- geo_files()
  ln <- map_geo_read_vector(geo_layer(geo_fig() |> add_map_vector_layer(f$lines))$geo)
  lr <- map_geo_rings(ln)
  pieces <- map_geo_feature_pieces(lr[[2]], "line", 0)
  expect_equal(length(pieces), 2L)
  expect_equal(unname(pieces[[1]][2, 1]), 180)
  expect_equal(unname(pieces[[2]][1, 1]), -180)
  expect_equal(unname(pieces[[1]][2, 2]), 5, info = "交点的纬度按线性插值")
  expect_equal(length(map_geo_feature_pieces(lr[[2]], "line", 180)), 1L, info = "中央经线 180° 时不切开")
  sq <- list(rbind(c(175, 20), c(175, 30), c(185, 30), c(185, 20), c(175, 20)))
  expect_equal(length(map_geo_feature_pieces(sq, "polygon", 0)), 2L)
  expect_equal(length(map_geo_feature_pieces(sq, "polygon", 180)), 1L)
  pt <- map_geo_feature_pieces(list(rbind(c(179.5, 0))), "point", 170)
  expect_equal(pt[[1]][1, 1], 9.5)
})

test_that("反投影与正向投影互为逆运算，轮廓之外为 NA", {
  for (pr in c("equirectangular", "mercator", "equal_earth", "natural_earth")) {
    g <- expand.grid(lon = seq(-179, 179, by = 17), lat = seq(-84, 84, by = 11))
    q <- map_project(g$lon, g$lat, pr)
    u <- map_unproject(q$x, q$y, pr)
    expect_lt(max(abs(u$lon - g$lon), abs(u$lat - g$lat)), 1e-7, label = pr)
  }
  e <- map_project(180, 0, "equal_earth")$x
  expect_true(is.na(map_unproject(e * 1.2, 0, "equal_earth")$lon))
  expect_true(is.na(map_unproject(0, 5, "natural_earth")$lon))
})

pixel_at <- function(px, lon, lat, ctx, W, H) {
  q <- map_project(map_wrap(lon, ctx$lon0), lat, ctx$projection)
  i <- floor((q$x - ctx$cx) * ctx$s / ctx$vp_w * W + W / 2) + 1
  j <- floor(H / 2 - (q$y - ctx$cy) * ctx$s / ctx$vp_h * H) + 1
  if (i < 1 || j < 1 || i > W || j > H) return(NULL)
  px[j, i, ]
}

test_that("分类栅格：类别值原样保留，类别色一一对应，NoData 透明（四种投影与中央经线）", {
  f <- geo_files()
  withr_dpi({
    fig <- geo_fig() |> add_map_raster_layer(f$cls, mode = "categorical")
    l <- geo_layer(fig)
    rs <- map_geo_raster_resolve(l)
    expect_equal(rs$mode, "categorical")
    expect_equal(rs$classes, c(10, 20, 30))
    cols <- grDevices::col2rgb(rs$colors)
    v <- terra::values(terra::rast(f$cls), mat = FALSE)
    for (pr in c("equirectangular", "mercator", "equal_earth", "natural_earth")) {
      for (lon0 in c(0, 115, -170, 160)) {
        ctx <- geo_ctx(pr, lon0, width_deg = 40, vp_w = 4, vp_h = 2.5)
        px <- map_geo_raster_pixels(l, ctx)
        W <- dim(px)[2]; H <- dim(px)[1]
        tested <- 0L
        for (row in seq(2, 28, by = 3)) for (col in seq(2, 58, by = 4)) {
          val <- v[(row - 1) * 60 + col]
          if (is.na(val)) next
          lon <- 100.25 + 0.5 * (col - 1); lat <- 34.75 - 0.5 * (row - 1)
          p <- pixel_at(px, lon, lat, ctx, W, H)
          if (is.null(p)) next
          expect_equal(p[1:3], unname(cols[, match(val, rs$classes)]), info = sprintf("%s lon0=%s (%s, %s)", pr, lon0, lon, lat))
          expect_equal(p[4], 255L)
          tested <- tested + 1L
        }
        expect_gt(tested, 60L, label = paste(pr, lon0))
        na <- pixel_at(px, 100.25, 34.75, ctx, W, H)
        expect_equal(na[4], 0L, info = "NoData 单元透明")
      }
    }
  })
})

test_that("连续栅格：色标与数值范围，透明度，NoData 透明；UTM 栅格按真实位置重投影", {
  f <- geo_files()
  withr_dpi({
    l <- geo_layer(geo_fig() |> add_map_raster_layer(f$dem, palette = c("#000000", "#FFFFFF"), alpha = 0.5, resample = "nearest"))
    ctx <- geo_ctx(vp_w = 6, vp_h = 3)
    px <- map_geo_raster_pixels(l, ctx)
    expect_equal(dim(px), c(600L, 1200L, 4L))
    rs <- map_geo_raster_resolve(l)
    v <- terra::values(terra::rast(f$dem), mat = FALSE)
    cell <- function(col, row) v[(row - 1) * 60 + col]
    got <- px[(3 - 1) * 20 + 10, (5 - 1) * 20 + 10, ]
    expected <- round(255 * (cell(5, 3) - rs$lo) / (rs$hi - rs$lo))
    expect_lte(abs(got[1] - expected), 2)
    expect_equal(got[4], 128L, info = "透明度 0.5")
    expect_equal(px[(5 - 1) * 20 + 10, (5 - 1) * 20 + 10, 4], 0L, info = "NA 单元透明")
    expect_equal(rs$lo, min(v, na.rm = TRUE))
    fixed <- geo_layer(geo_fig() |> add_map_raster_layer(f$dem, range = c(0, 100), palette = c("#000000", "#FFFFFF"), resample = "nearest"))
    expect_equal(map_geo_raster_pixels(fixed, ctx)[150, 300, 1], 255L, info = "超出范围取色标端点")
    # UTM raster: the same places as the lon/lat raster.
    base <- geo_layer(geo_fig() |> add_map_raster_layer(f$dem, resample = "nearest", range = c(0, 3100)))
    utm <- geo_layer(geo_fig() |> add_map_raster_layer(f$dem_utm, resample = "nearest", range = c(0, 3100)))
    a <- map_geo_raster_pixels(base, ctx)
    b <- map_geo_raster_pixels(utm, ctx)
    inside <- a[, , 4] == 255 & b[, , 4] == 255
    expect_gt(sum(inside), 1e5)
    diff <- abs(a[, , 1][inside] - b[, , 1][inside])
    expect_lt(mean(diff), 6, label = "UTM 栅格重投影后与经纬度栅格一致")
  })
})

test_that("RGB 栅格与多波段：波段选择", {
  f <- geo_files()
  withr_dpi({
    ctx <- geo_ctx(vp_w = 3, vp_h = 1.5)
    r <- geo_layer(geo_fig() |> add_map_raster_layer(f$rgb, resample = "nearest"))
    expect_equal(map_geo_raster_resolve(r)$mode, "rgb")
    px <- map_geo_raster_pixels(r, ctx)
    v <- terra::values(terra::rast(f$rgb))
    cell <- (5 - 1) * 60 + 11
    p <- px[4 * 10 + 5, 10 * 10 + 5, ]
    expect_equal(p[1:3], as.integer(v[cell, 1:3]))
    sw <- geo_layer(geo_fig() |> add_map_raster_layer(f$rgb, bands = c(3, 2, 1), resample = "nearest"))
    expect_equal(map_geo_raster_pixels(sw, ctx)[4 * 10 + 5, 10 * 10 + 5, 1:3], as.integer(v[cell, 3:1]))
    m <- geo_layer(geo_fig() |> add_map_raster_layer(f$multi, bands = 3, range = c(0, 100), palette = c("#000000", "#FFFFFF"), resample = "nearest"))
    mv <- terra::values(terra::rast(f$multi))[cell, 3]
    expect_lte(abs(map_geo_raster_pixels(m, ctx)[4 * 10 + 5, 10 * 10 + 5, 1] - round(255 * mv / 100)), 2)
  })
})

test_that("日期变更线：全球栅格在东西两侧接续", {
  f <- geo_files()
  withr_dpi({
    l <- geo_layer(geo_fig() |> add_map_raster_layer(f$world, resample = "nearest", range = c(1, 180), palette = c("#000000", "#FFFFFF")))
    ctx <- list(projection = "equirectangular", lon0 = 180, vp_w = 7.2, vp_h = 3.6, cx = 0, cy = 0, s = 7.2 / (2 * pi))
    px <- map_geo_raster_pixels(l, ctx)
    expect_true(all(px[180, , 4] == 255L), info = "没有缝隙")
    for (lon in c(1, 90, 179, 181, 270, 359)) {
      shown <- ((lon + 180) %% 360) - 180
      cell <- floor((shown + 180) / 2) + 1
      p <- pixel_at(px, lon, 0, ctx, 1440, 720)
      expect_lte(abs(p[1] - round(255 * (cell - 1) / 179)), 2, label = lon)
    }
  })
})

test_that("大栅格不整幅读入：按视口裁剪并重采样，内存受预算限制", {
  f <- geo_files()
  withr_dpi({
    l <- geo_layer(geo_fig() |> add_map_raster_layer(f$big))
    ctx <- geo_ctx(width_deg = 3, centre = c(110, 30), vp_w = 2, vp_h = 1)
    px <- map_geo_raster_pixels(l, ctx)
    expect_equal(dim(px)[1:2], c(100L, 200L))
    expect_true(any(px[, , 4] > 0))
    full <- geo_ctx(vp_w = 1.5, vp_h = 0.75, width_deg = 40)
    expect_equal(dim(map_geo_raster_pixels(l, full))[1:2], c(75L, 150L))
    expect_null(map_geo_raster_pixels(l, geo_ctx(centre = c(-60, -40), width_deg = 10)), "视口在栅格之外：没有像素")
  }, dpi = 100)
  options(taijitree.raster_max_pixels = 5000)
  on.exit(options(taijitree.raster_max_pixels = NULL))
  expect_warning(px <- map_geo_raster_pixels(geo_layer(geo_fig() |> add_map_raster_layer(f$dem)), geo_ctx(vp_w = 6, vp_h = 3)), "5000|reduced|drawn at")
  expect_lte(prod(dim(px)[1:2]), 5000)
})

test_that("图例：分类着色的矢量与连续、分类栅格", {
  f <- geo_files()
  v <- geo_layer(geo_fig() |> add_map_vector_layer(f$poly, color_by = "category", field = "name", alpha = 0.6, legend_titles = c(color = "Region")))
  lg <- map_geo_legends(v)
  expect_equal(length(lg), 1L)
  expect_equal(lg[[1]]$title, "Region")
  expect_equal(lg[[1]]$labels, c("Alpha", "中国北部", "岛屿群")[order(c("Alpha", "中国北部", "岛屿群"), method = "radix")])
  expect_equal(lg[[1]]$alpha, 0.6)
  expect_length(map_geo_legends(geo_layer(geo_fig() |> add_map_vector_layer(f$poly))), 0L)
  hidden <- geo_layer(geo_fig() |> add_map_vector_layer(f$poly, color_by = "category", field = "name", legend_hidden = "color"))
  expect_length(map_geo_legends(hidden), 0L)
  cont <- map_geo_legends(geo_layer(geo_fig() |> add_map_raster_layer(f$dem, name = "elev")))[[1]]
  expect_equal(c(cont$kind, cont$title), c("continuous", "elev"))
  expect_equal(c(cont$lo, cont$hi), range(terra::values(terra::rast(f$dem)), na.rm = TRUE))
  cat <- map_geo_legends(geo_layer(geo_fig() |> add_map_raster_layer(f$cls, mode = "categorical")))[[1]]
  expect_equal(cat$labels, c("10", "20", "30"))
  expect_equal(length(map_geo_legends(geo_layer(geo_fig() |> add_map_raster_layer(f$rgb)))), 0L)
})

test_that("绘图：图形设备上画出矢量与栅格，缺失的文件报错而不是悄悄省略", {
  f <- geo_files()
  tree <- taijitree(ape::read.tree(text = "((A,B),(C,D));"), verbose = FALSE) |> add_rectangular_tree()
  fig <- taijifigure() |> add_tree_panel(tree, id = "tree1") |> add_map_panel(id = "map1", extent = c(95, 15, 135, 55), projection = "equirectangular") |>
    add_map_vector_layer(f$poly, color = "#FF0000", border_color = "#000000", linewidth = 0.3) |>
    add_map_raster_layer(f$dem, resample = "nearest")
  out <- tempfile(fileext = ".png")
  grDevices::png(out, 1200, 600, res = 150)
  print(fig)
  grDevices::dev.off()
  img <- png::readPNG(out)
  expect_equal(dim(img)[1:2], c(600L, 1200L))
  rgbs <- unique(apply(img[, , 1:3], 1:2, function(x) paste(round(x * 255), collapse = ","))[, 700:1100])
  expect_true("255,0,0" %in% rgbs, "矢量填充色出现")
  expect_gt(length(rgbs), 40L, label = "栅格色标的多种颜色出现")
  gone <- fig
  gone$panels[[2]]$layers[[1]]$geo$path <- file.path(f$dir, "gone.tif")
  grDevices::png(tempfile(fileext = ".png"), 600, 300)
  on.exit(grDevices::dev.off(), add = TRUE)
  expect_error(print(gone), "missing")
})

test_that("Studio 项目：含 GIS 图层的图为版本 6，记录文件标识而不嵌入数据；R 写出的项目含图层与数据源", {
  f <- geo_files()
  tree <- taijitree(ape::read.tree(text = "((A,B),(C,D));"), verbose = FALSE) |> add_rectangular_tree()
  fig <- taijifigure() |> add_tree_panel(tree, id = "tree1") |> add_map_panel(id = "map1") |>
    add_map_vector_layer(f$poly, name = "regions", color_by = "category", field = "name", palette = c("#112233", "#445566", "#778899")) |>
    add_map_raster_layer(f$dem, alpha = 0.7, range = c(0, 3000), palette = "viridis", mode = "continuous", nodata = -9999)
  doc <- figure_project(fig, "fig")
  expect_equal(c(doc$version, doc$minReader), c(6L, 6L))
  by_kind <- function(kind) doc$geoSources[[which(vapply(doc$geoSources, `[[`, "", "kind") == kind)]]
  expect_equal(sort(vapply(doc$geoSources, `[[`, "", "kind")), c("raster", "vector"))
  expect_equal(by_kind("vector")$fingerprint, map_geo_fingerprint(f$poly))
  expect_equal(by_kind("vector")$files, I(basename(f$poly)))
  expect_equal(by_kind("raster")$summary$width, 60L)
  expect_null(by_kind("vector")$embedded, info = "项目文件不嵌入数据")
  m <- doc$panels[[2]]$project$map
  expect_equal(vapply(m$layers, `[[`, "", "type"), c("raster", "vector"))
  expect_equal(m$layers[[2]]$geo$source, by_kind("vector")$id)
  expect_equal(m$layers[[1]]$geo$source, by_kind("raster")$id)
  expect_equal(m$layers[[2]]$style$colorBy, "category")
  expect_equal(m$layers[[1]]$style$valuePalette, "viridis")
  expect_equal(m$layers[[1]]$style$nodata, -9999)
  expect_equal(m$layers[[1]]$style$range, I(c(0, 3000)))
  plain <- taijifigure() |> add_tree_panel(tree, id = "tree1")
  expect_equal(figure_project(plain, "p")$version, 5L, info = "没有 GIS 图层仍为版本 5")
  skip_if_not_installed("jsonlite")
  file <- tempfile(fileext = ".taijitree.gz")
  export_studio_project(fig, file)
  json <- jsonlite::fromJSON(rawToChar(memDecompress(readBin(file, "raw", file.size(file)), "gzip")), simplifyVector = FALSE)
  expect_equal(json$version, 6L)
  expect_lt(file.size(file), 60000)
  expect_true(normalizePath(f$dem, winslash = "/") %in% vapply(json$geoSources, `[[`, "", "path"))
})

test_that("show_webgl()：随图发送数据——小文件原样，大文件为缩减副本并注明", {
  skip_if_not_installed("jsonlite")
  f <- geo_files()
  tree <- taijitree(ape::read.tree(text = "((A,B),(C,D));"), verbose = FALSE) |> add_rectangular_tree()
  fig <- taijifigure() |> add_tree_panel(tree, id = "tree1") |> add_map_panel(id = "map1") |>
    add_map_vector_layer(f$noisy) |> add_map_raster_layer(f$big)
  whole <- figure_project(fig, "fig", embed = 50e6)
  pick <- function(doc, kind) doc$geoSources[[which(vapply(doc$geoSources, `[[`, "", "kind") == kind)]]
  v <- pick(whole, "vector")$embedded
  expect_null(v$derived)
  expect_true(all(c("noisy.shp", "noisy.dbf") %in% vapply(v$files, `[[`, "", "name")))
  expect_equal(jsonlite::base64_dec(v$files[[1]]$data), readBin(file.path(f$dir, v$files[[1]]$name), "raw", file.size(file.path(f$dir, v$files[[1]]$name))))
  r <- pick(whole, "raster")$embedded
  expect_null(r$derived)
  expect_equal(length(jsonlite::base64_dec(r$files[[1]]$data)), file.size(f$big), info = "小于限制时原文件原样发送")
  small <- figure_project(fig, "fig", embed = 400000)
  d <- pick(small, "raster")$embedded
  expect_equal(d$derived$kind, "aggregated")
  expect_gt(d$derived$factor, 1)
  tmp <- tempfile(fileext = ".tif")
  writeBin(jsonlite::base64_dec(d$files[[1]]$data), tmp)
  a <- terra::rast(tmp)
  expect_lte(file.size(tmp), 400000)
  expect_equal(terra::ncol(a), d$derived$width)
  expect_equal(as.vector(terra::ext(a)), as.vector(terra::ext(terra::rast(f$big))), info = "缩减副本覆盖同一范围")
  expect_equal(pick(whole, "raster")$fingerprint, map_geo_fingerprint(f$big), info = "记录的标识仍是原文件的")
  tiny <- figure_project(fig, "fig", embed = 60000)
  expect_equal(pick(tiny, "vector")$embedded$derived$kind, "simplified")
  sh <- tempfile("simplified-"); dir.create(sh)
  for (fl in pick(tiny, "vector")$embedded$files) writeBin(jsonlite::base64_dec(fl$data), file.path(sh, fl$name))
  simple <- terra::vect(file.path(sh, "noisy.shp"))
  expect_lt(nrow(terra::geom(simple)), 20001L)
  expect_equal(as.vector(terra::ext(simple)), as.vector(terra::ext(terra::vect(f$noisy))), tolerance = 0.01, info = "简化副本覆盖同一范围")
  expect_error(figure_project(fig, "fig", embed = 50), "too large")
  expect_null(pick(figure_project(fig, "fig"), "vector")$embedded)
  expect_s3_class(show_webgl(fig), "htmlwidget")
  expect_s3_class(show_webgl(fig, geo_embed = 0), "htmlwidget")
})

test_that("没有 terra 时给出明确提示，不影响其他功能", {
  f <- geo_files()
  local_mocked_bindings(map_geo_need_terra = function(fn) stop("`", fn, "` needs the 'terra' package", call. = FALSE))
  expect_error(geo_fig() |> add_map_vector_layer(f$poly), "needs the 'terra' package")
  expect_s3_class(geo_fig(), "taijifigure")
})
