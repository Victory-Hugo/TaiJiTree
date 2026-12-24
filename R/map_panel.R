#' Add a map panel
#'
#' Display geographic sites on a projected map.
#'
#' @param fig A `taijifigure` object.
#' @param data Data frame of sites or samples, or `NULL` for an empty map.
#' @param id Optional panel ID.
#' @param longitude Longitude column in degrees.
#' @param latitude Latitude column in degrees.
#' @param site Site identifier column.
#' @param sample Optional sample identifier column in raw data.
#' @param category Category column in raw or long data.
#' @param count Count column in long data.
#' @param categories Category count columns in wide data.
#' @param value Numeric column for site color or size.
#' @param value_stat Site summary, `"mean"`, `"sum"`, `"min"`, or `"max"`.
#' @param mode Input format, `"raw"`, `"long"`, or `"wide"`.
#' @param glyph Site symbol, `"point"`, `"bubble"`, or `"pie"`.
#' @param name Layer name.
#' @param visible Whether to draw the layer.
#' @param color_by Color mapping, `"none"`, `"category"`, or `"value"`.
#' @param size_by Size mapping, `"none"`, `"count"`, or `"value"`.
#' @param shape_by Point shape mapping, `"none"` or `"category"`.
#' @param shape Point symbol.
#' @param palette Color palette name or vector of colors, optionally named by
#'   category.
#' @param na_color Color for missing values.
#' @param color Fixed feature color.
#' @param alpha Opacity between 0 and 1.
#' @param size Fixed symbol size.
#' @param min_size Minimum mapped symbol size.
#' @param max_size Maximum mapped symbol size.
#' @param border_color Border color.
#' @param linewidth Line width.
#' @param extent Use `"sites"`, `"world"`, a continent, country code, or
#'   `c(west, south, east, north)`.
#' @param projection Map projection, `"natural_earth"`, `"equal_earth"`,
#'   `"equirectangular"`, or `"mercator"`.
#' @param central_meridian Center longitude in degrees or `"auto"` for
#'   automatic centering.
#' @param central_parallel Center latitude in degrees or `"auto"` for the extent midpoint.
#' @param basemap Bundled `"offline"` map or online `"osm"` tiles in Mercator
#'   projection. Choosing `"osm"` requests tiles when drawing the map and
#'   discloses the client IP address and approximate viewport to OpenStreetMap.
#' @param graticule Whether to draw meridians and parallels.
#' @param graticule_labels Whether to label meridians and parallels.
#' @param land_color Land fill color.
#' @param land_border_color Land boundary color.
#' @param ocean_color Ocean color.
#' @param legend_position Corner (`"topright"`, `"topleft"`, `"bottomright"`,
#'   `"bottomleft"`), `"right"`, `"bottom"`, or `"none"`.
#' @param legend_direction Legend orientation, `"vertical"` or `"horizontal"`.
#' @param legend_ncol Number of category legend columns.
#' @param legend_text_size Legend font size in points.
#' @param legend_title_size Legend title font size in points.
#' @param legend_key_size Legend key size in points.
#' @param legend_spacing Space between legends in points.
#' @param legend_titles Named list of layer legend titles.
#' @param legend_hidden Names of legends to hide.
#' @param legend_offset Horizontal and vertical shifts as panel fractions, positive right and up.
#' @param width Map panel width.
#' @param height Map panel height.
#' @param unit Unit of measurement for the plot panel.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' d <- read.csv(system.file("extdata", "map_points.csv", package = "taijitree"))
#' taijifigure() |> add_map_panel(d, longitude = "longitude", latitude = "latitude", site = "site_id")
#'
#' @export
add_map_panel <- function(fig, data = NULL, id = NULL, longitude = NULL, latitude = NULL, site = NULL, sample = NULL,
                          category = NULL, count = NULL, categories = NULL, value = NULL,
                          value_stat = c("mean", "sum", "max", "min"),
                          mode = c("raw", "long", "wide"), glyph = c("point", "bubble", "pie"), name = NULL, visible = TRUE,
                          color_by = NULL, size_by = NULL, shape_by = c("none", "category"),
                          shape = c("circle", "triangle", "square", "diamond", "triangle_down"),
                          palette = NULL, na_color = "#7F7F7F",
                          color = "#1f77b4", alpha = 0.85, size = NULL, min_size = NULL, max_size = NULL,
                          border_color = "#333333", linewidth = 0.2,
                          extent = "sites", projection = c("natural_earth", "equal_earth", "equirectangular", "mercator"),
                          central_meridian = "auto", central_parallel = "auto", basemap = c("offline", "osm"),
                          graticule = FALSE, graticule_labels = TRUE,
                          land_color = "#e6e6e6", land_border_color = "#a8a8a8", ocean_color = "#ffffff",
                          legend_position = c("topright", "topleft", "bottomright", "bottomleft", "right", "bottom", "none"),
                          legend_direction = NULL, legend_ncol = NULL, legend_text_size = NULL,
                          legend_title_size = NULL, legend_key_size = NULL, legend_spacing = NULL,
                          legend_titles = NULL, legend_hidden = NULL, legend_offset = NULL,
                          width = 100, height = 60, unit = "mm") {
  check_taijifigure(fig)
  projection <- match.arg(projection)
  basemap <- match.arg(basemap)
  legend_position <- match.arg(legend_position)
  if (basemap == "osm") projection <- "mercator"
  if (!identical(central_parallel, "auto") && !(is.numeric(central_parallel) && length(central_parallel) == 1L && is.finite(central_parallel))) {
    stop("`central_parallel` must be \"auto\" or a latitude.", call. = FALSE)
  }
  if (!identical(central_meridian, "auto") && !(is.numeric(central_meridian) && length(central_meridian) == 1L && is.finite(central_meridian))) {
    stop("`central_meridian` must be \"auto\" or a longitude.", call. = FALSE)
  }
  if (length(fig$panels) >= figure_max_panels) stop("A figure holds at most ", figure_max_panels, " panels.", call. = FALSE)
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  if (is.null(id)) {
    k <- 1L
    while (paste0("map", k) %in% ids) k <- k + 1L
    id <- paste0("map", k)
  }
  if (!is.character(id) || length(id) != 1L || is.na(id) || !nzchar(id)) stop("`id` must be a single non-empty string.", call. = FALSE)
  if (id %in% ids) stop("A panel with id '", id, "' already exists.", call. = FALSE)
  layers <- list()
  if (!is.null(data)) {
    layers[[1]] <- map_layer(data, paste(deparse(substitute(data)), collapse = ""), "layer1", longitude, latitude, site, sample,
                             category, count, categories, value, match.arg(value_stat), match.arg(mode), match.arg(glyph), name,
                             visible, color_by, size_by, match.arg(shape_by), match.arg(shape), palette, na_color, color, alpha,
                             size, min_size, max_size, border_color, linewidth, legend_titles, legend_hidden, "add_map_panel()")
  }
  style <- list(land = land_color, landBorder = land_border_color, ocean = ocean_color,
                graticule = isTRUE(graticule), graticuleLabels = isTRUE(graticule_labels))
  legend <- map_legend_spec(legend_position, legend_direction, legend_ncol, legend_text_size, legend_title_size,
                            legend_key_size, legend_spacing, legend_offset)
  fig$panels[[length(fig$panels) + 1L]] <- list(
    id = id, type = "map", layers = layers, extent = map_extent(extent), projection = projection, style = style, legend = legend,
    central_meridian = if (identical(central_meridian, "auto")) "auto" else map_wrap(central_meridian),
    central_parallel = if (identical(central_parallel, "auto")) "auto" else max(-85, min(85, central_parallel)),
    basemap = basemap,
    width = width, height = height, unit = unit
  )
  fig
}

