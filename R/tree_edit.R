# Topology edits: rerooting, rotating child branches and subtree extraction.
#
# Edited trees are renumbered in preorder (tips 1..n, root n+1, internal nodes increasing in preorder) as ape requires;
# the stable node numbers seen by users stay those of the input tree (see node_ids.R). TaiJiTree Studio uses the same
# rules, so both sides give the same numbers for the same tree.
# When numbering changes, node annotations (`node_data`, `node.label`) move with the branch: every branch on a reversed
# path keeps its own annotation and a tip's annotation always belongs to that tip.

# ---- Adjacency representation ----

# Slots 1..N are the original nodes; rerooting adds one slot for the new node on a branch.
phylo_adjacency <- function(tree) {
  n <- length(tree$tip.label)
  total <- n + tree$Nnode
  edge <- tree$edge
  par <- integer(total)
  par[edge[, 2]] <- edge[, 1]
  len <- rep(NA_real_, total)
  if (!is.null(tree$edge.length)) len[edge[, 2]] <- tree$edge.length
  kids <- unname(as.list(tree_child_index(tree)))
  list(
    n = n, par = par, kids = kids, len = len,
    root = setdiff(edge[, 1], edge[, 2]),
    src = seq_len(total),
    has_len = !is.null(tree$edge.length),
    tip_label = tree$tip.label,
    node_label = tree$node.label
  )
}

adjacency_preorder <- function(adj) {
  total <- length(adj$par)
  out <- integer(total)
  stack <- integer(total)
  sp <- 1L
  stack[1L] <- adj$root
  k <- 0L
  while (sp > 0L) {
    v <- stack[sp]
    sp <- sp - 1L
    k <- k + 1L
    out[k] <- v
    ch <- adj$kids[[v]]
    m <- length(ch)
    if (m > 0L) {
      stack[sp + seq_len(m)] <- ch[m:1L]
      sp <- sp + m
    }
  }
  out[seq_len(k)]
}

# Renumber in preorder and build the phylo; returns the new tree, the new number of each slot and the source slot of the annotation of each new number.
adjacency_to_phylo <- function(adj) {
  slots <- adjacency_preorder(adj)
  is_tip <- lengths(adj$kids[slots]) == 0L
  n <- sum(is_tip)
  new_id <- integer(length(adj$par))
  new_id[slots[is_tip]] <- seq_len(n)
  new_id[slots[!is_tip]] <- n + seq_len(sum(!is_tip))
  child <- slots[-1L]
  edge <- cbind(new_id[adj$par[child]], new_id[child])
  tree <- list(edge = edge, Nnode = length(slots) - n)
  if (adj$has_len) tree$edge.length <- adj$len[child]
  tips <- slots[is_tip]
  tree$tip.label <- adj$tip_label[tips]
  internal <- slots[!is_tip]
  if (!is.null(adj$node_label)) {
    from <- adj$src[internal]
    labels <- rep("", length(from))
    keep <- from > n_old_tips(adj)
    labels[keep] <- adj$node_label[from[keep] - n_old_tips(adj)]
    tree$node.label <- labels
  }
  class(tree) <- "phylo"
  attr(tree, "order") <- "cladewise"
  from_all <- integer(length(slots))
  from_all[new_id[slots]] <- ifelse(is_tip, slots, adj$src[slots])
  slot_of <- integer(length(slots))
  slot_of[new_id[slots]] <- slots
  list(tree = tree, new_id = new_id, from = from_all, slot_of = slot_of)
}

n_old_tips <- function(adj) length(adj$tip_label)

# ---- Rerooting ----

