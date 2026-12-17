#' Convert a phylogenetic tree into tidy layout tables
#'
#' Parse an `ape::phylo` object into the tidy data structures that every
#' `taijitree` layer consumes: a per-node coordinate table plus the branch
#' drawing tables (straight segments, arc/rounded paths and curved links).
#'
#' @param tree An `ape::phylo` object.
#' @param layout One of `"rectangular"`, `"dendrogram"`, `"slanted"`,
#'   `"ellipse"`, `"roundrect"`, `"fan"`, `"circular"`, `"inward_circular"`,
#'   `"radial"`, `"equal_angle"`, `"ape"` or `"daylight"`.
#' @param open_angle Angular gap (in degrees) left open for the `"fan"` layout.
#' @param daylight_max_iter Maximum equal-daylight iterations for the
#'   `"daylight"` layout.
#' @param daylight_tolerance Stop daylight iterations when the average maximum
#'   rotation is at or below this value, measured in multiples of pi.
#' @param centered Internal nodes placed at the middle of their tips instead of the mean of their children.
#'
#' @return A list of class `taijitree_layout` with:
#'   * `nodes`: one row per node, columns `node`, `parent`, `x`, `y`, `r`,
#'     `theta`, `isTip`, `label`, `branch.length`. `x`/`y` are the projected
#'     plotting coordinates for the chosen layout; `r` is the layout-independent
#'     radius (distance from root); `theta` is the angle (radians) for the
#'     circular family and the branch axis for the unrooted layouts, `NA`
#'     otherwise.
#'   * `segments`: straight branch segments (`x`, `y`, `xend`, `yend`, `node`),
#'     for `geom_segment()`.
#'   * `arcs`: interpolated multi-point paths (`x`, `y`, `group`) for the
#'     circular connectors and the rounded-rectangle branches, for `geom_path()`.
#'   * `curves`: curved links (`x`, `y`, `xend`, `yend`, `curvature`, `angle`,
#'     `node`) for the `"ellipse"` layout, for `geom_curve()`. Empty otherwise.
#'
#' @details
#' The engine first computes two layout-independent scalars per node: `r`, the
#' distance from the root (cumulative branch length; unit branch lengths are
#' used when `edge.length` is absent), and `t`, the tip-spread coordinate (tips
#' over `1:n_tip` in a non-crossing order, internal nodes at the mean of their
#' children). Rooted layouts *project* `(r, t)` into plotting coordinates:
#' linear layouts map them straight to `(x, y)`; the circular family maps `t` to
#' an angle and places nodes at `(rho cos theta, rho sin theta)`. The unrooted
#' layouts (`equal_angle`, `ape`) instead compute `(x, y)` directly with the
#' equal-angle algorithm.
#'
#' @keywords internal
#' @noRd
tree_to_layout <- function(tree,
                           layout = c("rectangular", "dendrogram", "slanted",
                                      "ellipse", "roundrect", "fan", "circular",
                                      "inward_circular", "radial",
                                      "equal_angle", "ape", "daylight"),
                           open_angle = 15,
                           daylight_max_iter = 5,
                           daylight_tolerance = 0.05,
                           curvature = 0,
                           centered = integer(0)) {
  if (!inherits(tree, "phylo")) {
    stop("`tree` must be an `ape::phylo` object.", call. = FALSE)
  }
  layout <- match.arg(layout)

  edge <- tree$edge
  parent <- edge[, 1]
  child <- edge[, 2]
  n_tip <- length(tree$tip.label)
  n_node <- tree$Nnode
  n_total <- n_tip + n_node
  root <- setdiff(parent, child)

  # A missing branch length counts as 1 per edge.
  if (is.null(tree$edge.length)) {
    edge_len <- rep(1, nrow(edge))
  } else {
    edge_len <- tree$edge.length
  }

  tree_x <- tree
  tree_x$edge.length <- edge_len
  r <- taiji_depth_edgelength(tree_x)

  # t: tips are laid out on 1:n_tip in order of first preorder appearance so branches do not cross.
  edge_pre <- ape::reorder.phylo(tree, "cladewise")$edge
  tip_order <- edge_pre[edge_pre[, 2] <= n_tip, 2]
  t <- numeric(n_total)
  t[tip_order] <- seq_along(tip_order)

  # t of an internal node is the mean of its direct children; postorder guarantees children before parents. A node in `centered`
  # sits at the middle of its tips instead, and its ancestors follow.
  kids <- child_index(parent, child, n_total)
  parents_post <- taiji_postorder_parents(tree)
  if (length(centered) > 0L) {
    lo <- hi <- t
    for (nd in parents_post) {
      lo[nd] <- min(lo[kids[[nd]]])
      hi[nd] <- max(hi[kids[[nd]]])
      t[nd] <- if (nd %in% centered) (lo[nd] + hi[nd]) / 2 else mean(t[kids[[nd]]])
    }
  } else {
    for (nd in parents_post) {
      t[nd] <- mean(t[kids[[nd]]])
    }
  }

  # The root's parent is itself and its branch length 0.
  parent_of <- integer(n_total)
  parent_of[child] <- parent
  parent_of[root] <- root
  bl <- numeric(n_total)
  bl[child] <- edge_len
  bl[root] <- 0

  if (is.null(tree$node.label)) {
    node_labels <- rep(NA_character_, n_node)
  } else {
    node_labels <- tree$node.label
  }
  labels <- c(tree$tip.label, node_labels)
  is_tip <- seq_len(n_total) <= n_tip

  theta <- rep(NA_real_, n_total)

  if (layout %in% c("equal_angle", "ape", "daylight")) {
    if (layout == "daylight") {
      u <- layout_daylight(tree, edge_len, root, daylight_max_iter,
                           daylight_tolerance)
    } else {
      u <- layout_unrooted(tree, edge_len, root)
    }
    x <- u$x
    y <- u$y
    theta <- u$axis
  } else {
    if (layout %in% c("circular", "fan", "radial", "inward_circular")) {
      theta <- tip_theta(layout, t, n_tip, open_angle)
    }
    proj <- make_proj(layout, n_tip, open_angle, max(r))
    p <- proj(r, t)
    x <- p$x
    y <- p$y
  }

  nodes <- data.frame(
    node = seq_len(n_total),
    parent = parent_of,
    x = x,
    y = y,
    r = r,
    theta = theta,
    isTip = is_tip,
    label = labels,
    branch.length = bl,
    stringsAsFactors = FALSE
  )

  built <- build_segments(layout, nodes, parent_of, child, parent, root, r,
                          t, n_tip, open_angle, curvature)

  out <- list(nodes = nodes, segments = built$segments, arcs = built$arcs,
              curves = built$curves)
  class(out) <- "taijitree_layout"
  out
}

