# Node numbers. `x$tree` is numbered as ape requires (tips 1..n, internal nodes n+1.. in preorder) and is renumbered
# by every topology edit; `x$node_ids[i]` is the stable number of node i of `x$tree`. Stable numbers are those of the
# input tree: a node keeps its number through edits and a node created by an edit gets `x$node_id_max + 1`, one more
# than the highest number given so far (adjust_reroot(reset = TRUE) restores that count with the root, as undoing does
# in Studio). Every table (layout, annotations, layers, collapse state) and every user-facing argument uses stable
# numbers; only computations on `x$tree` use the ape numbering. webgl/src/model.js follows the same rules.

node_ids_of <- function(x) {
  x$node_ids %||% seq_len(length(x$tree$tip.label) + x$tree$Nnode)
}

node_id_max_of <- function(x) {
  x$node_id_max %||% max(node_ids_of(x))
}

# Stable numbers -> ape numbers of `x$tree`.
node_index <- function(x, node, arg = "node") {
  if (!is.numeric(node) || length(node) == 0L || anyNA(node) ||
      any(node != round(node))) {
    stop("`", arg, "` must be node numbers.", call. = FALSE)
  }
  ids <- node_ids_of(x)
  idx <- match(as.integer(node), ids)
  gone <- node[is.na(idx)]
  if (length(gone) > 0L) {
    removed <- gone[gone >= 1 & gone <= node_id_max_of(x)]
    if (length(removed) > 0L) {
      stop("`", arg, "`: node ", paste(utils::head(removed, 5L), collapse = ", "),
           " of the input tree is no longer in the tree after an earlier edit. ",
           "Node numbers always refer to the input tree; select the clade with ",
           "`tips = ` instead.", call. = FALSE)
    }
    stop("`", arg, "`: ", paste(utils::head(gone, 5L), collapse = ", "),
         " is not a node number of the tree.", call. = FALSE)
  }
  idx
}

# Internal counterpart of node_index() for numbers taken from the object's own tables.
node_index_of <- function(x, node) {
  match(node, node_ids_of(x))
}

# ape numbers of `x$tree` -> stable numbers.
node_id <- function(x, index) {
  node_ids_of(x)[index]
}

relabel_ids <- function(v, ids) {
  if (is.null(v) || length(v) == 0L) return(v)
  out <- ids[v]
  out[is.na(v)] <- NA_integer_
  out
}

relabel_layout <- function(lay, ids) {
  if (identical(ids, seq_along(ids))) return(lay)
  relabel_table <- function(dat, cols) {
    if (is.null(dat) || !is.data.frame(dat) || nrow(dat) == 0L) return(dat)
    for (col in intersect(cols, names(dat))) dat[[col]] <- relabel_ids(dat[[col]], ids)
    dat
  }
  lay$nodes <- relabel_table(lay$nodes, c("node", "parent"))
  lay$segments <- relabel_table(lay$segments, "node")
  lay$curves <- relabel_table(lay$curves, "node")
  lay$arcs <- relabel_table(lay$arcs, "group")
  if (!is.null(lay$collapse_polygons)) {
    shapes <- attr(lay$collapse_polygons, "shapes")
    lay$collapse_polygons <- relabel_table(lay$collapse_polygons, c("node", "group"))
    if (!is.null(shapes)) {
      names(shapes) <- as.character(relabel_ids(as.integer(names(shapes)), ids))
      attr(lay$collapse_polygons, "shapes") <- shapes
    }
  }
  lay
}

# `counts` is indexed by node number, so it is re-indexed by stable number.
relabel_collapse_state <- function(state, ids) {
  if (identical(ids, seq_along(ids))) return(state)
  map <- state$hidden_to_collapsed
  if (length(map) > 0L) {
    map <- stats::setNames(relabel_ids(unname(map), ids),
                           as.character(relabel_ids(as.integer(names(map)), ids)))
  }
  counts <- integer(max(ids))
  counts[ids] <- state$counts
  state$nodes <- relabel_ids(state$nodes, ids)
  state$hidden <- relabel_ids(state$hidden, ids)
  state$hidden_to_collapsed <- map
  state$counts <- counts
  state
}

# Stable numbers of the nodes of an edited tree: `slot_of[i]` is the old ape number of new node i, or a number above
# the old node count for a node the edit created.
edited_node_ids <- function(x, slot_of) {
  old <- node_ids_of(x)
  next_id <- node_id_max_of(x)
  ids <- integer(length(slot_of))
  fresh <- slot_of > length(old)
  ids[!fresh] <- old[slot_of[!fresh]]
  ids[fresh] <- next_id + seq_len(sum(fresh))
  list(ids = ids, max = max(next_id, ids))
}

# Tip labels indexed by stable number.
tip_labels_by_id <- function(x) {
  n <- length(x$tree$tip.label)
  out <- character(node_id_max_of(x))
  out[node_id(x, seq_len(n))] <- x$tree$tip.label
  out
}
