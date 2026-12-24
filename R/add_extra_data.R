read_extra_data <- function(data, sheet = NULL, ...) {
  if (is.data.frame(data)) {
    return(as.data.frame(data, stringsAsFactors = FALSE))
  }
  if (!is.character(data) || length(data) != 1 || is.na(data)) {
    stop("`data` must be a data.frame or a single file path.",
         call. = FALSE)
  }
  if (!file.exists(data)) {
    stop("`data` file does not exist: ", data, call. = FALSE)
  }

  ext <- tolower(tools::file_ext(data))
  if (ext == "csv") {
    if (requireNamespace("readr", quietly = TRUE)) {
      out <- readr::read_csv(data, show_col_types = FALSE,
                             progress = FALSE, ...)
    } else {
      out <- utils::read.csv(data, check.names = FALSE,
                             stringsAsFactors = FALSE, ...)
    }
    return(as.data.frame(out, stringsAsFactors = FALSE))
  }
  if (ext %in% c("tsv", "txt")) {
    if (requireNamespace("readr", quietly = TRUE)) {
      out <- readr::read_tsv(data, show_col_types = FALSE,
                             progress = FALSE, ...)
    } else {
      out <- utils::read.delim(data, check.names = FALSE,
                               stringsAsFactors = FALSE, ...)
    }
    return(as.data.frame(out, stringsAsFactors = FALSE))
  }
  if (ext %in% c("xlsx", "xls")) {
    if (!requireNamespace("readxl", quietly = TRUE)) {
      stop("Reading Excel files requires the `readxl` package. ",
           "Install it with install.packages(\"readxl\").",
           call. = FALSE)
    }
    args <- c(list(path = data), list(...))
    if (!is.null(sheet)) {
      args$sheet <- sheet
    }
    return(as.data.frame(do.call(readxl::read_excel, args),
                         stringsAsFactors = FALSE))
  }

  stop("Unsupported extra data file extension `.", ext, "`. ",
       "Use csv, tsv, txt, xlsx or xls.", call. = FALSE)
}

resolve_extra_data_by <- function(by, tree_by, data_by) {
  if (!is.null(by) && (!is.null(tree_by) || !is.null(data_by))) {
    stop("Use either `by` or `tree_by`/`data_by`, not both.",
         call. = FALSE)
  }
  if (!is.null(by)) {
    if (!is.character(by) || length(by) != 1 || is.na(by)) {
      stop("`by` must be a single column name.", call. = FALSE)
    }
    nm <- names(by)
    if (!is.null(nm) && nzchar(nm)) {
      return(list(tree_by = nm, data_by = unname(by)))
    }
    return(list(tree_by = by, data_by = by))
  }
  if (is.null(tree_by) && is.null(data_by)) {
    return(NULL)
  }
  if (is.null(tree_by) || is.null(data_by) ||
      !is.character(tree_by) || !is.character(data_by) ||
      length(tree_by) != 1 || length(data_by) != 1 ||
      is.na(tree_by) || is.na(data_by)) {
    stop("`tree_by` and `data_by` must both be single column names.",
         call. = FALSE)
  }
  list(tree_by = tree_by, data_by = data_by)
}

# Join keys are coerced to character. A whole-number double is written as a fixed integer:
# readr/readxl read numeric columns as double, and as.character(1e5) gives "1e+05", which would not match node 100000.
extra_key_chr <- function(x) {
  out <- as.character(x)
  if (is.double(x)) {
    whole <- is.finite(x) & x == trunc(x) & abs(x) < 1e15
    v <- x[whole]
    v[v == 0] <- 0
    out[whole] <- sprintf("%.0f", v)
  }
  out
}

match_count <- function(x, table) {
  x <- unique(extra_key_chr(x[!is.na(x)]))
  table <- unique(extra_key_chr(table[!is.na(table)]))
  sum(x %in% table)
}

# When the key sits in the row names (e.g. a shifted header), materialise them as a temporary column for the join and exclude it as a key.
.taijitree_rowname_key <- ".taijitree_rowname"