# Direct children of each node (edge order kept), indexed by node number; replaces scanning the whole edge table per node.
child_index <- function(parent, child, n_total) {
  # parent is already an integer code in 1..n_total and is used directly as a factor, avoiding the sorting and matching of factor().
  f <- structure(as.integer(parent), levels = as.character(seq_len(n_total)),
                 class = "factor")
  split(child, f)
}

tree_child_index <- function(tree) {
  child_index(tree$edge[, 1], tree$edge[, 2],
              length(tree$tip.label) + tree$Nnode)
}

# Vectorised equivalent of seq(from, to, length.out = n) element by element (one segment per group, n >= 2);
# returns the concatenated values and the segment number of each.
seq_segments <- function(from, to, n) {
  n <- as.integer(n)
  g <- rep.int(seq_along(n), n)
  k <- sequence(n) - 1L
  n1 <- n[g] - 1L
  val <- from[g] + k * ((to[g] - from[g]) / n1)
  val[k == 0L] <- from[g][k == 0L]
  last <- k == n1
  val[last] <- to[g][last]
  same <- from[g] == to[g]
  val[same] <- from[g][same]
  list(value = val, group = g)
}

# t -> polar angle (radians); fan leaves an opening, other layouts use the full circle.
tip_theta <- function(layout, t, n_tip, open_angle) {
  if (layout == "fan") {
    gap <- open_angle * pi / 180
    start <- gap / 2
    span <- 2 * pi - gap
    denom <- if (n_tip > 1) n_tip - 1 else 1
    start + (t - 1) / denom * span
  } else {
    # Full circle: one slot is left between the last and the first tip.
    2 * pi * (t - 1) / n_tip
  }
}