# Move the root to slot v: the path from the root to v is reversed and each branch on it keeps its annotation and length.
# An old root of degree 2 is merged into the adjacent branch.
reroot_adjacency <- function(adj, v) {
  if (adj$par[v] == 0L) return(adj)
  depth <- 1L
  u <- v
  while (adj$par[u] != 0L) {
    u <- adj$par[u]
    depth <- depth + 1L
  }
  a <- integer(depth)
  u <- v
  for (i in depth:1L) {
    a[i] <- u
    u <- adj$par[u]
  }
  K <- depth
  old_len <- adj$len[a]
  old_src <- adj$src[a]
  adj$par[a[-K]] <- a[-1L]
  adj$len[a[-K]] <- old_len[-1L]
  adj$src[a[-K]] <- old_src[-1L]
  adj$par[v] <- 0L
  adj$len[v] <- NA_real_
  adj$src[v] <- 0L
  if (K > 2L) {
    for (i in 2L:(K - 1L)) {
      ch <- adj$kids[[a[i]]]
      ch[ch == a[i + 1L]] <- a[i - 1L]
      adj$kids[[a[i]]] <- ch
    }
  }
  old_root <- a[1L]
  adj$kids[[old_root]] <- setdiff(adj$kids[[old_root]], a[2L])
  adj$kids[[v]] <- c(adj$kids[[v]], a[K - 1L])
  adj$root <- v

  rest <- adj$kids[[old_root]]
  next_to_root <- a[2L]
  if (length(rest) <= 1L) {
    ch <- adj$kids[[next_to_root]]
    at <- match(old_root, ch)
    if (length(rest) == 1L) {
      ch[at] <- rest
      adj$par[rest] <- next_to_root
      joined <- c(adj$len[rest], adj$len[old_root])
      adj$len[rest] <- if (all(is.na(joined))) NA_real_ else sum(joined, na.rm = TRUE)
    } else {
      ch <- ch[-at]
    }
    adj$kids[[next_to_root]] <- ch
    adj$kids[[old_root]] <- integer(0)
    adj$par[old_root] <- 0L
    adj$dead <- c(adj$dead, old_root)
  }
  adj$changed <- c(adj$changed, a)
  adj
}

# Insert a new node on the branch between node and its parent; the side near node takes the fraction `position` of the branch length.
subdivide_branch <- function(adj, node, position) {
  slot <- length(adj$par) + 1L
  parent <- adj$par[node]
  total <- adj$len[node]
  adj$par[slot] <- parent
  adj$kids[[slot]] <- node
  adj$len[slot] <- if (is.na(total)) NA_real_ else (1 - position) * total
  adj$len[node] <- if (is.na(total)) NA_real_ else position * total
  adj$src[slot] <- if (node > adj$n) adj$src[node] else 0L
  ch <- adj$kids[[parent]]
  ch[ch == node] <- slot
  adj$kids[[parent]] <- ch
  adj$par[node] <- slot
  adj$slot <- slot
  adj
}

reroot_tree_node <- function(tree, node, branch = FALSE, position = 0.5) {
  adj <- phylo_adjacency(tree)
  if (!adj$has_len) {
    # Branches without lengths are drawn with length 1; splitting and joining uses the drawn lengths.
    adj$len[adj$par != 0L] <- 1
    adj$has_len <- TRUE
  }
  adj$dead <- integer(0)
  adj$changed <- integer(0)
  old_total <- length(adj$par)
  target <- node
  if (isTRUE(branch)) {
    adj <- subdivide_branch(adj, node, position)
    target <- adj$slot
  }
  adj <- reroot_adjacency(adj, target)
  built <- adjacency_to_phylo(adj)
  unchanged <- setdiff(seq_len(old_total), c(adj$changed, adj$dead))
  map <- rep(NA_integer_, old_total)
  map[unchanged] <- built$new_id[unchanged]
  list(tree = built$tree, from = built$from, slot_of = built$slot_of, map = map)
}

# Counterpart of old internal nodes in the new tree: the same node only if both the tip set and the partition into child branches agree, otherwise NA.
clade_match <- function(old_tree, new_tree, nodes) {
  if (length(nodes) == 0L) return(integer(0))
  n_old <- length(old_tree$tip.label)
  n_new <- length(new_tree$tip.label)
  old_kids <- tree_child_index(old_tree)
  new_kids <- tree_child_index(new_tree)
  old_counts <- descendant_tip_counts(old_tree)
  new_counts <- descendant_tip_counts(new_tree)
  vapply(nodes, function(nd) {
    if (nd <= n_old) return(NA_integer_)
    members <- descendant_nodes(old_tree, nd, self_include = FALSE, kids = old_kids)
    labels <- old_tree$tip.label[members[members <= n_old]]
    if (length(labels) < 2L || !all(labels %in% new_tree$tip.label)) {
      return(NA_integer_)
    }
    mrca <- as.integer(ape::getMRCA(new_tree, labels))
    if (length(mrca) != 1L || is.na(mrca) || mrca <= n_new ||
        new_counts[mrca] != length(labels)) {
      return(NA_integer_)
    }
    if (!identical(sort(old_counts[old_kids[[nd]]]),
                   sort(new_counts[new_kids[[mrca]]]))) {
      return(NA_integer_)
    }
    mrca
  }, integer(1))
}

