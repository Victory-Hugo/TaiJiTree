boxes_overlap <- function(a, b) a$x0 < b$x1 && b$x0 < a$x1 && a$y0 < b$y1 && b$y0 < a$y1

test_that("scale grid units are read whole on either side and keep clear of the ticks", {
  for (side in c("bottom", "top")) for (unit in c("Ma", "substitutions per site (x 1e-3)")) {
    for (time in c("branch", "age")) {
      p <- taijitree(taiji_example_codeml_tree, verbose = FALSE) |> add_tree() |>
        add_scale_grid(unit = unit, label_position = side, time = time)
      m <- text_boxes(p)
      expect_equal(outside(m), 0, info = paste(side, unit, time))
      u <- m$boxes[m$boxes$label == unit, ]
      expect_equal(nrow(u), 1)
      ticks <- m$boxes[m$boxes$layer == u$layer & m$boxes$label != unit, ]
      ticks <- rbind(ticks, m$boxes[m$boxes$layer != u$layer, ])
      for (k in seq_len(nrow(ticks))) expect_false(boxes_overlap(u, ticks[k, ]), info = ticks$label[k])
    }
  }
})