# (r, t) -> (x, y) projection:
# circular/fan/radial: rho = r; inward_circular: rho = Rmax - r;
# dendrogram: x = t, y = Rmax - r; rectangular/slanted/ellipse/roundrect: x = r, y = t.
make_proj <- function(layout, n_tip, open_angle, r_max) {
  circ <- layout %in% c("circular", "fan", "radial", "inward_circular")
  function(rr, tt) {
    if (circ) {
      th <- tip_theta(layout, tt, n_tip, open_angle)
      # inward_circular: leave a 25% central hole so tips do not crowd the centre.
      rho <- if (layout == "inward_circular") r_max * 1.25 - rr else rr
      list(x = rho * cos(th), y = rho * sin(th))
    } else if (layout == "dendrogram") {
      list(x = tt, y = r_max - rr)
    } else {
      list(x = rr, y = tt)
    }
  }
}

# Unrooted equal-angle layout: recurse from the root and divide the angular span of a parent among its children by descendant tip count;
# a child lies at (parent point + branch length * (cos beta, sin beta)). Shared by equal_angle and ape layouts.
layout_unrooted <- function(tree, edge_len, root) {
  n_tip <- length(tree$tip.label)
  n_total <- n_tip + tree$Nnode
  edge <- tree$edge
  # The descendant tip count is the weight for angle allocation.
  tree_w <- tree
  tree_w$edge.length <- edge_len
  nb_sp <- taiji_descendant_tip_counts(tree_w)

  xx <- yy <- axis <- angle <- numeric(n_total)
  angle[root] <- 2 * pi

  # Preorder guarantees parents are assigned before children; angles accumulate child by child, in the same order of operations as the recursive version.
  kid_edges <- child_index(edge[, 1], seq_len(nrow(edge)), n_total)
  pre <- c(root, ape::reorder.phylo(tree, "cladewise")$edge[, 2])
  for (node in pre[pre > n_tip]) {
    ANGLE <- angle[node]
    start <- axis[node] - ANGLE / 2
    for (i in kid_edges[[node]]) {
      son <- edge[i, 2]
      alpha <- ANGLE * nb_sp[son] / nb_sp[node]
      beta <- start + alpha / 2
      angle[son] <- alpha
      axis[son] <- beta
      start <- start + alpha
      xx[son] <- xx[node] + edge_len[i] * cos(beta)
      yy[son] <- yy[node] + edge_len[i] * sin(beta)
    }
  }

  list(x = xx, y = yy, axis = axis)
}

# Unrooted equal-daylight layout: start from equal-angle coordinates and, at each internal node, equalise the free angle
# between adjacent subtrees; only the corresponding connected component is rotated and branch lengths are unchanged.
layout_daylight <- function(tree, edge_len, root, max_iter, tolerance) {
  max_iter <- as.integer(max_iter)
  if (length(max_iter) != 1 || is.na(max_iter) || max_iter < 0) {
    stop("`max_iter` must be a non-negative integer.", call. = FALSE)
  }
  if (length(tolerance) != 1 || is.na(tolerance) || tolerance < 0) {
    stop("`tolerance` must be a non-negative number.", call. = FALSE)
  }

  n_tip <- length(tree$tip.label)
  n_total <- n_tip + tree$Nnode
  edge <- tree$edge
  u <- layout_unrooted(tree, edge_len, root)
  x <- u$x
  y <- u$y

  adj <- vector("list", n_total)
  for (i in seq_len(n_total)) adj[[i]] <- integer(0)
  for (i in seq_len(nrow(edge))) {
    a <- edge[i, 1]
    b <- edge[i, 2]
    adj[[a]] <- c(adj[[a]], b)
    adj[[b]] <- c(adj[[b]], a)
  }

  internal <- daylight_breadth_first_nodes(tree, root)
  internal <- internal[internal > n_tip]
  if (length(internal) == 0 || max_iter == 0) {
    axis <- daylight_branch_axis(edge, x, y, n_total)
    return(list(x = x, y = y, axis = axis))
  }

  for (iter in seq_len(max_iter)) {
    total_change <- 0
    for (nd in internal) {
      res <- daylight_apply_node(x, y, nd, adj)
      x <- res$x
      y <- res$y
      total_change <- total_change + res$max_change
    }
    ave_change <- total_change / length(internal) / pi
    if (ave_change <= tolerance) break
  }

  axis <- daylight_branch_axis(edge, x, y, n_total)
  list(x = x, y = y, axis = axis)
}

