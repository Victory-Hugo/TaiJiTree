text_box_args <- function(label_box, fill_color, border, border_color, border_linewidth, alpha) {
  for (name in c("label_box", "border")) {
    value <- get(name)
    if (!is.logical(value) || length(value) != 1L || is.na(value)) {
      stop(sprintf("`%s` must be TRUE or FALSE.", name), call. = FALSE)
    }
  }
  if (!is.numeric(border_linewidth) || length(border_linewidth) != 1L ||
      !is.finite(border_linewidth) || border_linewidth < 0) {
    stop("`border_linewidth` must be a finite non-negative number.", call. = FALSE)
  }
  if (!is.numeric(alpha) || length(alpha) != 1L || !is.finite(alpha) || alpha < 0 || alpha > 1) {
    stop("`alpha` must be between 0 and 1.", call. = FALSE)
  }
  args <- list(alpha = alpha)
  if (label_box) {
    args$fill <- validate_static_color(fill_color, "fill_color")
    args$linewidth <- if (border) border_linewidth else 0
    if (!is.null(border_color)) {
      if (!"border.colour" %in% names(formals(ggplot2::geom_label))) {
        stop("Independent text box border colors require ggplot2 >= 3.5.0.", call. = FALSE)
      }
      args$border.colour <- validate_static_color(border_color, "border_color")
    }
  }
  args
}
