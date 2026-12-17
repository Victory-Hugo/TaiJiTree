.time_modes <- c("auto", "branch", "age", "calendar")

# The tree carries reliable time metadata: every node has a numeric `height` (node height of time trees such as BEAST output)
# that agrees with "distance of the deepest tip minus node root distance" within 1% of tree depth, meaning branch lengths
# and node heights share one time unit; not decided when the branch lengths are not the tree's own.
time_tree_detected <- function(x) {
  if (!branch_scale_is_native(x)) return(FALSE)
  ld <- x$layout_data
  height <- ld[["height"]]
  if (!is.numeric(height) || anyNA(height) || any(!is.finite(height))) {
    return(FALSE)
  }
  depth <- max(ld$r, na.rm = TRUE)
  if (!is.finite(depth) || depth <= 0) return(FALSE)
  all(height >= 0) && max(abs(height - (depth - ld$r))) <= 0.01 * depth
}

# Time coordinate: linear map v = a + b * d from root distance d to tick value v.
# branch   v = d (the branch length itself)
# age      v = reference + (D - d), D the tree depth: age relative to the reference point (deepest tip)
# calendar v = reference - (D - d): absolute date with the deepest tip at `reference`
# reverse = TRUE mirrors tick values along the tree depth (v' = v(0) + v(D) - v); only labels change,
# no geometry moves.
resolve_time_axis <- function(x, time = "auto", reference = NULL,
                              reverse = FALSE, unit = NULL) {
  time <- match.arg(time, .time_modes)
  if (!is.null(reference) &&
      (!is.numeric(reference) || length(reference) != 1 ||
       !is.finite(reference))) {
    stop("`reference` must be NULL or a single finite number.", call. = FALSE)
  }
  if (!is.logical(reverse) || length(reverse) != 1 || is.na(reverse)) {
    stop("`reverse` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.null(unit) &&
      (!is.character(unit) || length(unit) != 1 || is.na(unit))) {
    stop("`unit` must be NULL or a single string.", call. = FALSE)
  }
  detected <- time_tree_detected(x)
  if (identical(time, "auto")) {
    time <- if (detected) "age" else if (is.null(reference)) "branch" else {
      stop("`reference` needs `time = \"age\"` or `time = \"calendar\"`: ",
           "no reliable time metadata was found in this tree.", call. = FALSE)
    }
  }
  if (time != "branch" && !branch_scale_is_native(x)) {
    stop("`time = \"", time, "\"` needs the tree's own branch lengths, but ",
         "this tree uses `branch.length = ", x$branch_length_desc, "`.",
         call. = FALSE)
  }
  if (identical(time, "branch") && !is.null(reference)) {
    stop("`reference` applies to `time = \"age\"` and `time = \"calendar\"`.",
         call. = FALSE)
  }
  if (identical(time, "calendar") && is.null(reference)) {
    stop("`time = \"calendar\"` needs `reference`, the calendar time of the ",
         "deepest tip.", call. = FALSE)
  }
  depth <- scale_grid_depth(x)
  ref <- reference %||% 0
  k <- switch(time, branch = -1, age = 1, calendar = -1)
  ref0 <- if (identical(time, "branch")) depth else ref
  if (isTRUE(reverse)) {
    a <- ref0
    b <- k
  } else {
    a <- ref0 + k * depth
    b <- -k
  }
  list(mode = time, reference = reference, reverse = isTRUE(reverse),
       unit = unit, detected = detected, depth = depth, a = a, b = b,
       to_value = function(d) a + b * d,
       to_depth = function(v) (v - a) / b)
}
