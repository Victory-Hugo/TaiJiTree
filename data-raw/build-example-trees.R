# Run from the package root. Only the build script needs the source archives.
src <- "data-raw/GTDB-R232"
dir.create(src, recursive = TRUE, showWarnings = FALSE)
base <- "https://data.gtdb.ecogenomic.org/releases/release232/232.0/"
md5 <- c("bac120_r232.tree.gz" = "58a23a44a2c51b0f69f58e2484aed437",
         "bac120_taxonomy_r232.tsv.gz" = "807e3221f5553142eb0544ce3247d079")
for (file in names(md5)) {
  path <- file.path(src, file)
  if (!file.exists(path)) download.file(paste0(base, file), path, mode = "wb")
  stopifnot(unname(tools::md5sum(path)) == md5[[file]])
}

read_example <- function(name) {
  tree <- ape::read.tree(file.path("inst/extdata", paste0(name, "_tree.nwk")))
  ann <- read.csv(file.path("inst/extdata", paste0(name, "_metadata.csv")))
  if ("label" %in% names(ann)) {
    stopifnot(!anyDuplicated(ann$label), setequal(tree$tip.label, ann$label))
    ann$node <- match(ann$label, tree$tip.label)
    ann$label <- NULL
  }
  stopifnot(!anyDuplicated(ann$node), all(ann$node %in% seq_len(ape::Ntip(tree) + tree$Nnode)))
  treeio::treedata(phylo = tree, data = tibble::as_tibble(ann))
}

read_gtdb <- function() {
  con <- gzfile(file.path(src, names(md5)[1]), "rt")
  on.exit(close(con))
  tree <- ape::read.tree(text = readLines(con, warn = FALSE))
  tax <- read.delim(file.path(src, names(md5)[2]), header = FALSE, quote = "",
                    col.names = c("accession", "taxonomy"), colClasses = "character")
  idx <- match(tree$tip.label, tax$accession)
  stopifnot(ape::Ntip(tree) == 189801L, !anyDuplicated(tree$tip.label),
            !anyDuplicated(tax$accession), !anyNA(idx))
  ranks <- c("domain", "phylum", "class", "order", "family", "genus", "species")
  parts <- strsplit(tax$taxonomy[idx], ";", fixed = TRUE)
  stopifnot(all(lengths(parts) == length(ranks)))
  values <- matrix(unlist(parts, use.names = FALSE), ncol = length(ranks), byrow = TRUE)
  ann <- data.frame(node = seq_along(idx))
  for (j in seq_along(ranks)) {
    prefix <- paste0(substr(ranks[j], 1, 1), "__")
    stopifnot(all(startsWith(values[, j], prefix)))
    ann[[ranks[j]]] <- substring(values[, j], 4L)
  }
  message(length(idx), " representative tips matched among ", nrow(tax), " taxonomy rows")
  treeio::treedata(phylo = tree, data = tibble::as_tibble(ann))
}

taiji_example_codeml_tree <- read_example("codeml")
taiji_example_life_tree <- read_example("life")
taiji_example_GTDB_tree <- read_gtdb()
for (name in c("taiji_example_codeml_tree", "taiji_example_life_tree", "taiji_example_GTDB_tree")) {
  save(list = name, file = file.path("data", paste0(name, ".rda")), compress = "xz")
}
