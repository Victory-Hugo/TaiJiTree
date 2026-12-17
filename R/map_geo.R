#' Add a vector layer
#'
#' Overlay geographic features from a shapefile on a map panel.
#'
#' @param fig A `taijifigure` object.
#' @param file Shapefile path or ZIP archive containing one shapefile.
#' @param panel Target map panel ID or `NULL` for the last map panel.
#' @param name Layer name.
#' @param visible Whether to draw the layer.
#' @param crs Coordinate reference system for files without one.
#' @param encoding Attribute table character encoding.
#' @param color_by Color mapping, `"none"`, `"category"`, or `"value"`.
#' @param field Attribute column required for mapped colors, numeric for `"value"`.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param color Fixed feature color.
#' @param alpha Opacity between 0 and 1.
#' @param border_color Border color.
#' @param linewidth Line width.
#' @param shape Point symbol.
#' @param size Fixed symbol size.
#' @param legend_titles Named list of layer legend titles.
#' @param legend_hidden Use `"color"` to hide the color legend.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' file <- system.file("extdata", "sites.zip", package = "taijitree")
#' taijifigure() |> add_map_panel() |> add_map_vector_layer(file)
#'
#' @export
add_map_vector_layer <- function(fig, file, panel = NULL, name = NULL, visible = TRUE, crs = NULL, encoding = NULL,
                                 color_by = c("none", "category", "value"), field = NULL, palette = NULL,
                                 na_color = "#7F7F7F", color = "#DCE8F2", alpha = 1, border_color = "#8795a3",
                                 linewidth = 0.2, shape = c("circle", "triangle", "square", "diamond", "triangle_down"),
                                 size = 2, legend_titles = NULL, legend_hidden = NULL) {
  check_taijifigure(fig)
  map_geo_need_terra("add_map_vector_layer()")
  i <- map_target_panel(fig, panel)
  color_by <- match.arg(color_by)
  if (color_by != "none" && (!is.character(field) || length(field) != 1L)) stop("`color_by = \"", color_by, "\"` needs `field`.", call. = FALSE)
  style <- map_geo_vector_style(color_by, field, palette, na_color, color, alpha, border_color, linewidth, match.arg(shape), size)
  geo <- map_geo_describe(file, "vector", crs, encoding)
  if (color_by != "none" && !field %in% geo$summary$fields$name) {
    stop("`field` \"", field, "\" is not a column of the attribute table: ", paste(geo$summary$fields$name, collapse = ", "), ".", call. = FALSE)
  }
  if (color_by == "value" && geo$summary$fields$type[match(field, geo$summary$fields$name)] != "numeric") stop("`field` must be numeric for `color_by = \"value\"`.", call. = FALSE)
  map_add_geo_layer(fig, i, "vector", geo, style, name, visible, legend_titles, legend_hidden)
}

#' Add a raster layer
#'
#' Overlay a GeoTIFF on a map panel.
#'
#' @param fig A `taijifigure` object.
#' @param file GeoTIFF path.
#' @param panel Target map panel ID or `NULL` for the last map panel.
#' @param name Layer name.
#' @param visible Whether to draw the layer.
#' @param crs Coordinate reference system for files without one.
#' @param mode Raster display mode, `"auto"`, `"rgb"`, `"continuous"`, or
#'   `"categorical"`.
#' @param bands One band index or three indices in red, green, blue order.
#' @param range Lower and upper bounds of the continuous color scale.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param alpha Opacity between 0 and 1.
#' @param resample Resampling method, `"auto"`, `"nearest"`, or `"bilinear"`.
#' @param nodata Value to treat as missing.
#' @param legend_titles Named list of layer legend titles.
#' @param legend_hidden Use `"color"` to hide the color legend.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' file <- system.file("extdata", "sites.tif", package = "taijitree")
#' taijifigure() |> add_map_panel() |> add_map_raster_layer(file)
#'
#' @export
add_map_raster_layer <- function(fig, file, panel = NULL, name = NULL, visible = TRUE, crs = NULL,
                                 mode = c("auto", "rgb", "continuous", "categorical"), bands = NULL, range = NULL,
                                 palette = NULL, alpha = 1, resample = c("auto", "nearest", "bilinear"), nodata = NULL,
                                 legend_titles = NULL, legend_hidden = NULL) {
  check_taijifigure(fig)
  map_geo_need_terra("add_map_raster_layer()")
  i <- map_target_panel(fig, panel)
  style <- map_geo_raster_style(match.arg(mode), bands, range, palette, alpha, match.arg(resample), nodata)
  geo <- map_geo_describe(file, "raster", crs, NULL)
  if (!is.null(style$bands) && any(style$bands > geo$summary$bands)) {
    stop("`bands` asks for band ", max(style$bands), " but the file has ", geo$summary$bands, ".", call. = FALSE)
  }
  map_add_geo_layer(fig, i, "raster", geo, style, name, visible, legend_titles, legend_hidden)
}

# ---- Layers ---------------------------------------------------------------------------------------------------------

map_geo_need_terra <- function(fn) {
  if (!requireNamespace("terra", quietly = TRUE)) {
    stop("`", fn, "` needs the 'terra' package; install it with install.packages(\"terra\").", call. = FALSE)
  }
}

map_target_panel <- function(fig, panel) {
  maps <- which(vapply(fig$panels, function(p) identical(p$type, "map"), logical(1)))
  if (!length(maps)) stop("The figure has no map panel; add one with `add_map_panel()`.", call. = FALSE)
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  i <- if (is.null(panel)) maps[length(maps)] else match(panel, ids)
  if (is.na(i) || !i %in% maps) stop("`panel` must be the id of a map panel: ", paste(ids[maps], collapse = ", "), ".", call. = FALSE)
  i
}

map_add_geo_layer <- function(fig, i, type, geo, style, name, visible, legend_titles, legend_hidden) {
  if (!is.null(name) && (!is.character(name) || length(name) != 1L)) stop("`name` must be a single string.", call. = FALSE)
  if (!is.null(legend_hidden) && !all(legend_hidden %in% "color")) stop("`legend_hidden` takes \"color\".", call. = FALSE)
  if (!is.null(legend_titles) && (is.null(names(legend_titles)) || !all(names(legend_titles) %in% "color"))) {
    stop("`legend_titles` must be named by \"color\".", call. = FALSE)
  }
  p <- fig$panels[[i]]
  have <- vapply(p$layers, `[[`, character(1), "id")
  k <- 1L
  while (paste0("layer", k) %in% have) k <- k + 1L
  l <- list(id = paste0("layer", k), type = type, glyph = NULL, name = name, visible = isTRUE(visible), geo = geo, style = style,
            legend = list(hidden = as.character(legend_hidden),
                          titles = if (length(legend_titles)) lapply(legend_titles, as.character) else stats::setNames(list(), character(0))))
  fig$panels[[i]]$layers <- c(list(l), p$layers)
  fig
}

