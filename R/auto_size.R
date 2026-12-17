# auto size: a scale factor <= 1 from available space per tip scales fontsize / linewidth / point size
# proportionally while the canvas size stays unchanged.

# auto only shrinks; the reference value is also the upper limit.
.auto_size_reference <- list(fontsize = 7, linewidth = 0.5, point_size = 2)

# Reference panel side length (mm), the default panel size of taijitree().
# x$width / x$height are not read so the result does not depend on the position of adjust_size() in the pipeline.
.auto_size_panel_mm <- 50

# Height of one text line: 1pt = 25.4/72 mm times a line spacing of 1.2.
.auto_size_mm_per_pt <- 25.4 / 72 * 1.2

# Lower bound of the font size, avoiding zero and negative values.
.auto_size_min_fontsize <- 0.5

# Below this font size add_tip_labels() asks for an explicit fontsize.
.auto_size_legible_fontsize <- 3

is_auto_size <- function(value) {
  is.character(value) && length(value) == 1L && !is.na(value) &&
    identical(value, "auto")
}

validate_auto_size <- function(value, arg, min = 0) {
  if (is_auto_size(value)) {
    return(value)
  }
  if (!is.numeric(value) || length(value) != 1L || is.na(value) ||
      value < min) {
    stop("`", arg, "` must be \"auto\" or a single non-negative number.",
         call. = FALSE)
  }
  value
}

# mm available to one tip on the reference panel: side length for linear layouts, circumference for polar layouts;
# layouts without regular tip spacing (equal_angle / ape / daylight) return NA and are not scaled.
tip_space_mm <- function(x) {
  n_tips <- sum(x$layout_data$isTip, na.rm = TRUE)
  layout <- x$layout
  if (is.null(layout) || !is.finite(n_tips) || n_tips < 1) {
    return(NA_real_)
  }

  span <- if (layout %in% c("equal_angle", "ape", "daylight")) {
    NA_real_
  } else if (layout %in% c("circular", "fan", "radial", "inward_circular")) {
    pi * .auto_size_panel_mm
  } else {
    .auto_size_panel_mm
  }
  span / n_tips
}

# Scale factor; 1 means no scaling.
auto_size_scale <- function(x) {
  space <- tip_space_mm(x)
  if (!is.finite(space)) {
    return(1)
  }
  fontsize <- space / .auto_size_mm_per_pt
  fontsize <- max(min(fontsize, .auto_size_reference$fontsize),
                  .auto_size_min_fontsize)
  fontsize / .auto_size_reference$fontsize
}

resolve_auto_size <- function(value, x, reference) {
  if (!is_auto_size(value)) {
    return(value)
  }
  reference * auto_size_scale(x)
}
