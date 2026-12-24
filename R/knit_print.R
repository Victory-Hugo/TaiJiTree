#' Show a tree plot in a knitr or Quarto document
#'
#' A tree plot with a fixed panel size needs a figure at least as large as the
#' panel plus its labels, legends and margins. When the chunk's figure size
#' (`fig.width`, `fig.height`) is smaller, the figure is drawn at the size the
#' plot needs, so nothing is cut at the figure edge; otherwise the chunk's size
#' is used as usual.
#'
#' @param x A `taijitree` object.
#' @param options The chunk options.
#' @param ... Passed to [knitr::knit_print()].
#'
#' @return The figure for knitr to include.
#'
#' @keywords internal
#' @exportS3Method knitr::knit_print
knit_print.taijitree <- function(x, options = knitr::opts_current$get(), ...) {
  if (!isTRUE(x$has_tree)) return(knitr::normal_print(x, ...))
  plot <- taijitree_plot(x)
  need <- tryCatch(get_layout_size(list(plot), "in")$max, error = function(e) NULL)
  width <- options$fig.width %||% 7
  height <- options$fig.height %||% 5
  if (is.null(need) || anyNA(need) ||
      (need[["width"]] <= width + 0.01 && need[["height"]] <= height + 0.01)) {
    return(knitr::normal_print(x, ...))
  }
  width <- max(width, need[["width"]])
  height <- max(height, need[["height"]])
  dpi <- (options$dpi %||% 72) * (options$fig.retina %||% 1)
  .knit_figures$n <- .knit_figures$n + 1L
  file <- paste0(options$fig.path %||% "figure/", options$label %||% "taijitree", "-full-", .knit_figures$n, ".png")
  dir.create(dirname(file), recursive = TRUE, showWarnings = FALSE)
  bg <- options$dev.args$bg %||% "white"
  ggplot2::ggsave(file, plot, width = width, height = height, units = "in", dpi = dpi, bg = bg,
                  device = if (requireNamespace("ragg", quietly = TRUE)) ragg::agg_png else "png")
  if (!knitr::is_html_output()) {
    return(knitr::knit_print(knitr::include_graphics(file, dpi = dpi), options = options, ...))
  }
  # Inline in HTML: Quarto keeps only the figures knitr records itself.
  uri <- knitr::image_uri(file)
  unlink(file)
  knitr::asis_output(sprintf(
    paste0('<div class="quarto-figure quarto-figure-center"><figure class="figure"><p>',
           '<img src="%s" width="%d" class="img-fluid figure-img"></p></figure></div>'),
    uri, round(width * (options$dpi %||% 72))))
}

.knit_figures <- new.env(parent = emptyenv())
.knit_figures$n <- 0L
