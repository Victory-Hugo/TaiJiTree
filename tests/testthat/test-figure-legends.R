legend_fixture <- function(legend = TRUE) {
  tr <- ape::read.tree(text = "((A:1,B:1):1,(C:1,(D:1,E:1):1):1);")
  d <- data.frame(label = LETTERS[1:5], grp = c("x", "x", "y", "y", "z"))
  p <- taijitree(tr, width = 45, height = 70, verbose = FALSE) |>
    add_extra_data(d, quiet = TRUE) |> add_tree(color = grp)
  if (!legend) p <- adjust_legend_position(p, "none")
  p
}

legend_figure <- function(..., show = TRUE) {
  p <- legend_fixture(show)
  q <- adjust_tree_rotation(legend_fixture(show), mirror = "horizontal")
  links <- data.frame(a = LETTERS[1:5], b = LETTERS[1:5])
  taijifigure(...) |> add_tree_panel(p, id = "a") |> add_tree_panel(q, id = "b") |>
    add_panel_links(links, from = "a", from_id = "a", to = "b", to_id = "b")
}

grob_labels <- function(g) {
  out <- character()
  walk <- function(z) {
    if (inherits(z, "text")) out <<- c(out, as.character(z$label))
    for (k in c("grobs", "children")) for (ch in z[[k]]) walk(ch)
  }
  walk(g)
  out
}

test_that("gathered legends keep every title and category and are spaced apart", {
  grDevices::pdf(NULL, width = 7, height = 4)
  on.exit(grDevices::dev.off())
  for (area in c("right", "bottom")) {
    fig <- legend_figure(legend = area)
    gathered <- figure_legends(fig)
    expect_length(gathered, 2)
    for (g in gathered) expect_true(all(c("grp", "x", "y", "z") %in% grob_labels(g$grob)))
    box <- figure_legend_box(gathered, fig, 7, 4)
    gw <- vapply(gathered, function(g) grid::convertWidth(grid::grobWidth(g$grob), "in", TRUE) * 96, 0)
    gh <- vapply(gathered, function(g) grid::convertHeight(grid::grobHeight(g$grob), "in", TRUE) * 96, 0)
    if (area == "right") {
      expect_equal(box$h, sum(gh) + 2 * .figure_legend_gap)
    } else {
      expect_equal(box$w, sum(gw) + 2 * .figure_legend_gap)
    }
  }
  expect_length(figure_legends(legend_figure(legend = "right", show = FALSE)), 0)
})

test_that("legends on a fixed canvas get their own area and the panels end before it", {
  for (area in c("right", "bottom")) for (arrange in c("horizontal", "vertical")) for (split in c(0.3, 0.5)) {
    fig <- legend_figure(legend = area, arrange = arrange, split = split, width = 180, height = 110)
    grDevices::pdf(NULL, width = 180 / 25.4, height = 110 / 25.4)
    box <- figure_legend_box(figure_legends(fig), fig, 180 / 25.4, 110 / 25.4)
    grDevices::dev.off()
    boxes <- lapply(canvas_layout(fig), canvas_reserve_legend, legend = box, position = area, page = fig$canvas)
    lw <- box$w / 96 * 25.4
    lh <- box$h / 96 * 25.4
    for (b in boxes) {
      if (area == "right") expect_lte(b$x + b$w, 180 - lw + 1e-9) else expect_lte(b$y + b$h, 110 - lh + 1e-9)
      expect_gt(b$w, 0)
      expect_gt(b$h, 0)
    }
  }
  clear <- list(x = 5, y = 5, w = 50, h = 50)
  expect_identical(canvas_reserve_legend(clear, list(w = 100, h = 100), "right", list(width = 180, height = 110)), clear)
})

test_that("in-panel legends of linked panels face away from the links unless placed by the user", {
  fig <- legend_figure()
  expect_identical(figure_panel_plot(fig, 1)$plot$theme$legend.position, "left")
  expect_identical(figure_panel_plot(fig, 2)$plot$theme$legend.position, "right")
  v <- legend_figure(arrange = "vertical")
  expect_identical(figure_panel_plot(v, 1)$plot$theme$legend.position, "top")
  fig$panels[[1]]$plot <- adjust_legend_position(fig$panels[[1]]$plot, "bottom")
  expect_identical(figure_panel_plot(fig, 1)$plot$theme$legend.position, "bottom")
})

test_that("figures with legends draw on every device size and keep all links", {
  tmp <- withr::local_tempdir()
  for (area in c("panels", "right", "bottom")) {
    fig <- legend_figure(legend = area, split = 0.3)
    f <- file.path(tmp, paste0(area, ".png"))
    suppressMessages(save_plot(fig, f, width = 120, height = 70, units = "mm", view_plot = FALSE))
    expect_true(file.exists(f))
    expect_length(fig$links[[1]]$report$linked, 5)
  }
})