daylight_breadth_first_nodes <- function(tree, root) {
  edge <- tree$edge
  out <- integer(0)
  queue <- root
  while (length(queue) > 0) {
    nd <- queue[1]
    queue <- queue[-1]
    out <- c(out, nd)
    queue <- c(queue, edge[edge[, 1] == nd, 2])
  }
  out
}

daylight_branch_axis <- function(edge, x, y, n_total) {
  axis <- numeric(n_total)
  for (i in seq_len(nrow(edge))) {
    a <- edge[i, 1]
    b <- edge[i, 2]
    axis[b] <- atan2(y[b] - y[a], x[b] - x[a])
  }
  axis
}

daylight_apply_node <- function(x, y, node, adj) {
  neighbors <- adj[[node]]
  if (length(neighbors) <= 2) {
    return(list(x = x, y = y, max_change = 0))
  }

  comps <- lapply(neighbors, daylight_component, blocked = node, adj = adj)
  arcs <- lapply(comps, daylight_component_arc, x = x, y = y, pivot = node)
  starts <- vapply(arcs, `[[`, numeric(1), "start")
  widths <- vapply(arcs, `[[`, numeric(1), "width")

  ord <- order(starts)
  comps <- comps[ord]
  starts <- starts[ord]
  widths <- widths[ord]

  total_daylight <- 2 * pi - sum(widths)
  gap <- total_daylight / length(comps)
  new_starts <- starts
  for (i in 2:length(comps)) {
    new_starts[i] <- new_starts[i - 1] + widths[i - 1] + gap
  }

  max_change <- 0
  for (i in 2:length(comps)) {
    angle <- daylight_normalize_rotation(new_starts[i] - starts[i])
    max_change <- max(max_change, abs(angle))
    rotated <- daylight_rotate_points(x, y, node, comps[[i]], angle)
    x <- rotated$x
    y <- rotated$y
  }

  list(x = x, y = y, max_change = max_change)
}

daylight_component <- function(start, blocked, adj) {
  seen <- rep(FALSE, length(adj))
  seen[blocked] <- TRUE
  queue <- start
  out <- integer(0)
  while (length(queue) > 0) {
    nd <- queue[1]
    queue <- queue[-1]
    if (seen[nd]) next
    seen[nd] <- TRUE
    out <- c(out, nd)
    queue <- c(queue, adj[[nd]][!seen[adj[[nd]]]])
  }
  out
}

daylight_component_arc <- function(nodes, x, y, pivot) {
  angles <- atan2(y[nodes] - y[pivot], x[nodes] - x[pivot])
  angles <- angles[is.finite(angles)]
  angles <- angles %% (2 * pi)
  if (length(angles) <= 1) {
    return(list(start = if (length(angles)) angles else 0, width = 0))
  }

  angles <- sort(angles)
  gaps <- c(diff(angles), angles[1] + 2 * pi - angles[length(angles)])
  largest_gap <- which.max(gaps)
  start_i <- if (largest_gap == length(angles)) 1 else largest_gap + 1
  end_i <- largest_gap
  start <- angles[start_i]
  width <- (angles[end_i] - start) %% (2 * pi)
  list(start = start, width = width)
}

daylight_normalize_rotation <- function(angle) {
  (angle + pi) %% (2 * pi) - pi
}

daylight_rotate_points <- function(x, y, pivot, nodes, angle) {
  if (length(nodes) == 0 || angle == 0) {
    return(list(x = x, y = y))
  }
  dx <- x[nodes] - x[pivot]
  dy <- y[nodes] - y[pivot]
  ca <- cos(angle)
  sa <- sin(angle)
  x[nodes] <- ca * dx - sa * dy + x[pivot]
  y[nodes] <- sa * dx + ca * dy + y[pivot]
  list(x = x, y = y)
}