#' Add a map layer
#'
#' Draw another set of site symbols on a map.
#'
#' @inheritParams add_map_panel
#' @param data Data frame of sites or samples.
#' @param panel Target map panel ID or `NULL` for the last map panel.
#' @param value Numeric column for site color or size.
#' @param color Fixed feature color.
#' @param alpha Opacity between 0 and 1.
#'
#' @return A `taijifigure` object.
#'
#' @examples
#' d <- read.csv(system.file("extdata", "map_points.csv", package = "taijitree"))
#' taijifigure() |> add_map_panel() |>
#'   add_map_layer(d, longitude = "longitude", latitude = "latitude", site = "site_id")
#'
#' @export
add_map_layer <- function(fig, data, panel = NULL, longitude, latitude, site, sample = NULL,
                          category = NULL, count = NULL, categories = NULL, value = NULL,
                          value_stat = c("mean", "sum", "max", "min"),
                          mode = c("raw", "long", "wide"), glyph = c("point", "bubble", "pie"), name = NULL, visible = TRUE,
                          color_by = NULL, size_by = NULL, shape_by = c("none", "category"),
                          shape = c("circle", "triangle", "square", "diamond", "triangle_down"),
                          palette = NULL, na_color = "#7F7F7F",
                          color = "#1f77b4", alpha = 0.85, size = NULL, min_size = NULL, max_size = NULL,
                          border_color = "#333333", linewidth = 0.2, legend_titles = NULL, legend_hidden = NULL) {
  check_taijifigure(fig)
  maps <- which(vapply(fig$panels, function(p) identical(p$type, "map"), logical(1)))
  if (!length(maps)) stop("The figure has no map panel; add one with `add_map_panel()`.", call. = FALSE)
  ids <- vapply(fig$panels, `[[`, character(1), "id")
  i <- if (is.null(panel)) maps[length(maps)] else match(panel, ids)
  if (is.na(i) || !i %in% maps) stop("`panel` must be the id of a map panel: ", paste(ids[maps], collapse = ", "), ".", call. = FALSE)
  p <- fig$panels[[i]]
  have <- vapply(p$layers, `[[`, character(1), "id")
  k <- 1L
  while (paste0("layer", k) %in% have) k <- k + 1L
  l <- map_layer(data, paste(deparse(substitute(data)), collapse = ""), paste0("layer", k), longitude, latitude, site, sample,
                 category, count, categories, value, match.arg(value_stat), match.arg(mode), match.arg(glyph), name, visible,
                 color_by, size_by, match.arg(shape_by), match.arg(shape), palette, na_color, color, alpha, size, min_size,
                 max_size, border_color, linewidth, legend_titles, legend_hidden, "add_map_layer()")
  # New layers go on top, as in studio: the first layer of the list is drawn last.
  fig$panels[[i]]$layers <- c(list(l), p$layers)
  fig
}

# One layer: its table and columns, the sites built from them, the glyph with its symbol settings and its legends.
map_layer <- function(data, data_expr, id, longitude, latitude, site, sample, category, count, categories, value, value_stat,
                      mode, glyph, name, visible, color_by, size_by, shape_by, shape, palette, na_color, color, alpha, size,
                      min_size, max_size, border_color, linewidth, legend_titles, legend_hidden, fn) {
  if (!is.data.frame(data)) stop("`data` must be a data frame.", call. = FALSE)
  for (arg in list(list("longitude", longitude), list("latitude", latitude), list("site", site))) {
    if (!is.character(arg[[2]]) || length(arg[[2]]) != 1L) stop("`", arg[[1]], "` must name a column of `data`.", call. = FALSE)
  }
  if (!is.null(name) && (!is.character(name) || length(name) != 1L)) stop("`name` must be a single string.", call. = FALSE)
  spec <- list(mode = mode, site = site, lon = longitude, lat = latitude,
               sample = if (mode == "raw") sample, category = if (mode != "wide") category,
               count = if (mode == "long") count, categories = if (mode == "wide") as.character(categories),
               value = value, valueStat = value_stat)
  need <- c(site, longitude, latitude, spec$sample, spec$category, spec$count, spec$categories, value)
  if (mode == "long" && (is.null(category) || is.null(count))) stop("`mode = \"long\"` needs `category` and `count`.", call. = FALSE)
  if (mode == "wide" && length(categories) == 0L) stop("`mode = \"wide\"` needs `categories`.", call. = FALSE)
  missing <- setdiff(need, names(data))
  if (length(missing)) stop("Columns not in `data`: ", paste(missing, collapse = ", "), ".", call. = FALSE)
  if (shape_by == "category" && (glyph != "point" || (mode != "wide" && is.null(category)))) {
    stop("`shape_by = \"category\"` needs points and a category.", call. = FALSE)
  }
  sym <- map_symbol(glyph, color_by, size_by, palette, na_color, color, alpha, size, min_size, max_size, border_color, linewidth, value)
  if (glyph == "point") {
    sym$shape <- shape
    sym$shapeBy <- shape_by
  }
  sites <- map_sites(data, spec)
  map_warn(sites$issues, fn)
  if (!is.null(legend_hidden) && !all(legend_hidden %in% c("color", "size", "shape"))) stop("`legend_hidden` takes \"color\", \"size\" and \"shape\".", call. = FALSE)
  if (!is.null(legend_titles) && (is.null(names(legend_titles)) || !all(names(legend_titles) %in% c("color", "size", "shape")))) {
    stop("`legend_titles` must be named by \"color\", \"size\" and \"shape\".", call. = FALSE)
  }
  list(id = id, glyph = glyph, name = name, visible = isTRUE(visible), data = data, data_expr = data_expr, spec = spec,
       sites = sites, symbol = sym,
       legend = list(hidden = as.character(legend_hidden),
                     titles = if (length(legend_titles)) lapply(legend_titles, as.character) else stats::setNames(list(), character(0))))
}

# Defaults of each glyph, as SYMBOL_DEFAULTS in Studio.
map_symbol_defaults <- list(
  point = list(colorBy = "none", sizeBy = "none", size = 3, minSize = 1, maxSize = 6),
  bubble = list(colorBy = "none", sizeBy = "count", size = 3, minSize = 0, maxSize = 10),
  pie = list(colorBy = "category", sizeBy = "count", size = 4, minSize = 0, maxSize = 10)
)

# Settings of the glyph as Studio keeps them (`palette` and `valuePalette` as Studio writes palettes).
map_symbol <- function(glyph, color_by, size_by, palette, na_color, color, alpha, size, min_size, max_size,
                       border_color, linewidth, value) {
  d <- map_symbol_defaults[[glyph]]
  allowed_color <- if (glyph == "pie") "category" else c("none", "category", "value")
  allowed_size <- if (glyph == "bubble") c("count", "value") else c("none", "count", "value")
  color_by <- color_by %||% d$colorBy
  size_by <- size_by %||% d$sizeBy
  if (!is.character(color_by) || length(color_by) != 1L || !color_by %in% allowed_color) {
    stop("`color_by` for ", glyph, "s must be one of: ", paste0("\"", allowed_color, "\"", collapse = ", "), ".", call. = FALSE)
  }
  if (!is.character(size_by) || length(size_by) != 1L || !size_by %in% allowed_size) {
    stop("`size_by` for ", glyph, "s must be one of: ", paste0("\"", allowed_size, "\"", collapse = ", "), ".", call. = FALSE)
  }
  if ((color_by == "value" || size_by == "value") && is.null(value)) stop("Mapping by value needs `value`.", call. = FALSE)
  validate_palette(palette)
  num <- function(v, name, lo, hi) {
    if (!is.numeric(v) || length(v) != 1L || is.na(v)) stop("`", name, "` must be a single number.", call. = FALSE)
    min(hi, max(lo, v))
  }
  size <- num(size %||% d$size, "size", 0.1, 50)
  min_size <- num(min_size %||% d$minSize, "min_size", 0, 80)
  max_size <- num(max_size %||% d$maxSize, "max_size", 0.1, 80)
  pal <- if (is.null(palette)) NULL else if (length(palette) == 1L && is.null(names(palette))) palette else webgl_palette(palette)
  list(colorBy = color_by, color = color, palette = if (color_by == "value") NULL else pal,
       valuePalette = if (color_by == "value") pal else NULL, naColor = na_color,
       sizeBy = size_by, size = size, minSize = min(min_size, max_size), maxSize = max_size,
       alpha = num(alpha, "alpha", 0, 1), border = border_color, linewidth = num(linewidth, "linewidth", 0, 5),
       shape = "circle", shapeBy = "none")
}

# Layout of the panel's legends (the legends themselves belong to the layers).
map_legend_spec <- function(position, direction, ncol, text_size, title_size, key_size, spacing, offset) {
  opt <- function(v, name) {
    if (is.null(v)) return(NULL)
    if (!is.numeric(v) || length(v) != 1L || !is.finite(v) || v < 0) stop("`", name, "` must be a positive number or NULL.", call. = FALSE)
    v
  }
  if (!is.null(direction) && !(is.character(direction) && length(direction) == 1L && direction %in% c("vertical", "horizontal"))) {
    stop("`legend_direction` must be \"vertical\", \"horizontal\" or NULL.", call. = FALSE)
  }
  if (!is.null(offset) && !(is.numeric(offset) && length(offset) == 2L && all(is.finite(offset)))) stop("`legend_offset` must be two numbers.", call. = FALSE)
  list(position = position, direction = direction, ncol = if (!is.null(ncol)) as.integer(opt(ncol, "legend_ncol")),
       textSize = opt(text_size, "legend_text_size"), titleSize = opt(title_size, "legend_title_size"),
       keySize = opt(key_size, "legend_key_size"), spacing = opt(spacing, "legend_spacing"),
       relative = if (!is.null(offset)) as.numeric(offset))
}

map_continents <- list(
  Africa = c(-20, -37, 55, 38), Asia = c(25, -12, 180, 78), Europe = c(-25, 34, 45, 72),
  "North America" = c(-170, 7, -50, 84), "South America" = c(-82, -56, -34, 13),
  Oceania = c(110, -48, 180, 0), Antarctica = c(-180, -90, 180, -60)
)

