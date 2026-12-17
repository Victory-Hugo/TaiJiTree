ladder_newick <- function(n, lengths = TRUE) {
  len <- if (lengths) ":1" else ""
  paste0(strrep("(", n - 1L), "t1", len,
         paste0(",t", 2:n, len, ")", len, collapse = ""), ";")
}

test_that("迭代解析与 ape 解析逐项一致", {
  set.seed(7)
  trees <- list(
    ape::rtree(300), ape::stree(64, "balanced"),
    ape::di2multi(ape::rtree(500), 0.05)
  )
  for (tr in trees) {
    file <- tempfile(fileext = ".nwk")
    ape::write.tree(tr, file)
    text <- paste(readLines(file), collapse = "")
    ref <- ape::read.tree(file)
    got <- taiji_parse_newick_deep(text)
    expect_identical(got$edge, ref$edge)
    expect_identical(got$edge.length, ref$edge.length)
    expect_identical(got$tip.label, ref$tip.label)
    expect_identical(got$node.label, ref$node.label)
    expect_identical(got$Nnode, ref$Nnode)
  }
  named <- "((a:1,b:2)n1:3,(c:1,d:1)n2:1)root:0.5;"
  expect_equal(unclass(taiji_parse_newick_deep(named)),
               unclass(ape::read.tree(text = named)), ignore_attr = TRUE)
})

test_that("迭代遍历与 ape 结果一致", {
  set.seed(3)
  balanced <- ape::compute.brlen(ape::stree(32, "balanced"), 1)
  for (tr in list(ape::rtree(400), balanced, ape::di2multi(ape::rtree(800), 0.05))) {
    expect_equal(taiji_depth_edgelength(tr), ape::node.depth.edgelength(tr))
    expect_equal(as.numeric(taiji_descendant_tip_counts(tr)), as.numeric(ape::node.depth(tr)))
    for (right in c(TRUE, FALSE)) {
      ref <- ape::ladderize(tr, right = right)
      got <- taiji_ladderize(tr, right = right)
      expect_identical(got$edge, ref$edge)
      expect_identical(got$edge.length, ref$edge.length)
    }
  }
})

test_that("梯状树超过 ape 递归深度仍可读取并完整绘制", {
  n <- 150000L
  file <- tempfile(fileext = ".nwk")
  writeLines(ladder_newick(n), file)
  tr <- taiji_read_newick(file)
  expect_identical(length(tr$tip.label), n)
  expect_identical(tr$tip.label, paste0("t", seq_len(n)))
  expect_identical(tr$Nnode, n - 1L)
  expect_true(all(tr$edge.length == 1))

  lay <- tree_to_layout(tr, layout = "rectangular")
  tips <- lay$nodes[lay$nodes$isTip, ]
  expect_identical(tips$label, paste0("t", seq_len(n)))
  expect_equal(tips$y, seq_len(n))
  # t1 and t2 are the two deepest tips; the other tips decrease in depth in turn.
  expect_equal(tips$x, c(n - 1, n - 1, (n - 2):1))
  expect_identical(lay$nodes$parent[lay$nodes$node == tips$node[1]], n + n - 1L)
})

test_that("深树读取经 taiji_read_newick 与分支长度缺失时一致", {
  file <- tempfile(fileext = ".nwk")
  writeLines(ladder_newick(30000L, lengths = FALSE), file)
  tr <- taiji_read_newick(file)
  expect_null(tr$edge.length)
  expect_identical(length(tr$tip.label), 30000L)
})

test_that("梯状树的整理保持拓扑、节点编号、枝长与注释映射", {
  n <- 30000L
  file <- tempfile(fileext = ".nwk")
  labelled <- paste0(strrep("(", n - 1L), "t1:1",
                     paste0(",t", 2:n, ":1)n", 2:n, ":", 2:n, collapse = ""), ";")
  writeLines(labelled, file)
  tr <- taiji_read_newick(file)
  expect_identical(tr$node.label, paste0("n", n:2))
  lad <- taiji_ladderize(tr, right = TRUE)
  key <- function(p) paste(p$edge[, 1], p$edge[, 2], p$edge.length)
  expect_setequal(key(lad), key(tr))
  expect_identical(lad$tip.label, tr$tip.label)
  expect_identical(lad$node.label, tr$node.label)

  meta <- data.frame(label = c(tr$tip.label, tr$node.label))
  meta$value <- seq_len(nrow(meta))
  obj <- taijitree(tr, verbose = FALSE) |> add_extra_data(meta, by = "label") |>
    add_rectangular_tree(show_all_tip = TRUE)
  nodes <- obj$layout_data
  hit <- match(nodes$label, meta$label)
  expect_identical(nodes$value, meta$value[hit])
})
