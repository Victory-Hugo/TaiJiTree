# Adapted from save_plot() in tidyplots (jbengler/tidyplots, MIT License).

check_input <- function(input) {
  if (inherits(input, "taijitree")) return("tj")
  if (inherits(input, "patchwork")) return("pw")
  if (inherits(input, "gg")) return("gg")

  if (is.list(input)) {
    if (any(vapply(input, inherits, logical(1), "taijitree"))) return("tj_list")
    if (any(vapply(input, inherits, logical(1), "patchwork"))) return("pw_list")
    if (any(vapply(input, inherits, logical(1), "gg"))) return("gg_list")
  }
  "none"
}

to_ggplot_list <- function(x) {
  extract_one <- function(el) {
    if (inherits(el, "taijitree")) {
      taijitree_plot(el)
    } else if (ggplot2::is_ggplot(el) || inherits(el, "patchwork")) {
      el
    } else {
      stop("Each element must be a `taijitree` object or a ggplot.",
           call. = FALSE)
    }
  }

  if (inherits(x, "taijitree") || ggplot2::is_ggplot(x) ||
        inherits(x, "patchwork")) {
    return(list(extract_one(x)))
  }
  if (is.list(x)) {
    return(lapply(x, extract_one))
  }
  stop("`x` must be a `taijitree` object or a list of them.", call. = FALSE)
}

# Sum the gtable widths/heights to get the physical size of the whole figure; NA when the panel is not fixed (contains "1null").
get_layout_size <- function(plots, units = c("mm", "cm", "in")) {
  units <- match.arg(units)

  sizes <- lapply(plots, function(p) {
    gtab <- ggplot2::ggplotGrob(p)
    width <- NA_real_
    height <- NA_real_
    if (all(as.character(gtab$widths) != "1null")) {
      width <- grid::convertWidth(
        sum(gtab$widths) + ggplot2::unit(1, "mm"),  # +1 mm against edge clipping
        unitTo = units, valueOnly = TRUE
      )
    }
    if (all(as.character(gtab$heights) != "1null")) {
      height <- grid::convertHeight(
        sum(gtab$heights) + ggplot2::unit(1, "mm"),
        unitTo = units, valueOnly = TRUE
      )
    }
    c(width = width, height = height)
  })

  widths <- vapply(sizes, `[[`, numeric(1), "width")
  heights <- vapply(sizes, `[[`, numeric(1), "height")
  overall_width <- if (!anyNA(widths)) max(widths) else NA_real_
  overall_height <- if (!anyNA(heights)) max(heights) else NA_real_

  list(units = units, max = c(width = overall_width, height = overall_height))
}

# A page given smaller than the plot (its panel, labels and legends) cuts the plot at the page edge; the page is kept as
# given and the warning names the size the plot needs.
check_page_size <- function(width, height, needed, units) {
  # get_layout_size() adds 1 mm against edge clipping; a page that holds the plot without it is not short.
  tol <- switch(units, mm = 1.5, cm = 0.15, `in` = 0.06)
  short_w <- !is.na(width) && !is.na(needed[["width"]]) && width < needed[["width"]] - tol
  short_h <- !is.na(height) && !is.na(needed[["height"]]) && height < needed[["height"]] - tol
  if (!short_w && !short_h) return(invisible())
  fmt <- function(v) format(round(v, if (units == "mm") 0 else 2), nsmall = 0)
  page <- paste0(if (is.na(width)) "auto" else fmt(width), " x ", if (is.na(height)) "auto" else fmt(height))
  hint <- c(if (short_w) paste0("width = ", fmt(ceiling(needed[["width"]] * 100) / 100)),
            if (short_h) paste0("height = ", fmt(ceiling(needed[["height"]] * 100) / 100)))
  warning("save_plot: the plot needs ", fmt(needed[["width"]]), " x ", fmt(needed[["height"]]), " ", units,
          " but the page is ", page, " ", units, "; the part beyond the page is cut. Use ",
          paste(hint, collapse = " and "), " or larger, leave the size unset to fit the plot, or make the ",
          "panel or the labels smaller.", call. = FALSE)
}

# Arguments for the output device with the page background: `bg` when given, else the background the plot's theme
# declares (adjust_tree_theme(bgcolor = )), else white, as a figure's page and TaiJiTree Studio's export.
page_background <- function(dots, plot) {
  if (is.null(dots$bg)) {
    fill <- plot$theme$plot.background$fill
    dots$bg <- if (is.null(fill) || (length(fill) == 1L && is.na(fill))) "white" else fill
  }
  dots
}

burst_filename <- function(filename, n) {
  digits <- ceiling(log10(n + 1))
  paste0(
    tools::file_path_sans_ext(filename),
    "_",
    sprintf(paste0("%0", digits, "d"), seq_len(n)),
    ".",
    tools::file_ext(filename)
  )
}

