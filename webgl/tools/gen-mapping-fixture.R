# Generate reference colours of the R palette/na_color mapping for comparison in test/colormap.test.mjs.
suppressMessages(devtools::load_all("."))
set.seed(7)
tree <- ape::rtree(40)
n <- ape::Ntip(tree) + tree$Nnode
dat <- data.frame(
  node = seq_len(n),
  num = round(runif(n, -3, 12), 3),
  grp3 = sample(c("a", "b", "c"), n, TRUE),
  grp8 = sample(letters[1:8], n, TRUE),
  stringsAsFactors = FALSE
)
dat$num[c(3, 11)] <- NA
dat$grp3[5] <- NA

cases <- list(
  list(field = "num"),
  list(field = "num", palette = "viridis"),
  list(field = "num", palette = "blue2red", na_color = "#FF00FF"),
  list(field = "num", palette = c("#000000", "#FFFFFF")),
  list(field = "grp3"),
  list(field = "grp3", palette = "okabeito", na_color = "#123456"),
  list(field = "grp8"),
  list(field = "grp8", palette = "seaside"),
  list(field = "grp3", palette = c("#FF0000", "#00FF00", "#0000FF"))
)
out <- lapply(cases, function(cs) {
  args <- list(quote(taijitree(tree) |> add_extra_data(dat, quiet = TRUE)),
               color = as.name(cs$field))
  p <- taijitree(tree) |> add_extra_data(dat, quiet = TRUE)
  p <- do.call(add_tip_points, c(list(p), list(color = as.name(cs$field)),
                                 cs[setdiff(names(cs), "field")]))
  layer <- p$plot$layers[[length(p$plot$layers)]]
  built <- ggplot2::ggplot_build(p$plot)
  data <- built$data[[length(built$data)]]
  col <- grep("^colour", names(data), value = TRUE)[1]
  list(spec = cs, tips = layer$data$node,
       colors = toupper(grDevices::col2rgb(data[[col]]) |> t() |>
                          (\(m) sprintf("#%02X%02X%02X", m[, 1], m[, 2], m[, 3]))()))
})
fx <- list(newick = ape::write.tree(tree), n_tip = ape::Ntip(tree),
           data = lapply(dat, function(x) x), cases = out)
jsonlite::write_json(fx, "webgl/test/fixtures/mapping.json", auto_unbox = TRUE,
                     na = "null", digits = NA, pretty = TRUE)
