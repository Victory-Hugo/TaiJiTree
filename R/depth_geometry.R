.depth_rect_layouts <- c("rectangular", "slanted", "ellipse", "roundrect")
.depth_polar_layouts <- c("circular", "fan", "radial", "inward_circular")
.depth_layouts <- c(.depth_rect_layouts, "dendrogram", .depth_polar_layouts)

# Layouts in which root distance is a coordinate axis; unrooted layouts have no common distance coordinate.
depth_layout_supported <- function(layout) layout %in% .depth_layouts

# Branch lengths come from the tree itself (not from a length-free cladogram, a constant or an annotation column).
branch_scale_is_native <- function(x) {
  identical(x$branch_length_desc, "from tree")
}

# Convert a root distance `d` (same unit as `rows$r`) to plot coordinates under the current layout's projection:
# along x for rectangular-type layouts, along y for dendrogram, along the node's radius for circular-type layouts;
# parts with a radius below 0 are clipped at the centre. `rows` must contain x, y and theta.
depth_to_xy <- function(x, rows, d) {
  layout <- x$layout
  r_max <- max(x$layout_data$r, na.rm = TRUE)
  if (layout %in% .depth_rect_layouts) {
    list(x = d, y = rows$y)
  } else if (layout == "dendrogram") {
    list(x = rows$x, y = r_max - d)
  } else {
    rho <- if (layout == "inward_circular") 1.25 * r_max - d else d
    rho <- pmax(rho, 0)
    list(x = rho * cos(rows$theta), y = rho * sin(rows$theta))
  }
}