# ---- Annotations and rules move with the numbering ----

# `from` gives the old ape number whose annotation each new node takes (0: none); rows are keyed by stable numbers.
remap_node_data <- function(node_data, from, old_ids, new_ids) {
  if (is.null(node_data) || nrow(node_data) == 0L) return(node_data)
  source <- rep(NA_integer_, length(from))
  source[from > 0L] <- old_ids[from[from > 0L]]
  out <- node_data[match(source, node_data$node), , drop = FALSE]
  out$node <- new_ids
  rownames(out) <- NULL
  out
}

remap_rule_table <- function(rules, old_tree, new_tree) {
  if (is.null(rules) || nrow(rules) == 0L) return(rules)
  target <- clade_match(old_tree, new_tree, rules$node)
  keep <- !is.na(target)
  if (!all(keep)) {
    warning(sum(!keep), " clade rule(s) were dropped because their clade no ",
            "longer exists after the tree edit.", call. = FALSE)
  }
  out <- rules[keep, , drop = FALSE]
  out$node <- target[keep]
  rownames(out) <- NULL
  out
}

remap_rotations <- function(rot, old_tree, new_tree) {
  if (is.null(rot) || length(rot) == 0L) return(rot)
  target <- clade_match(old_tree, new_tree, as.integer(names(rot)))
  keep <- !is.na(target)
  if (!any(keep)) return(integer(0))
  stats::setNames(rot[keep], as.character(target[keep]))
}

# Recompute layout-related state after editing; node annotations and layer rules move with the numbering.
apply_tree_edit <- function(x, new_tree, from, slot_of, new_source = NULL) {
  old_tree <- x$tree
  if (!is.null(x$source_tree)) x$source_tree <- new_source
  new_tree <- reapply_branch_length(new_tree, x$branch_length_spec)
  ids <- edited_node_ids(x, slot_of)
  x$node_data <- remap_node_data(x$node_data, from, node_ids_of(x), ids$ids)
  x$node_ids <- ids$ids
  x$node_id_max <- ids$max
  x$rotations <- remap_rotations(x$rotations, old_tree, new_tree)
  x$clade_colors <- remap_rule_table(x$clade_colors, old_tree, new_tree)
  x$clades <- remap_clades(x$clades, old_tree, new_tree)
  x$tree <- new_tree
  refresh_layout_state(x)
}

# Branch-length mode is recomputed with the topology: cladogram and uniform lengths follow from the topology; other modes keep the edited lengths.
reapply_branch_length <- function(tree, spec) {
  if (is.character(spec) && identical(spec, "none")) {
    return(set_cladogram_branch_length(tree))
  }
  if (is.numeric(spec) && length(spec) == 1L) {
    tree$edge.length <- rep(spec, nrow(tree$edge))
  }
  tree
}

refresh_layout_state <- function(x) {
  layout <- relabel_layout(tree_to_layout(x$tree), node_ids_of(x))
  layout$nodes <- merge_node_data(layout$nodes, x$node_data)
  tips <- layout$nodes[layout$nodes$isTip, ]
  x$layout_data <- layout$nodes
  x$segments <- layout$segments
  x$arcs <- layout$arcs
  x$curves <- layout$curves
  x$tip_pos <- tips[, c("label", "y")]
  if (!is.null(x$node_data) && nrow(x$node_data) > 0L) {
    x <- sync_extra_data_to_layers(x)
  }
  x
}

# ---- Node arguments ----