map_is_geo <- function(l) !is.null(l$geo)

# Defaults of a vector layer (VECTOR_STYLE in Studio).
map_geo_vector_style <- function(color_by, field, palette, na_color, color, alpha, border_color, linewidth, shape, size) {
  validate_palette(palette)
  num <- function(v, name, lo, hi) {
    if (!is.numeric(v) || length(v) != 1L || is.na(v)) stop("`", name, "` must be a single number.", call. = FALSE)
    min(hi, max(lo, v))
  }
  hex <- function(v, name) {
    if (!is.character(v) || length(v) != 1L || is.na(v)) stop("`", name, "` must be a single colour.", call. = FALSE)
    webgl_hex(v)
  }
  pal <- if (is.null(palette)) NULL else if (length(palette) == 1L && is.null(names(palette))) palette else webgl_palette(palette)
  list(color = hex(color, "color"), alpha = num(alpha, "alpha", 0, 1), border = hex(border_color, "border_color"),
       linewidth = num(linewidth, "linewidth", 0, 5), shape = shape, size = num(size, "size", 0.1, 50), colorBy = color_by,
       field = if (color_by == "none") NULL else field,
       palette = if (color_by == "category") pal, valuePalette = if (color_by == "value") pal, naColor = hex(na_color, "na_color"))
}

map_geo_raster_style <- function(mode, bands, range, palette, alpha, resample, nodata) {
  validate_palette(palette)
  if (!is.null(bands)) {
    if (!is.numeric(bands) || !length(bands) %in% c(1L, 3L) || any(is.na(bands)) || any(bands < 1) || any(bands != round(bands))) {
      stop("`bands` must be one band number or three (red, green, blue).", call. = FALSE)
    }
    bands <- as.integer(bands)
  }
  if (!is.null(range) && (!is.numeric(range) || length(range) != 2L || anyNA(range) || range[1] >= range[2])) {
    stop("`range` must be two numbers, the lower first.", call. = FALSE)
  }
  if (!is.numeric(alpha) || length(alpha) != 1L || is.na(alpha)) stop("`alpha` must be a single number.", call. = FALSE)
  if (!is.null(nodata) && (!is.numeric(nodata) || length(nodata) != 1L || is.na(nodata))) stop("`nodata` must be a single number.", call. = FALSE)
  pal <- if (is.null(palette)) NULL else if (length(palette) == 1L && is.null(names(palette))) palette else webgl_palette(palette)
  # The palette belongs to the scale the mode (or, in "auto", the file) uses; "auto" keeps it for both.
  list(mode = mode, bands = bands, range = if (!is.null(range)) as.numeric(range),
       palette = if (mode != "continuous") pal, valuePalette = if (mode != "categorical" && !is_level_palette_value(pal)) pal,
       alpha = min(1, max(0, alpha)), resample = resample, nodata = if (!is.null(nodata)) as.numeric(nodata))
}

is_level_palette_value <- function(p) is.list(p) && !is.null(names(p)) || (is.character(p) && !is.null(names(p)))

# ---- Files ----------------------------------------------------------------------------------------------------------

# Checksum of a file as Studio computes it: Adler-32 of the first and last 64 KiB, with the size ("<size>-<hex>").
map_geo_fingerprint <- function(path) {
  size <- file.size(path)
  part <- 65536
  con <- file(path, "rb")
  on.exit(close(con))
  head <- readBin(con, "raw", min(part, size))
  tail_start <- max(min(part, size), size - part)
  seek(con, tail_start)
  tail <- readBin(con, "raw", size - tail_start)
  bytes <- as.numeric(c(head, tail))
  n <- length(bytes)
  a <- (1 + sum(bytes)) %% 65521
  b <- (n + sum(bytes * (n - seq_len(n) + 1))) %% 65521
  sprintf("%.0f-%04x%04x", size, as.integer(b), as.integer(a))
}

map_geo_source_path <- function(file) {
  if (!is.character(file) || length(file) != 1L || is.na(file) || !nzchar(file)) stop("`file` must be a single file path.", call. = FALSE)
  if (!file.exists(file)) stop("File not found: ", file, call. = FALSE)
  normalizePath(file, winslash = "/", mustWork = TRUE)
}

# The path terra reads: a .zip is read through GDAL's virtual file system.
map_geo_read_path <- function(path) if (grepl("\\.zip$", path, ignore.case = TRUE)) paste0("/vsizip/", path) else path

map_geo_crs_info <- function(crs_text) {
  if (!nzchar(crs_text)) return(list(kind = "none", name = NA_character_, epsg = NA_integer_))
  d <- terra::crs(crs_text, describe = TRUE)
  list(kind = if (isTRUE(terra::is.lonlat(terra::rast(crs = crs_text), perhaps = FALSE))) "geographic" else "projected",
       name = if (!is.na(d$name)) d$name else NA_character_, epsg = suppressWarnings(as.integer(d$code)))
}

