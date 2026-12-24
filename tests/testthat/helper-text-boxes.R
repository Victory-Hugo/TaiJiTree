# Glyph boxes (device mm) of the text layers of a taijitree plot drawn on a device of its own size or a given size.
text_boxes <- function(p, width = NULL, height = NULL) {
  plot <- taijitree_plot(p)
  gt <- ggplot2::ggplotGrob(plot)
  grDevices::pdf(NULL, 30, 30)
  W <- width %||% grid::convertWidth(sum(gt$widths), "mm", TRUE); H <- height %||% grid::convertHeight(sum(gt$heights), "mm", TRUE)
  grDevices::dev.off()
  grDevices::pdf(NULL, W / 25.4, H / 25.4)
  on.exit(grDevices::dev.off())
  grid::grid.newpage(); grid::grid.draw(gt)
  b <- ggplot2::ggplot_build(plot)
  pan <- gt$layout[gt$layout$name == "panel", ][1, ]
  grid::pushViewport(grid::viewport(layout = grid::grid.layout(nrow(gt), ncol(gt), widths = gt$widths, heights = gt$heights)))
  grid::pushViewport(grid::viewport(layout.pos.row = pan$t:pan$b, layout.pos.col = pan$l:pan$r))
  pl <- grid::deviceLoc(grid::unit(c(0, 1), "npc"), grid::unit(c(0, 1), "npc"), valueOnly = TRUE)
  out <- list()
  for (i in seq_along(plot$layers)) {
    if (!inherits(plot$layers[[i]]$geom, c("GeomText", "GeomLabel"))) next
    d <- b$data[[i]]; if (!nrow(d)) next
    npc <- b$layout$coord$transform(d, b$layout$panel_params[[1]])
    loc <- grid::deviceLoc(grid::unit(npc$x, "npc"), grid::unit(npc$y, "npc"), valueOnly = TRUE)
    for (k in seq_len(nrow(d))) {
      g <- grid::textGrob(d$label[k], gp = grid::gpar(fontsize = d$size[k] * ggplot2::.pt, fontfamily = d$family[k] %||% "", fontface = d$fontface[k] %||% 1))
      w <- grid::convertWidth(grid::grobWidth(g), "in", TRUE); h <- grid::convertHeight(grid::grobHeight(g), "in", TRUE)
      hj <- as.numeric(d$hjust[k] %||% 0.5); vj <- as.numeric(d$vjust[k] %||% 0.5); a <- (d$angle[k] %||% 0) * pi / 180
      cx <- c(-hj, 1 - hj, 1 - hj, -hj) * w; cy <- c(-vj, -vj, 1 - vj, 1 - vj) * h
      X <- loc$x[k] + cx * cos(a) - cy * sin(a); Y <- loc$y[k] + cx * sin(a) + cy * cos(a)
      out[[length(out) + 1]] <- data.frame(layer = i, label = d$label[k], x0 = min(X) * 25.4, x1 = max(X) * 25.4, y0 = min(Y) * 25.4, y1 = max(Y) * 25.4)
    }
  }
  list(boxes = do.call(rbind, out), W = W, H = H, panel = c(x0 = pl$x[1], x1 = pl$x[2], y0 = pl$y[1], y1 = pl$y[2]) * 25.4,
       margin = plot$theme$plot.margin, clip = b$layout$coord$clip)
}
outside <- function(m, tol = 0.01) with(m$boxes, sum(x0 < -tol | y0 < -tol | x1 > m$W + tol | y1 > m$H + tol))
# room left around the text (mm): how far the tightest label stands from each page edge
slack <- function(m) with(m$boxes, c(left = min(x0), right = m$W - max(x1), bottom = min(y0), top = m$H - max(y1)))
