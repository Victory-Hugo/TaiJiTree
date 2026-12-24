test_that("apply_webgl_config() replays tip and clade removals in the order of the edits", {
  nwk <- "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;"
  cfg <- list(
    version = 1,
    source = list(kind = "newick", newick = nwk, ladderize = FALSE, right = FALSE,
                  reroots = list(list(remove = "tip", tips = list("a")),
                                 list(remove = "clade", refs = list(list("f", "h"))),
                                 list(ref = list("d", "e"), branch = FALSE, position = 0.5))),
    layout = "rectangular", openAngle = 15,
    collapse = list(nodes = list(), shape = "max", height = list(rel = 1)),
    annotations = list(),
    styles = list(tipLabels = list(on = TRUE, fontsize = "auto", color = "black", mapped = FALSE),
                  tipPoints = list(on = FALSE), nodePoints = list(on = FALSE))
  )
  g <- apply_webgl_config(NULL, jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  ref <- taijitree(ape::read.tree(text = nwk), verbose = FALSE) |>
    remove_tip(tips = "a") |>
    remove_clade(tips = c("f", "h")) |>
    adjust_reroot(tips = c("d", "e")) |>
    add_rectangular_tree(ladderize = FALSE, show_all_tip = TRUE) |>
    add_tip_labels()
  expect_identical(g$tree, ref$tree)
})

test_that("apply_webgl_config() restores an edited object with its node numbers and numeric clade removals", {
  set.seed(3)
  tr <- ape::rtree(20)
  td <- data.frame(label = tr$tip.label, trait = seq_along(tr$tip.label))
  p <- taijitree(tr, verbose = FALSE) |>
    add_extra_data(td, quiet = TRUE) |>
    adjust_reroot(node = 5, branch = TRUE) |>
    remove_tip("t2")
  ni <- node_info(p)
  clade <- ni$node[!ni$isTip & ni$parent != ni$node][1]
  ref <- remove_clade(p, node = clade, keep_collapse = FALSE)
  nr <- node_info(ref)
  top <- max(nr$node[!nr$isTip & nr$parent != nr$node])
  cfg <- list(
    version = 6,
    source = list(kind = "widget", expr = "x$tree", data = "x$node_data",
                  reroots = list(list(remove = "clade", refs = list(clade), keepCollapse = FALSE))),
    layout = "rectangular",
    collapse = list(nodes = list(top), shape = "max", height = list(rel = 1)),
    annotations = list(),
    styles = list(tipLabels = list(on = TRUE, fontsize = "auto", color = "black", mapped = FALSE),
                  tipPoints = list(on = FALSE), nodePoints = list(on = FALSE))
  )
  g <- apply_webgl_config(p, jsonlite::toJSON(cfg, auto_unbox = TRUE, null = "null"))
  expect_identical(g$tree, ref$tree)
  expect_identical(node_ids_of(g), node_ids_of(ref))
  expect_identical(node_id_max_of(g), node_id_max_of(ref))
  a <- node_info(ref)
  b <- node_info(g)
  expect_identical(b[, c("node", "parent", "label", "trait")], a[, c("node", "parent", "label", "trait")])
  expect_true(top %in% g$layout_data$node[g$layout_data$.is_collapsed])
})