map_countries <- local({
  cache <- NULL
  function() {
    if (is.null(cache)) {
      doc <- jsonlite::fromJSON(system.file("extdata", "naturalearth_countries110.json", package = utils::packageName()),
                                simplifyVector = FALSE)
      cache <<- lapply(doc$countries, function(c) {
        c$rings <- lapply(c$rings, function(r) matrix(unlist(r) / doc$scale, ncol = 2, byrow = TRUE))
        c
      })
    }
    cache
  }
})

# China on the base map, as CHINA in Studio: national outline, provinces, ten-dash line and undetermined boundary
# (matrices of longitude and latitude), Taiwan included. It replaces the Natural Earth outline of China.
map_china <- local({
  cache <- NULL
  function() {
    if (is.null(cache)) {
      doc <- jsonlite::fromJSON(system.file("extdata", "china_admin.json", package = utils::packageName()), simplifyVector = FALSE)
      rings <- function(list) lapply(list, function(r) matrix(unlist(r) / doc$scale, ncol = 2, byrow = TRUE))
      cache <<- list(nation = rings(doc$nation), provinces = rings(unlist(lapply(doc$provinces, `[[`, "rings"), recursive = FALSE)),
                     tenDash = rings(doc$tenDash), undetermined = rings(doc$undetermined))
    }
    cache
  }
})

map_extent <- function(extent) {
  if (is.numeric(extent)) {
    ok <- length(extent) == 4L && all(is.finite(extent)) && extent[1] >= -180 && extent[3] <= 180 &&
      extent[2] >= -90 && extent[4] <= 90 && extent[1] < extent[3] && extent[2] < extent[4]
    if (!ok) stop("A numeric `extent` must be c(lon_min, lat_min, lon_max, lat_max) within -180..180 and -90..90.", call. = FALSE)
    return(list(kind = "custom", value = as.numeric(extent)))
  }
  if (!is.character(extent) || length(extent) != 1L) stop("`extent` must be a name or four numbers.", call. = FALSE)
  if (identical(extent, "world")) return(list(kind = "world", value = NULL))
  if (identical(extent, "sites")) return(list(kind = "sites", value = NULL))
  # Taiwan is part of China.
  if (identical(extent, "TWN")) extent <- "CHN"
  if (extent %in% names(map_continents)) return(list(kind = "continent", value = extent))
  iso <- vapply(map_countries(), `[[`, "", "iso")
  if (extent %in% iso) return(list(kind = "country", value = extent))
  stop("Unknown `extent` '", extent, "': use \"world\", a continent or an ISO 3166 alpha-3 country code.", call. = FALSE)
}

# China over the countries, as MapPanel.drawLand() in Studio: the outline filled even-odd, the provinces outlined, then
# the national outline, the ten-dash line and the undetermined boundary (dashed). Widths in CSS pixels as in Studio.
map_draw_china <- function(at, lon0, st) {
  cn <- map_china()
  lwd <- function(px) px * 72 / 96
  pieces <- function(list, line) {
    out <- list()
    for (r0 in list) for (r in if (line) map_split_line(r0, lon0) else map_shift_ring(r0, lon0)) out[[length(out) + 1L]] <- at(r)
    out
  }
  path <- function(list, gp) {
    if (!length(list)) return(invisible())
    grid::grid.path(grid::unit(unlist(lapply(list, `[[`, "x")), "native"), grid::unit(unlist(lapply(list, `[[`, "y")), "native"),
                    id = rep(seq_along(list), vapply(list, function(q) length(q$x), 0L)), rule = "evenodd", gp = gp)
  }
  lines <- function(list, gp) {
    if (!length(list)) return(invisible())
    grid::grid.polyline(grid::unit(unlist(lapply(list, `[[`, "x")), "native"), grid::unit(unlist(lapply(list, `[[`, "y")), "native"),
                        id = rep(seq_along(list), vapply(list, function(q) length(q$x), 0L)), gp = gp)
  }
  nation <- pieces(cn$nation, FALSE)
  path(nation, grid::gpar(fill = st$land, col = NA))
  path(pieces(cn$provinces, FALSE), grid::gpar(fill = NA, col = st$landBorder, lwd = lwd(0.3)))
  path(nation, grid::gpar(fill = NA, col = st$landBorder, lwd = lwd(0.5)))
  lines(pieces(cn$tenDash, TRUE), grid::gpar(col = st$landBorder, lwd = lwd(0.5)))
  lines(pieces(cn$undetermined, TRUE), grid::gpar(col = st$landBorder, lwd = lwd(0.5), lty = "22"))
}

# Box of a country: its largest part and the parts near it, as in Studio; China's is that of the China layer, its
# islands and the whole ten-dash line.
map_country_box <- function(iso) {
  if (identical(iso, "CHN")) {
    xy <- do.call(rbind, c(map_china()$nation, map_china()$tenDash))
    return(c(min(xy[, 1]), min(xy[, 2]), max(xy[, 1]), max(xy[, 2])))
  }
  c <- map_countries()[[match(iso, vapply(map_countries(), `[[`, "", "iso"))]]
  boxes <- lapply(c$rings, function(r) c(min(r[, 1]), min(r[, 2]), max(r[, 1]), max(r[, 2])))
  area <- vapply(boxes, function(b) (b[3] - b[1]) * (b[4] - b[2]), numeric(1))
  m <- boxes[[which.max(area)]]
  near <- Filter(function(b) b[1] < m[3] + 15 && b[3] > m[1] - 15 && b[2] < m[4] + 15 && b[4] > m[2] - 15, boxes)
  c(min(vapply(near, `[`, 0, 1)), min(vapply(near, `[`, 0, 2)), max(vapply(near, `[`, 0, 3)), max(vapply(near, `[`, 0, 4)))
}

map_extent_box <- function(extent, sites = list(), lon0 = 0) {
  world <- c(-180, -90, 180, 90)
  if (identical(extent$kind, "sites")) {
    if (!length(sites)) return(world)
    xs <- map_wrap(vapply(sites, `[[`, 0, "lon"), lon0)
    ys <- vapply(sites, `[[`, 0, "lat")
    mx <- max(2, (max(xs) - min(xs)) * 0.15)
    my <- max(2, (max(ys) - min(ys)) * 0.15)
    return(c(max(-180, min(xs) - mx), max(-90, min(ys) - my), min(180, max(xs) + mx), min(90, max(ys) + my)))
  }
  b <- switch(extent$kind, continent = map_continents[[extent$value]], country = map_country_box(extent$value),
              custom = extent$value, world)
  if (lon0 == 0 || identical(extent$kind, "world")) return(b)
  x0 <- map_wrap(b[1], lon0)
  x1 <- x0 + (b[3] - b[1])
  if (x1 <= 180) c(x0, b[2], x1, b[4]) else c(-180, b[2], 180, b[4])
}

# Longitude in [-180, 180) around `lon0` (180 kept for the eastern edge), as wrapLon() in Studio.
map_wrap <- function(lon, lon0 = 0) {
  x <- ((lon - lon0 + 180) %% 360) - 180
  ifelse(x == -180 & lon - lon0 > 0, 180, x)
}

map_auto_meridian <- function(lons) {
  xs <- sort(unique(map_wrap(lons)))
  if (length(xs) < 2L) return(0)
  gaps <- c(diff(xs), xs[1] + 360 - xs[length(xs)])
  at <- which.max(gaps)
  if (at == length(xs)) return(0)
  start <- xs[at %% length(xs) + 1L]
  round(map_wrap(start + (360 - gaps[at]) / 2) / 5) * 5
}

map_clip_x <- function(x, y, keep, edge) {
  n <- length(x)
  ox <- numeric(0); oy <- numeric(0)
  for (i in seq_len(n)) {
    j <- i %% n + 1L
    a <- keep(x[i]); b <- keep(x[j])
    if (a) { ox <- c(ox, x[i]); oy <- c(oy, y[i]) }
    if (a != b) { ox <- c(ox, edge); oy <- c(oy, y[i] + (y[j] - y[i]) * (edge - x[i]) / (x[j] - x[i])) }
  }
  list(x = ox, y = oy)
}

# A ring around `lon0`, cut at the edge of the map into the pieces on either side, as shiftRing() in Studio.
map_shift_ring <- function(r, lon0, always = FALSE) {
  if (lon0 == 0 && !always) return(list(r))
  x <- map_wrap(r[, 1], lon0)
  for (i in seq_along(x)[-1]) {
    while (x[i] - x[i - 1] > 180) x[i] <- x[i] - 360
    while (x[i] - x[i - 1] < -180) x[i] <- x[i] + 360
  }
  if (all(x >= -180 & x <= 180)) return(list(cbind(x, r[, 2])))
  out <- list()
  for (k in c(-360, 0, 360)) {
    p <- map_clip_x(x + k, r[, 2], function(v) v >= -180, -180)
    if (length(p$x)) p <- map_clip_x(p$x, p$y, function(v) v <= 180, 180)
    if (length(p$x) >= 3L) out[[length(out) + 1L]] <- cbind(p$x, p$y)
  }
  out
}

