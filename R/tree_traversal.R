# Depth-independent traversals: only vectorised operations on the preorder (cladewise) edge table and pointer doubling, no recursion in the C layer of ape,
# so ladder-like trees (depth up to the tip count) cannot exhaust the C stack; the number of iterations is logarithmic in the depth.

# Preorder edge table and its branch lengths; preorder guarantees the incoming edge of a node precedes all its outgoing edges.
taiji_preorder_edges <- function(tree) {
  ordered <- ape::reorder.phylo(tree, "cladewise")
  list(edge = ordered$edge, length = ordered$edge.length)
}

# Parent of each node (the root's parent is itself).
taiji_parent_of <- function(edge, n_total) {
  parent_of <- seq_len(n_total)
  parent_of[edge[, 2]] <- edge[, 1]
  parent_of
}

# Sum of weight on the path from each node to the root (excluding the root's own weight): pointer doubling, doubling the accumulated span each round.
taiji_root_path_sum <- function(parent_of, weight) {
  root <- which(parent_of == seq_along(parent_of))
  acc <- weight
  acc[root] <- 0
  up <- parent_of
  repeat {
    jump <- up[up]
    if (identical(jump, up)) break
    acc <- acc + acc[up]
    up <- jump
  }
  acc
}

# Accumulated branch length from the root to each node (indexed by node number), equivalent to ape::node.depth.edgelength().
taiji_depth_edgelength <- function(tree) {
  pre <- taiji_preorder_edges(tree)
  n_total <- length(tree$tip.label) + tree$Nnode
  weight <- numeric(n_total)
  weight[pre$edge[, 2]] <- pre$length
  taiji_root_path_sum(taiji_parent_of(pre$edge, n_total), weight)
}

# Interval [first, last] occupied by each node's subtree in preorder (numbering from 1): the last node of a subtree
# is the leaf reached by always following the last child.
taiji_preorder_span <- function(edge, n_total) {
  child <- edge[, 2]
  first <- integer(n_total)
  first[child] <- seq_along(child) + 1L
  first[setdiff(edge[, 1], child)] <- 1L
  last_child <- seq_len(n_total)
  last_child[edge[, 1]] <- child
  rightmost <- last_child
  repeat {
    jump <- rightmost[rightmost]
    if (identical(jump, rightmost)) break
    rightmost <- jump
  }
  list(first = first, last = first[rightmost])
}

# Number of descendant tips of each node (1 for a tip), equivalent to ape::node.depth().
taiji_descendant_tip_counts <- function(tree) {
  n_tip <- length(tree$tip.label)
  n_total <- n_tip + tree$Nnode
  edge <- taiji_preorder_edges(tree)$edge
  span <- taiji_preorder_span(edge, n_total)
  is_tip_at <- logical(n_total)
  is_tip_at[span$first[seq_len(n_tip)]] <- TRUE
  prefix <- c(0L, cumsum(is_tip_at))
  prefix[span$last + 1L] - prefix[span$first]
}

# Postorder of internal nodes (children before parents).
taiji_postorder_parents <- function(tree) {
  rev(unique(taiji_preorder_edges(tree)$edge[, 1]))
}

