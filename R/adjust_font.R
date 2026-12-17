#' Set the plot font
#'
#' Apply shared text styling to subsequent layers.
#'
#' @param x A `taijitree` object before adding text layers.
#' @param family Font family.
#' @param fontsize Font size in points or `"auto"` to scale by tip count.
#' @param color Text color for layers without explicit colors.
#' @param bold Whether to use bold text.
#' @param italic Whether to use italic text.
#' @param reset Whether to clear global font settings first.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |> adjust_font(bold = TRUE) |>
#'   add_tip_labels()
#'
#' @export
adjust_font <- function(x, family = NULL, fontsize = NULL, color = NULL,
                        bold = NULL, italic = NULL, reset = FALSE) {
  check_taijitree(x)
  if (!is.logical(reset) || length(reset) != 1L || is.na(reset)) {
    stop("`reset` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.null(family) && (!is.character(family) || length(family) != 1L ||
                           is.na(family) || !nzchar(family))) {
    stop("`family` must be a single font family name.", call. = FALSE)
  }
  if (!is.null(fontsize)) fontsize <- validate_auto_size(fontsize, "fontsize")
  if (!is.null(color)) validate_static_color(color, "color")
  if (!is.null(bold) && (!is.logical(bold) || length(bold) != 1L || is.na(bold))) {
    stop("`bold` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.null(italic) && (!is.logical(italic) || length(italic) != 1L || is.na(italic))) {
    stop("`italic` must be TRUE or FALSE.", call. = FALSE)
  }
  if (length(x$layers) > 0L &&
      any(vapply(x$layers, function(l) l$type %in% .text_layer_types, logical(1)))) {
    warning("adjust_font() does not change text layers that were already added; ",
            "call it before them.", call. = FALSE)
  }
  settings <- Filter(Negate(is.null), list(family = family, fontsize = fontsize,
                                           color = color, bold = bold,
                                           italic = italic))
  base <- if (reset) list() else x$font %||% list()
  merged <- utils::modifyList(base, settings)
  x$font <- if (length(merged)) merged
  if (!is.null(family)) {
    x$plot <- x$plot + ggplot2::theme(text = ggplot2::element_text(family = family_name(family)))
  }
  x
}

.text_layer_types <- c("tip_labels", "node_labels", "branch_lengths",
                       "annotation_text", "clade_label", "scale_grid",
                       "scale_bar")

# Device family names for the generic family names of Studio.
family_name <- function(family) {
  switch(family, sans = "sans", serif = "serif", mono = "mono", family)
}

# Layer font: layer arguments first, then the global setting; family returns the device family (default ""), face a fontface string.
resolve_text_font <- function(x, font_family = NULL, bold = NULL, italic = NULL) {
  for (arg in list(list("bold", bold), list("italic", italic))) {
    value <- arg[[2]]
    if (!is.null(value) && (!is.logical(value) || length(value) != 1L || is.na(value))) {
      stop("`", arg[[1]], "` must be TRUE or FALSE.", call. = FALSE)
    }
  }
  family <- font_family %||% x$font$family
  bold <- isTRUE(bold %||% x$font$bold)
  italic <- isTRUE(italic %||% x$font$italic)
  list(
    family = if (is.null(family)) "" else family_name(family),
    face = c("plain", "italic", "bold", "bold.italic")[1L + italic + 2L * bold]
  )
}