# Metadata of a geographic file: what the layer records and what Studio shows. Only headers are read.
map_geo_describe <- function(file, kind, crs, encoding) {
  path <- map_geo_source_path(file)
  is_zip <- grepl("\\.zip$", path, ignore.case = TRUE)
  if (kind == "vector") {
    if (!is.null(encoding) && (!is.character(encoding) || length(encoding) != 1L)) stop("`encoding` must be a single string.", call. = FALSE)
    opts <- if (!is.null(encoding)) paste0("ENCODING=", toupper(encoding))
    x <- tryCatch(suppressWarnings(terra::vect(map_geo_read_path(path), proxy = TRUE, opts = opts)), error = function(e) stop("Cannot read '", basename(path), "' as a shapefile: ", conditionMessage(e), call. = FALSE))
    declared <- terra::crs(x)
    summary <- list(geometry = switch(terra::geomtype(x), points = "point", lines = "line", polygons = "polygon", terra::geomtype(x)),
                    n = nrow(x), fields = map_geo_fields(x), encoding = encoding)
    extent <- map_geo_lonlat_extent(terra::ext(x), declared, crs)
    shp <- if (is_zip) NULL else sub("\\.[^.]*$", ".shp", path)
    fp <- if (!is.null(shp) && file.exists(shp)) map_geo_fingerprint(shp) else NULL
    size <- if (!is.null(fp)) file.size(shp) else file.size(path)
  } else {
    r <- tryCatch(suppressWarnings(terra::rast(path)), error = function(e) stop("Cannot read '", basename(path), "' as a raster: ", conditionMessage(e), call. = FALSE))
    # terra gives a file without a coordinate system a guessed one; the file's own statement is what counts.
    declared <- if (any(grepl("Coordinate System is", terra::describe(path), fixed = TRUE))) terra::crs(r) else ""
    dt <- terra::datatype(r)[1]
    dtype <- c(INT1U = "uint8", INT1S = "int8", INT2U = "uint16", INT2S = "int16", INT4U = "uint32", INT4S = "int32", FLT4S = "float32", FLT8S = "float64")[[dt]]
    summary <- list(width = terra::ncol(r), height = terra::nrow(r), bands = terra::nlyr(r), dtype = dtype, nodata = NULL)
    extent <- map_geo_lonlat_extent(terra::ext(r), declared, crs)
    fp <- map_geo_fingerprint(path)
    size <- file.size(path)
  }
  if (!nzchar(declared) && is.null(crs)) {
    stop("'", basename(path), "' declares no coordinate system, so it is not taken to be longitude and latitude. State it with `crs`, e.g. crs = \"EPSG:4326\".", call. = FALSE)
  }
  if (nzchar(declared) && !is.null(crs)) warning("'", basename(path), "' declares a coordinate system; `crs` is ignored.", call. = FALSE)
  crs_text <- if (nzchar(declared)) declared else map_geo_check_crs(crs)
  info <- map_geo_crs_info(crs_text)
  list(kind = kind, path = path, name = sub("\\.[^.]*$", "", basename(path)), files = basename(path), size = size,
       fingerprint = fp, crs = info, crs_text = crs_text, assumed_crs = if (!nzchar(declared)) crs, encoding = encoding,
       extent = extent, summary = summary)
}

# Names and types ("numeric" or "character") of the attribute columns, from the first record.
map_geo_fields <- function(x) {
  first <- terra::values(terra::query(x, n = 1))
  type <- vapply(first, function(v) if (is.numeric(v) || is.logical(v)) "numeric" else "character", "")
  data.frame(name = names(x), type = unname(type[names(x)]), stringsAsFactors = FALSE)
}

map_geo_check_crs <- function(crs) {
  if (!is.character(crs) || length(crs) != 1L || is.na(crs)) stop("`crs` must be a single string such as \"EPSG:4326\".", call. = FALSE)
  ok <- tryCatch(nzchar(terra::crs(crs)), error = function(e) FALSE)
  if (!ok) stop("`crs` \"", crs, "\" is not a valid coordinate system.", call. = FALSE)
  terra::crs(crs)
}

# Longitude/latitude box [xmin, ymin, xmax, ymax] of an extent given in a file's coordinate system.
map_geo_lonlat_extent <- function(e, declared, crs) {
  text <- if (nzchar(declared)) declared else if (!is.null(crs)) map_geo_check_crs(crs) else return(NULL)
  box <- c(e[1], e[3], e[2], e[4])
  if (isTRUE(terra::is.lonlat(terra::rast(crs = text), perhaps = FALSE))) return(as.numeric(box))
  s <- seq(0, 1, length.out = 21)
  edge <- rbind(cbind(box[1] + (box[3] - box[1]) * s, box[2]), cbind(box[1] + (box[3] - box[1]) * s, box[4]),
                cbind(box[1], box[2] + (box[4] - box[2]) * s), cbind(box[3], box[2] + (box[4] - box[2]) * s))
  p <- terra::project(edge, from = text, to = "EPSG:4326")
  p <- p[is.finite(p[, 1]) & is.finite(p[, 2]), , drop = FALSE]
  if (!nrow(p)) return(NULL)
  c(min(p[, 1]), min(p[, 2]), max(p[, 1]), max(p[, 2]))
}

# ---- Geometry -------------------------------------------------------------------------------------------------------

# The extent in the file's coordinate system of a longitude/latitude box, for reading only the part of a file the map shows.
map_geo_file_extent <- function(geo, box) {
  if (identical(geo$crs$kind, "geographic")) return(terra::ext(box[1], box[3], box[2], box[4]))
  s <- seq(0, 1, length.out = 21)
  edge <- rbind(cbind(box[1] + (box[3] - box[1]) * s, box[2]), cbind(box[1] + (box[3] - box[1]) * s, box[4]),
                cbind(box[1], box[2] + (box[4] - box[2]) * s), cbind(box[3], box[2] + (box[4] - box[2]) * s))
  p <- terra::project(edge, from = "EPSG:4326", to = geo$crs_text)
  p <- p[is.finite(p[, 1]) & is.finite(p[, 2]), , drop = FALSE]
  if (!nrow(p)) return(NULL)
  terra::ext(min(p[, 1]), max(p[, 1]), min(p[, 2]), max(p[, 2]))
}

# Vertices past which a vector layer is simplified for drawing (in drawing units, never in the data).
map_geo_simplify_above <- 500000L

# Features of a vector layer as longitude/latitude: list(kind, geom = terra::geom() data frame (geom, part, x, y, hole), attrs).
# `box` (longitude/latitude, or NULL) limits the read to features that can fall in the map; `tol` is the vertex merge
# distance in degrees.
map_geo_read_vector <- function(geo, box = NULL, tol = 0) {
  opts <- if (!is.null(geo$encoding)) paste0("ENCODING=", toupper(geo$encoding))
  read <- map_geo_read_path(geo$path)
  filter <- if (!is.null(box) && geo$summary$n > 20000L) map_geo_file_extent(geo, box)
  x <- terra::vect(read, extent = filter, opts = opts)
  if (nzchar(geo$assumed_crs %||% "")) terra::crs(x) <- geo$crs_text
  if (!identical(geo$crs$kind, "geographic")) x <- terra::project(x, "EPSG:4326")
  attrs <- terra::values(x)
  if (tol > 0 && nrow(x) && geo$summary$geometry != "point" && nrow(terra::geom(x)) > map_geo_simplify_above) {
    x <- terra::simplifyGeom(x, tolerance = tol, preserveTopology = TRUE)
  }
  list(kind = geo$summary$geometry, geom = terra::geom(x, df = TRUE), attrs = attrs)
}

# The rings of the features of map_geo_read_vector() as list(feature = list(ring = matrix of longitude, latitude)); `rows`
# limits them to the features (their numbers in the file's order after the extent filter) that are named.
map_geo_rings <- function(x, rows = NULL) {
  g <- x$geom
  if (!is.null(rows)) g <- g[g$geom %in% rows, , drop = FALSE]
  by <- split(seq_len(nrow(g)), g$geom)
  rings <- lapply(by, function(r) {
    d <- g[r, , drop = FALSE]
    key <- paste(d$part, d$hole)
    lapply(split(seq_len(nrow(d)), factor(key, levels = unique(key))), function(k) cbind(d$x[k], d$y[k]))
  })
  stats::setNames(unname(rings), names(by))
}

