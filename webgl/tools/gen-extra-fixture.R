# Reference results of the R peripheral layers (add_extra_*): for each object, the tree, data and layer parameters sent by show_webgl(),
# plus tile bounds (R coordinates) and colours, point positions, colours and sizes, tracks and scales of each peripheral layer after ggplot_build().
# test/extra.test.mjs recomputes them with the Studio engine and compares item by item. Development only:
# Rscript webgl/tools/gen-extra-fixture.R
devtools::load_all(quiet = TRUE)

set.seed(11)
tree <- ape::rtree(24)
tree$tip.label <- paste0("s", seq_along(tree$tip.label))
tips <- tree$tip.label
meta <- data.frame(
  sample_id = c(tips[-3], "ghost"),
  dN = c(round(runif(22), 3), NA, 0.5),
  dS = round(runif(24, 0, 2), 3),
  population = factor(c(sample(c("North", "South", "East"), 22, TRUE), NA, "East"),
                      levels = c("South", "North", "East")),
  abundance = c(round(runif(23, 0, 120)), 10),
  status = c(sample(c(TRUE, FALSE), 23, TRUE), TRUE)
)
long <- data.frame(
  sample_id = rep(tips, each = 3),
  component = rep(c("core", "accessory", "mobile"), length(tips)),
  count = round(runif(3 * length(tips), -5, 40))
)
long$count[c(5, 17)] <- NA
long_pos <- long
long_pos$count <- abs(long_pos$count)
node_data <- data.frame(label = tips, height = round(runif(24, 0, 5), 2),
                        clade = sample(c("A", "B"), 24, TRUE))

build <- function(layout, collapse = NULL) {
  x <- taijitree(tree, verbose = FALSE) |> add_extra_data(node_data, quiet = TRUE)
  args <- list(x, ladderize = FALSE, show_all_tip = is.null(collapse))
  if (!is.null(collapse)) args$collapse_nodes <- collapse
  if (layout == "fan") args$open_angle <- 40
  x <- suppressMessages(do.call(paste0("add_", layout, "_tree"), args))
  suppressWarnings(x |>
    add_extra_heatmap(data = meta, by = c(label = "sample_id"), columns = c("dN", "dS"),
                      palette = "viridis", limits = c(0.1, 1.5), border_color = "white",
                      linewidth = 0.2) |>
    add_extra_tile(columns = c("clade")) |>
    add_extra_absolute_bar(data = long, by = c(label = "sample_id"), value = count, color = component,
                  position = if (layout == "fan") "dodge" else "stack", palette = "Set2",
                  axis = TRUE, grid = TRUE, track = 4) |>
    add_extra_point(data = meta, by = c(label = "sample_id"), value = abundance,
                    color = population, size = dS, size_range = c(0.5, 4), track = 4,
                    shape = "triangle", alpha = 0.8) |>
    add_extra_relative_bar(data = long_pos, by = c(label = "sample_id"), value = count,
                           color = component, palette = "Set2", axis = TRUE, track = 5) |>
    add_extra_tile(data = meta, by = c(label = "sample_id"), value = status, gap = 0.1,
                   width = 0.05) |>
    add_extra_point(value = height, color = "#AA3377", size = 2, limits = c(1, 4)))
}

polar_bounds <- function(d) {
  r <- sqrt(d$x^2 + d$y^2)
  th <- atan2(d$y, d$x)
  # A slot may cross angle 0: unwrap relative to the first point of each group.
  ref <- ave(th, d$group, FUN = function(v) v[1])
  th <- ref + ((th - ref + pi) %% (2 * pi)) - pi
  agg <- function(v, f) as.numeric(tapply(v, d$group, f))
  data.frame(r0 = agg(r, min), r1 = agg(r, max), t0 = agg(th, min), t1 = agg(th, max))
}

hexcol <- function(v) {
  m <- grDevices::col2rgb(v)
  sprintf("#%02X%02X%02X", m[1, ], m[2, ], m[3, ])
}

export <- function(x) {
  built <- ggplot2::ggplot_build(x$plot)
  axis <- extra_tip_axis(x)
  tracks <- extra_track_layout(x, axis)
  layers <- lapply(x$layers[extra_entries(x)], function(l) {
    p <- l$params
    main <- built$data[[p$layer_index[["main"]]]]
    raw <- x$plot$layers[[p$layer_index[["main"]]]]$data
    out <- list(type = l$type, track = p$track)
    if (identical(l$type, "extra_point")) {
      out$points <- list(x = raw$x, y = raw$y, label = tree$tip.label[raw$.node],
                         colour = hexcol(main$colour), size = main$size)
    } else if (axis$kind == "polar") {
      first <- !duplicated(raw$group)
      b <- polar_bounds(raw)
      fill <- hexcol(main$fill[first])
      out$cells <- c(as.list(b), list(label = tree$tip.label[raw$.node[first]],
                                      var = if (!is.null(raw$.var)) raw$.var[first],
                                      fill = fill))
    } else {
      out$cells <- list(xmin = raw$xmin, xmax = raw$xmax, ymin = raw$ymin, ymax = raw$ymax,
                        label = tree$tip.label[raw$.node], var = raw$.var, fill = hexcol(main$fill))
    }
    if ("axis_text" %in% names(p$layer_index)) {
      out$axis <- x$plot$layers[[p$layer_index[["axis_text"]]]]$data$label
    }
    out
  })
  tr <- lapply(names(tracks), function(k) c(track = as.integer(k), tracks[[k]]))
  w <- show_webgl(x)
  list(layout = x$layout, open_angle = x$layout_params$open_angle,
       collapse = as.list(x$collapse_state$nodes),
       payload = w$x$tree, layers = w$x$layers, extra_data = w$x$extra_data, meta = w$x$meta,
       tracks = tr, extra = layers)
}

cases <- list(
  rectangular = build("rectangular"),
  circular = build("circular"),
  fan = build("fan"),
  dendrogram = build("dendrogram"),
  collapsed = build("circular", collapse = {
    counts <- descendant_tip_counts(tree)
    inner <- seq_len(tree$Nnode) + length(tips)
    inner[counts[inner] >= 3 & counts[inner] <= 6][1]
  })
)
out <- lapply(cases, export)
jsonlite::write_json(out, "webgl/test/fixtures/extra.json", auto_unbox = TRUE, digits = NA,
                     null = "null", na = "null")