# Projections in radians with y up, the same formulas as Studio (Natural Earth I as in d3-geo).
map_project <- function(lon, lat, projection) {
  l <- lon * pi / 180
  p <- lat * pi / 180
  switch(projection,
    mercator = list(x = l, y = log(tan(pi / 4 + pmax(-85, pmin(85, lat)) * pi / 360))),
    equal_earth = {
      m <- sqrt(3) / 2
      t <- asin(m * sin(p))
      t2 <- t * t
      t6 <- t2 * t2 * t2
      list(x = l * cos(t) / (m * (1.340264 + 3 * -0.081106 * t2 + t6 * (7 * 0.000893 + 9 * 0.003796 * t2))),
           y = t * (1.340264 + -0.081106 * t2 + t6 * (0.000893 + 0.003796 * t2)))
    },
    natural_earth = {
      p2 <- p * p
      p4 <- p2 * p2
      list(x = l * (0.8707 - 0.131979 * p2 + p4 * (-0.013791 + p4 * (0.003971 * p2 - 0.001529 * p4))),
           y = p * (1.007226 + p2 * (0.015085 + p4 * (-0.044475 + 0.028874 * p2 - 0.005916 * p4))))
    },
    list(x = l, y = p)
  )
}

map_projected_box <- function(box, projection) {
  s <- seq(0, 1, length.out = 33)
  lon <- box[1] + (box[3] - box[1]) * s
  lat <- box[2] + (box[4] - box[2]) * s
  q <- map_project(c(lon, lon, rep(box[1], 33), rep(box[3], 33)), c(rep(box[2], 33), rep(box[4], 33), lat, lat), projection)
  c(min(q$x), min(q$y), max(q$x), max(q$y))
}

# Sites from the table, with the rules of Studio's buildSites(). Row numbers are 1-based rows of `data`.
map_sites <- function(data, spec) {
  key <- function(col) figure_keys(data[[col]])
  numv <- function(col) suppressWarnings(as.numeric(data[[col]]))
  site <- key(spec$site)
  lon <- numv(spec$lon)
  lat <- numv(spec$lat)
  cat_col <- if (!is.null(spec$category)) key(spec$category)
  count_col <- if (!is.null(spec$count)) numv(spec$count)
  sample_col <- if (!is.null(spec$sample)) key(spec$sample)
  value_col <- if (!is.null(spec$value)) numv(spec$value)
  issues <- list(missingSite = integer(0), badCoord = integer(0), outOfRange = integer(0), coordConflict = character(0),
                 duplicateSample = integer(0), missingCategory = integer(0), badCount = integer(0), summed = integer(0))
  sites <- list()
  seen_cat <- character(0)
  seen_sample <- character(0)
  seen_pair <- character(0)
  add <- function(s, c, k) {
    if (!c %in% seen_cat) seen_cat <<- c(seen_cat, c)
    sites[[s]]$counts[[c]] <<- (sites[[s]]$counts[[c]] %||% 0) + k
    sites[[s]]$n <<- sites[[s]]$n + k
  }
  for (i in seq_len(nrow(data))) {
    id <- site[i]
    if (is.na(id) || !nzchar(id)) { issues$missingSite <- c(issues$missingSite, i); next }
    if (!is.finite(lon[i]) || !is.finite(lat[i])) { issues$badCoord <- c(issues$badCoord, i); next }
    if (abs(lon[i]) > 180 || abs(lat[i]) > 90) { issues$outOfRange <- c(issues$outOfRange, i); next }
    if (is.null(sites[[id]])) {
      sites[[id]] <- list(id = id, lon = lon[i], lat = lat[i], n = 0, counts = list(), values = numeric(0), value = NA_real_, rows = integer(0))
    } else if (sites[[id]]$lon != lon[i] || sites[[id]]$lat != lat[i]) {
      issues$coordConflict <- union(issues$coordConflict, id)
    }
    if (spec$mode == "raw") {
      if (!is.null(sample_col)) {
        sid <- sample_col[i]
        if (!is.na(sid) && nzchar(sid)) {
          if (sid %in% seen_sample) { issues$duplicateSample <- c(issues$duplicateSample, i); next }
          seen_sample <- c(seen_sample, sid)
        }
      }
      if (is.null(cat_col)) {
        sites[[id]]$n <- sites[[id]]$n + 1
      } else {
        c <- cat_col[i]
        if (is.na(c) || !nzchar(c)) { issues$missingCategory <- c(issues$missingCategory, i); c <- "NA" }
        add(id, c, 1)
      }
    } else if (spec$mode == "long") {
      c <- cat_col[i]
      if (is.na(c) || !nzchar(c)) { issues$missingCategory <- c(issues$missingCategory, i); c <- "NA" }
      k <- count_col[i]
      if (!is.finite(k) || k < 0) { issues$badCount <- c(issues$badCount, i); next }
      sig <- paste(id, c, sep = "\r")
      if (sig %in% seen_pair) issues$summed <- c(issues$summed, i)
      seen_pair <- union(seen_pair, sig)
      add(id, c, k)
    } else {
      if (length(sites[[id]]$rows)) issues$summed <- c(issues$summed, i)
      for (c in spec$categories) {
        if (is.na(data[[c]][i])) next
        k <- numv(c)[i]
        if (!is.finite(k) || k < 0) { issues$badCount <- c(issues$badCount, i); next }
        add(id, c, k)
      }
    }
    if (!is.null(value_col) && is.finite(value_col[i])) sites[[id]]$values <- c(sites[[id]]$values, value_col[i])
    sites[[id]]$rows <- c(sites[[id]]$rows, i)
  }
  sites <- lapply(unname(sites), function(s) {
    s$value <- map_stat(s$values, spec$valueStat %||% "mean")
    s
  })
  cats <- if (spec$mode == "wide") {
    intersect(spec$categories, seen_cat)
  } else {
    v <- if (!is.null(spec$category)) data[[spec$category]]
    lev <- if (is.factor(v)) intersect(levels(v), seen_cat) else character(0)
    rest <- setdiff(seen_cat, c(lev, "NA"))
    c(lev, map_sort(rest), if ("NA" %in% seen_cat && !"NA" %in% lev) "NA")
  }
  list(sites = sites, categories = cats, issues = issues)
}

# Sorts as Intl.Collator("en") in Studio (letters ignoring case first, then by case).
map_sort <- function(x) x[order(tolower(x), x != tolower(x), x, method = "radix")]

map_stat <- function(v, stat) {
  if (!length(v)) return(NA_real_)
  switch(stat, sum = sum(v), max = max(v), min = min(v), mean(v))
}

map_warn <- function(issues, fn = "add_map_panel()") {
  show <- function(x) paste0(paste(utils::head(x, 5), collapse = ", "), if (length(x) > 5) paste0(" ... (+", length(x) - 5, ")"))
  text <- c(missingSite = "rows without a site id, not used", badCoord = "rows with missing or non-numeric coordinates, not used",
            outOfRange = "rows with coordinates out of range, not used", duplicateSample = "repeated sample ids, counted once",
            missingCategory = "rows without a category, counted as NA", badCount = "rows with an invalid count, not counted",
            coordConflict = "sites with different coordinates, first row used")
  msg <- unlist(lapply(names(text), function(k) if (length(issues[[k]])) paste0(text[[k]], ": ", show(issues[[k]]))))
  if (length(msg)) warning(fn, ":\n", paste0("* ", msg, collapse = "\n"), call. = FALSE)
}

# Colours of the categories under a palette (as Studio's categoryColors()); NA takes `na_color`.
map_category_colors <- function(cats, palette, na_color) {
  real <- cats[cats != "NA"]
  pal <- if (is.null(palette)) NULL else if (is.list(palette)) unlist(palette) else palette
  cols <- if (!is.null(pal) && is_level_palette(pal)) {
    unname(level_colors(pal, real))
  } else {
    extra_discrete_palette(if (is.null(pal)) tidyplots_discrete_friendly() else validate_palette(pal))(length(real))
  }
  out <- stats::setNames(vapply(cols, webgl_hex, ""), real)
  if ("NA" %in% cats) out[["NA"]] <- na_color
  out
}

# rampAt() of Studio: linear interpolation in a 256-step colorRampPalette() ramp.
map_ramp <- function(palette, t) {
  colors <- if (is.null(palette)) taijitree_continuous_palette() else validate_palette(if (is.list(palette)) unlist(palette) else palette)
  ramp <- grDevices::col2rgb(grDevices::colorRampPalette(colors)(256))
  p <- pmin(255, pmax(0, t * 255))
  i <- pmin(254, floor(p))
  f <- p - i
  rgb <- round(ramp[, i + 1, drop = FALSE] + (ramp[, i + 2, drop = FALSE] - ramp[, i + 1, drop = FALSE]) * rep(f, each = 3))
  grDevices::rgb(rgb[1, ], rgb[2, ], rgb[3, ], maxColorValue = 255)
}