# `node` is a node number, `tips` a vector of tip labels (their MRCA) or a list of label vectors (one node per vector).
# Returns ape numbers of `x$tree`; `node` holds stable numbers.
resolve_edit_nodes <- function(x, node = NULL, tips = NULL,
                               internal = TRUE, caller = "adjust_*()") {
  if (!is.null(node) == !is.null(tips)) {
    stop("`", caller, "` needs exactly one of `node` or `tips`.", call. = FALSE)
  }
  tree <- x$tree
  n <- length(tree$tip.label)
  if (!is.null(node)) {
    nodes <- node_index(x, node)
  } else {
    sets <- if (is.list(tips)) tips else list(tips)
    nodes <- vapply(sets, function(set) {
      if (!is.character(set) || length(set) == 0L || anyNA(set)) {
        stop("`tips` must be tip labels.", call. = FALSE)
      }
      missing <- setdiff(set, tree$tip.label)
      if (length(missing) > 0L) {
        stop("`tips` not found in the tree: ", paste(utils::head(missing, 5L),
                                                   collapse = ", "), call. = FALSE)
      }
      if (length(unique(set)) == 1L) return(match(set[1L], tree$tip.label))
      as.integer(ape::getMRCA(tree, set))
    }, integer(1))
  }
  if (internal && any(nodes <= n)) {
    stop("`", caller, "` needs internal nodes.", call. = FALSE)
  }
  unique(nodes)
}

check_not_drawn <- function(x, caller) {
  if (isTRUE(x$has_tree)) {
    stop("`", caller, "()` changes the tree and must come before the tree is ",
         "drawn; call it right after `taijitree()`.", call. = FALSE)
  }
  invisible(TRUE)
}

#' Reroot a phylogenetic tree
#'
#' Place the root at a node or along a branch.
#'
#' @param x A `taijitree` object without a tree layer.
#' @param node New root node or child of the selected branch, numbered as in the
#'   input tree.
#' @param tips Tip labels identifying the most recent common ancestor (MRCA).
#' @param branch Whether to place the root on the branch above the selected
#'   node.
#' @param position Fraction of the selected branch between the new root and
#'   `node`.
#' @param reset Whether to restore the tree before rerooting.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> adjust_reroot(node = 1, branch = TRUE) |>
#'   add_tree()
#'
#' @export
adjust_reroot <- function(x, node = NULL, tips = NULL, branch = FALSE,
                          position = 0.5, reset = FALSE) {
  check_taijitree(x)
  check_not_drawn(x, "adjust_reroot")
  if (!is.logical(reset) || length(reset) != 1L || is.na(reset)) {
    stop("`reset` must be TRUE or FALSE.", call. = FALSE)
  }
  if (reset) {
    snapshot <- x$root_origin
    if (is.null(snapshot)) return(x)
    old_tree <- x$tree
    x$rotations <- remap_rotations(x$rotations, old_tree, snapshot$tree)
    x$clade_colors <- remap_rule_table(x$clade_colors, old_tree, snapshot$tree)
    x$clades <- remap_clades(x$clades, old_tree, snapshot$tree)
    x$tree <- snapshot$tree
    x$source_tree <- snapshot$source_tree
    x$node_data <- snapshot$node_data
    x$node_ids <- snapshot$node_ids
    x$node_id_max <- snapshot$node_id_max
    x$root_origin <- NULL
    return(refresh_layout_state(x))
  }
  if (!is.logical(branch) || length(branch) != 1L || is.na(branch)) {
    stop("`branch` must be TRUE or FALSE.", call. = FALSE)
  }
  if (!is.numeric(position) || length(position) != 1L || is.na(position) ||
      position <= 0 || position >= 1) {
    stop("`position` must be a single number between 0 and 1 (exclusive).",
         call. = FALSE)
  }
  target <- resolve_edit_nodes(x, node, tips, internal = !branch,
                               caller = "adjust_reroot()")
  if (length(target) != 1L) {
    stop("`adjust_reroot()` takes a single node.", call. = FALSE)
  }
  n <- length(x$tree$tip.label)
  if (target == n + 1L && !branch) return(x)
  if (target == n + 1L && branch) {
    stop("The root has no branch above it.", call. = FALSE)
  }
  edited <- reroot_tree_node(x$tree, target, branch, position)
  edited_source <- if (!is.null(x$source_tree)) {
    reroot_tree_node(x$source_tree, target, branch, position)$tree
  }
  if (is.null(x$root_origin)) {
    x$root_origin <- list(tree = x$tree, source_tree = x$source_tree,
                          node_data = x$node_data, node_ids = node_ids_of(x),
                          node_id_max = node_id_max_of(x))
  }
  apply_tree_edit(x, edited$tree, edited$from, edited$slot_of, edited_source)
}

# ---- Rotating child branches ----

