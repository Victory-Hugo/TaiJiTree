# Axis breaks and labels ggplot2 chooses for random continuous ranges.
suppressMessages(library(ggplot2))
set.seed(5)
out <- list()
for (i in 1:60) {
  mag <- 10^sample(-3:3, 1)
  lo <- runif(1, -1, 2) * mag * sample(c(0, 1), 1, prob = c(0.5, 0.5))
  hi <- lo + runif(1, 0.3, 4) * mag
  p <- ggplot(data.frame(x = c(lo, hi), y = c(0, 1)), aes(x, y)) + geom_point()
  pp <- ggplot_build(p)$layout$panel_params[[1]]
  rng <- pp$x.range
  b <- pp$x$breaks
  out[[i]] <- list(lo = rng[1], hi = rng[2], breaks = b[!is.na(b)], labels = pp$x$get_labels()[!is.na(b)])
}
jsonlite::write_json(out, "webgl/test/fixtures/ticks.json", digits = NA, auto_unbox = FALSE)
