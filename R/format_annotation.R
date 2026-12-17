# Display rules for node annotations; webgl/src/annotation.js implements the same rules.

annotation_number_pattern <- "^[+-]?([0-9]+\\.?[0-9]*|\\.[0-9]+)([eE][+-]?[0-9]+)?$"

validate_annotation_format <- function(digits, left, right, sep) {
  if (!is.numeric(digits) || length(digits) != 1L || is.na(digits) ||
      digits != as.integer(digits) || digits < 0 || digits > 15) {
    stop("`digits` must be a single integer from 0 to 15.", call. = FALSE)
  }
  for (arg in c("left", "right", "sep")) {
    value <- get(arg)
    if (!is.character(value) || length(value) != 1L || is.na(value)) {
      stop("`", arg, "` must be a single string.", call. = FALSE)
    }
  }
  invisible(list(digits = as.integer(digits), left = left, right = right, sep = sep))
}

# Fixed notation as the Studio formatter writes it: no negative zero.
format_fixed <- function(x, digits) {
  sub("^-(0(\\.0*)?)$", "\\1", sprintf("%.*f", as.integer(digits), x))
}

format_annotation_token <- function(value, digits) {
  if (length(value) != 1L || is.na(value)) return(NA_character_)
  if (is.numeric(value)) {
    return(if (is.finite(value)) format_fixed(value, digits) else NA_character_)
  }
  text <- as.character(value)
  if (!nzchar(text) || identical(text, "NA")) return(NA_character_)
  if (grepl(annotation_number_pattern, text)) {
    number <- as.numeric(text)
    return(if (is.finite(number)) format_fixed(number, digits) else NA_character_)
  }
  text
}

# Annotation values (a vector, or a list column of numeric/character sets) as display text. Numbers are shown with
# `digits` decimals, a set of several values is joined with `sep` and wrapped in `left` and `right`, and a node
# without a value gets NA.
format_annotation <- function(x, digits = 2L, left = "[", right = "]", sep = ", ") {
  validate_annotation_format(digits, left, right, sep)
  items <- if (is.list(x)) x else as.list(x)
  vapply(items, function(value) {
    parts <- vapply(seq_along(value), function(i) format_annotation_token(value[[i]], digits), character(1))
    parts <- parts[!is.na(parts)]
    if (length(parts) == 0L) NA_character_
    else if (length(parts) == 1L) parts
    else paste0(left, paste(parts, collapse = sep), right)
  }, character(1))
}

# The format arguments of an add_annotation_text() call, as R code.
annotation_format_code <- function(format) {
  args <- paste0("digits = ", format$digits)
  if (!identical(format$left, "[")) args <- c(args, paste0("left = ", deparse(format$left)))
  if (!identical(format$right, "]")) args <- c(args, paste0("right = ", deparse(format$right)))
  if (!identical(format$sep, ", ")) args <- c(args, paste0("sep = ", deparse(format$sep)))
  paste(args, collapse = ", ")
}
