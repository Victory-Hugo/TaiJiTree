.taiji_state <- new.env(parent = emptyenv())

# Overview cards keep their trees so that each card's link returns its own tree; only the latest ones are kept.
.taiji_card_limit <- 10L

.register_card <- function(x) {
  id <- (if (is.null(.taiji_state$card_id)) 0L else .taiji_state$card_id) + 1L
  .taiji_state$card_id <- id
  cards <- c(.taiji_state$cards, stats::setNames(list(x), id))
  .taiji_state$cards <- utils::tail(cards, .taiji_card_limit)
  id
}

#' Get the node table of a tree
#'
#' Return one row per node with its topology, branch length, and all
#' annotation columns, including those joined by [add_extra_data()].
#'
#' @param x A `taijitree` object. If omitted, the tree of `card`, or else of the
#'   most recently printed overview, is used.
#' @param name Optional variable name. When given, the table is also stored
#'   under this name in `envir`, so it appears in the Environment pane of
#'   RStudio or the Variables pane of Positron. An existing variable is
#'   replaced only if it holds a table stored by a previous call and has not
#'   been changed since; otherwise a numbered name such as `taiji_nodes_2` is
#'   used.
#' @param envir Environment to store the table in when `name` is given.
#' @param card Number of a printed overview, as used by the link on its last
#'   line. The latest 10 overviews are kept.
#'
#' @return A data frame with columns `node`, `parent`, `label`,
#'   `branch.length`, `isTip`, and the annotation columns, one row per node in
#'   node order. `branch.length` is the length used for drawing, so it follows
#'   the `branch.length` argument of [taijitree()]. Returned invisibly when
#'   `name` is given.
#'
#' @examples
#' p <- taijitree(taiji_example_codeml_tree, verbose = FALSE)
#' head(node_info(p))
#'
#' @export
node_info <- function(x = NULL, name = NULL, envir = globalenv(), card = NULL) {
  if (is.null(x)) x <- .card_tree(card)
  check_taijitree(x)
  ld <- x$layout_data
  # Collapsing hides descendants and turns collapsed nodes into tips in the drawn table; rebuild the full one.
  if (any(.collapse_fields %in% names(ld))) {
    ld <- merge_node_data(
      relabel_layout(tree_to_layout(x$tree), node_ids_of(x))$nodes, x$node_data)
  }
  lead <- intersect(c("node", "parent", "label", "branch.length", "isTip"),
                    names(ld))
  annot <- setdiff(names(ld), c(.taijitree_struct_cols, lead))
  out <- ld[order(ld$node), c(lead, annot), drop = FALSE]
  rownames(out) <- NULL
  if (is.null(name)) return(out)
  if (!is.character(name) || length(name) != 1L || is.na(name) ||
      !identical(make.names(name), name)) {
    stop("`name` must be a single syntactic variable name.", call. = FALSE)
  }
  target <- .node_info_target(name, envir)
  assign(target, out, envir = envir)
  .taiji_state$stored[[target]] <- out
  message("`", target, "`: ", nrow(out), " nodes, ", ncol(out), " columns")
  invisible(out)
}

# A variable is reused only while it still holds exactly what node_info() stored there; anything else belongs to the user.
.node_info_target <- function(name, envir) {
  if (is.null(.taiji_state$stored)) .taiji_state$stored <- list()
  owned <- function(nm) {
    !exists(nm, envir = envir, inherits = FALSE) ||
      identical(get(nm, envir = envir, inherits = FALSE),
                .taiji_state$stored[[nm]])
  }
  target <- name
  i <- 1L
  while (!owned(target)) {
    i <- i + 1L
    target <- paste0(name, "_", i)
  }
  target
}

.card_tree <- function(card) {
  cards <- .taiji_state$cards
  if (is.null(card)) {
    if (length(cards) == 0L) {
      stop("No `taijitree` overview has been printed yet. Pass a ",
           "`taijitree` object as `x`.", call. = FALSE)
    }
    return(cards[[length(cards)]])
  }
  if (!is.numeric(card) || length(card) != 1L || is.na(card)) {
    stop("`card` must be a single overview number.", call. = FALSE)
  }
  x <- cards[[as.character(as.integer(card))]]
  if (is.null(x)) {
    stop("Overview ", card, " is no longer kept; only the latest ",
         .taiji_card_limit, " are. Print the tree again.", call. = FALSE)
  }
  x
}
