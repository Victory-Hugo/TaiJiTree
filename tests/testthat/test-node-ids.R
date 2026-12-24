# Node numbers refer to the input tree. `edited` has been through a clade removal and a re-rooting on a branch, so its
# numbers differ from the ape numbering of its tree; `plain` is the same tree read afresh, where they coincide. Every
# operation given numbers of `edited` must give what the same operation gives on `plain` with the matching numbers.
node_id_fixture <- function() {
  set.seed(3)
  base <- ape::rtree(24)
  base$tip.label <- paste0("t", seq_along(base$tip.label))
  edited <- taijitree(base, verbose = FALSE) |>
    remove_clade(tips = c("t3", "t5")) |>
    adjust_reroot(tips = "t10", branch = TRUE, position = 0.4)
  ids <- node_ids_of(edited)
  plain <- taijitree(edited$tree, verbose = FALSE)
  n <- length(edited$tree$tip.label)
  internal <- ids[(n + 2):length(ids)]
  desc_of <- function(k) ids[descendant_nodes(edited$tree, match(k, ids), self_include = TRUE)]
  count <- descendant_tip_counts(edited$tree)[match(internal, ids)]
  cand <- internal[count >= 3 & count <= 6]
  k1 <- cand[1]
  k2 <- cand[!cand %in% desc_of(k1) & !vapply(cand, function(k) k1 %in% desc_of(k), logical(1))][1]
  kids <- tree_child_index(edited$tree)
  inner <- (n + 2):length(ids)
  kb <- ids[inner[lengths(kids[inner]) == 2]][1]
  list(edited = edited, plain = plain, ids = ids, to_plain = function(k) match(k, ids),
       k1 = k1, k2 = k2, kb = kb, tip = ids[4])
}

built_layers <- function(p, labels = TRUE) {
  b <- ggplot2::ggplot_build(taijitree_plot(p))
  cols <- c("x", "y", "xend", "yend", "xmin", "xmax", "ymin", "ymax", "colour", "fill", "alpha", "linewidth", "size",
            if (labels) "label")
  lapply(b$data, function(d) {
    d <- as.data.frame(d[intersect(cols, names(d))])
    d <- d[do.call(order, unname(d[intersect(c("x", "y", "xend", "yend"), names(d))])), , drop = FALSE]
    rownames(d) <- NULL
    d
  })
}

test_that("node numbers survive edits and new nodes get unused numbers", {
  f <- node_id_fixture()
  e <- f$edited
  expect_true(any(f$ids != seq_along(f$ids)))
  expect_false(anyDuplicated(f$ids) > 0)
  expect_equal(e$node_id_max, max(f$ids))
  base <- taijitree(ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);"), verbose = FALSE)
  moved <- adjust_reroot(base, tips = "a", branch = TRUE)
  expect_equal(node_ids_of(moved)[length(moved$tree$tip.label) + 1L], 8L)
  expect_equal(moved$node_id_max, 8L)
  expect_equal(node_ids_of(adjust_reroot(moved, reset = TRUE)), seq_len(7))
  expect_equal(adjust_reroot(moved, reset = TRUE)$node_id_max, 7L)
  ni <- node_info(e)
  expect_setequal(ni$node, f$ids)
  expect_true(all(ni$parent %in% f$ids))
  expect_equal(ni$label[match(f$ids[seq_along(e$tree$tip.label)], ni$node)], e$tree$tip.label)
})

test_that("chained edits name nodes of the input tree", {
  tree <- ape::read.tree(text = "(((A,B),(C,D)),((E,F),((G,H),(I,J))));")
  x <- taijitree(tree, verbose = FALSE)
  ef <- as.integer(ape::getMRCA(tree, c("E", "F")))
  ij <- as.integer(ape::getMRCA(tree, c("I", "J")))
  cd <- as.integer(ape::getMRCA(tree, c("C", "D")))
  out <- x |> remove_clade(node = ef) |> remove_clade(node = ij) |> adjust_reroot(node = cd)
  expect_setequal(out$tree$tip.label, c("A", "B", "C", "D", "G", "H"))
  expect_equal(node_ids_of(out)[length(out$tree$tip.label) + 1L], cd)
  expect_error(remove_clade(x |> remove_clade(node = ef), node = ef), "no longer in the tree.*tips =")
  expect_error(remove_clade(x, node = 99L), "not a node number")
})