# Iterative Newick parser: nesting levels from cumulative sums, parents from an interval lookup on (level, position) keys,
# no recursion. Used only for trees nested so deeply that the C-level recursion of ape::read.tree() would exhaust the stack;
# supports labels, branch lengths, internal node labels and a root branch length, but not quoted labels, multiple trees or partially missing branch lengths.
taiji_parse_newick_deep <- function(text) {
  text <- gsub("[[:space:]]", "", text)
  text <- sub(";$", "", text)
  if (grepl("'", text, fixed = TRUE)) {
    stop("Quoted labels are not supported in very deep trees.", call. = FALSE)
  }
  bytes <- charToRaw(text)
  sp <- which(bytes == as.raw(0x28) | bytes == as.raw(0x29) | bytes == as.raw(0x2c))
  m <- length(sp)
  kind <- bytes[sp]
  is_open <- kind == as.raw(0x28)
  is_close <- kind == as.raw(0x29)
  level <- cumsum(is_open) - cumsum(is_close)
  if (m == 0L || level[m] != 0L || any(level < 0L)) {
    stop("Unbalanced parentheses in Newick text.", call. = FALSE)
  }
  content <- substring(text, sp + 1L, c(sp[-1L] - 1L, nchar(text)))

  open_pos <- which(is_open)
  open_key <- level[open_pos] * (m + 1) + open_pos
  key_order <- order(open_key)
  sorted_key <- open_key[key_order]
  sorted_pos <- open_pos[key_order]
  last_open <- function(lv, pos) sorted_pos[findInterval(lv * (m + 1) + pos, sorted_key)]

  next_kind <- c(kind[-1L], as.raw(0x00))
  is_leaf <- !is_close &
    (next_kind == as.raw(0x2c) | next_kind == as.raw(0x29))
  leaf_pos <- which(is_leaf)
  n_tip <- length(leaf_pos)
  n_node <- length(open_pos)
  close_pos <- which(is_close)
  open_of_close <- last_open(level[close_pos] + 1L, close_pos)

  # Sorting nodes by position gives preorder: tips by order of appearance, internal nodes by the position of "(";
  # at the same position "(" precedes the tip that follows it.
  node_pos <- c(leaf_pos + 0.5, open_pos)
  node_id <- c(seq_len(n_tip), n_tip + seq_len(n_node))
  open_parent <- rep(NA_integer_, n_node)
  nested <- level[open_pos] > 1L
  open_parent[nested] <- last_open(level[open_pos][nested] - 1L, open_pos[nested])
  parent_open <- c(last_open(level[leaf_pos], leaf_pos), open_parent)
  open_index <- integer(m)
  open_index[open_pos] <- n_tip + seq_len(n_node)
  parent_id <- open_index[parent_open]

  node_content <- c(content[leaf_pos], rep(NA_character_, n_node))
  node_content[n_tip + match(open_of_close, open_pos)] <- content[close_pos]
  has_len <- grepl(":", node_content, fixed = TRUE)
  label <- sub(":.*$", "", node_content)
  length_text <- ifelse(has_len, sub("^[^:]*:", "", node_content), NA_character_)

  root_id <- n_tip + 1L
  is_root <- node_id == root_id
  non_root <- which(!is_root)
  if (any(has_len[non_root]) && !all(has_len[non_root])) {
    stop("Branch lengths must be given for all branches or for none.", call. = FALSE)
  }
  ord <- non_root[order(node_pos[non_root])]
  tree <- list(edge = cbind(parent_id[ord], node_id[ord]))
  if (any(has_len[non_root])) tree$edge.length <- as.numeric(length_text[ord])
  tree$Nnode <- n_node
  node_label <- label[n_tip + seq_len(n_node)]
  if (any(nzchar(node_label))) tree$node.label <- node_label
  tree$tip.label <- label[seq_len(n_tip)]
  if (isTRUE(has_len[root_id])) tree$root.edge <- as.numeric(length_text[root_id])
  structure(tree, class = "phylo", order = "cladewise")
}

# Nesting depth; beyond what the ape parser can handle safely the iterative parser is used.
taiji_newick_depth <- function(text) {
  bytes <- charToRaw(text)
  paren <- bytes[bytes == as.raw(0x28) | bytes == as.raw(0x29)]
  if (length(paren) == 0L) return(0L)
  max(cumsum((paren == as.raw(0x28)) * 2L - 1L))
}

taiji_deep_newick_threshold <- 20000L

taiji_read_newick <- function(file, ...) {
  text <- paste(readLines(file, warn = FALSE), collapse = "")
  if (nchar(text) > taiji_deep_newick_threshold &&
      !grepl("[", text, fixed = TRUE) &&
      taiji_newick_depth(text) > taiji_deep_newick_threshold &&
      length(list(...)) == 0L && length(gregexpr(";", text, fixed = TRUE)[[1L]]) == 1L) {
    return(taiji_parse_newick_deep(text))
  }
  ape::read.tree(file = file, ...)
}

# Iterative ape::ladderize(): children of a parent are sorted by descendant tip count (larger first for right = TRUE, ties keep the original order),
# node numbers are unchanged and the edge table is reordered in preorder.
taiji_ladderize <- function(phy, right = TRUE) {
  pre <- taiji_preorder_edges(phy)
  parent <- pre$edge[, 1]
  child <- pre$edge[, 2]
  n_total <- length(phy$tip.label) + phy$Nnode
  tips <- taiji_descendant_tip_counts(phy)
  span <- taiji_preorder_span(pre$edge, n_total)
  size <- span$last - span$first + 1

  # After sorting siblings: number of nodes in sibling subtrees before each child; new preorder position of a child = parent position + 1 + that offset, accumulated along the root path.
  sorted <- order(parent, tips[child], decreasing = right)
  sorted <- sorted[order(parent[sorted])]
  sibling_end <- cumsum(as.numeric(size[child[sorted]]))
  before <- sibling_end - size[child[sorted]]
  step <- numeric(n_total)
  step[child[sorted]] <- 1 + before - before[match(parent[sorted], parent[sorted])]
  position <- taiji_root_path_sum(taiji_parent_of(pre$edge, n_total), step)

  parent_of <- integer(n_total)
  parent_of[child] <- parent
  nodes <- child[order(position[child])]
  phy$edge <- cbind(parent_of[nodes], as.integer(nodes))
  if (!is.null(phy$edge.length)) {
    length_of <- numeric(n_total)
    length_of[child] <- pre$length
    phy$edge.length <- length_of[nodes]
  }
  attr(phy, "order") <- "cladewise"
  phy
}
