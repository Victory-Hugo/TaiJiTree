small_tree <- function() ape::rtree(5)
dense_tree <- function() ape::rtree(120)

# Each layer stores its final size in aes_params, which can be asserted directly.
layer_param <- function(p, i, name) {
  p$plot$layers[[i]]$aes_params[[name]]
}
last_layer_param <- function(p, name) {
  layer_param(p, length(p$plot$layers), name)
}

test_that("small trees keep the reference sizes: auto only ever shrinks", {
  tree <- small_tree()
  p <- taijitree(tree) |> add_tree() |> add_tip_labels() |> add_tip_points()

  expect_equal(auto_size_scale(p), 1)
  expect_equal(layer_param(p, 1, "linewidth"), 0.5)
  expect_equal(layer_param(p, 2, "size"), 7 / ggplot2::.pt)
  expect_equal(layer_param(p, 3, "size"), 2)
})

test_that("dense trees shrink text, lines and points by one shared factor", {
  tree <- dense_tree()
  p <- taijitree(tree) |> add_tree() |> add_tip_points()
  scale <- auto_size_scale(p)

  expect_lt(scale, 1)
  expect_gt(scale, 0)
  expect_equal(layer_param(p, 1, "linewidth"), 0.5 * scale)
  expect_equal(last_layer_param(p, "size"), 2 * scale)

  # Font size follows from "panel height / tip count": one text line takes fontsize * 25.4/72 * 1.2 mm.
  expect_equal(7 * scale, 50 / ape::Ntip(tree) / (25.4 / 72 * 1.2))
})

test_that("a number pins the size and opts that layer out", {
  tree <- dense_tree()
  p <- taijitree(tree) |> add_tree(linewidth = 0.5) |>
    add_tip_labels(fontsize = 7) |> add_tip_points(size = 2)

  expect_lt(auto_size_scale(p), 1)
  expect_equal(layer_param(p, 1, "linewidth"), 0.5)
  expect_equal(layer_param(p, 2, "size"), 7 / ggplot2::.pt)
  expect_equal(layer_param(p, 3, "size"), 2)
})

test_that("adjust_size() does not move auto, whichever side of the pipe", {
  tree <- dense_tree()

  plain <- taijitree(tree) |> add_tree()
  before <- taijitree(tree) |> adjust_size(height = 200) |> add_tree()
  after <- taijitree(tree) |> add_tree() |> adjust_size(height = 200)
  released <- taijitree(tree) |> adjust_size(width = NA, height = NA) |>
    add_tree()

  # auto always measures against the default 50 mm panel: neither canvas size nor pipeline order affects it,
  # so the same code does not give two font sizes because adjust_size() moved.
  expected <- layer_param(plain, 1, "linewidth")
  expect_equal(layer_param(before, 1, "linewidth"), expected)
  expect_equal(layer_param(after, 1, "linewidth"), expected)
  expect_equal(layer_param(released, 1, "linewidth"), expected)
})

test_that("polar layouts get more room and unrooted layouts opt out", {
  tree <- dense_tree()

  linear <- taijitree(tree) |> add_tree()
  circular <- taijitree(tree) |> add_circular_tree()
  unrooted <- taijitree(tree) |> add_ape_tree()

  # Tips sit on the outer ring and share the circumference pi * 50, not the height 50.
  expect_equal(auto_size_scale(circular), pi * auto_size_scale(linear))
  # Unrooted layouts have no regular tip spacing and are not scaled.
  expect_equal(auto_size_scale(unrooted), 1)
  expect_equal(layer_param(unrooted, 1, "linewidth"), 0.5)
})

test_that("the font never shrinks past the floor", {
  huge <- taijitree(ape::rtree(5000)) |> add_tree(show_all_tip = TRUE)

  expect_equal(7 * auto_size_scale(huge), 0.5)
})

test_that("crowded tips get a message pointing at adjust_size()", {
  tree <- dense_tree()
  p <- taijitree(tree) |> add_tree()

  expect_message(p |> add_tip_labels(), "fontsize")
  # A fixed font size gives no message, even on a large canvas.
  expect_no_message(p |> add_tip_labels(fontsize = 2))
  expect_no_message(
    taijitree(small_tree()) |> add_tree() |> add_tip_labels()
  )
  quiet <- p
  quiet$verbose <- FALSE
  expect_no_message(quiet |> add_tip_labels())
})

test_that("auto sizing reaches every layer that draws text, lines or points", {
  tree <- dense_tree()
  base <- taijitree(tree) |> add_tree()
  scale <- auto_size_scale(base)

  expect_equal(last_layer_param(base |> add_node_points(), "size"), 2 * scale)
  expect_equal(last_layer_param(base |> add_root_point(), "size"), 2 * scale)
  expect_equal(last_layer_param(base |> add_node_labels(), "size"),
               7 * scale / ggplot2::.pt)
  expect_equal(last_layer_param(base |> add_branch_lengths(), "size"),
               7 * scale / ggplot2::.pt)
  expect_equal(
    last_layer_param(base |> add_annotation_text(label = label), "size"),
    7 * scale / ggplot2::.pt
  )

  rooted <- taijitree(ape::rtree(120)) |> add_tree()
  expect_equal(last_layer_param(rooted |> add_root_edge(rootedge = 1),
                                "linewidth"),
               0.5 * auto_size_scale(rooted))

  lines <- suppressMessages(
    base |> add_tip_labels(align = TRUE) |> add_tip_point_lines()
  )
  expect_equal(last_layer_param(lines, "linewidth"), 0.5 * scale)
})

test_that("auto sizing rejects junk and keeps the escape hatches", {
  tree <- small_tree()

  expect_error(taijitree(tree) |> add_tree(linewidth = "big"), "`linewidth`")
  expect_error(taijitree(tree) |> add_tip_labels(fontsize = "big"),
               "`fontsize`")
  expect_error(taijitree(tree) |> add_tree() |> add_tip_points(size = -1),
               "`size`")

  # Skipping layers with linewidth = "none" / 0 is unaffected by auto.
  p <- taijitree(tree) |> add_tree() |> add_tip_labels() |>
    add_tip_point_lines(linewidth = "none")
  expect_equal(length(p$plot$layers), 2L)
})