# A polyline cut where it crosses the edge of the map, as splitLine() in Studio.
map_split_line <- function(r, lon0) {
  x <- map_wrap(r[, 1], lon0)
  y <- r[, 2]
  pieces <- list()
  cur <- cbind(x[1], y[1])
  for (i in seq_along(x)[-1]) {
    if (abs(x[i] - x[i - 1]) > 180) {
      edge_out <- if (x[i - 1] > 0) 180 else -180
      dx <- x[i] + (if (x[i - 1] > 0) 360 else -360) - x[i - 1]
      ye <- y[i - 1] + (y[i] - y[i - 1]) * (if (dx == 0) 0 else (edge_out - x[i - 1]) / dx)
      cur <- rbind(cur, c(edge_out, ye))
      pieces[[length(pieces) + 1L]] <- cur
      cur <- cbind(-edge_out, ye)
    }
    cur <- rbind(cur, c(x[i], y[i]))
  }
  pieces[[length(pieces) + 1L]] <- cur
  Filter(function(p) nrow(p) >= 2L, pieces)
}

# Rings of a feature around `lon0`: pieces of the map's edge for polygons and lines, the wrapped position for points.
map_geo_feature_pieces <- function(rings, kind, lon0) {
  out <- list()
  for (r in rings) {
    if (kind == "point") {
      out[[length(out) + 1L]] <- cbind(map_wrap(r[, 1], lon0), r[, 2])
      next
    }
    lo <- min(r[, 1]); hi <- max(r[, 1])
    if (lo >= lon0 - 180 && hi <= lon0 + 180) {
      out[[length(out) + 1L]] <- cbind(r[, 1] - lon0, r[, 2])
    } else if (kind == "polygon") {
      for (piece in map_shift_ring(r, lon0, always = TRUE)) out[[length(out) + 1L]] <- piece
    } else {
      for (piece in map_split_line(r, lon0)) out[[length(out) + 1L]] <- piece
    }
  }
  out
}

# ---- Colours and legends ---------------------------------------------------------------------------------------------

map_geo_categories <- function(values) {
  v <- ifelse(is.na(values) | values == "", "NA", as.character(values))
  lv <- unique(v)
  lv <- c(map_sort(lv[lv != "NA"]), if ("NA" %in% lv) "NA")
  list(values = v, levels = lv)
}

# Colour of each feature of a vector layer and the colour legend (NULL for one colour), as Studio's vectorColors().
map_geo_vector_colors <- function(l, attrs, title) {
  st <- l$style
  if (st$colorBy == "none" || is.null(st$field) || !st$field %in% names(attrs)) return(list(colors = NULL, legend = NULL))
  col <- attrs[[st$field]]
  if (st$colorBy == "category") {
    cats <- map_geo_categories(col)
    cols <- map_category_colors(cats$levels, st$palette, st$naColor)
    return(list(colors = unname(cols[cats$values]),
                legend = list(field = "color", title = title, kind = "discrete", glyph = "square", labels = cats$levels, colors = unname(cols), alpha = st$alpha)))
  }
  v <- suppressWarnings(as.numeric(col))
  ok <- is.finite(v)
  if (!any(ok)) return(list(colors = rep(st$naColor, length(v)), legend = NULL))
  lo <- min(v[ok]); hi <- max(v[ok])
  t <- if (hi > lo) (v - lo) / (hi - lo) else rep(0.5, length(v))
  cols <- ifelse(ok, map_ramp(st$valuePalette, ifelse(ok, t, 0)), st$naColor)
  list(colors = cols, legend = list(field = "color", title = title, kind = "continuous", lo = lo, hi = hi, ramp = map_ramp(st$valuePalette, seq(0, 1, length.out = 64))))
}

map_geo_title <- function(l) l$legend$titles$color %||% (if (identical(l$type, "vector") && !is.null(l$style$field)) l$style$field else l$name %||% l$geo$name)

# Legends of a geographic layer (hidden ones left out), in the form map_legend_items() takes.
map_geo_check_file <- function(l) {
  if (!file.exists(l$geo$path)) stop("The data file of layer '", l$name %||% l$geo$name, "' is missing: ", l$geo$path, call. = FALSE)
}

map_geo_legends <- function(l) {
  map_geo_check_file(l)
  lg <- if (identical(l$type, "vector")) {
    if (identical(l$style$colorBy, "none")) NULL else map_geo_vector_legend(l)
  } else map_geo_raster_legend(l)
  if (is.null(lg) || "color" %in% l$legend$hidden) return(list())
  list(lg)
}

map_geo_vector_legend <- function(l) {
  x <- map_geo_read_vector(l$geo)
  map_geo_vector_colors(l, x$attrs, map_geo_title(l))$legend
}

# ---- Rasters --------------------------------------------------------------------------------------------------------

# Longitude (around the central meridian) and latitude of projected positions: the inverse of map_project() for the four
# projections, NA outside the outline of the map, as INVERSE_PROJECTIONS in Studio.
map_unproject <- function(x, y, projection) {
  rad <- pi / 180
  out <- function(lon, lat, ok) { lon[!ok] <- NA_real_; lat[!ok] <- NA_real_; list(lon = lon, lat = lat) }
  switch(projection,
    mercator = out(x / rad, (2 * atan(exp(y)) - pi / 2) / rad, abs(x) <= pi + 1e-12),
    equal_earth = {
      m <- sqrt(3) / 2
      a <- c(1.340264, -0.081106, 0.000893, 0.003796)
      lmax <- asin(m)
      ymax <- lmax * (a[1] + a[2] * lmax^2 + lmax^6 * (a[3] + a[4] * lmax^2))
      ok <- abs(y) <= ymax
      l <- y
      for (k in 1:20) {
        l2 <- l * l; l6 <- l2^3
        f <- l * (a[1] + a[2] * l2 + l6 * (a[3] + a[4] * l2)) - y
        d <- a[1] + 3 * a[2] * l2 + l6 * (7 * a[3] + 9 * a[4] * l2)
        l <- l - f / d
      }
      l2 <- l * l; l6 <- l2^3
      d <- a[1] + 3 * a[2] * l2 + l6 * (7 * a[3] + 9 * a[4] * l2)
      lon <- x * m * d / cos(l) / rad
      out(lon, asin(pmin(1, pmax(-1, sin(l) / m))) / rad, ok & abs(lon) <= 180 + 1e-9)
    },
    natural_earth = {
      c0 <- c(1.007226, 0.015085, -0.044475, 0.028874, -0.005916)
      fy <- function(p) { p2 <- p * p; p * (c0[1] + p2 * (c0[2] + p2 * p2 * (c0[3] + c0[4] * p2 + c0[5] * p2 * p2))) }
      ok <- abs(y) <= fy(pi / 2)
      p <- y
      for (k in 1:30) {
        p2 <- p * p; p6 <- p2^3
        d <- c0[1] + 3 * c0[2] * p2 + p6 * (7 * c0[3] + 9 * c0[4] * p2 + 11 * c0[5] * p2 * p2)
        p <- p - (fy(p) - y) / d
      }
      p2 <- p * p; p4 <- p2 * p2
      fx <- 0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))
      lon <- x / fx / rad
      out(lon, p / rad, ok & abs(lon) <= 180 + 1e-9 & abs(p) <= pi / 2 + 1e-9)
    },
    out(x / rad, y / rad, abs(x) <= pi + 1e-12 & abs(y) <= pi / 2 + 1e-12)
  )
}