# Rotate the child order left `times` times: [c1, c2, ..., cm] becomes [c2, ..., cm, c1].
rotate_children <- function(children, times) {
  m <- length(children)
  if (m < 2L) return(children)
  shift <- times %% m
  if (shift == 0L) return(children)
  children[c(seq.int(shift + 1L, m), seq_len(shift))]
}

# Node numbers stay unchanged; only the child order changes, and edge is rewritten in preorder.
reorder_children <- function(tree, rotations) {
  if (is.null(rotations) || length(rotations) == 0L) return(tree)
  adj <- phylo_adjacency(tree)
  nodes <- as.integer(names(rotations))
  for (i in seq_along(nodes)) {
    adj$kids[[nodes[i]]] <- rotate_children(adj$kids[[nodes[i]]], rotations[[i]])
  }
  slots <- adjacency_preorder(adj)
  child <- slots[-1L]
  tree$edge <- cbind(adj$par[child], child)
  if (adj$has_len) tree$edge.length <- adj$len[child]
  attr(tree, "order") <- "cladewise"
  tree
}

#' Rotate branches at internal nodes
#'
#' Reorder child branches at selected internal nodes.
#'
#' @param x A `taijitree` object without a tree layer.
#' @param node Internal node numbers of the input tree.
#' @param tips Tip labels identifying an MRCA, or a list of such vectors.
#' @param times Rotation count, negative to reverse direction or zero to clear
#'   rotations.
#' @param reset Whether to clear selected rotations, or all rotations without a
#'   selection.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> adjust_rotate(tips = c("E", "O")) |>
#'   add_tree()
#'
#' @export
adjust_rotate <- function(x, node = NULL, tips = NULL, times = 1L,
                          reset = FALSE) {
  check_taijitree(x)
  check_not_drawn(x, "adjust_rotate")
  if (!is.logical(reset) || length(reset) != 1L || is.na(reset)) {
    stop("`reset` must be TRUE or FALSE.", call. = FALSE)
  }
  if (reset && is.null(node) && is.null(tips)) {
    x$rotations <- integer(0)
    return(x)
  }
  if (!is.numeric(times) || length(times) != 1L || is.na(times) ||
      times != round(times)) {
    stop("`times` must be a single whole number.", call. = FALSE)
  }
  nodes <- resolve_edit_nodes(x, node, tips, caller = "adjust_rotate()")
  current <- x$rotations
  if (is.null(current)) current <- integer(0)
  kids <- tree_child_index(x$tree)
  for (nd in nodes) {
    key <- as.character(nd)
    m <- length(kids[[nd]])
    old <- if (key %in% names(current)) current[[key]] else 0L
    value <- if (reset || times == 0) 0L else old + as.integer(times)
    value <- if (m > 0L) as.integer(value %% m) else 0L
    current <- current[names(current) != key]
    if (value != 0L) current[key] <- value
  }
  x$rotations <- current
  x
}

# ---- Subtree extraction ----

#' Extract a subtree
#'
#' Keep the descendants of one internal node and discard existing plot layers.
#'
#' @param x A `taijitree` object.
#' @param node Internal node number of the subtree root in the input tree.
#' @param tips Tip labels identifying the most recent common ancestor (MRCA).
#' @param keep_collapse Whether to retain collapsed clades among surviving
#'   tips.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> adjust_prune(tips = c("E", "F")) |>
#'   add_tree()
#'
#' @export
adjust_prune <- function(x, node = NULL, tips = NULL, keep_collapse = TRUE) {
  check_taijitree(x)
  check_keep_collapse(keep_collapse)
  target <- resolve_edit_nodes(x, node, tips, caller = "adjust_prune()")
  if (length(target) != 1L) {
    stop("`adjust_prune()` takes a single node.", call. = FALSE)
  }
  subtree_of <- function(tree) {
    adj <- phylo_adjacency(tree)
    adj$root <- target
    adj$par[target] <- 0L
    adj$len[target] <- NA_real_
    adjacency_to_phylo(adj)
  }
  built <- subtree_of(x$tree)
  sub_tree <- built$tree
  out <- taijitree(sub_tree, width = x$width, height = x$height, unit = x$unit,
                   verbose = FALSE)
  out$input <- x$input
  out$source_tree <- if (!is.null(x$source_tree)) subtree_of(x$source_tree)$tree
  ids <- edited_node_ids(x, built$slot_of)
  out$node_data <- remap_node_data(x$node_data, built$from, node_ids_of(x), ids$ids)
  out$node_ids <- ids$ids
  out$node_id_max <- ids$max
  out$branch_length_desc <- x$branch_length_desc
  out$branch_length_spec <- x$branch_length_spec
  out$verbose <- x$verbose
  out <- carry_clades(out, x$tree, clades_of(x), built, keep_collapse)
  refresh_layout_state(out)
}

