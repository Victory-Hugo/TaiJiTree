# Conversion layer: phylo -> coordinate table + branch segment table
test_that("tree_to_layout 返回结构正确的两张表", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,c:2):0;")
  layout <- tree_to_layout(tree)

  expect_s3_class(layout, "taijitree_layout")
  expect_named(layout, c("nodes", "segments", "arcs", "curves"))

  nodes <- layout$nodes
  expect_equal(nrow(nodes), 5)
  expect_setequal(
    colnames(nodes),
    c("node", "parent", "x", "y", "r", "theta", "isTip", "label",
      "branch.length")
  )
  expect_equal(nrow(layout$arcs), 0)
  expect_equal(sum(nodes$isTip), 3)
  expect_equal(nodes$label[nodes$isTip], c("a", "b", "c"))
})

test_that("tip 的 y 铺在 1:n_tip，内部节点在子节点均值处", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,c:2):0;")
  nodes <- tree_to_layout(tree)$nodes

  tip_y <- nodes$y[nodes$isTip]
  expect_setequal(tip_y, 1:3)

  for (nd in nodes$node[!nodes$isTip]) {
    kids_y <- nodes$y[nodes$parent == nd & nodes$node != nd]
    expect_equal(nodes$y[nodes$node == nd], mean(kids_y))
  }
})

test_that("x 等于到根的累计枝长", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,c:2):0;")
  nodes <- tree_to_layout(tree)$nodes

  expect_equal(nodes$x[nodes$label == "a" & !is.na(nodes$label)], 2)
  expect_equal(nodes$x[nodes$label == "c" & !is.na(nodes$label)], 2)
  root <- setdiff(nodes$parent, nodes$node[nodes$node != nodes$parent])
  expect_equal(min(nodes$x), 0)
})

test_that("缺失枝长时按单位枝长处理", {
  tree <- ape::read.tree(text = "((a,b),c);")
  nodes <- tree_to_layout(tree)$nodes
  expect_equal(nodes$x[nodes$label == "a" & !is.na(nodes$label)], 2)
})

test_that("非 phylo 输入报错", {
  expect_error(tree_to_layout(data.frame(a = 1)), "phylo")
})

test_that("向量化的等分序列与 seq(length.out =) 逐元素相同", {
  from <- c(0, 1.5, -2, 3, 1 / 3)
  to <- c(1, 1.5, 7.25, 3, 2 / 3)
  n <- c(2, 5, 9, 2, 13)
  got <- seq_segments(from, to, n)
  want <- unlist(Map(function(a, b, k) seq(a, b, length.out = k), from, to, n))
  expect_identical(got$value, want)
  expect_identical(got$group, rep(seq_along(n), n))
})

test_that("圆角肘路径与逐枝构造的路径相同（含同行退化枝）", {
  one <- function(xp, yp, xc, yc, group, n_arc = 8) {
    dx <- xc - xp
    dy <- yc - yp
    rad <- 0.3 * min(abs(dx), abs(dy))
    if (rad <= 0) {
      return(data.frame(x = c(xp, xp, xc), y = c(yp, yc, yc), group = group))
    }
    cx <- xp + sign(dx) * rad
    cy <- yc - sign(dy) * rad
    ang0 <- atan2(yp - cy, xp - cx)
    ang1 <- atan2(yc - cy, xc - cx)
    if (abs(ang1 - ang0) > pi) ang1 <- ang1 - sign(ang1 - ang0) * 2 * pi
    ang <- seq(ang0, ang1, length.out = n_arc)
    data.frame(x = c(xp, cx + rad * cos(ang), xc),
               y = c(yp, cy + rad * sin(ang), yc), group = group)
  }
  xp <- c(0, 0, 1, 2)
  yp <- c(2, 2, 3, 1)
  xc <- c(1, 0.5, 4, 2)
  yc <- c(1, 2, 5, 4)
  want <- do.call(rbind, Map(one, xp, yp, xc, yc, 1:4))
  expect_identical(roundrect_paths(xp, yp, xc, yc, 1:4), want)
})

test_that("后代节点按广度优先顺序返回，并与逐节点扫描一致", {
  set.seed(3)
  tree <- ape::rtree(40)
  scan <- function(node) {
    out <- todo <- as.integer(node)
    while (length(todo) > 0) {
      kids <- tree$edge[tree$edge[, 1] == todo[1], 2]
      todo <- c(todo[-1], kids)
      out <- c(out, kids)
    }
    unique(out)
  }
  kids <- tree_child_index(tree)
  for (nd in c(41, 45, 60, 79, 3)) {
    expect_identical(descendant_nodes(tree, nd, kids = kids), scan(nd))
    expect_identical(descendant_nodes(tree, nd, self_include = FALSE, kids = kids),
                     scan(nd)[-1])
  }
})

test_that("等角布局迭代实现保持枝长与角度分配", {
  set.seed(5)
  tree <- ape::rtree(60)
  u <- layout_unrooted(tree, tree$edge.length, length(tree$tip.label) + 1L)
  e <- tree$edge
  len <- sqrt((u$x[e[, 2]] - u$x[e[, 1]])^2 + (u$y[e[, 2]] - u$y[e[, 1]])^2)
  expect_equal(len, tree$edge.length)
  dx <- u$x[e[, 2]] - u$x[e[, 1]]
  dy <- u$y[e[, 2]] - u$y[e[, 1]]
  expect_equal(cos(u$axis[e[, 2]]), dx / len)
  expect_equal(sin(u$axis[e[, 2]]), dy / len)
})