resolve_guess_scores <- function(all_scores, tips, all_nodes, source, row_key = NULL) {
  best <- max(all_scores)
  best_cols <- names(all_scores)[all_scores == best]
  if (length(best_cols) > 1) {
    stop("Multiple possible join keys were found (by ", source, "): ",
         paste(best_cols, collapse = ", "), ". Use `by` or ",
         "`tree_by`/`data_by` explicitly.", call. = FALSE)
  }
  col <- best_cols
  if (identical(col, "node")) {
    return(list(tree_by = "node", data_by = "node", matches = best,
                denominator = length(all_nodes), from_rownames = FALSE))
  }
  list(tree_by = "label", data_by = col, matches = best,
       denominator = length(tips),
       from_rownames = identical(col, row_key))
}

# Diagnostics when key guessing fails: matches per column, example tip names, column names.
guess_failure_message <- function(data, tips) {
  cols <- names(data)
  counts <- vapply(cols, function(col) match_count(data[[col]], tips),
                   integer(1))
  ord <- order(counts, decreasing = TRUE)
  lines <- vapply(utils::head(ord, 3L), function(i) {
    paste0("  - ", cols[i], ": ", counts[i], "/", length(tips),
           " tips matched")
  }, character(1))
  paste0(
    "Could not guess a join key for `add_extra_data()` -- no data column ",
    "matched the tree tip labels or node ids.\n",
    "Best-matching data columns:\n", paste(lines, collapse = "\n"), "\n",
    "Tree tip labels look like: ",
    paste(utils::head(tips, 3L), collapse = ", "), "\n",
    "Data columns: ", paste(cols, collapse = ", "), "\n",
    "Fix the key column, or set `by` / `tree_by` / `data_by` explicitly."
  )
}

# Guess the key for by = NULL: known column names first, then overlap of each column (including row names) with tip labels or nodes.
guess_extra_data_by <- function(x, data) {
  tips <- x$layout_data$label[x$layout_data$isTip & !is.na(x$layout_data$label)]
  all_nodes <- x$layout_data$node

  candidates <- intersect(
    c("label", "tip", "taxa", "taxon", "name", "sample", "sample_id", "id"),
    names(data)
  )
  scores <- vapply(candidates, function(col) match_count(data[[col]], tips),
                   integer(1))
  node_score <- integer(0)
  if ("node" %in% names(data)) {
    node_score <- c(node = match_count(data$node, all_nodes))
  }
  named_scores <- c(scores, node_score)
  named_scores <- named_scores[named_scores > 0]
  if (length(named_scores) > 0) {
    return(resolve_guess_scores(named_scores, tips, all_nodes, "column name"))
  }

  content <- vapply(names(data), function(col) match_count(data[[col]], tips),
                    integer(1))
  names(content) <- names(data)
  row_key <- unused_plot_column(data, .taijitree_rowname_key)
  rn <- rownames(data)
  if (!is.null(rn) && !identical(rn, as.character(seq_len(nrow(data))))) {
    rn_score <- match_count(rn, tips)
    names(rn_score) <- row_key
    content <- c(content, rn_score)
  }
  content <- content[content > 0]
  if (length(content) == 0) {
    stop(guess_failure_message(data, tips), call. = FALSE)
  }
  resolve_guess_scores(content, tips, all_nodes, "content", row_key)
}

extra_match_rate <- function(x, data, tree_by, data_by) {
  if (identical(tree_by, "label")) {
    tree_key <- x$layout_data$label[x$layout_data$isTip &
                                      !is.na(x$layout_data$label)]
  } else {
    tree_key <- x$layout_data[[tree_by]]
  }
  tree_key <- unique(extra_key_chr(tree_key[!is.na(tree_key)]))
  data_key <- unique(extra_key_chr(data[[data_by]][!is.na(data[[data_by]])]))
  list(matched = sum(tree_key %in% data_key), denom = length(tree_key))
}