# Fill of each site and the colour legend, as Studio's symbolFills().
map_fills <- function(sites, sym, glyph, cats, title) {
  color_by <- if (glyph == "pie") "category" else sym$colorBy
  if (color_by == "category") {
    cols <- map_category_colors(cats, sym$palette, sym$naColor)
    fills <- lapply(sites, function(s) {
      present <- cats[vapply(cats, function(c) (s$counts[[c]] %||% 0) > 0, logical(1))]
      if (glyph == "pie") return(list(slices = lapply(present, function(c) list(c, s$counts[[c]], cols[[c]]))))
      if (!length(present)) return(list(color = sym$naColor))
      k <- vapply(present, function(c) s$counts[[c]], 0)
      list(color = cols[[present[which.max(k)]]])
    })
    shown <- cats[vapply(cats, function(c) any(vapply(sites, function(s) (s$counts[[c]] %||% 0) > 0, logical(1))), logical(1))]
    legend <- if (length(shown)) list(field = "color", title = title, kind = "discrete", labels = shown, colors = unname(cols[shown]))
    return(list(fills = fills, legend = legend))
  }
  if (color_by == "value") {
    v <- vapply(sites, `[[`, 0, "value")
    ok <- is.finite(v)
    if (!any(ok)) return(list(fills = lapply(sites, function(s) list(color = sym$naColor)), legend = NULL))
    lo <- min(v[ok]); hi <- max(v[ok])
    t <- if (hi > lo) (v - lo) / (hi - lo) else rep(0.5, length(v))
    cols <- ifelse(ok, map_ramp(sym$valuePalette, ifelse(ok, t, 0)), sym$naColor)
    return(list(fills = lapply(cols, function(c) list(color = c)),
                legend = list(field = "color", title = title, kind = "continuous", lo = lo, hi = hi, ramp = map_ramp(sym$valuePalette, seq(0, 1, length.out = 64)))))
  }
  list(fills = lapply(sites, function(s) list(color = sym$color)), legend = NULL)
}

# Point size of each site (0: not drawn), the sites left out and the size legend, as Studio's symbolSizes().
map_sizes <- function(sites, sym, glyph, title) {
  skipped <- list(zero = character(0), negative = character(0), missing = character(0))
  if (sym$sizeBy == "none") return(list(sizes = rep(sym$size, length(sites)), skipped = skipped, legend = NULL))
  ids <- vapply(sites, `[[`, "", "id")
  v <- if (sym$sizeBy == "count") vapply(sites, `[[`, 0, "n") else vapply(sites, `[[`, 0, "value")
  skipped$missing <- ids[!is.finite(v)]
  if (glyph != "point") {
    skipped$zero <- ids[is.finite(v) & v == 0]
    skipped$negative <- ids[is.finite(v) & v < 0]
  }
  if (glyph == "point") {
    ok <- is.finite(v)
    if (!any(ok)) return(list(sizes = rep(0, length(v)), skipped = skipped, legend = NULL))
    lo <- min(v[ok]); hi <- max(v[ok])
    at <- function(x) sym$minSize + (sym$maxSize - sym$minSize) * (if (hi > lo) (x - lo) / (hi - lo) else 0.5)
    breaks <- unique(if (hi > lo) c(lo, (lo + hi) / 2, hi) else lo)
    return(list(sizes = ifelse(ok, at(ifelse(ok, v, lo)), 0), skipped = skipped,
                legend = list(field = "size", title = title, kind = "size", values = breaks, sizes = at(breaks))))
  }
  vmax <- max(c(0, v[is.finite(v)]))
  at <- function(x) pmax(sym$minSize, sym$maxSize * sqrt(x / vmax))
  sizes <- ifelse(is.finite(v) & v > 0 & vmax > 0, at(pmax(v, 0)), 0)
  sizes[is.na(sizes)] <- 0
  nice <- function(x) if (sym$sizeBy == "count") pmax(1, floor(x + 0.5)) else signif(x, 1)
  breaks <- if (vmax > 0) sort(unique(c(nice(vmax / 4), nice(vmax / 2), vmax))) else numeric(0)
  breaks <- breaks[breaks > 0 & breaks <= vmax]
  list(sizes = sizes, skipped = skipped,
       legend = if (length(breaks)) list(field = "size", title = title, kind = "size", values = breaks, sizes = at(breaks)))
}

# Shapes of points, as MAP_SHAPES and shapePoints() in Studio (each with the area of the circle of the same size).
map_shapes <- c("circle", "triangle", "square", "diamond", "triangle_down")
map_shape_points <- function(shape, x, y, r) {
  if (shape == "square") {
    s <- r * sqrt(pi) / 2
    return(list(x = c(x - s, x + s, x + s, x - s), y = c(y + s, y + s, y - s, y - s)))
  }
  if (shape == "diamond") {
    d <- r * sqrt(pi / 2)
    return(list(x = c(x, x + d, x, x - d), y = c(y + d, y, y - d, y)))
  }
  if (shape %in% c("triangle", "triangle_down")) {
    R <- r * sqrt(4 * pi / sqrt(3)) / sqrt(3)
    k <- if (shape == "triangle") 1 else -1
    a <- c(-90, 30, 150) * pi / 180
    return(list(x = x + R * cos(a), y = y - k * R * sin(a)))
  }
  NULL
}

# Shape of each site and the shape legend, as symbolShapes() in Studio.
map_shape_of <- function(sites, sym, glyph, cats, title) {
  if (glyph != "point" || !identical(sym$shapeBy, "category")) return(list(shapes = rep(if (glyph == "point") sym$shape %||% "circle" else "circle", length(sites)), legend = NULL))
  real <- cats[cats != "NA"]
  of <- stats::setNames(map_shapes[(seq_along(real) - 1L) %% length(map_shapes) + 1L], real)
  dom <- vapply(sites, function(s) {
    k <- vapply(real, function(c) s$counts[[c]] %||% 0, 0)
    if (!length(k) || max(k) <= 0) NA_character_ else real[which.max(k)]
  }, "")
  shapes <- ifelse(is.na(dom), "circle", unname(of[dom]))
  shown <- real[real %in% dom]
  list(shapes = shapes, legend = if (length(shown)) list(field = "shape", title = title, kind = "discrete", labels = shown, shapes = unname(of[shown])))
}

# Marks and legends of one layer (titles, hidden legends left out), as MapPanel.layerMarks() in Studio.
map_layer_marks <- function(l) {
  glyph <- l$glyph
  sym <- l$symbol
  sp <- l$spec
  lg <- l$legend
  cat <- if (sp$mode == "wide") "category" else sp$category %||% "category"
  color_title <- lg$titles$color %||% (if (glyph == "pie" || sym$colorBy == "category") cat else sp$value %||% "value")
  size_title <- lg$titles$size %||% (if (sym$sizeBy == "count") "n" else sp$value %||% "value")
  shape_title <- lg$titles$shape %||% cat
  f <- map_fills(l$sites$sites, sym, glyph, l$sites$categories, color_title)
  s <- map_sizes(l$sites$sites, sym, glyph, size_title)
  sh <- map_shape_of(l$sites$sites, sym, glyph, l$sites$categories, shape_title)
  key <- if (sym$colorBy == "none" && glyph != "pie") sym$color else "#7F7F7F"
  out <- list()
  if (!is.null(f$legend)) out[[length(out) + 1L]] <- c(f$legend, list(alpha = sym$alpha, glyph = if (f$legend$kind == "discrete") "circle"))
  if (!is.null(s$legend)) out[[length(out) + 1L]] <- c(s$legend, list(fill = key, alpha = sym$alpha))
  if (!is.null(sh$legend)) out[[length(out) + 1L]] <- c(sh$legend, list(fill = key, alpha = sym$alpha))
  out <- Filter(function(x) !x$field %in% lg$hidden, out)
  list(legends = out, fills = f$fills, sizes = s$sizes, shapes = sh$shapes, skipped = s$skipped, sym = sym)
}

# Legends of a map panel: those of its shown layers, the top layer's first.
map_legends <- function(p) {
  unlist(lapply(Filter(function(l) isTRUE(l$visible), p$layers), function(l) if (map_is_geo(l)) map_geo_legends(l) else map_layer_marks(l)$legends), recursive = FALSE)
}

# Sites of a map panel over all its layers (shown or not), as MapPanel.sites in Studio: one per id and position, so an
# id that layers place differently appears once per position and is not linked.
map_panel_sites <- function(p) {
  out <- list()
  for (l in p$layers) {
    if (map_is_geo(l)) next
    for (s in l$sites$sites) {
      same <- Filter(function(a) identical(a$id, s$id) && a$lon == s$lon && a$lat == s$lat, out)
      if (!length(same)) out[[length(out) + 1L]] <- list(id = s$id, lon = s$lon, lat = s$lat)
    }
  }
  out
}