# ---- Dropping branches and tips ----

# Remove drop (tip indices) and collapse single-child nodes: a collapsed node and its upper branch merge into the retained child below (lengths add,
# the child's own annotation is kept); when the root has a single child left that child becomes the new root and its upper branch length is dropped.
# Returns the new tree and from (old number of each new number).
remove_tips_tree <- function(tree, drop) {
  adj <- phylo_adjacency(tree)
  total <- length(adj$par)
  alive <- rep(FALSE, total)
  alive[setdiff(seq_len(adj$n), drop)] <- TRUE
  order <- adjacency_preorder(adj)
  for (v in rev(order)) {
    if (v > adj$n) alive[v] <- any(alive[adj$kids[[v]]])
  }
  kids <- lapply(seq_len(total), function(v) adj$kids[[v]][alive[adj$kids[[v]]]])
  join <- function(a, b) {
    if (is.na(a) && is.na(b)) NA_real_ else sum(a, b, na.rm = TRUE)
  }
  # Walk down a single-child chain; returns the end node and the accumulated branch length.
  descend <- function(v, len) {
    while (length(kids[[v]]) == 1L) {
      v <- kids[[v]]
      len <- join(len, adj$len[v])
    }
    list(node = v, len = len)
  }
  new_len <- adj$len
  new_par <- adj$par
  root <- descend(adj$root, NA_real_)$node
  new_par[root] <- 0L
  new_len[root] <- NA_real_
  new_kids <- vector("list", total)
  stack <- root
  while (length(stack) > 0L) {
    v <- stack[length(stack)]
    stack <- stack[-length(stack)]
    out <- integer(0)
    for (c in kids[[v]]) {
      d <- descend(c, adj$len[c])
      new_par[d$node] <- v
      new_len[d$node] <- d$len
      out <- c(out, d$node)
    }
    new_kids[[v]] <- out
    stack <- c(stack, out)
  }
  adj$kids <- lapply(new_kids, function(k) if (is.null(k)) integer(0) else k)
  adj$par <- new_par
  adj$len <- new_len
  adj$root <- root
  adjacency_to_phylo(adj)[c("tree", "from", "slot_of")]
}

apply_tip_removal <- function(x, drop, keep_collapse = TRUE) {
  check_keep_collapse(keep_collapse)
  old <- x$tree
  clades <- clades_of(x)
  x$clades <- NULL
  built <- remove_tips_tree(old, drop)
  new_source <- NULL
  if (!is.null(x$source_tree)) {
    labels <- old$tip.label[drop]
    src <- x$source_tree
    new_source <- remove_tips_tree(src, match(labels, src$tip.label))$tree
  }
  x$root_origin <- NULL
  x <- apply_tree_edit(x, built$tree, built$from, built$slot_of, new_source)
  carry_clades(x, old, clades, built, keep_collapse)
}

check_remaining_tips <- function(tree, drop, caller) {
  left <- length(tree$tip.label) - length(drop)
  if (left < 2L) {
    stop("`", caller, "()` would leave ", left, " tip(s); at least 2 must remain.",
         call. = FALSE)
  }
  invisible(left)
}

#' Remove selected clades
#'
#' Delete entire clades and their descendant tips.
#'
#' @param x A `taijitree` object without a tree layer.
#' @param node Internal node numbers of the input tree, excluding the root.
#' @param tips At least two tip labels identifying an MRCA, or a list of such
#'   vectors.
#' @param keep_collapse Whether to retain collapsed clades with at least two
#'   remaining tips.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> remove_clade(tips = c("E", "O")) |>
#'   add_tree()
#'
#' @export
remove_clade <- function(x, node = NULL, tips = NULL, keep_collapse = TRUE) {
  check_taijitree(x)
  check_not_drawn(x, "remove_clade")
  tree <- x$tree
  n <- length(tree$tip.label)
  if (!is.null(tips)) {
    sets <- if (is.list(tips)) tips else list(tips)
    single <- vapply(sets, function(s) is.character(s) && length(unique(s)) == 1L,
                     logical(1))
    if (any(single)) {
      stop("`remove_clade()` needs at least two tip labels per clade; use ",
           "`remove_tip()` to delete single tips.", call. = FALSE)
    }
  }
  nodes <- resolve_edit_nodes(x, node, tips, caller = "remove_clade()")
  if (any(nodes == n + 1L)) {
    stop("The root cannot be removed.", call. = FALSE)
  }
  kids <- tree_child_index(tree)
  members <- unlist(lapply(nodes, function(nd) {
    d <- descendant_nodes(tree, nd, self_include = FALSE, kids = kids)
    d[d <= n]
  }))
  drop <- sort(unique(as.integer(members)))
  check_remaining_tips(tree, drop, "remove_clade")
  apply_tip_removal(x, drop, keep_collapse)
}