# Returns segments (geom_segment), arcs (geom_path) and curves (geom_curve).
build_segments <- function(layout, nodes, parent_of, child, parent, root, r,
                           t, n_tip, open_angle, curvature = 0) {
  non_root <- nodes$node[nodes$node != root]
  internal <- nodes$node[!nodes$isTip]
  empty_arc <- data.frame(x = numeric(0), y = numeric(0), group = integer(0))
  empty_seg <- data.frame(x = numeric(0), y = numeric(0), xend = numeric(0),
                          yend = numeric(0), node = integer(0),
                          .segment_type = character(0))
  empty_curve <- data.frame(x = numeric(0), y = numeric(0), xend = numeric(0),
                            yend = numeric(0), curvature = numeric(0),
                            angle = numeric(0), node = integer(0),
                            .segment_type = character(0))

  # Straight slanted branches: shared by slanted / radial / equal_angle / ape.
  if (layout %in% c("slanted", "radial", "equal_angle", "ape", "daylight")) {
    seg <- data.frame(
      x = nodes$x[parent_of[non_root]],
      y = nodes$y[parent_of[non_root]],
      xend = nodes$x[non_root],
      yend = nodes$y[non_root],
      node = non_root,
      .segment_type = "branch",
      stringsAsFactors = FALSE
    )
    return(list(segments = seg, arcs = empty_arc, curves = empty_curve))
  }

  # Elliptic branches: the sign of curvature/angle follows the rise or fall of y.
  if (layout == "ellipse" && curvature > 0) {
    return(curved_elbow_tables(layout, nodes, parent_of, non_root, r, t,
                               n_tip, open_angle, curvature, "ellipse"))
  }
  if (layout == "ellipse") {
    xpar <- nodes$x[parent_of[non_root]]
    ypar <- nodes$y[parent_of[non_root]]
    xch <- nodes$x[non_root]
    ych <- nodes$y[non_root]
    up <- ypar > ych
    crv <- data.frame(
      x = xpar, y = ypar, xend = xch, yend = ych,
      curvature = ifelse(up, 1, -1) * 0.5,
      angle = ifelse(up, 20, 160),
      node = non_root,
      .segment_type = "branch",
      stringsAsFactors = FALSE
    )
    return(list(segments = empty_seg, arcs = empty_arc, curves = crv))
  }

  # Round-rectangle branches: elbow corners are rounded; multi-point paths.
  if (layout == "roundrect" && curvature > 0) {
    return(curved_elbow_tables(layout, nodes, parent_of, non_root, r, t,
                               n_tip, open_angle, curvature, "circle"))
  }
  if (layout == "roundrect") {
    arcs <- roundrect_paths(nodes$x[parent_of[non_root]],
                            nodes$y[parent_of[non_root]],
                            nodes$x[non_root], nodes$y[non_root], non_root)
    return(list(segments = empty_seg, arcs = arcs, curves = empty_curve))
  }

  # Elbow branch = radial line + connector (straight line for linear, arc for circular).
  circ <- layout %in% c("circular", "fan", "inward_circular")
  if (!circ && curvature > 0) {
    return(curved_elbow_tables(layout, nodes, parent_of, non_root, r, t,
                               n_tip, open_angle, curvature, "ellipse"))
  }
  r_max <- max(r)
  proj <- make_proj(layout, n_tip, open_angle, r_max)

  a <- proj(r[parent_of[non_root]], t[non_root])
  b <- proj(r[non_root], t[non_root])
  rad_seg <- data.frame(
    x = a$x, y = a$y, xend = b$x, yend = b$y,
    node = non_root, .segment_type = "branch", stringsAsFactors = FALSE
  )

  # t range of the children of each internal node: sort by (parent, t) and take the first and last of each group.
  kid_t <- t[child]
  o <- order(parent, kid_t)
  p_sorted <- parent[o]
  first <- !duplicated(p_sorted)
  last <- !duplicated(p_sorted, fromLast = TRUE)
  t_lo <- t_hi <- numeric(length(t))
  t_lo[p_sorted[first]] <- kid_t[o][first]
  t_hi[p_sorted[last]] <- kid_t[o][last]
  lo <- t_lo[internal]
  hi <- t_hi[internal]

  if (!circ) {
    p1 <- proj(r[internal], lo)
    p2 <- proj(r[internal], hi)
    v_seg <- data.frame(x = p1$x, y = p1$y, xend = p2$x, yend = p2$y,
                        node = internal, .segment_type = rep("connector",
                                                             length(internal)),
                        stringsAsFactors = FALSE)
    return(list(segments = rbind(rad_seg, v_seg), arcs = empty_arc,
                curves = empty_curve))
  }

  if (length(internal) == 0) {
    return(list(segments = rad_seg, arcs = empty_arc, curves = empty_curve))
  }
  n_pt <- pmax(2, ceiling((hi - lo) / max(1, n_tip) * 200) + 1)
  tt <- seq_segments(lo, hi, n_pt)
  p <- proj(r[internal][tt$group], tt$value)
  arcs <- data.frame(x = p$x, y = p$y, group = internal[tt$group],
                     stringsAsFactors = FALSE)
  list(segments = rad_seg, arcs = arcs, curves = empty_curve)
}