# The sites the "sites" extent fits: those of the layers, else the corners of the box of the shown geographic layers.
map_fit_sites <- function(p, sites) {
  if (length(sites)) return(sites)
  boxes <- lapply(Filter(function(l) isTRUE(l$visible) && map_is_geo(l) && !is.null(l$geo$extent), p$layers), function(l) {
    e <- l$geo$extent
    c(max(-180, e[1]), max(-90, e[2]), min(180, e[3]), min(90, e[4]))
  })
  boxes <- Filter(function(b) b[1] < b[3] && b[2] < b[4], boxes)
  if (!length(boxes)) return(sites)
  b <- c(min(vapply(boxes, `[`, 0, 1)), min(vapply(boxes, `[`, 0, 2)), max(vapply(boxes, `[`, 0, 3)), max(vapply(boxes, `[`, 0, 4)))
  list(list(lon = b[1], lat = b[2]), list(lon = b[3], lat = b[4]))
}

# Draws the map panel in the current viewport, as Studio draws it in a panel of that size, and returns the sites in
# device inches. Sizes: 1 CSS pixel = 1/96 inch, symbols in big points as ggplot2 sizes. A legend placed outside the map
# takes its room from the map; `external` leaves the legends to the figure.
figure_draw_map <- function(p, external = FALSE) {
  st <- p$style
  W <- grid::convertWidth(grid::unit(1, "npc"), "in", valueOnly = TRUE)
  H <- grid::convertHeight(grid::unit(1, "npc"), "in", valueOnly = TRUE)
  legends <- map_legends(p)
  lg <- p$legend
  vp_w <- W
  vp_h <- H
  if (!external && lg$position %in% c("right", "bottom") && length(legends)) {
    box <- legend_layout(map_legend_items(legends), map_legend_opts(lg, relative = FALSE), W * 96, H * 96)$box
    if (lg$position == "right") vp_w <- max(1 / 96, W - (box$w + 4) / 96)
    if (lg$position == "bottom") vp_h <- max(1 / 96, H - (box$h + 4) / 96)
  }
  margin <- 16 / 96
  sites <- map_panel_sites(p)
  lon0 <- if (identical(p$central_meridian, "auto")) map_auto_meridian(vapply(sites, `[[`, 0, "lon")) else p$central_meridian
  b <- map_projected_box(map_extent_box(p$extent, map_fit_sites(p, sites), lon0), p$projection)
  cx <- (b[1] + b[3]) / 2
  cy <- (b[2] + b[4]) / 2
  hy <- (b[4] - b[2]) / 2
  if (!identical(p$central_parallel %||% "auto", "auto")) {
    cy <- map_project(0, p$central_parallel, p$projection)$y
    hy <- max(abs(b[4] - cy), abs(cy - b[2]))
  }
  s <- min((vp_w - 2 * margin) / (b[3] - b[1]), (vp_h - 2 * margin) / (2 * hy))
  # Map frame at the top left of the panel: y in inches from the bottom of the panel.
  y0 <- H - vp_h
  to_in <- function(q) list(x = (q$x - cx) * s + vp_w / 2, y = (q$y - cy) * s + vp_h / 2 + y0)
  grid::pushViewport(grid::viewport(clip = "on"))
  grid::pushViewport(grid::viewport(x = 0, y = y0, width = vp_w, height = vp_h, default.units = "in", just = c("left", "bottom"), clip = "on"))
  grid::grid.rect(gp = grid::gpar(fill = st$ocean, col = NA))
  grid::upViewport()
  grid::pushViewport(grid::viewport(x = 0, y = y0, width = vp_w, height = vp_h, default.units = "in", just = c("left", "bottom"), clip = "on",
                                    xscale = c(0, vp_w), yscale = c(y0, y0 + vp_h)))
  osm <- identical(p$basemap, "osm") && map_draw_tiles(lon0, s, cx, cy, vp_w, vp_h)
  xs <- numeric(0); ys <- numeric(0); ids <- integer(0); k <- 0L
  for (c in map_countries()) {
    if (identical(c$iso, "CHN")) next
    for (r0 in c$rings) for (r in map_shift_ring(r0, lon0)) {
      if (nrow(r) < 3L) next
      k <- k + 1L
      q <- to_in(map_project(r[, 1], r[, 2], p$projection))
      xs <- c(xs, q$x); ys <- c(ys, q$y); ids <- c(ids, rep(k, length(q$x)))
    }
  }
  if (!osm) {
    grid::grid.path(grid::unit(xs, "native"), grid::unit(ys, "native"), id = ids, rule = "winding",
                    gp = grid::gpar(fill = st$land, col = st$landBorder, lwd = 0.5 * 72 / 96))
    map_draw_china(function(q) to_in(map_project(q[, 1], q[, 2], p$projection)), lon0, st)
  }
  if (isTRUE(st$graticule)) map_graticule(p$projection, lon0, function(q) { r <- to_in(q); r$y <- r$y - y0; r }, s, cx, cy, vp_w, vp_h, isTRUE(st$graticuleLabels))
  rad_in <- function(size) size * ggplot2::.pt / 2 / 72
  ring <- function(x, y, rad, a0, a1, center) {
    n <- max(2L, ceiling(48 * (a1 - a0) / (2 * pi)))
    a <- a0 + (a1 - a0) * (0:n) / n
    px <- x + rad * sin(a); py <- y + rad * cos(a)
    if (center) list(x = c(x, px), y = c(y, py)) else list(x = px, y = py)
  }
  poly <- function(g, gp) grid::grid.polygon(grid::unit(g$x, "native"), grid::unit(g$y, "native"), gp = gp)
  at <- function(ss) to_in(map_project(map_wrap(vapply(ss, `[[`, 0, "lon"), lon0), vapply(ss, `[[`, 0, "lat"), p$projection))
  geo_ctx <- list(projection = p$projection, lon0 = lon0, to_in = to_in, vp_w = vp_w, vp_h = vp_h, y0 = y0, cx = cx, cy = cy, s = s)
  geo_ctx$box <- map_geo_view_box(geo_ctx)
  # Layers from the bottom of the list up; within a layer larger symbols first, so small ones stay visible on top.
  for (l in rev(Filter(function(l) isTRUE(l$visible), p$layers))) {
    if (map_is_geo(l)) {
      map_geo_draw(l, geo_ctx)
      next
    }
    m <- map_layer_marks(l)
    if (!length(l$sites$sites)) next
    sym <- m$sym
    fill <- function(col) grDevices::adjustcolor(col, alpha.f = sym$alpha)
    border <- grid::gpar(fill = NA, col = sym$border, lwd = sym$linewidth * ggplot2::.pt * 72 / 72.27)
    r <- rad_in(m$sizes)
    pos <- at(l$sites$sites)
    for (i in order(-r, seq_along(r))) {
      if (!(r[i] > 0)) next
      f <- m$fills[[i]]
      if (l$glyph == "pie") {
        total <- sum(vapply(f$slices, function(sl) sl[[2]], 0))
        if (!(total > 0)) next
        a <- 0
        for (sl in f$slices) {
          b2 <- a + 2 * pi * sl[[2]] / total
          poly(ring(pos$x[i], pos$y[i], r[i], a, b2, length(f$slices) > 1), grid::gpar(fill = fill(sl[[3]]), col = NA))
          a <- b2
        }
        if (sym$linewidth > 0) poly(ring(pos$x[i], pos$y[i], r[i], 0, 2 * pi, FALSE), border)
      } else {
        g <- map_shape_points(m$shapes[i], pos$x[i], pos$y[i], r[i]) %||% ring(pos$x[i], pos$y[i], r[i], 0, 2 * pi, FALSE)
        poly(g, grid::gpar(fill = fill(f$color), col = NA))
        if (sym$linewidth > 0) poly(g, border)
      }
    }
  }
  pos <- if (length(sites)) at(sites) else list(x = numeric(0), y = numeric(0))
  if (osm) {
    grid::grid.text("\u00a9 OpenStreetMap contributors", grid::unit(vp_w - 3 / 96, "native"), grid::unit(y0 + 4 / 96, "native"),
                    just = c("right", "bottom"), gp = grid::gpar(fontsize = 10 * 72 / 96, col = "#333333"))
  }
  loc <- if (length(pos$x)) grid::deviceLoc(grid::unit(pos$x, "native"), grid::unit(pos$y, "native"), valueOnly = TRUE) else list(x = numeric(0), y = numeric(0))
  grid::upViewport()
  if (!external && length(legends)) legend_draw(map_legend_items(legends), map_legend_opts(lg), W * 96, H * 96)
  grid::upViewport()
  list(x = loc$x, y = loc$y)
}

