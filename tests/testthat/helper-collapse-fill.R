# Layers drawn for collapsed clades: the shared fill layer (its data holds the pieces) and the border layers.
collapse_fill_layer <- function(p) {
  hit <- Filter(function(l) isTRUE(attr(l$data, "taiji_collapse_fill")), p$plot$layers)
  if (length(hit) == 0L) NULL else hit[[1L]]
}

collapse_border_layers <- function(p) {
  Filter(function(l) inherits(l$geom, "GeomPolygon") && isTRUE(is.na(l$aes_params$fill)), p$plot$layers)
}

# Fill colour of each collapsed clade (first piece), by clade node.
collapse_fill_of <- function(p) {
  dat <- collapse_fill_layer(p)$data
  clade <- as.integer(sub(" .*$", "", dat$group))
  first <- !duplicated(clade)
  setNames(dat$.fill[first], clade[first])
}
