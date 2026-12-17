# Reference results of adjust_rename_label(): the tip label text (or error) that R actually draws for each kind of mapping table, compared item by item in Studio unit tests.
suppressMessages(devtools::load_all(quiet = TRUE))
case <- function(name, newick, data, id = "id", nm = "name") {
  tr <- ape::read.tree(text = newick)
  p <- taijitree(tr, verbose = FALSE) |> add_tree() |> add_tip_labels()
  out <- tryCatch({
    q <- adjust_rename_label(p, data, id = id, name = nm)
    layer <- q$plot$layers[[length(q$plot$layers)]]
    list(expected = layer$data$label[match(seq_along(tr$tip.label), match(layer$data$node, seq_along(tr$tip.label)))])
  }, error = function(e) list(error = conditionMessage(e)))
  columns <- lapply(names(data), function(n) {
    v <- data[[n]]
    list(name = n, type = if (is.numeric(v)) "num" else "chr", values = if (is.numeric(v)) v else as.character(v))
  })
  c(list(name = name, newick = newick, columns = columns, id = id, nameColumn = nm), out)
}
abc <- "((a:1,b:1)n1:1,(c:1,d:1)n2:1,(e:1,f:1)n3:1);"
cases <- list(
  case("matching, missing, blank and unmatched rows", abc,
       data.frame(id = c("a", "b", "c", "x", "e"), name = c("Alpha", "Beta", NA, "Ghost", "  "))),
  case("unicode and punctuation", abc,
       data.frame(id = c("a", "d"), name = c("细菌 α", "x\"y,z"))),
  case("numeric columns", "((1:1,2:1):1,(3:1,4:1):1);",
       data.frame(id = c(1, 3, 4.5), name = c(10, 2.5, 7))),
  case("different tips share one name", abc,
       data.frame(id = c("a", "b"), name = c("same", "same"))),
  case("duplicated tip labels in the tree", "((a:1,a:1):1,b:1);",
       data.frame(id = "a", name = "X")),
  case("duplicated mapping key", abc,
       data.frame(id = c("a", "a"), name = c("p", "q"))),
  case("unrelated ids only", abc, data.frame(id = c("p", "q"), name = c("P", "Q"))),
  case("missing ids are skipped", abc,
       data.frame(id = c(NA, "a", ""), name = c("N", "A", "E")))
)
jsonlite::write_json(cases, "webgl/test/fixtures/rename.json", digits = NA, auto_unbox = TRUE, null = "null", na = "null")
cat("cases:", length(cases), "\n")