# GDAL keeps recently read blocks in a cache of 5% of the memory by default; for reading rasters here it is limited
# (`options(taijitree.gdal_cache_mb)`, 256 MB by default) and put back afterwards. Returns the previous size.
map_geo_gdal_cache <- function() {
  old <- terra::gdalCache()
  terra::gdalCache(getOption("taijitree.gdal_cache_mb", 256))
  old
}

# What a raster layer shows: the mode, bands, classes and range from the layer's style and a coarse sample of the file
# (at most about two million cells, read by GDAL from overviews or by regular sampling), as Studio's
# rasterRequestStyle(): list(mode, bands, lo, hi, classes, colors, sample).
map_geo_raster_resolve <- function(l) {
  old_cache <- map_geo_gdal_cache()
  on.exit(terra::gdalCache(old_cache), add = TRUE)
  st <- l$style
  r <- terra::rast(l$geo$path)
  nl <- terra::nlyr(r)
  s <- terra::spatSample(r, 2^21, method = "regular", as.raster = TRUE)
  has_table <- isTRUE(terra::has.colors(r)[1])
  int <- all(terra::datatype(r) %in% c("INT1U", "INT1S", "INT2U", "INT2S", "INT4U", "INT4S"))
  nodata <- st$nodata
  value <- function(b) {
    v <- as.numeric(terra::values(s[[b]], mat = FALSE))
    if (!is.null(nodata)) v[v == nodata] <- NA
    v[is.finite(v)]
  }
  suggest <- if (has_table) "categorical" else if (nl >= 3L && all(terra::datatype(r)[1:3] == "INT1U")) "rgb" else "continuous"
  if (suggest == "continuous" && nl == 1L && int) {
    u <- unique(value(1L))
    if (length(u) <= 64L) suggest <- "categorical"
  }
  mode <- if (st$mode == "auto") suggest else st$mode
  bands <- st$bands %||% (if (mode == "rgb") 1:3 else if (suggest == "rgb") 1L else 1L)
  if (mode == "rgb" && length(bands) != 3L) bands <- 1:3
  if (mode != "rgb") bands <- bands[1]
  if (mode == "rgb" && nl < 3L) { warning("The raster has fewer than 3 bands; shown as a continuous layer.", call. = FALSE); mode <- "continuous"; bands <- 1L }
  if (any(bands > nl)) { warning("Band ", max(bands), " is not in the file; band 1 is shown.", call. = FALSE); bands <- 1L }
  v <- value(bands[1])
  out <- list(mode = mode, bands = bands, sample = s, lo = NA_real_, hi = NA_real_, classes = NULL, colors = NULL)
  if (mode == "continuous") {
    out$lo <- st$range[1] %||% (if (length(v)) min(v) else NA_real_)
    out$hi <- st$range[2] %||% (if (length(v)) max(v) else NA_real_)
    out$palette <- if (is.null(st$valuePalette)) st$palette else st$valuePalette
  } else if (mode == "categorical") {
    cls <- sort(unique(v))
    if (length(cls) > 256L) { warning("More than 256 distinct values; use a continuous scale.", call. = FALSE); cls <- cls[0] }
    out$classes <- cls
    ct <- if (has_table) terra::coltab(r)[[1]] else NULL
    out$colors <- if (is.null(st$palette) && !is.null(ct)) {
      vapply(cls, function(c) { k <- ct[ct$value == c, ]; if (nrow(k)) grDevices::rgb(k$red[1], k$green[1], k$blue[1], maxColorValue = 255) else "#7F7F7F" }, "")
    } else unname(map_category_colors(as.character(cls), if (is.null(st$palette)) NULL else st$palette, "#7F7F7F")[as.character(cls)])
  } else if (mode == "rgb" && !all(terra::datatype(r)[1:3] == "INT1U")) {
    out$lo <- st$range[1] %||% min(vapply(bands, function(b) min(value(b)), 0))
    out$hi <- st$range[2] %||% max(vapply(bands, function(b) max(value(b)), 0))
  }
  out
}

map_geo_raster_legend <- function(l) {
  rs <- map_geo_raster_resolve(l)
  title <- map_geo_title(l)
  if (rs$mode == "continuous" && is.finite(rs$lo) && is.finite(rs$hi)) {
    return(list(field = "color", title = title, kind = "continuous", lo = rs$lo, hi = rs$hi, ramp = map_ramp(rs$palette, seq(0, 1, length.out = 64))))
  }
  if (rs$mode == "categorical" && length(rs$classes)) {
    return(list(field = "color", title = title, kind = "discrete", glyph = "square", labels = as.character(rs$classes), colors = rs$colors, alpha = 1))
  }
  NULL
}