# Rounded elbow path (parent -> corner -> child) with a quarter-circle corner; degenerates to two elbow segments in the same row or column.
roundrect_paths <- function(xp, yp, xc, yc, group, n_arc = 8) {
  dx <- xc - xp
  dy <- yc - yp
  rad <- 0.3 * pmin(abs(dx), abs(dy))
  flat <- rad <= 0
  sx <- sign(dx)
  sy <- sign(dy)
  cx <- xp + sx * rad
  cy <- yc - sy * rad
  ang0 <- atan2(yp - cy, xp - cx)
  ang1 <- atan2(yc - cy, xc - cx)
  wrap <- abs(ang1 - ang0) > pi
  ang1[wrap] <- ang1[wrap] - sign(ang1[wrap] - ang0[wrap]) * 2 * pi

  n_pt <- ifelse(flat, 3L, n_arc + 2L)
  b <- rep.int(seq_along(group), n_pt)
  k <- sequence(n_pt)
  x <- y <- numeric(length(b))
  f <- flat[b]
  x[f] <- ifelse(k[f] <= 2L, xp[b][f], xc[b][f])
  y[f] <- ifelse(k[f] == 1L, yp[b][f], yc[b][f])

  bend <- which(!flat)
  if (length(bend)) {
    ang <- seq_segments(ang0[bend], ang1[bend], rep(n_arc, length(bend)))
    nb <- bend[ang$group]
    on_arc <- !f & k > 1L & k < n_arc + 2L
    x[on_arc] <- cx[nb] + rad[nb] * cos(ang$value)
    y[on_arc] <- cy[nb] + rad[nb] * sin(ang$value)
    start <- !f & k == 1L
    end <- !f & k == n_arc + 2L
    x[start] <- xp[b][start]
    y[start] <- yp[b][start]
    x[end] <- xc[b][end]
    y[end] <- yc[b][end]
  }
  data.frame(x = x, y = y, group = group[b], stringsAsFactors = FALSE)
}

