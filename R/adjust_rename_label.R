#' Rename tip labels
#'
#' Change displayed names while retaining original tip IDs.
#'
#' @param x A `taijitree` object.
#' @param data Data frame mapping original tip IDs to names, omitted for reset.
#' @param id Original tip ID column.
#' @param name Display name column.
#' @param reset Whether to restore original labels when `data` is omitted.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(id = "E", name = "Sample A")
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   adjust_rename_label(d, "id", "name") |> add_tip_labels()
#'
#' @export
adjust_rename_label <- function(x, data = NULL, id = NULL, name = NULL,
                                reset = FALSE) {
  check_taijitree(x)
  if (!is.logical(reset) || length(reset) != 1L || is.na(reset)) {
    stop("`reset` must be TRUE or FALSE.", call. = FALSE)
  }
  if (is.null(data)) {
    if (!reset) {
      stop("`data` is required; use `reset = TRUE` to restore the original labels.",
           call. = FALSE)
    }
    x$tip_label_names <- NULL
  } else {
    x$tip_label_names <- rename_label_map(x$tree$tip.label, data, id, name)
  }
  if (any(vapply(x$layers, function(e) identical(e$type, "tip_labels"),
                 logical(1)))) {
    x <- rebuild_tip_labels(x)
  }
  x
}

# Named vector ID -> new name (only tips to be renamed); NULL when nothing changes.
rename_label_map <- function(tips, data, id, name) {
  if (!is.data.frame(data)) stop("`data` must be a data frame.", call. = FALSE)
  for (arg in c("id", "name")) {
    col <- get(arg)
    if (!is.character(col) || length(col) != 1L || is.na(col)) {
      stop("`", arg, "` must be a single column name of `data`.", call. = FALSE)
    }
    if (!col %in% names(data)) {
      stop("`", arg, "` column \"", col, "\" is not in `data`.", call. = FALSE)
    }
  }
  ids <- as.character(data[[id]])
  new <- as.character(data[[name]])
  usable <- !is.na(ids) & nzchar(ids)
  dup <- unique(ids[usable][duplicated(ids[usable])])
  if (length(dup) > 0L) {
    stop("Duplicated tip IDs in `data$", id, "`: ",
         paste(utils::head(dup, 5L), collapse = ", "),
         if (length(dup) > 5L) ", ...", call. = FALSE)
  }
  row <- match(tips, ids)
  new_name <- new[row]
  keep <- !is.na(row) & !is.na(new_name) & nzchar(trimws(new_name))
  if (!any(keep)) return(NULL)
  stats::setNames(new_name[keep], tips[keep])
}

# Display text in the layer data; tips without renaming keep their original label.
display_tip_labels <- function(labels, renamed) {
  if (length(renamed) == 0L) return(labels)
  hit <- match(labels, names(renamed))
  ifelse(is.na(hit), labels, unname(renamed)[hit])
}