test_that("drawing with node numbers of the input tree matches a fresh tree", {
  f <- node_id_fixture()
  k1 <- f$k1
  k2 <- f$k2
  to <- f$to_plain
  ann_e <- data.frame(node = f$ids, val = seq_along(f$ids) * 1.5)
  ann_p <- data.frame(node = seq_along(f$ids), val = seq_along(f$ids) * 1.5)
  pie_e <- data.frame(node = c(k1, k2), a = c(1, 2), b = c(3, 1))
  pie_p <- data.frame(node = to(c(k1, k2)), a = c(1, 2), b = c(3, 1))
  same <- function(fe, fp, labels = TRUE) {
    expect_equal(built_layers(fe(f$edited), labels), built_layers(fp(f$plain), labels), ignore_attr = TRUE)
  }
  for (lay in c("rectangular", "circular", "fan", "equal_angle")) {
    tf <- get(paste0("add_", lay, "_tree"))
    all_tips <- function(p) tf(p, show_all_tip = TRUE)
    same(all_tips, all_tips)
    same(function(p) tf(p, collapse_nodes = k1), function(p) tf(p, collapse_nodes = to(k1)), FALSE)
    same(function(p) all_tips(p) |> add_highlight(node = k1), function(p) all_tips(p) |> add_highlight(node = to(k1)))
    same(function(p) tf(p, collapse_nodes = k1) |> add_highlight(node = k1),
         function(p) tf(p, collapse_nodes = to(k1)) |> add_highlight(node = to(k1)), FALSE)
    same(function(p) all_tips(p) |> add_balance_highlight(node = f$kb),
         function(p) all_tips(p) |> add_balance_highlight(node = to(f$kb)))
    same(function(p) all_tips(p) |> add_link(begin = k1, end = k2),
         function(p) all_tips(p) |> add_link(begin = to(k1), end = to(k2)))
    same(function(p) all_tips(p) |> adjust_clade_color(node = k1, color = "red"),
         function(p) all_tips(p) |> adjust_clade_color(node = to(k1), color = "red"))
    same(function(p) all_tips(p) |> add_tip_labels() |> adjust_tip_label_color(node = k1, color = "red"),
         function(p) all_tips(p) |> add_tip_labels() |> adjust_tip_label_color(node = to(k1), color = "red"))
    same(function(p) all_tips(p) |> add_annotation_text(label = "z", data = filter_rows(node == k1)),
         function(p) all_tips(p) |> add_annotation_text(label = "z", data = filter_rows(node == to(k1))))
    same(function(p) add_extra_data(p, ann_e, by = "node", quiet = TRUE) |> tf(color = val, show_all_tip = TRUE),
         function(p) add_extra_data(p, ann_p, by = "node", quiet = TRUE) |> tf(color = val, show_all_tip = TRUE))
    same(function(p) all_tips(p) |> add_node_pie(pie_e, by = "node"),
         function(p) all_tips(p) |> add_node_pie(pie_p, by = "node"), FALSE)
    if (lay != "equal_angle") {
      same(function(p) all_tips(p) |> add_clade_label(node = k1, label = "A"),
           function(p) all_tips(p) |> add_clade_label(node = to(k1), label = "A"))
      same(function(p) all_tips(p) |> add_clade_label(begin = f$tip, end = "t20", label = "A"),
           function(p) all_tips(p) |> add_clade_label(begin = to(f$tip), end = "t20", label = "A"))
    }
  }
})

test_that("edits given numbers of the input tree match a fresh tree", {
  f <- node_id_fixture()
  to <- f$to_plain
  same_tree <- function(e, p) {
    expect_identical(e$edge, p$edge)
    expect_identical(e$tip.label, p$tip.label)
    expect_equal(e$edge.length, p$edge.length)
  }
  same_tree(adjust_reroot(f$edited, node = f$k1)$tree, adjust_reroot(f$plain, node = to(f$k1))$tree)
  same_tree(adjust_prune(f$edited, node = f$k1)$tree, adjust_prune(f$plain, node = to(f$k1))$tree)
  same_tree(remove_clade(f$edited, node = f$k1)$tree, remove_clade(f$plain, node = to(f$k1))$tree)
  same_tree((f$edited |> remove_clade(node = f$k1) |> remove_clade(node = f$k2))$tree,
            remove_clade(f$plain, node = to(c(f$k1, f$k2)))$tree)
  rot <- function(x, k) adjust_rotate(x, node = k) |> add_tree(show_all_tip = TRUE)
  same_tree(rot(f$edited, f$k1)$layout_tree, rot(f$plain, to(f$k1))$layout_tree)
})

test_that("node numbers shown and sent to Studio are those of the input tree", {
  f <- node_id_fixture()
  e <- f$edited
  labels <- suppressMessages(add_rectangular_tree(e, show_all_tip = TRUE) |> add_node_labels())
  shown <- built_layers(labels)
  values <- unlist(lapply(shown, function(d) d$label))
  expect_setequal(as.integer(values), f$ids[-seq_along(e$tree$tip.label)])
  clades <- adjust_collapse(e, tips = list(A = e$tree$tip.label[descendant_nodes(e$tree, f$to_plain(f$k1))]))
  expect_equal(clade_info(clades)$node, f$k1)
  data <- webgl_widget_data(suppressMessages(add_rectangular_tree(e, collapse_nodes = f$k1)), "x")
  expect_setequal(readBin(jsonlite::base64_dec(data$tree$id), "integer", n = length(f$ids), size = 4L,
                          endian = "little"), f$ids)
  expect_equal(data$tree$id_max, e$node_id_max)
  expect_equal(unlist(data$collapse_nodes), f$k1)
})