# Pixels of a raster layer for the map shown by `ctx`, as an array [height, width, 4] of 0-255 integers (NULL when the
# raster is outside the map): the pixels are placed by the inverse of the projection, and only the part of the file the map
# shows is read, resampled to the drawing's resolution.
map_geo_raster_pixels <- function(l, ctx) {
  old_cache <- map_geo_gdal_cache()
  on.exit(terra::gdalCache(old_cache), add = TRUE)
  geo <- l$geo
  st <- l$style
  rs <- map_geo_raster_resolve(l)
  dpi <- getOption("taijitree.raster_dpi", 300)
  cap <- getOption("taijitree.raster_max_pixels", 1e7)
  W <- max(1L, as.integer(ceiling(ctx$vp_w * dpi)))
  H <- max(1L, as.integer(ceiling(ctx$vp_h * dpi)))
  if (W * H > cap) {
    k <- sqrt(cap / (W * H))
    W <- max(1L, as.integer(floor(W * k))); H <- max(1L, as.integer(floor(H * k)))
    warning("The raster layer is drawn at ", W, " x ", H, " pixels (option taijitree.raster_max_pixels).", call. = FALSE)
  }
  geographic <- identical(geo$crs$kind, "geographic")
  ext <- as.vector(terra::ext(terra::rast(geo$path)))
  names(ext) <- NULL
  # File coordinates of output pixels (columns `i`, rows `j`, counted from the top): NA outside the projection.
  at <- function(i, j) {
    xin <- (i - 0.5) / W * ctx$vp_w
    yin <- ctx$vp_h - (j - 0.5) / H * ctx$vp_h
    px <- ctx$cx + (xin - ctx$vp_w / 2) / ctx$s
    py <- ctx$cy + (yin - ctx$vp_h / 2) / ctx$s
    g <- map_unproject(px, py, ctx$projection)
    lon <- map_wrap(g$lon + ctx$lon0)
    if (geographic) {
      if (ext[2] > 180) lon <- ifelse(lon < ext[1], lon + 360, lon)
      if (ext[1] < -180) lon <- ifelse(lon > ext[2], lon - 360, lon)
      cbind(lon, g$lat)
    } else {
      ok <- is.finite(lon) & is.finite(g$lat)
      m <- matrix(NA_real_, length(lon), 2L)
      if (any(ok)) m[ok, ] <- terra::project(cbind(lon[ok], g$lat[ok]), from = "EPSG:4326", to = geo$crs_text)
      m
    }
  }
  # Pass 1: the part of the file the map shows and the file units per output pixel, on a coarse grid.
  step <- max(1L, as.integer(round(min(W, H) / 48)))
  gi <- unique(c(seq(1L, W, by = step), W)); gj <- unique(c(seq(1L, H, by = step), H))
  grid <- expand.grid(i = gi, j = gj)
  xy <- at(grid$i, grid$j)
  inside <- is.finite(xy[, 1]) & is.finite(xy[, 2]) & xy[, 1] >= ext[1] & xy[, 1] <= ext[2] & xy[, 2] >= ext[3] & xy[, 2] <= ext[4]
  if (!any(inside)) return(NULL)
  mx <- matrix(xy[, 1], length(gi)); my <- matrix(xy[, 2], length(gi))
  gap <- c(sqrt(diff(mx)^2 + diff(my)^2) / diff(gi), t(sqrt(diff(t(mx))^2 + diff(t(my))^2) / diff(gj)))
  need <- stats::median(gap[is.finite(gap)])
  pad <- max(gap[is.finite(gap)]) * step
  bbox <- c(max(ext[1], min(xy[inside, 1]) - pad), min(ext[2], max(xy[inside, 1]) + pad), max(ext[3], min(xy[inside, 2]) - pad), min(ext[4], max(xy[inside, 2]) + pad))
  r <- terra::rast(geo$path)[[rs$bands]]
  rc <- terra::crop(r, terra::ext(bbox[1], bbox[2], bbox[3], bbox[4]), snap = "out")
  native <- terra::res(rc)[1]
  budget <- max(4 * W * H, 1e6)
  res <- max(need, native)
  while (((bbox[2] - bbox[1]) / res) * ((bbox[4] - bbox[3]) / res) > budget) res <- res * 1.25
  continuous <- rs$mode != "categorical"
  bilinear <- continuous && (st$resample == "bilinear" || (st$resample == "auto"))
  if (res > native * 1.0001) {
    template <- terra::rast(terra::ext(rc), resolution = res, crs = terra::crs(rc))
    rc <- terra::resample(rc, template, method = if (continuous) "average" else "near")
  }
  out <- array(0L, c(H, W, 4L))
  # Rows of output pixels per extraction: terra needs about a kilobyte per point for a bilinear extraction.
  chunk <- max(1L, as.integer(floor(1e5 / W)))
  lut <- if (rs$mode == "continuous") grDevices::col2rgb(grDevices::colorRampPalette(if (is.null(rs$palette)) taijitree_continuous_palette() else validate_palette(if (is.list(rs$palette)) unlist(rs$palette) else rs$palette))(256)) else NULL
  cls_rgb <- if (rs$mode == "categorical") grDevices::col2rgb(rs$colors) else NULL
  for (j0 in seq(1L, H, by = chunk)) {
    js <- j0:min(H, j0 + chunk - 1L)
    g <- expand.grid(i = seq_len(W), j = js)
    p <- at(g$i, g$j)
    ok <- is.finite(p[, 1]) & is.finite(p[, 2]) & p[, 1] >= bbox[1] & p[, 1] <= bbox[2] & p[, 2] >= bbox[3] & p[, 2] <= bbox[4]
    if (!any(ok)) next
    where <- p[ok, , drop = FALSE]
    v <- as.matrix(terra::extract(rc, where, method = if (bilinear) "bilinear" else "simple"))
    # A cell without a value stays without one: interpolation never fills NoData (terra's bilinear would).
    if (bilinear) v[is.na(as.matrix(terra::extract(rc, where, method = "simple")))] <- NA
    if (!is.null(st$nodata)) v[v == st$nodata] <- NA
    rgb <- matrix(0, nrow(v), 3L); a <- rep(0, nrow(v))
    if (rs$mode == "continuous") {
      t <- if (rs$hi > rs$lo) (v[, 1] - rs$lo) / (rs$hi - rs$lo) else rep(0.5, nrow(v))
      k <- round(pmin(1, pmax(0, t)) * 255) + 1L
      good <- is.finite(v[, 1])
      rgb[good, ] <- t(lut[, k[good], drop = FALSE]); a[good] <- 255
    } else if (rs$mode == "categorical") {
      k <- match(v[, 1], rs$classes)
      known <- !is.na(k)
      rgb[known, ] <- t(cls_rgb[, k[known], drop = FALSE]); a[known] <- 255
      other <- is.finite(v[, 1]) & !known
      rgb[other, ] <- 127; a[other] <- 255
    } else {
      eight <- all(terra::datatype(r)[1:3] == "INT1U")
      scaled <- if (eight) v[, 1:3, drop = FALSE] else (v[, 1:3, drop = FALSE] - rs$lo) / (rs$hi - rs$lo) * 255
      rgb <- matrix(pmin(255, pmax(0, scaled)), ncol = 3L)
      good <- stats::complete.cases(v[, 1:3, drop = FALSE])
      a[good] <- 255
      rgb[!good, ] <- 0
    }
    idx <- which(ok)
    ii <- g$i[idx]; jj <- g$j[idx]
    out[cbind(jj, ii, 1L)] <- as.integer(round(rgb[, 1]))
    out[cbind(jj, ii, 2L)] <- as.integer(round(rgb[, 2]))
    out[cbind(jj, ii, 3L)] <- as.integer(round(rgb[, 3]))
    out[cbind(jj, ii, 4L)] <- as.integer(round(a * st$alpha))
  }
  out
}

