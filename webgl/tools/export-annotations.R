suppressMessages(devtools::load_all(quiet = TRUE))
dir <- file.path("webgl", "data")

layouts <- c("rectangular", "slanted", "dendrogram", "fan", "circular",
             "inward_circular", "radial", "ape")
polar <- c("fan", "circular", "inward_circular", "radial")

for (name in c("random", "multifurcating")) {
  tr <- ape::read.tree(file.path(dir, sprintf("ref-%s.nwk", name)))
  n <- length(tr$tip.label)
  nodes <- c(1L, n + 1L, n + 5L, n + 40L, n + 90L)
  out <- list()
  for (layout in layouts) {
    fn <- get(paste0("add_", layout, "_tree"))
    x <- suppressMessages(fn(taijitree(tr), ladderize = FALSE, show_all_tip = TRUE))
    for (node in nodes) {
      args <- list(x = x, node = node, fill_color = "red", border_color = NA,
                   alpha = 0.5, linewidth = 0.5, linetype = 1)
      hl <- if (layout == "ape") {
        do.call(highlight_encircle_data, c(args, expand = 0.1))
      } else if (layout %in% polar) {
        do.call(highlight_sector_data, c(args, list(extend = 0.2, extendto = NULL)))
      } else {
        do.call(highlight_rect_data, c(args, list(extend = 0.2, extendto = NULL)))
      }
      enc <- do.call(highlight_encircle_data, c(args, expand = 0))
      balance <- NULL
      if (sum(tr$edge[, 1] == node) == 2) {
        bargs <- list(x = x, node = node, fill_color = "red", border_color = NA,
                      alpha = 0.5, linewidth = 0.5, linetype = 1)
        bal <- if (layout == "ape") {
          do.call(highlight_balance_encircle_data, c(bargs, expand = 0.1))
        } else if (layout %in% polar) {
          do.call(highlight_balance_sector_data, c(bargs, list(extend = 0.2, extendto = NULL)))
        } else {
          do.call(highlight_balance_rect_data, c(bargs, list(extend = 0.2, extendto = NULL)))
        }
        balance <- bal[, intersect(c("x", "y", "group", "xmin", "xmax", "ymin", "ymax", "clade_root_node"), names(bal))]
      }
      label <- NULL
      if (layout != "ape") {
        span <- resolve_clade_span(x, node, NULL, NULL)
        geo <- if (layout %in% polar) {
          clade_label_polar(x, span, 0.3, 0.1, 1, FALSE)
        } else if (layout == "dendrogram") {
          clade_label_dendrogram(x, span, 0.3, 0.1, 1, FALSE)
        } else {
          clade_label_linear(x, span, 0.3, 0.1, 1, TRUE)
        }
        label <- list(bar = geo$bar, text = geo$text, angle = geo$angle_auto)
      }
      out[[length(out) + 1L]] <- list(
        layout = layout, node = node,
        highlight = hl[, intersect(c("x", "y", "xmin", "xmax", "ymin", "ymax"), names(hl))],
        encircle = enc[, c("x", "y")], label = label, balance = balance
      )
    }
  }
  jsonlite::write_json(out, file.path(dir, sprintf("annotations-%s.json", name)),
                       digits = NA, auto_unbox = TRUE, dataframe = "columns")
}