validate_extra_data_keys <- function(x, data, tree_by, data_by) {
  if (!tree_by %in% names(x$layout_data)) {
    stop("`tree_by` must be a column in the taijitree layout data.",
         call. = FALSE)
  }
  if (!data_by %in% names(data)) {
    stop("`data_by` must be a column in `data`.", call. = FALSE)
  }
  key <- data[[data_by]]
  key <- key[!is.na(key)]
  dup <- duplicated(extra_key_chr(key))
  if (any(dup)) {
    stop("`data_by` contains duplicated keys. `add_extra_data()` requires ",
         "one annotation row per tree node or tip.", call. = FALSE)
  }
}

.collapse_fields <- c(".original_isTip", ".is_collapsed", ".collapsed_n_tips")

rename_conflicting_extra_cols <- function(data, data_by, existing, suffix) {
  cols <- setdiff(names(data), data_by)
  conflicts <- intersect(cols, existing)
  if (length(conflicts) == 0) {
    return(list(data = data, renamed = character(0)))
  }

  used <- union(existing, names(data))
  ending <- suffix[2]
  k <- 1L
  while (any(paste0(conflicts, ending) %in% used)) {
    k <- k + 1L
    ending <- paste0(suffix[2], k)
  }
  assigned <- paste0(conflicts, ending)
  names(data)[match(conflicts, names(data))] <- assigned
  warning("Extra data columns conflict with existing tree data and were renamed: ",
          paste(paste(conflicts, assigned, sep = " -> "), collapse = ", "), ".",
          call. = FALSE)
  list(data = data, renamed = conflicts)
}

join_extra_annotations <- function(x, data, tree_by, data_by, join) {
  tree_key <- extra_key_chr(x$layout_data[[tree_by]])
  data_key <- extra_key_chr(data[[data_by]])
  # Missing keys are not matched; otherwise rows with an empty key would join to every unlabelled internal node.
  idx <- match(tree_key, data_key, incomparables = NA)
  matched_tree <- !is.na(idx)
  extra_cols <- setdiff(names(data), data_by)
  ann <- data.frame(node = x$layout_data$node, stringsAsFactors = FALSE)
  for (col in extra_cols) {
    ann[[col]] <- data[[col]][idx]
  }

  if (join == "inner") {
    ann <- ann[matched_tree, , drop = FALSE]
  } else if (join %in% c("right", "full")) {
    matched_data <- !is.na(match(data_key, tree_key, incomparables = NA))
    if (join == "right") {
      ann <- ann[matched_tree, , drop = FALSE]
    }
    unmatched <- data[!matched_data, , drop = FALSE]
    if (nrow(unmatched) > 0) {
      rows <- data.frame(node = rep(NA_integer_, nrow(unmatched)),
                         stringsAsFactors = FALSE)
      for (col in extra_cols) {
        rows[[col]] <- unmatched[[col]]
      }
      ann <- rbind(ann, rows)
    }
  }
  rownames(ann) <- NULL
  ann
}

combine_node_data <- function(old, new) {
  new <- new[!is.na(new$node), , drop = FALSE]
  new$node <- as.integer(new$node)
  if (is.null(old) || nrow(old) == 0) {
    return(new[!duplicated(new$node), , drop = FALSE])
  }
  nodes <- sort(unique(c(old$node, new$node)))
  out <- data.frame(node = nodes, stringsAsFactors = FALSE)
  idx_old <- match(nodes, old$node)
  for (col in setdiff(names(old), "node")) {
    out[[col]] <- old[[col]][idx_old]
  }
  idx_new <- match(nodes, new$node)
  for (col in setdiff(names(new), c("node", names(out)))) {
    out[[col]] <- new[[col]][idx_new]
  }
  out
}

sync_extra_data_to_layers <- function(x) {
  x$layout_data <- merge_node_data(x$layout_data, x$node_data)
  x$segments <- merge_node_data(x$segments, x$node_data)
  x$arcs <- merge_node_data(x$arcs, x$node_data, "group")
  x$curves <- merge_node_data(x$curves, x$node_data)
  for (i in x$branch_layers) {
    dat <- x$plot$layers[[i]]$data
    if (is.data.frame(dat)) {
      key <- if ("node" %in% names(dat)) "node" else "group"
      x <- set_layer_fields(x, i, data = merge_node_data(dat, x$node_data, key))
    }
  }
  x
}