# ---- Drawing --------------------------------------------------------------------------------------------------------

# Draws a vector or raster layer in the map viewport; `ctx` carries what figure_draw_map() knows of the view.
map_geo_draw <- function(l, ctx) {
  map_geo_check_file(l)
  if (identical(l$type, "raster")) {
    px <- map_geo_raster_pixels(l, ctx)
    if (is.null(px)) return(invisible())
    img <- grDevices::as.raster(px / 255)
    grid::grid.raster(img, x = grid::unit(0, "npc"), y = grid::unit(0, "npc"), width = grid::unit(1, "npc"), height = grid::unit(1, "npc"),
                      just = c("left", "bottom"), interpolate = FALSE)
    return(invisible())
  }
  map_geo_draw_vector(l, ctx)
}

map_geo_draw_vector <- function(l, ctx) {
  st <- l$style
  tol_deg <- 0.1 / (ctx$s * 96) * 180 / pi
  x <- map_geo_read_vector(l$geo, ctx$box, tol_deg)
  g <- x$geom
  nf <- nrow(x$attrs)
  if (!nrow(g)) return(invisible())
  marks <- map_geo_vector_colors(l, x$attrs, map_geo_title(l))
  fill <- grDevices::adjustcolor(if (is.null(marks$colors)) rep(st$color, nf) else marks$colors, alpha.f = st$alpha)
  lwd <- st$linewidth * ggplot2::.pt * 72 / 72.27
  n <- nrow(g)
  # Rings are numbered along the vertex table; the longitude is taken around the central meridian. A ring whose longitudes
  # jump across the edge of the map is cut there (map_geo_feature_pieces); all the others are projected in one go.
  ring <- cumsum(c(TRUE, g$geom[-1] != g$geom[-n] | g$part[-1] != g$part[-n] | g$hole[-1] != g$hole[-n]))
  xr <- map_wrap(g$x, ctx$lon0)
  split_feat <- if (x$kind == "point") integer(0) else unique(g$geom[c(FALSE, abs(diff(xr)) > 180 & ring[-1] == ring[-n])])
  fast <- !g$geom %in% split_feat
  xs <- numeric(0); ys <- numeric(0); ids <- integer(0); feat <- integer(0)
  if (any(fast)) {
    q <- ctx$to_in(map_project(xr[fast], g$y[fast], ctx$projection))
    xs <- q$x; ys <- q$y; ids <- ring[fast]; feat <- g$geom[fast]
  }
  if (length(split_feat)) {
    rings <- map_geo_rings(x, split_feat)
    k <- max(ring) + 1L
    for (f in names(rings)) for (piece in map_geo_feature_pieces(rings[[f]], x$kind, ctx$lon0)) {
      q <- ctx$to_in(map_project(piece[, 1], piece[, 2], ctx$projection))
      xs <- c(xs, q$x); ys <- c(ys, q$y); ids <- c(ids, rep(k, length(q$x))); feat <- c(feat, rep(as.integer(f), length(q$x)))
      k <- k + 1L
    }
  }
  if (!length(xs)) return(invisible())
  nat <- function(v) grid::unit(v, "native")
  first <- !duplicated(ids)
  ring_feat <- feat[first]
  if (x$kind == "polygon") {
    paths <- unique(feat)
    grid::grid.path(nat(xs), nat(ys), id = ids, pathId = feat, rule = "evenodd",
                    gp = grid::gpar(fill = fill[paths], col = if (lwd > 0) st$border else NA, lwd = lwd))
  } else if (x$kind == "line") {
    grid::grid.polyline(nat(xs), nat(ys), id = ids, gp = grid::gpar(col = fill[ring_feat], lwd = lwd, lineend = "round"))
  } else {
    r <- st$size * ggplot2::.pt / 2 / 72
    steps <- if (identical(st$shape, "circle")) 12L else 0L
    px <- xs[first]; py <- ys[first]
    verts <- lapply(seq_along(px), function(i) {
      v <- map_shape_points(st$shape, px[i], py[i], r)
      if (is.null(v)) { a <- 2 * pi * (0:(steps - 1L)) / steps; v <- list(x = px[i] + r * sin(a), y = py[i] + r * cos(a)) }
      v
    })
    grid::grid.polygon(nat(unlist(lapply(verts, `[[`, "x"))), nat(unlist(lapply(verts, `[[`, "y"))),
                       id = rep(seq_along(verts), vapply(verts, function(v) length(v$x), 1L)),
                       gp = grid::gpar(fill = fill[ring_feat], col = if (lwd > 0) st$border else NA, lwd = lwd))
  }
  invisible()
}

# The longitude/latitude box of the map shown by `ctx` (NULL when it spans the edge of the map), to read only the
# features that can be seen.
map_geo_view_box <- function(ctx) {
  g <- expand.grid(i = seq(0, 1, length.out = 25), j = seq(0, 1, length.out = 25))
  px <- ctx$cx + (g$i * ctx$vp_w - ctx$vp_w / 2) / ctx$s
  py <- ctx$cy + (g$j * ctx$vp_h - ctx$vp_h / 2) / ctx$s
  u <- map_unproject(px, py, ctx$projection)
  lon <- u$lon + ctx$lon0
  ok <- is.finite(lon) & is.finite(u$lat)
  if (!any(ok) || ctx$lon0 != 0 || any(lon[ok] < -180 | lon[ok] > 180)) return(NULL)
  pad <- 1
  c(max(-180, min(lon[ok]) - pad), max(-90, min(u$lat[ok]) - pad), min(180, max(lon[ok]) + pad), min(90, max(u$lat[ok]) + pad))
}

# ---- Studio project -------------------------------------------------------------------------------------------------

# A geographic layer as Studio stores it in a project: its style and a reference to the data source of the figure.
map_geo_project_layer <- function(l, source_id) {
  st <- l$style
  st$bands <- if (!is.null(st$bands)) I(st$bands)
  st$range <- if (!is.null(st$range)) I(st$range)
  webgl_compact(list(id = l$id, type = l$type, name = l$name, visible = isTRUE(l$visible), geo = list(source = source_id),
                     style = webgl_compact(st), legend = list(hidden = I(l$legend$hidden), titles = l$legend$titles)))
}