#' Remove selected tips
#'
#' Delete tips by their original labels.
#'
#' @param x A `taijitree` object without a tree layer.
#' @param tips Unique tip labels to remove, leaving at least two tips.
#' @param keep_collapse Whether to retain collapsed clades with at least two
#'   remaining tips.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> remove_tip("E") |> add_tree()
#'
#' @export
remove_tip <- function(x, tips, keep_collapse = TRUE) {
  check_taijitree(x)
  check_not_drawn(x, "remove_tip")
  if (missing(tips) || !is.character(tips) || length(tips) == 0L || anyNA(tips)) {
    stop("`tips` must be a character vector of tip labels.", call. = FALSE)
  }
  if (anyDuplicated(tips)) {
    stop("`tips` contains duplicated labels: ",
         paste(utils::head(unique(tips[duplicated(tips)]), 5L), collapse = ", "),
         call. = FALSE)
  }
  labels <- x$tree$tip.label
  missing_tips <- setdiff(tips, labels)
  if (length(missing_tips) > 0L) {
    stop("`tips` not found in the tree: ",
         paste(utils::head(missing_tips, 5L), collapse = ", "), call. = FALSE)
  }
  ambiguous <- tips[tips %in% labels[duplicated(labels)]]
  if (length(ambiguous) > 0L) {
    stop("Tip labels are not unique in the tree: ",
         paste(utils::head(ambiguous, 5L), collapse = ", "), call. = FALSE)
  }
  drop <- sort(match(tips, labels))
  check_remaining_tips(x$tree, drop, "remove_tip")
  apply_tip_removal(x, drop, keep_collapse)
}

#' Keep selected tips
#'
#' Remove all tips outside a specified set.
#'
#' @param x A `taijitree` object without a tree layer.
#' @param tips At least two unique tip labels to retain.
#' @param keep_collapse Whether to retain collapsed clades with at least two
#'   remaining tips.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> remove_tip_except(c("E", "C", "A")) |>
#'   add_tree()
#'
#' @export
remove_tip_except <- function(x, tips, keep_collapse = TRUE) {
  check_taijitree(x)
  check_not_drawn(x, "remove_tip_except")
  if (missing(tips) || !is.character(tips) || length(tips) == 0L || anyNA(tips)) {
    stop("`tips` must be a character vector of tip labels.", call. = FALSE)
  }
  if (length(unique(tips)) < 2L) {
    stop("`remove_tip_except()` needs at least two tip labels.", call. = FALSE)
  }
  if (anyDuplicated(tips)) {
    stop("`tips` contains duplicated labels: ",
         paste(utils::head(unique(tips[duplicated(tips)]), 5L), collapse = ", "),
         call. = FALSE)
  }
  labels <- x$tree$tip.label
  missing_tips <- setdiff(tips, labels)
  if (length(missing_tips) > 0L) {
    stop("`tips` not found in the tree: ",
         paste(utils::head(missing_tips, 5L), collapse = ", "), call. = FALSE)
  }
  ambiguous <- tips[tips %in% labels[duplicated(labels)]]
  if (length(ambiguous) > 0L) {
    stop("Tip labels are not unique in the tree: ",
         paste(utils::head(ambiguous, 5L), collapse = ", "), call. = FALSE)
  }
  drop <- setdiff(seq_along(labels), match(tips, labels))
  if (length(drop) == 0L) {
    stop("`tips` contains every tip of the tree.", call. = FALSE)
  }
  apply_tip_removal(x, drop, keep_collapse)
}
