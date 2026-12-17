# Builds inst/extdata/china_admin.json, the China part of the offline base map of the map panels (Studio and R): the
# national outline, the provinces, the ten-dash line and the undetermined boundary, simplified for small-scale maps.
# Usage: Rscript webgl/tools/gen-china-map.R <folder of the CN-A-2 China administrative map package (shp)>
suppressMessages(library(sf))
sf_use_s2(FALSE)

dir <- commandArgs(TRUE)[1]
if (is.na(dir) || !dir.exists(dir)) stop("Give the folder of the CN-A-2 China administrative map package.")
out <- file.path("inst", "extdata", "china_admin.json")
if (!file.exists("DESCRIPTION")) stop("Run from the root of the package.")
tol <- 0.02
scale <- 1000

read <- function(f) st_read(file.path(dir, f), quiet = TRUE, options = "ENCODING=UTF-8")
flat <- function(m) as.integer(round(t(m[, 1:2]) * scale))
polygons <- function(g) {
  g <- st_cast(st_make_valid(st_simplify(g, preserveTopology = TRUE, dTolerance = tol)), "MULTIPOLYGON")
  # Outer rings and holes alike: the national outline is filled with the even-odd rule.
  rings <- list()
  for (p in st_geometry(st_cast(g, "POLYGON"))) for (r in p) if (nrow(r) >= 4L) rings[[length(rings) + 1L]] <- flat(r)
  rings
}
lines <- function(g) {
  g <- st_simplify(g, preserveTopology = TRUE, dTolerance = tol / 2)
  lapply(st_geometry(st_cast(st_cast(g, "MULTILINESTRING"), "LINESTRING")), function(l) flat(unclass(l)))
}

nation <- read("全国线面/全国面.shp")
prov <- read("省级线面/省级面.shp")
ten <- read("九段线十段线未定国界线/十段线.shp")
undetermined <- read("九段线十段线未定国界线/未定国界线.shp")
stopifnot(nrow(prov) == 34L)

doc <- list(
  source = "CN-A-2 China administrative map package (shp), reviewed 2026 (compiled by Youtu GIS): national outline, provinces, ten-dash line, undetermined boundary",
  license = "Redistributed with the permission of the data provider; see inst/COPYRIGHTS",
  scale = scale,
  tolerance = tol,
  nation = polygons(st_geometry(nation)),
  provinces = lapply(seq_len(nrow(prov)), function(i) list(name = prov[["名称"]][i], code = as.character(prov[["代码"]][i]), rings = polygons(st_geometry(prov)[i]))),
  tenDash = lines(st_geometry(ten)),
  undetermined = lines(st_geometry(undetermined))
)
jsonlite::write_json(doc, out, auto_unbox = TRUE, digits = NA)
cat(out, round(file.size(out) / 1024), "KB;", length(doc$nation), "national rings,", sum(lengths(lapply(doc$provinces, `[[`, "rings"))), "province rings,",
    length(doc$tenDash), "ten-dash pieces,", length(doc$undetermined), "undetermined pieces\n")