# The record of a data source: identity and metadata, never the data (Studio asks for the file again).
map_geo_source_record <- function(l, id, embed = NULL) {
  g <- l$geo
  sm <- g$summary
  summary <- if (identical(g$kind, "vector")) {
    list(geometry = sm$geometry, n = sm$n, encoding = sm$encoding,
         fields = lapply(seq_len(nrow(sm$fields)), function(i) list(name = sm$fields$name[i], type = sm$fields$type[i])))
  } else sm
  crs_kind <- if (identical(g$crs$kind, "geographic")) "geographic" else if (isTRUE(g$crs$epsg == 3857L)) "mercator" else "projected"
  webgl_compact(list(id = id, kind = g$kind, name = g$name, files = I(g$files), size = g$size, fingerprint = g$fingerprint,
                     format = if (grepl("\\.zip$", g$path, ignore.case = TRUE)) "zip" else if (identical(g$kind, "raster")) "tif" else "shp",
                     crs = webgl_compact(list(kind = crs_kind, name = if (!is.na(g$crs$name)) g$crs$name, epsg = if (!is.na(g$crs$epsg)) g$crs$epsg)),
                     assumedCrs = g$assumed_crs, encoding = g$encoding, extent = if (!is.null(g$extent)) I(g$extent),
                     summary = webgl_compact(summary), path = g$path,
                     embedded = if (!is.null(embed)) map_geo_embed(l, embed)))
}

# ---- Data sent to studio ---------------------------------------------------------------------------------------------
# show_webgl() opens studio in a page that cannot read files by path, so the data of geographic layers goes with the
# figure: the files themselves when they are small enough (`max_bytes`), else a reduced copy made by terra (simplified
# geometry, or a raster aggregated until it fits), which studio marks as a copy. The project the page saves refers to the
# original file; the copy only lives in the page.
map_geo_b64 <- function(path) jsonlite::base64_enc(readBin(path, "raw", file.size(path)))

map_geo_embed <- function(l, max_bytes) {
  g <- l$geo
  if (identical(g$kind, "vector")) map_geo_embed_vector(g, max_bytes) else map_geo_embed_raster(g, max_bytes)
}

map_geo_embed_vector <- function(g, max_bytes) {
  zipped <- grepl("\\.zip$", g$path, ignore.case = TRUE)
  stem <- sub("\\.[^.]*$", "", g$path)
  parts <- if (zipped) g$path else Filter(file.exists, paste0(stem, c(".shp", ".shx", ".dbf", ".prj", ".cpg")))
  if (sum(file.size(parts)) <= max_bytes) {
    return(list(files = lapply(parts, function(p) list(name = basename(p), data = map_geo_b64(p))), derived = NULL))
  }
  opts <- if (!is.null(g$encoding)) paste0("ENCODING=", toupper(g$encoding))
  x <- terra::vect(map_geo_read_path(g$path), opts = opts)
  if (nzchar(g$assumed_crs %||% "")) terra::crs(x) <- g$crs_text
  e <- as.vector(terra::ext(x))
  tol <- sqrt((e[2] - e[1])^2 + (e[4] - e[3])^2) / 2000
  dir <- tempfile("geo-embed-")
  dir.create(dir)
  on.exit(unlink(dir, recursive = TRUE))
  shp <- file.path(dir, paste0(g$name, ".shp"))
  for (k in 1:8) {
    y <- if (g$summary$geometry == "point") x else terra::simplifyGeom(x, tolerance = tol, preserveTopology = TRUE)
    terra::writeVector(y, shp, overwrite = TRUE, options = "ENCODING=UTF-8")
    parts <- Filter(file.exists, paste0(sub("\\.shp$", "", shp), c(".shp", ".shx", ".dbf", ".prj", ".cpg")))
    if (sum(file.size(parts)) <= max_bytes) {
      return(list(files = lapply(parts, function(p) list(name = basename(p), data = map_geo_b64(p))),
                  derived = list(kind = "simplified", tolerance = signif(tol, 3))))
    }
    tol <- tol * 2
  }
  stop("The shapefile '", basename(g$path), "' is too large to send to studio (", format(sum(file.size(parts)) / 1e6, digits = 3),
       " MB after simplifying); use `show_webgl(geo_embed = 0)` and choose the file in studio, or draw it with `save_plot()`.", call. = FALSE)
}

map_geo_embed_raster <- function(g, max_bytes) {
  old_cache <- map_geo_gdal_cache()
  on.exit(terra::gdalCache(old_cache), add = TRUE)
  if (file.size(g$path) <= max_bytes) return(list(files = list(list(name = basename(g$path), data = map_geo_b64(g$path))), derived = NULL))
  r <- terra::rast(g$path)
  int <- all(terra::datatype(r) %in% c("INT1U", "INT1S", "INT2U", "INT2S", "INT4U", "INT4S"))
  classes <- int && terra::nlyr(r) == 1L && length(unique(terra::values(terra::spatSample(r, 2^16, "regular", as.raster = TRUE), mat = FALSE))) <= 64L
  fun <- if (classes) "modal" else "mean"
  bytes_per_cell <- c(INT1U = 1, INT1S = 1, INT2U = 2, INT2S = 2, INT4U = 4, INT4S = 4, FLT4S = 4, FLT8S = 8)[[terra::datatype(r)[1]]]
  f <- max(2L, as.integer(ceiling(sqrt(terra::ncell(r) * terra::nlyr(r) * bytes_per_cell / (4 * max_bytes)))))
  dir <- tempfile("geo-embed-")
  dir.create(dir)
  on.exit(unlink(dir, recursive = TRUE))
  out <- file.path(dir, paste0(g$name, ".tif"))
  for (k in 1:8) {
    a <- terra::aggregate(r, fact = f, fun = fun, na.rm = TRUE)
    terra::writeRaster(a, out, overwrite = TRUE, datatype = terra::datatype(r)[1], gdal = c("COMPRESS=DEFLATE", "TILED=YES"))
    if (file.size(out) <= max_bytes) {
      return(list(files = list(list(name = basename(out), data = map_geo_b64(out))),
                  derived = list(kind = "aggregated", factor = f, width = terra::ncol(a), height = terra::nrow(a))))
    }
    f <- as.integer(ceiling(f * 1.5))
  }
  stop("The raster '", basename(g$path), "' is too large to send to studio; use `show_webgl(geo_embed = 0)` and choose the file in studio, or draw it with `save_plot()`.", call. = FALSE)
}