# Legends of a map panel as legend_layout() takes them: colours with the symbol opacity, size keys in pixels.
map_legend_items <- function(legends) {
  lapply(legends, function(l) {
    if (l$kind == "discrete" && !is.null(l$shapes)) return(list(title = l$title, kind = "discrete", glyphs = l$shapes, labels = l$labels, colors = rep(grDevices::adjustcolor(l$fill, alpha.f = l$alpha), length(l$labels))))
    if (l$kind == "discrete") return(list(title = l$title, kind = "discrete", glyph = l$glyph %||% "circle", labels = l$labels, colors = grDevices::adjustcolor(l$colors, alpha.f = l$alpha)))
    if (l$kind == "continuous") return(list(title = l$title, kind = "continuous", lo = l$lo, hi = l$hi, ramp = l$ramp))
    list(title = l$title, kind = "size", labels = legend_num(l$values), px = 2 * l$sizes * ggplot2::.pt / 2 * 96 / 72, colors = grDevices::adjustcolor(l$fill, alpha.f = l$alpha))
  })
}

map_legend_opts <- function(lg, relative = TRUE) {
  list(position = lg$position, direction = lg$direction, ncol = lg$ncol, text_size = lg$textSize, title_size = lg$titleSize,
       key_size = lg$keySize, spacing = lg$spacing, relative = if (relative) lg$relative)
}

# ---- Legend layout --------------------------------------------------------------------------------------------------
# The legend layout of Studio (layoutLegends() in legend.js) for legends drawn by the figure: categorical keys in a grid,
# colour bars, size keys, inside a corner or along a side of a W x H pixel area. Text sizes are points, positions CSS
# pixels from the top left; text widths come from the grid device.

legend_num <- function(x) as.character(signif(x, 3))

legend_text_w <- function(s, px, bold = FALSE) {
  if (!length(s)) return(numeric(0))
  vapply(s, function(x) grid::convertWidth(grid::grobWidth(grid::textGrob(x, gp = grid::gpar(fontsize = px * 72 / 96, fontface = if (bold) "bold" else "plain"))), "in", valueOnly = TRUE) * 96, 0)
}

legend_block <- function(l, vertical, text_px, title_px, key, ncol) {
  GAP <- 5
  items <- list(rects = list(), texts = list(), circles = list())
  push <- function(kind, x) items[[kind]][[length(items[[kind]]) + 1L]] <<- x
  push("texts", list(x = 0, y = title_px / 2, s = l$title, px = title_px, bold = TRUE))
  w <- legend_text_w(l$title, title_px, TRUE)
  h <- title_px + GAP
  if (l$kind == "size") {
    big <- max(key, text_px, l$px)
    x <- 0
    for (i in seq_along(l$labels)) {
      tw <- legend_text_w(l$labels[i], text_px)
      row <- max(key, text_px, l$px[i])
      if (vertical) {
        push("circles", list(x = big / 2, y = h + row / 2, r = l$px[i] / 2, col = l$colors))
        push("texts", list(x = big + GAP, y = h + row / 2, s = l$labels[i], px = text_px))
        w <- max(w, big + GAP + tw)
        h <- h + row + 2
      } else {
        push("circles", list(x = x + l$px[i] / 2, y = h + big / 2, r = l$px[i] / 2, col = l$colors))
        push("texts", list(x = x + l$px[i] + GAP, y = h + big / 2, s = l$labels[i], px = text_px))
        w <- max(w, x + l$px[i] + GAP + tw)
        x <- x + l$px[i] + GAP + tw + 10
      }
    }
    if (!vertical) h <- h + big
    return(c(items, list(w = w, h = h)))
  }
  if (l$kind == "discrete") {
    n <- length(l$labels)
    cols <- if (!is.null(ncol)) max(1L, min(n, ncol)) else if (vertical) 1L else n
    nrow <- ceiling(n / cols)
    cell <- function(i) if (vertical) c((i - 1) %/% nrow, (i - 1) %% nrow) else c((i - 1) %% cols, (i - 1) %/% cols)
    tws <- legend_text_w(l$labels, text_px)
    widths <- numeric(cols)
    for (i in seq_len(n)) { c0 <- cell(i)[1] + 1; widths[c0] <- max(widths[c0], key + GAP + tws[i]) }
    xs <- c(0, cumsum(widths + 10))[seq_len(cols)]
    row_h <- max(key, text_px)
    for (i in seq_len(n)) {
      cr <- cell(i)
      y <- h + cr[2] * (row_h + 2)
      push("rects", list(x = xs[cr[1] + 1], y = y + (row_h - key) / 2, w = key, h = key, col = l$colors[i], glyph = l$glyphs[i] %||% l$glyph))
      push("texts", list(x = xs[cr[1] + 1] + key + GAP, y = y + row_h / 2, s = l$labels[i], px = text_px))
    }
    w <- max(w, xs[cols] + widths[cols] + (if (vertical || !is.null(ncol)) 0 else 10))
    h <- h + nrow * (row_h + 2) - (if (vertical) 0 else 2)
    return(c(items, list(w = w, h = h)))
  }
  BAR_LEN <- 90
  bar_w <- if (key == 11) 12 else key
  marks <- if (l$lo == l$hi) l$lo else c(l$lo, (l$lo + l$hi) / 2, l$hi)
  steps <- length(l$ramp)
  cellw <- BAR_LEN / steps
  if (vertical) {
    for (i in seq_len(steps)) push("rects", list(x = 0, y = h + (steps - i) * cellw, w = bar_w, h = cellw + 0.6, col = l$ramp[i]))
    for (i in seq_along(marks)) {
      f <- if (length(marks) == 1) 0.5 else (i - 1) / (length(marks) - 1)
      s <- legend_num(marks[i])
      push("texts", list(x = bar_w + GAP, y = h + BAR_LEN * (1 - f), s = s, px = text_px))
      w <- max(w, bar_w + GAP + legend_text_w(s, text_px))
    }
    h <- h + BAR_LEN
  } else {
    for (i in seq_len(steps)) push("rects", list(x = (i - 1) * cellw, y = h, w = cellw + 0.6, h = bar_w, col = l$ramp[i]))
    for (i in seq_along(marks)) {
      f <- if (length(marks) == 1) 0.5 else (i - 1) / (length(marks) - 1)
      push("texts", list(x = BAR_LEN * f, y = h + bar_w + GAP + text_px / 2, s = legend_num(marks[i]), px = text_px,
                         hjust = if (i == 1) 0 else if (i == length(marks)) 1 else 0.5))
    }
    w <- max(w, BAR_LEN)
    h <- h + bar_w + GAP + text_px
  }
  c(items, list(w = w, h = h))
}

legend_layout <- function(legends, opts, W, H) {
  PAD <- 8
  PT_PX <- 96 / 72
  text_px <- if (!is.null(opts$text_size)) opts$text_size * PT_PX else 10
  title_px <- if (!is.null(opts$title_size)) opts$title_size * PT_PX else 11
  gap <- if (!is.null(opts$spacing)) opts$spacing * PT_PX else 12
  key <- if (!is.null(opts$key_size)) opts$key_size * PT_PX else 11
  pos <- opts$position
  corner <- pos %in% c("topright", "topleft", "bottomright", "bottomleft")
  vertical <- if (!is.null(opts$direction)) opts$direction == "vertical" else pos %in% c("left", "right") || corner
  blocks <- lapply(legends, legend_block, vertical = vertical, text_px = text_px, title_px = title_px, key = key, ncol = opts$ncol)
  bx <- 0; by <- 0; band <- 0; tw <- 0; th <- 0
  for (i in seq_along(blocks)) {
    b <- blocks[[i]]
    if (vertical && by > 0 && by + b$h > max(1, H - 2 * PAD)) { bx <- bx + band + 2 * gap; by <- 0; band <- 0 }
    else if (!vertical && bx > 0 && bx + b$w > max(1, W - 2 * PAD)) { by <- by + band + gap; bx <- 0; band <- 0 }
    blocks[[i]]$x <- bx; blocks[[i]]$y <- by
    tw <- max(tw, bx + b$w); th <- max(th, by + b$h)
    if (vertical) { by <- by + b$h + gap; band <- max(band, b$w) } else { bx <- bx + b$w + 2 * gap; band <- max(band, b$h) }
  }
  box_w <- tw + 2 * PAD
  box_h <- th + 2 * PAD
  ox <- PAD; oy <- PAD
  if (pos == "right") ox <- W - box_w
  if (pos == "bottom") oy <- H - box_h
  if (pos %in% c("top", "bottom")) ox <- (W - tw) / 2
  if (pos %in% c("left", "right")) oy <- PAD
  if (corner) {
    ox <- if (grepl("right$", pos)) W - box_w else 0
    oy <- if (grepl("^bottom", pos)) H - box_h else 0
  }
  rel <- opts$relative %||% c(0, 0)
  ox <- ox + rel[1] * W
  oy <- oy - rel[2] * H
  ox <- max(0, min(W - box_w, ox))
  oy <- max(0, min(H - box_h, oy))
  list(blocks = blocks, box = list(x = ox, y = oy, w = box_w, h = box_h), pad = PAD)
}

