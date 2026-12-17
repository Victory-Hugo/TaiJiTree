# Interactive features: show_interactive() and its helpers

# girafe rendering depends on the ggiraph DSVG device; in some environments its binary does not match the R graphics API
# ("Graphics API version mismatch"), in which case rendering assertions are skipped.
skip_if_girafe_broken <- function() {
  skip_if_not_installed("ggiraph")
  ok <- tryCatch({
    p <- ggplot2::ggplot(data.frame(x = 1, y = 1), ggplot2::aes(x, y)) +
      ggiraph::geom_point_interactive(ggplot2::aes(tooltip = "t"))
    invisible(ggiraph::girafe(ggobj = p))
    TRUE
  }, error = function(e) FALSE)
  if (!ok) skip("ggiraph DSVG device unavailable in this environment")
}
test_that("descendant_tips 后序累加：根含全部 tip，tip 只含自己", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,c:2):0;")
  desc <- descendant_tips(tree)
  expect_equal(tree$tip.label[desc[[1]]], "a")
  root <- length(tree$tip.label) + 1
  expect_setequal(tree$tip.label[desc[[root]]], c("a", "b", "c"))
})

test_that("format_tip_labels 超过 max_tips 时截断", {
  expect_equal(format_tip_labels(c("a", "b"), 5), "a, b")
  expect_match(format_tip_labels(letters[1:10], 3), "a, b, c ... \\(10 total\\)")
  expect_equal(format_tip_labels(character(0), 5), "<none>")
})

test_that("covered_nodes 收集已画点的节点，未画点时为空", {
  tree <- ape::rtree(6)
  p_none <- taijitree(tree) |> add_tree()
  expect_length(covered_nodes(p_none$plot), 0)

  p_tip <- taijitree(tree) |> add_tree() |> add_tip_points()
  tips <- p_tip$layout_data$node[p_tip$layout_data$isTip]
  expect_setequal(covered_nodes(p_tip$plot), tips)
})

test_that("show_interactive 返回 girafe 部件", {
  skip_if_girafe_broken()
  tree <- ape::rtree(8)
  fig <- taijitree(tree) |> add_tree() |> add_tip_points() |>
    show_interactive(node, label)
  expect_s3_class(fig, "girafe")
})

test_that("show_interactive 默认字段与派生字段都可用", {
  skip_if_girafe_broken()
  tree <- ape::rtree(8)
  expect_s3_class(taijitree(tree) |> add_tree() |> show_interactive(), "girafe")
  fig <- taijitree(tree) |> add_tree() |>
    show_interactive(node, n_tips, tip_labels)
  expect_s3_class(fig, "girafe")
})

test_that("show_interactive 未知字段报错并列出可用字段", {
  tree <- ape::rtree(6)
  expect_error(
    taijitree(tree) |> add_tree() |> show_interactive(nonsense),
    "Unknown tooltip field"
  )
})

test_that("build_tooltip 拼出预期字段串", {
  tree <- ape::read.tree(text = "((a:1.234,b:1):1,c:2):0;")
  p <- taijitree(tree) |> add_tree()
  desc <- descendant_tips(tree)
  tip_a <- p$layout_data[p$layout_data$label %in% "a", ]
  tt <- build_tooltip(tip_a, c("label", "branch.length"), desc, tree, 5)
  expect_match(tt, "label=a")
  expect_match(tt, "branch.length=1.23")
  expect_match(tt, " \\| ")
})