#' Save a plot
#'
#' Export tree plots or a figure to a graphics file.
#'
#' @param x A tree plot, compatible plot, list of plots, or `taijifigure`
#'   object.
#' @param filename Output path with a file extension specifying the format.
#' @param width Output width or `NA` for automatic sizing.
#' @param height Output height or `NA` for automatic sizing.
#' @param units Measurement unit, `"mm"`, `"cm"`, or `"in"`.
#' @param padding Fractional margin around automatically measured dimensions.
#' @param multiple_files Whether to save a list of plots as separate PDF files.
#' @param view_plot Whether to display the plot after saving.
#' @param ... Additional graphics export arguments, such as `bg` for the page
#'   background.
#'
#' @details The page background is `bg` when given. Otherwise it is the
#'   background set with [adjust_tree_theme()] or a figure's canvas, and white
#'   when none is set. Use `bg = "transparent"` for a transparent image.
#'
#'   A `width` or `height` smaller than the plot cuts the plot at the page edge;
#'   `save_plot()` keeps the page size and warns with the size the plot needs.
#'
#' @return `x`, invisibly.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   save_plot(tempfile(fileext = ".pdf"), view_plot = FALSE)
#'
#' @export
save_plot <- function(x,
                      filename,
                      width = NA,
                      height = NA,
                      units = c("mm", "cm", "in"),
                      padding = 0.1,
                      multiple_files = FALSE,
                      view_plot = TRUE,
                      ...) {
  input <- x
  units <- match.arg(units)
  if (inherits(x, "taijifigure")) {
    dimensions <- figure_size(x, units)
    # A canvas is the page: written at its size (R's PDF devices write the page in whole points); raster images get
    # the pixel count of the size at `dpi`, rounded as studio rounds it.
    if (!is.null(x$canvas)) padding <- 0
    if (is.na(width)) width <- dimensions[["width"]] * (1 + padding)
    if (is.na(height)) height <- dimensions[["height"]] * (1 + padding)
    args <- list(...)
    if (is.null(args$bg)) args$bg <- "white"
    if (!is.null(x$canvas)) {
      ext <- tolower(tools::file_ext(filename))
      k <- switch(units, mm = 25.4, cm = 2.54, `in` = 1)
      if (ext %in% c("png", "jpg", "jpeg", "tiff", "bmp")) {
        dpi <- args$dpi %||% 300
        width <- (round(width / k * dpi) + 0.25) / dpi * k
        height <- (round(height / k * dpi) + 0.25) / dpi * k
      }
    }
    do.call(ggplot2::ggsave, c(list(filename = filename, plot = x, width = width, height = height, units = units), args))
    message("save_plot: saved to ", filename)
    if (view_plot) print(x)
    return(invisible(input))
  }
  plots <- to_ggplot_list(x)

  dimensions <- get_layout_size(plots, units)$max
  check_page_size(width, height, dimensions, units)
  if (is.na(width)) {
    width <- dimensions[["width"]] * (1 + padding)
  }
  if (is.na(height)) {
    height <- dimensions[["height"]] * (1 + padding)
  }

  dots <- list(...)
  if (length(plots) == 1) {
    do.call(ggplot2::ggsave, c(list(
      plot = plots[[1]],
      filename = filename,
      width = width,
      height = height,
      units = units
    ), page_background(dots, plots[[1]])))
    message("save_plot: saved to ", filename)
  } else {
    if (toupper(tools::file_ext(filename)) == "PDF" && !multiple_files) {
      # pdf() only accepts inches.
      unit_factor <- switch(units, "mm" = 25.4, "cm" = 2.54, "in" = 1)
      grDevices::pdf(
        file = filename,
        width = width / unit_factor,
        height = height / unit_factor,
        bg = page_background(dots, plots[[1]])$bg
      )
      invisible(lapply(plots, print))
      grDevices::dev.off()
      message("save_plot: saved multipage PDF to ", filename)
    } else {
      filenames <- burst_filename(filename, length(plots))
      Map(
        function(p, f) {
          do.call(ggplot2::ggsave, c(list(
            plot = p,
            filename = f,
            width = width,
            height = height,
            units = units
          ), page_background(dots, p)))
        },
        plots, filenames
      )
      message("save_plot: saved multiple plots to ",
              paste(filenames, collapse = ", "))
    }
  }

  if (view_plot) {
    if (inherits(input, "taijitree") || ggplot2::is_ggplot(input) ||
          inherits(input, "patchwork")) {
      print(input)
    } else {
      invisible(lapply(plots, print))
    }
  }
  invisible(input)
}
