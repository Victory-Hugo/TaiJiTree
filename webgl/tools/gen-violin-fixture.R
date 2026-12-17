# Reference results of the R peripheral violins (add_extra_violin): for each object, the tree, data and layer parameters sent by show_webgl(),
# plus kernel density curves, outline polygons, fill colours, quantile lines and tracks in R coordinates. test/violin.test.mjs recomputes them
# with the Studio engine and compares item by item. Development only: Rscript webgl/tools/gen-violin-fixture.R
devtools::load_all(quiet = TRUE)

set.seed(47)
tree <- ape::rtree(16)
tree$tip.label <- paste0("s", seq_along(tree$tip.label))
tips <- tree$tip.label
raw <- data.frame(label = rep(tips, each = 12), y = round(rnorm(192, rep(seq(-1, 1, length.out = 16), each = 12)), 3),
                  grp = rep(sample(c("A", "B", "C"), 16, TRUE), each = 12))
raw <- raw[!(raw$label == "s3" & seq_len(nrow(raw)) %% 12 != 0), ]
raw$y[raw$label == "s5"] <- 1.5
raw$y[raw$label == "s7"][1:11] <- NA
grid <- seq(-3, 3, length.out = 25)
curve <- data.frame(label = rep(tips, each = 25), x = rep(grid, 16),
                    d = unlist(lapply(seq_len(16), function(i) dnorm(grid, mean = (i - 8) / 8, sd = 0.6 + i / 40))),
                    n = rep(seq(10, 85, length.out = 16), each = 25))
score <- data.frame(label = tips, score = round(runif(16), 3))
long2 <- merge(data.frame(label = rep(tips, each = 9), v = round(rnorm(144, 2, 1.2), 3)), score, by = "label")

build <- function(layout, collapse = NULL) {
  x <- taijitree(tree, verbose = FALSE)
  args <- list(x, ladderize = FALSE, show_all_tip = is.null(collapse))
  if (!is.null(collapse)) args$collapse_nodes <- collapse
  if (layout == "fan") args$open_angle <- 40
  x <- suppressMessages(do.call(paste0("add_", layout, "_tree"), args))
  suppressWarnings(x |>
    add_extra_violin(value = y, data = raw, fill = grp, color = grp, saturation = 0.7, alpha = 0.4,
                     draw_quantiles = c(0.25, 0.5, 0.75), scale = "area", axis = TRUE, grid = TRUE) |>
    add_extra_violin(data = curve, stats = c(y = "x", density = "d", n = "n"), scale = "count",
                     box_width = 0.5, limits = c(-2.5, 2.5), draw_quantiles = 0.5, fill = "#CC79A7") |>
    add_extra_violin(value = v, data = long2, trim = FALSE, bw = 0.4, adjust = 1.5, fill = score,
                     saturation = 0.5, draw_quantiles = c(0.1, 0.9), track = 3))
}

hexcol <- function(v) {
  m <- grDevices::col2rgb(v, alpha = TRUE)
  sprintf("#%02X%02X%02X%02X", m[1, ], m[2, ], m[3, ], m[4, ])
}

path_segments <- function(d, colour) {
  out <- list()
  for (g in unique(d$group)) {
    i <- which(d$group == g)
    if (length(i) < 2) next
    j <- i[-length(i)]
    out[[length(out) + 1]] <- data.frame(x0 = d$x[j], y0 = d$y[j], x1 = d$x[j + 1], y1 = d$y[j + 1], colour = colour[j])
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
    poly <- x$plot$layers[[li[["main"]]]]$data
    bb <- built$data[[li[["main"]]]]
    first <- !duplicated(poly$group)
    nodes <- p$records$node[extra_slot(axis, p$records$node)$keep]
    out <- list(type = l$type, track = p$track, node = nodes,
                rings = lapply(split(seq_len(nrow(poly)), poly$group), function(i) list(x = poly$x[i], y = poly$y[i])),
                fill = hexcol(scales::alpha(bb$fill[first], bb$alpha[first])), colour = hexcol(bb$colour[first]),
                curves = if (x$layout == "rectangular") p$curves, quantile_rows = p$quantile_rows)
    if ("quantile" %in% names(li)) {
      q <- x$plot$layers[[li[["quantile"]]]]$data
      out$quantile <- path_segments(q, hexcol(built$data[[li[["quantile"]]]]$colour))
    }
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
  collapsed = build("circular", collapse = inner[counts[inner] >= 3 & counts[inner] <= 5][1])
)
out <- lapply(cases, export)
jsonlite::write_json(out, "webgl/test/fixtures/violin.json", auto_unbox = TRUE, digits = 12,
                     null = "null", na = "null")
