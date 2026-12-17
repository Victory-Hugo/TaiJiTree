# Generate reference join results of add_extra_data() for test/table.test.mjs, which compares Studio import and matching node by node.
# Usage (repository root): Rscript webgl/tools/gen-extra-data-fixture.R
suppressMessages(devtools::load_all(".", quiet = TRUE))
out_dir <- "webgl/test/fixtures/extra-data"
dir.create(out_dir, showWarnings = FALSE, recursive = TRUE)

set.seed(19)
tree <- ape::rtree(30)
tree$tip.label[2] <- tree$tip.label[1]
tree$node.label <- c("", "cladeA", "", "cladeB", rep("", tree$Nnode - 4))
newick <- ape::write.tree(tree)
writeLines(newick, file.path(out_dir, "tree.nwk"))
tree <- ape::read.tree(text = newick)
n_node <- ape::Ntip(tree) + tree$Nnode
tips <- tree$tip.label

csv <- c(
  "sample_id,value,grp,flag,code,label,dup,dup,",
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", tips[1], "0.5", "N/A", "T", "00012", "L1"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", tips[3], "NA", "beta", "F", "00013", "L2"),
  sprintf(" %s ,%s,%s,%s,%s,%s,1,2,", tips[4], "", "gamma", "TRUE", "7", "L3"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", tips[5], "1e3", "\"a, b\"", "", "8", "L4"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", tips[6], "-.25", "NA", "false", "9", "L5"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", tips[7], "NaN", "beta", "T", "10", "L6"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", tips[8], "Inf", "", "F", "11", "L7"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", "cladeA", "3.25", "inner", "T", "12", "L8"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", "ghost1", "9", "none", "T", "13", "L9"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", "ghost2", "9", "none", "T", "14", "L10"),
  sprintf("%s,%s,%s,%s,%s,%s,1,2,", "", "4", "blank", "T", "15", "L11")
)
writeLines(csv, file.path(out_dir, "a.csv"))
csv_dup <- c("sample_id,value", paste0(tips[1], ",1"), paste0(tips[3], ",2"),
             paste0(tips[3], ",3"))
writeLines(csv_dup, file.path(out_dir, "dup.csv"))

set.seed(3)
nodes <- sort(sample(seq_len(n_node), 40))
tsv <- data.frame(node = c(nodes, 999), dnds = c(round(runif(40, 0, 2), 4), 1),
                  host = c(sample(c("human", "bird", "bat"), 40, TRUE), "x"))
tsv$dnds[c(2, 9)] <- NA
utils::write.table(tsv, file.path(out_dir, "b.tsv"), sep = "\t", quote = FALSE,
                   row.names = FALSE, na = "NA")

wb <- openxlsx::createWorkbook()
openxlsx::addWorksheet(wb, "notes")
openxlsx::writeData(wb, "notes", data.frame(a = 1, b = 2))
openxlsx::addWorksheet(wb, "meta")
openxlsx::writeData(wb, "meta", data.frame(
  taxon = c(tips[c(1, 3, 9, 10)], "nope"),
  score = c(1.5, NA, 100000, 1 / 3, 2),
  mixed = c("x", "y", NA, "z", "w"),
  flag = c(TRUE, FALSE, NA, TRUE, FALSE),
  txt = c("NA", "", " pad ", "q", "r"),
  stringsAsFactors = FALSE
), startRow = 2, startCol = 2)
openxlsx::writeData(wb, "meta", 42, startRow = 4, startCol = 4)
openxlsx::saveWorkbook(wb, file.path(out_dir, "c.xlsx"), overwrite = TRUE)

cases <- list(
  list(file = "a.csv", tree_by = "label", data_by = "sample_id", join = "left"),
  list(file = "a.csv", tree_by = "label", data_by = "sample_id", join = "inner"),
  list(file = "a.csv", tree_by = "label", data_by = "sample_id", join = "full"),
  list(file = "b.tsv", tree_by = "node", data_by = "node", join = "left"),
  list(file = "b.tsv", tree_by = "node", data_by = "node", join = "right"),
  list(file = "c.xlsx", tree_by = "label", data_by = "taxon", join = "left",
       sheet = "meta"),
  list(file = "dup.csv", tree_by = "label", data_by = "sample_id", join = "left")
)

as_json_col <- function(v) {
  if (is.numeric(v)) {
    v[!is.finite(v)] <- NA
    return(list(type = "num", values = v))
  }
  list(type = "cat", values = as.character(v))
}

res <- lapply(cases, function(cs) {
  path <- file.path(out_dir, cs$file)
  args <- list(taijitree(tree, verbose = FALSE), path, tree_by = cs$tree_by,
               data_by = cs$data_by, join = cs$join, quiet = TRUE)
  if (!is.null(cs$sheet)) args$sheet <- cs$sheet
  x <- tryCatch(suppressWarnings(do.call(add_extra_data, args)),
                error = function(e) conditionMessage(e))
  if (is.character(x)) return(c(cs, list(error = x)))
  data <- read_extra_data(path, sheet = cs$sheet)
  rate <- extra_match_rate(x, data, cs$tree_by, cs$data_by)
  ld <- x$layout_data[order(x$layout_data$node), ]
  extra <- setdiff(names(ld), c("node", "parent", "x", "y", "r", "theta",
                                "isTip", "label", "branch.length"))
  c(cs, list(rate = rate, columns = lapply(stats::setNames(extra, extra),
                                           function(nm) as_json_col(ld[[nm]]))))
})

jsonlite::write_json(list(n_node = n_node, cases = res),
                     file.path(out_dir, "expected.json"), auto_unbox = TRUE,
                     digits = NA, na = "null", null = "null", pretty = FALSE)
cat("wrote", length(res), "cases to", out_dir, "\n")
