# A fully transparent colour ("transparent", "#RRGGBB00") draws nothing. ggplot2 replaces the alpha of a colour by the
# layer's `alpha`, which would make such a colour visible again, so in layers with an `alpha` these colours become NA
# (not drawn): static ones before the plot is built, mapped ones once scaled.
clear_transparent <- function(color) {
  if (!is.character(color)) return(color)
  hit <- !is.na(color)
  hit[hit] <- grDevices::col2rgb(color[hit], alpha = TRUE)[4L, ] == 0L
  color[hit] <- NA_character_
  color
}

clear_transparent_layers <- function(plot) {
  # ggnewscale renames the aesthetics of earlier layers (colour_new, fill_ggnewscale_1, ...).
  is_color <- function(n) sub("_(new|ggnewscale).*$", "", n) %in% c("colour", "fill", "border.colour", "segment.colour")
  plot$layers <- lapply(plot$layers, function(layer) {
    if (is.null(layer$aes_params$alpha) && !"alpha" %in% names(layer$mapping)) return(layer)
    fixed <- names(layer$aes_params)[is_color(names(layer$aes_params))]
    mapped <- names(layer$mapping)[is_color(names(layer$mapping))]
    if (!length(fixed) && !length(mapped)) return(layer)
    layer <- structure(rlang::env_clone(layer), class = class(layer))
    params <- layer$aes_params
    for (k in fixed) params[k] <- list(clear_transparent(params[[k]]))
    layer$aes_params <- params
    mapping <- layer$mapping
    for (k in mapped) {
      mapping[[k]] <- rlang::quo(ggplot2::stage(!!mapping[[k]], after_scale = clear_transparent(!!rlang::sym(k))))
    }
    layer$mapping <- mapping
    layer
  })
  plot
}
