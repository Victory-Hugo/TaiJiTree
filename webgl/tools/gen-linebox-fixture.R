# Reference results of the R peripheral line (add_extra_tip_connect_line) and boxplot (add_extra_boxplot): for each object, the tree, data and layer
# parameters sent by show_webgl(), plus line segments in R coordinates, box bounds and colours, median lines, whiskers, whisker caps,
# outliers and tracks. test/linebox.test.mjs recomputes them with the Studio engine and compares item by item. Development only:
# Rscript webgl/tools/gen-linebox-fixture.R
devtools::load_all(quiet = TRUE)

set.seed(31)
tree <- ape::rtree(18)
tree$tip.label <- paste0("s", seq_along(tree$tip.label))
tips <- tree$tip.label
gc <- data.frame(label = c(tips, "ghost"), gc = c(round(runif(18, 0.3, 0.6), 3), 0.5))
gc$gc[c(4, 9)] <- NA
long <- data.frame(label = rep(tips, 2), metric = rep(c("gc", "at"), each = 18),
                   v = round(c(runif(18, 0.2, 0.7), runif(18, 0.1, 0.5)), 3))
long <- long[-c(3, 25), ]
raw <- data.frame(label = rep(tips, each = 7), y = round(rnorm(126), 3),
                  grp = rep(sample(c("A", "B"), 18, TRUE), each = 7))
raw$y[c(5, 40)] <- c(6, -5)
five <- data.frame(label = tips, lo = -2, q1 = -1, med = round(runif(18, -0.5, 0.5), 2), q3 = 1,
                   hi = 2.5, out = c("3.1;3.4", rep(NA, 16), "-2.8"))

build <- function(layout, collapse = NULL) {
  x <- taijitree(tree, verbose = FALSE)
  args <- list(x, ladderize = FALSE, show_all_tip = is.null(collapse))
  if (!is.null(collapse)) args$collapse_nodes <- collapse
  if (layout == "fan") args$open_angle <- 40
  x <- suppressMessages(do.call(paste0("add_", layout, "_tree"), args))
  suppressWarnings(x |>
    add_extra_tip_connect_line(value = gc, data = gc, closed = TRUE, axis = TRUE, grid = TRUE,
                               linewidth = 0.8) |>
    add_extra_tip_connect_line(value = v, data = long, group = metric, color = metric,
                               palette = "Set2", na_action = "connect", track = 1) |>
    add_extra_boxplot(value = y, data = raw, fill = grp, color = grp, alpha = 0.4, coef = 1.5) |>
    add_extra_boxplot(data = five, stats = c(ymin = "lo", lower = "q1", middle = "med",
                                             upper = "q3", ymax = "hi", outliers = "out"),
                      box_width = 0.5, limits = c(-3, 3)))
}

hexcol <- function(v) {
  m <- grDevices::col2rgb(v, alpha = TRUE)
  sprintf("#%02X%02X%02X%02X", m[1, ], m[2, ], m[3, ], m[4, ])
}

# Segment set: adjacent vertices within each group of geom_path.
path_segments <- function(d, group, colour) {
  out <- list()
  for (g in unique(d[[group]])) {
    i <- which(d[[group]] == g)
    if (length(i) < 2) next
    j <- i[-length(i)]
    out[[length(out) + 1]] <- data.frame(x0 = d$x[j], y0 = d$y[j], x1 = d$x[j + 1], y1 = d$y[j + 1],
                                         colour = colour[j])
  }
  if (length(out)) do.call(rbind, out) else
    data.frame(x0 = numeric(0), y0 = numeric(0), x1 = numeric(0), y1 = numeric(0), colour = character(0))
}

export <- function(x) {
  built <- ggplot2::ggplot_build(x$plot)
  axis <- extra_tip_axis(x)
  tracks <- extra_track_layout(x, axis)
  layers <- lapply(x$layers[extra_entries(x)], function(l) {
    p <- l$params
    li <- p$layer_index
    raw_of <- function(slot) x$plot$layers[[li[[slot]]]]$data
    b_of <- function(slot) built$data[[li[[slot]]]]
    out <- list(type = l$type, track = p$track)
    if (identical(l$type, "extra_line")) {
      d <- raw_of("main")
      out$segments <- path_segments(d, ".path", hexcol(b_of("main")$colour))
    } else {
      bx <- raw_of("main")
      bb <- b_of("main")
      if (axis$kind == "polar") {
        first <- !duplicated(bx$group)
        r <- sqrt(bx$x^2 + bx$y^2)
        out$boxes <- list(node = bx$.node[first], r0 = as.numeric(tapply(r, bx$group, min)),
                          r1 = as.numeric(tapply(r, bx$group, max)),
                          fill = hexcol(scales::alpha(bb$fill[first], bb$alpha[first])),
                          colour = hexcol(bb$colour[first]))
      } else {
        out$boxes <- list(node = bx$.node, xmin = bx$xmin, xmax = bx$xmax, ymin = bx$ymin,
                          ymax = bx$ymax, fill = hexcol(scales::alpha(bb$fill, bb$alpha)),
                          colour = hexcol(bb$colour))
      }
      md <- raw_of("median")
      out$median <- path_segments(md, "group", hexcol(b_of("median")$colour))
      st <- raw_of("staple")
      out$staple <- path_segments(st, "group", hexcol(b_of("staple")$colour))
      w <- raw_of("whisker")
      out$whisker <- data.frame(x0 = w$x, y0 = w$y, x1 = w$xend, y1 = w$yend,
                                colour = hexcol(b_of("whisker")$colour))
      if ("outlier" %in% names(li)) {
        o <- raw_of("outlier")
        out$outliers <- list(x = o$x, y = o$y, colour = hexcol(b_of("outlier")$colour))
      }
    }
    if ("axis_text" %in% names(li)) out$axis <- raw_of("axis_text")$label
    out
  })
  tr <- lapply(names(tracks), function(k) c(track = as.integer(k), tracks[[k]]))
  w <- show_webgl(x)
  list(layout = x$layout, open_angle = x$layout_params$open_angle,
       collapse = as.list(x$collapse_state$nodes), depth = extra_tree_depth(x),
       payload = w$x$tree, layers = w$x$layers, extra_data = w$x$extra_data, meta = w$x$meta,
       tracks = tr, extra = layers)
}

counts <- descendant_tip_counts(tree)
inner <- seq_len(tree$Nnode) + length(tips)
cases <- list(
  rectangular = build("rectangular"),
  circular = build("circular"),
  fan = build("fan"),
  radial = build("radial"),
  dendrogram = build("dendrogram"),
  slanted = build("slanted"),
  collapsed = build("circular", collapse = inner[counts[inner] >= 3 & counts[inner] <= 5][1])
)
out <- lapply(cases, export)
jsonlite::write_json(out, "webgl/test/fixtures/linebox.json", auto_unbox = TRUE, digits = NA,
                     null = "null", na = "null")