#' Join annotations to a tree
#'
#' Match external records to tips or internal nodes using a shared key.
#'
#' @param x A `taijitree` object.
#' @param data Data frame or path to a CSV, TSV, TXT, XLS, or XLSX file.
#' @param by Shared key or named mapping such as `c(label = "sample_id")`,
#'   inferred when `NULL`.
#' @param tree_by Explicit key column in the tree.
#' @param data_by Explicit key column in `data`.
#' @param join Join type controlling which rows to retain.
#' @param suffix Two suffixes. Tree fields keep their names. Conflicting annotation
#'   fields use the second suffix (default `.extra`), followed by 2, 3, etc.
#'   if needed to keep all joined names unique.
#' @param sheet Spreadsheet sheet name or index.
#' @param quiet Whether to suppress matching messages.
#' @param ... Additional file reading arguments.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' d <- data.frame(label = LETTERS[1:15], group = rep(1:3, each = 5))
#' taiji_example_codeml_tree |> taijitree() |> add_extra_data(d, by = "label")
#'
#' @export
add_extra_data <- function(x, data, by = NULL, tree_by = NULL, data_by = NULL,
                           join = c("left", "inner", "right", "full"),
                           suffix = c(".tree", ".extra"), sheet = NULL,
                           quiet = FALSE, ...) {
  check_taijitree(x)
  join <- match.arg(join)
  if (!is.character(suffix) || length(suffix) != 2 || anyNA(suffix)) {
    stop("`suffix` must be a character vector of length 2.", call. = FALSE)
  }

  data <- read_extra_data(data, sheet = sheet, ...)
  if (anyDuplicated(names(data))) stop("Annotation column names must be unique.", call. = FALSE)
  if (nrow(data) == 0) {
    stop("`data` must contain at least one row.", call. = FALSE)
  }

  key <- resolve_extra_data_by(by, tree_by, data_by)
  guessed <- FALSE
  if (is.null(key)) {
    key <- guess_extra_data_by(x, data)
    guessed <- TRUE
  }
  tree_by <- key$tree_by
  data_by <- key$data_by

  # The match was on row names (shifted header): materialise them as a column for the join and warn.
  if (isTRUE(guessed) && isTRUE(key$from_rownames)) {
    data[[data_by]] <- rownames(data)
    warning(
      "add_extra_data() matched the join key on the data's row names, not a ",
      "column. This usually means the file header is offset (missing the key ",
      "column's name). Fix the header so the key is a real column.",
      call. = FALSE
    )
  }
  validate_extra_data_keys(x, data, tree_by, data_by)

  if (isTRUE(guessed) && !isTRUE(quiet)) {
    rate <- key$matches / key$denominator
    message(
      "add_extra_data() guessed join key: tree_by = \"", tree_by,
      "\", data_by = \"", data_by, "\" (", key$matches, "/",
      key$denominator, " matched, ", round(rate * 100, 1), "%)."
    )
  }

  if (!isTRUE(quiet)) {
    mr <- extra_match_rate(x, data, tree_by, data_by)
    if (mr$denom > 0 && mr$matched / mr$denom < 0.6) {
      warning(
        "add_extra_data(): only ", mr$matched, "/", mr$denom, " (",
        round(mr$matched / mr$denom * 100, 1), "%) tree ",
        if (identical(tree_by, "label")) "tips" else "nodes",
        " matched join key tree_by = \"", tree_by, "\", data_by = \"",
        data_by, "\". Check the key column or the data.", call. = FALSE
      )
    }
  }

  existing <- unique(c(names(x$layout_data), names(x$node_data), .collapse_fields))
  renamed <- rename_conflicting_extra_cols(data, data_by, existing, suffix)
  data <- renamed$data

  ann <- join_extra_annotations(x, data, tree_by, data_by, join)
  x$node_data <- combine_node_data(x$node_data, ann)
  x <- sync_extra_data_to_layers(x)

  if (isTRUE(quiet)) {
    x$verbose <- FALSE
  }
  x
}
