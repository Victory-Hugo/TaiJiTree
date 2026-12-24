#' Select all rows
#'
#' Include every annotation row in a layer.
#'
#'
#' @return A row selection function.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_annotation_text(label = node, data = all_rows())
#'
#' @export
all_rows <- function() {
  function(data) data
}

#' Filter annotation rows
#'
#' Restrict a layer to rows satisfying all conditions.
#'
#' @param ... Unquoted logical conditions that must all hold, excluding missing
#'   results.
#'
#' @return A row selection function.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   add_annotation_text(label = node, data = filter_rows(!isTip))
#'
#' @export
filter_rows <- function(...) {
  conds <- as.list(substitute(list(...)))[-1]
  if (length(conds) == 0) {
    stop("`filter_rows()` needs at least one condition.", call. = FALSE)
  }
  # Evaluated in the caller's environment so conditions can refer to local variables.
  env <- parent.frame()

  function(data) {
    keep <- rep(TRUE, nrow(data))
    for (cond in conds) {
      value <- eval(cond, data, env)
      if (!is.logical(value)) {
        stop("Each condition in `filter_rows()` must evaluate to a logical ",
             "vector; got ", class(value)[1], ".", call. = FALSE)
      }
      if (length(value) != 1 && length(value) != nrow(data)) {
        stop("Each condition in `filter_rows()` must have length 1 or ",
             nrow(data), "; got ", length(value), ".", call. = FALSE)
      }
      keep <- keep & !is.na(value) & value  # NA is treated as not selected
    }
    data[keep, , drop = FALSE]
  }
}

apply_row_selector <- function(selector, data, arg = "data") {
  if (!is.function(selector)) {
    stop("`", arg, "` must be a row selector such as `all_rows()` or ",
         "`filter_rows(...)`.", call. = FALSE)
  }
  out <- selector(data)
  if (!is.data.frame(out)) {
    stop("`", arg, "` must return a data frame.", call. = FALSE)
  }
  out
}

# Rows a layer draws: those `selector` keeps of the rows the layer would draw (NULL keeps all), in their order.
select_layer_rows <- function(rows, selector, arg = "data") {
  if (is.null(selector)) return(rows)
  kept <- apply_row_selector(selector, rows, arg)
  if (!"node" %in% names(kept)) {
    stop("`", arg, "` must keep the `node` column.", call. = FALSE)
  }
  rows[rows$node %in% kept$node, , drop = FALSE]
}

# The code of a `data` argument, for R code written from TaiJiTree Studio.
layer_data_expr <- function(expr) {
  if (is.null(expr)) return(NULL)
  paste(deparse(expr, width.cutoff = 500L), collapse = " ")
}
