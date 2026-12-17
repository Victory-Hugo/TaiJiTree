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