# Draws legends laid out in a W x H pixel area that is the current viewport.
legend_draw <- function(legends, opts, W, H, foreground = "#1c2433") {
  if (!length(legends) || identical(opts$position, "none")) return(invisible(NULL))
  lay <- legend_layout(legends, opts, W, H)
  inch <- function(x) grid::unit(x / 96, "in")
  yy <- function(y) grid::unit((H - y) / 96, "in")
  for (b in lay$blocks) {
    cx <- lay$box$x + lay$pad + b$x
    cy <- lay$box$y + lay$pad + b$y
    for (r in b$rects) {
      keys <- list(triangle = c(0, -1, 1, 0.8, -1, 0.8), triangle_down = c(0, 1, 1, -0.8, -1, -0.8), diamond = c(0, -1, 1, 0, 0, 1, -1, 0))
      if (!is.null(r$glyph) && r$glyph %in% names(keys)) {
        k <- keys[[r$glyph]]
        cx0 <- cx + r$x + r$w / 2
        cy0 <- cy + r$y + r$h / 2
        grid::grid.polygon(inch(cx0 + k[c(TRUE, FALSE)] * r$w / 2), yy(cy0 + k[c(FALSE, TRUE)] * r$w / 2), gp = grid::gpar(fill = r$col, col = NA))
      } else if (identical(r$glyph, "circle")) {
        grid::grid.circle(inch(cx + r$x + r$w / 2), yy(cy + r$y + r$h / 2), grid::unit(r$w / 2 / 96, "in"), gp = grid::gpar(fill = r$col, col = NA))
      } else {
        grid::grid.rect(inch(cx + r$x), yy(cy + r$y), inch(r$w), grid::unit(r$h / 96, "in"), just = c("left", "top"), gp = grid::gpar(fill = r$col, col = NA))
      }
    }
    for (c in b$circles) grid::grid.circle(inch(cx + c$x), yy(cy + c$y), grid::unit(c$r / 96, "in"), gp = grid::gpar(fill = c$col, col = NA))
    for (t in b$texts) {
      grid::grid.text(t$s, inch(cx + t$x), yy(cy + t$y), just = c(t$hjust %||% 0, 0.5),
                      gp = grid::gpar(fontsize = t$px * 72 / 96, fontface = if (isTRUE(t$bold)) "bold" else "plain", col = foreground))
    }
  }
  invisible(lay)
}

map_graticule_step <- function(span) {
  for (s in c(1, 2, 5, 10, 15, 20, 30)) if (span / s <= 8) return(s)
  60
}

map_degree <- function(v, axis) {
  a <- abs(round(v * 100) / 100)
  ifelse(a == 0, "0\u00b0", if (axis == "lat") paste0(a, "\u00b0", ifelse(v > 0, "N", "S")) else ifelse(a == 180, "180\u00b0", paste0(a, "\u00b0", ifelse(v > 0, "E", "W"))))
}

# Meridians and parallels as drawGraticule() in Studio: interval from the shown span, labels at the left and bottom edges.
map_graticule <- function(projection, lon0, to_in, s, cx, cy, w, h, labels) {
  px <- 1 / 96
  lat_at <- function(yin) {
    target <- cy + (yin - h / 2) / s
    lo <- -90; hi <- 90
    for (i in 1:40) { mid <- (lo + hi) / 2; if (map_project(0, mid, projection)$y < target) lo <- mid else hi <- mid }
    (lo + hi) / 2
  }
  top <- lat_at(h); bottom <- lat_at(0)
  wx <- map_project(c(-180, 180), c(0, 0), projection)$x
  step <- map_graticule_step(max(min(360, 360 * w / s / (wx[2] - wx[1])), top - bottom))
  gp <- grid::gpar(col = "#bdbdbd", lwd = 0.5 * 72 / 96)
  for (x in seq(-180, 180, by = step)) {
    q <- to_in(map_project(rep(x, 91), seq(-90, 90, by = 2), projection))
    grid::grid.lines(grid::unit(q$x, "in"), grid::unit(q$y, "in"), gp = gp)
  }
  lats <- seq(-90 + step, 90 - 1e-9, by = step)
  for (y in lats) {
    q <- to_in(map_project(seq(-180, 180, by = 2), rep(y, 181), projection))
    grid::grid.lines(grid::unit(q$x, "in"), grid::unit(q$y, "in"), gp = gp)
  }
  if (!labels) return(invisible(NULL))
  tg <- grid::gpar(fontsize = 10 * 72 / 96, col = "#555555")
  for (y in lats) {
    yy <- to_in(map_project(0, y, projection))$y
    if (yy > 20 * px && yy < h - 10 * px) grid::grid.text(map_degree(y, "lat"), grid::unit(3 * px, "in"), grid::unit(yy, "in"), just = c("left", "centre"), gp = tg)
  }
  lat_b <- lat_at(10 * px)
  for (x in seq(-180, 180, by = step)) {
    xx <- to_in(map_project(x, lat_b, projection))$x
    if (xx > 40 * px && xx < w - 20 * px) grid::grid.text(map_degree(map_wrap(x + lon0), "lon"), grid::unit(xx, "in"), grid::unit(7 * px, "in"), gp = tg)
  }
}

# OpenStreetMap tiles under the map (Web Mercator, as Studio): zoom from the drawing scale at 96 px per inch, tiles cached
# for the session in tempdir(). FALSE (with a warning) when they cannot be drawn.
map_draw_tiles <- function(lon0, s, cx, cy, w, h) {
  if (!requireNamespace("png", quietly = TRUE)) {
    warning("basemap = \"osm\" needs the 'png' package; the offline map is drawn instead.", call. = FALSE)
    return(FALSE)
  }
  z <- max(0, min(19, round(log2(s * 96 * 2 * pi / 256))))
  n <- 2^z
  l0 <- lon0 * pi / 180
  x_at <- function(xin) (cx + (xin - w / 2) / s + l0 + pi) / (2 * pi) * n
  y_at <- function(yin) (pi - (cy + (yin - h / 2) / s)) / (2 * pi) * n
  is <- floor(x_at(0)):floor(x_at(w))
  js <- max(0, floor(y_at(h))):min(n - 1, floor(y_at(0)))
  dir <- file.path(tempdir(), "taijitree-osm")
  dir.create(dir, showWarnings = FALSE)
  size <- 2 * pi * s / n
  failed <- 0L
  for (i in is) for (j in js) {
    xi <- i %% n
    f <- file.path(dir, sprintf("%d_%d_%d.png", z, xi, j))
    if (!file.exists(f)) {
      ok <- tryCatch(utils::download.file(sprintf("https://tile.openstreetmap.org/%d/%d/%d.png", z, xi, j), f, mode = "wb", quiet = TRUE,
                                          headers = c("User-Agent" = paste("TaiJiTree R package", utils::packageVersion(utils::packageName())))) == 0,
                     error = function(e) FALSE, warning = function(e) FALSE)
      if (!ok) { unlink(f); failed <- failed + 1L; next }
    }
    img <- tryCatch(png::readPNG(f), error = function(e) NULL)
    if (is.null(img)) { failed <- failed + 1L; next }
    x0 <- (2 * pi * i / n - pi - l0 - cx) * s + w / 2
    y1 <- (pi - 2 * pi * j / n - cy) * s + h / 2
    grid::grid.raster(img, grid::unit(x0, "in"), grid::unit(y1, "in"), grid::unit(size, "in"), grid::unit(size, "in"),
                      just = c("left", "top"), interpolate = TRUE)
  }
  if (failed == length(is) * length(js)) {
    warning("OpenStreetMap tiles could not be loaded; the offline map is drawn instead.", call. = FALSE)
    return(FALSE)
  }
  if (failed > 0L) warning(failed, " OpenStreetMap tiles could not be loaded.", call. = FALSE)
  TRUE
}

# The map panel as Studio stores it in a project; `dataset_of` gives the figure dataset of a layer's table.
map_panel_project <- function(p, dataset_of, geo_id = function(l) l$id) {
  layers <- lapply(p$layers, function(l) {
    if (map_is_geo(l)) return(map_geo_project_layer(l, geo_id(l)))
    sp <- l$spec
    webgl_compact(list(
      id = l$id, type = l$glyph, name = l$name, visible = isTRUE(l$visible), symbol = l$symbol,
      legend = list(hidden = I(l$legend$hidden), titles = l$legend$titles),
      source = list(dataset = dataset_of(l$data, l$data_expr, paste0(p$id, "_data")),
                    spec = c(sp[c("mode", "site", "lon", "lat", "sample", "category", "count", "value", "valueStat")],
                             list(categories = I(as.character(sp$categories)))))
    ))
  })
  list(kind = "map", map = list(
    extent = p$extent, projection = p$projection, centralMeridian = p$central_meridian,
    centralParallel = p$central_parallel, basemap = p$basemap, style = p$style,
    legend = webgl_compact(c(p$legend[c("position", "direction", "ncol", "textSize", "titleSize", "keySize", "spacing")],
                             list(relative = if (!is.null(p$legend$relative)) I(p$legend$relative)))),
    layers = layers, activeLayer = if (length(layers)) layers[[1]]$id
  ))
}