# Curvature of elbow branches: the corner between the common connector at the parent and the horizontal branch of the child is replaced by a quarter ellipse
# (a circle for roundrect). The semi-axis along the branch is curvature * branch length and along the connector curvature * gap, where gap is the distance
# from the corner to the next corner on the same side nearer the parent (or to the parent), so curves of same-side siblings occupy disjoint
# intervals and never cross. With curvature = 1 the child branch nearest the parent becomes a full quarter ellipse from parent to child.
# Computed in projected coordinates, shared by rectangular and dendrogram layouts; returns segments (straight branches and connectors) and arcs for curved branches.
curved_elbow_tables <- function(layout, nodes, parent_of, non_root, r, t,
                                n_tip, open_angle, curvature, shape,
                                n_arc = 12L) {
  proj <- make_proj(layout, n_tip, open_angle, max(r))
  pa <- parent_of[non_root]
  P <- proj(r[pa], t[pa])
  K <- proj(r[pa], t[non_root])
  B <- proj(r[non_root], t[non_root])
  dx <- K$x - P$x
  dy <- K$y - P$y
  D <- sqrt(dx^2 + dy^2)
  hx <- B$x - K$x
  hy <- B$y - K$y
  H <- sqrt(hx^2 + hy^2)
  eps <- 1e-12 * max(1, max(D, H))
  e1x <- ifelse(D > eps, dx / D, 0)
  e1y <- ifelse(D > eps, dy / D, 0)
  e2x <- ifelse(H > eps, hx / H, 0)
  e2y <- ifelse(H > eps, hy / H, 0)

  # Child branches on the same side of a parent are sorted by distance to the parent; gap is the spacing of adjacent corners.
  side <- paste(pa, sign(round(e1x, 6)), sign(round(e1y, 6)))
  m <- length(non_root)
  ord <- order(side, D)
  d_sorted <- D[ord]
  first <- !duplicated(side[ord])
  prev <- c(0, d_sorted[-m])
  prev[first] <- 0
  gap <- numeric(m)
  gap[ord] <- d_sorted - prev

  live <- D > eps & H > eps
  if (identical(shape, "circle")) {
    f <- 0.3 + 0.7 * curvature
    ax <- bx <- ifelse(live, pmin(f * pmin(H, D), gap), 0)
  } else {
    ax <- ifelse(live, curvature * H, 0)
    bx <- ifelse(live, curvature * gap, 0)
  }
  bend <- ax > eps & bx > eps
  # Departure point after the corner: where the curve leaves the connector.
  lx <- K$x - e1x * bx
  ly <- K$y - e1y * bx

  empty_seg <- data.frame(x = numeric(0), y = numeric(0), xend = numeric(0),
                          yend = numeric(0), node = integer(0),
                          .segment_type = character(0))
  straight <- which(!bend)
  seg <- data.frame(
    x = K$x[straight], y = K$y[straight], xend = B$x[straight],
    yend = B$y[straight], node = non_root[straight],
    .segment_type = rep("branch", length(straight)), stringsAsFactors = FALSE
  )

  # One connector per parent and side: from the parent to the departure point of the outermost child branch.
  has_conn <- D > eps
  if (any(has_conn)) {
    idx <- which(has_conn)
    key <- side[idx]
    far <- idx[order(key, -D[idx])]
    far <- far[!duplicated(key[order(key, -D[idx])])]
    conn_len <- sqrt((lx[far] - P$x[far])^2 + (ly[far] - P$y[far])^2)
    far <- far[conn_len > eps]
    conn <- data.frame(
      x = P$x[far], y = P$y[far], xend = lx[far], yend = ly[far],
      node = pa[far], .segment_type = rep("connector", length(far)),
      stringsAsFactors = FALSE
    )
    seg <- rbind(seg, conn)
  }

  bi <- which(bend)
  arcs <- data.frame(x = numeric(0), y = numeric(0), group = integer(0),
                     stringsAsFactors = FALSE)
  if (length(bi) > 0L) {
    phi <- seq(0, pi / 2, length.out = n_arc + 1L)
    k <- length(bi)
    g <- rep(seq_len(k), each = n_arc + 2L)
    j <- rep(seq_len(n_arc + 2L), times = k)
    on_arc <- j <= n_arc + 1L
    ph <- phi[pmin(j, n_arc + 1L)]
    ocx <- (K$x - e1x * bx + e2x * ax)[bi][g]
    ocy <- (K$y - e1y * bx + e2y * ax)[bi][g]
    px <- ocx - e2x[bi][g] * ax[bi][g] * cos(ph) + e1x[bi][g] * bx[bi][g] * sin(ph)
    py <- ocy - e2y[bi][g] * ax[bi][g] * cos(ph) + e1y[bi][g] * bx[bi][g] * sin(ph)
    px[!on_arc] <- B$x[bi][g][!on_arc]
    py[!on_arc] <- B$y[bi][g][!on_arc]
    arcs <- data.frame(x = px, y = py, group = non_root[bi][g],
                       stringsAsFactors = FALSE)
  }
  list(segments = seg, arcs = arcs,
       curves = data.frame(x = numeric(0), y = numeric(0), xend = numeric(0),
                           yend = numeric(0), curvature = numeric(0),
                           angle = numeric(0), node = integer(0),
                           .segment_type = character(0)))
}
