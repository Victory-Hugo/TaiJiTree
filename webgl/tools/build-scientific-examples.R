library(ape)

args <- commandArgs(trailingOnly = FALSE)
script <- sub("^--file=", "", args[grepl("^--file=", args)][1])
root <- normalizePath(file.path(dirname(script), "..", ".."))
source_dir <- Sys.getenv("TAIJITREE_EXAMPLE_SOURCES", file.path(tempdir(), "taijitree-sources"))
dir.create(source_dir, recursive = TRUE, showWarnings = FALSE)
sources <- c(
  `tj-hug-official.tre` = "https://media.springernature.com/original/springer-static/esm/art%3A10.1038%2Fnmicrobiol.2016.48/MediaObjects/41564_2016_BFnmicrobiol201648_MOESM207_ESM.txt",
  `tj-bac120_r214.tree` = "https://data.gtdb.ecogenomic.org/releases/release214/214.1/bac120_r214.tree",
  `tj-gtdb-tax.tsv.gz` = "https://data.gtdb.ecogenomic.org/releases/release214/214.1/bac120_taxonomy_r214.tsv.gz",
  `tj-Makona_1610_genomes_2016-06-23.ml.tree` = "https://raw.githubusercontent.com/ebov/space-time/master/Data/Makona_1610_genomes_2016-06-23.ml.tree",
  `tj-gtdb-meta.tsv.gz` = "https://data.gtdb.ecogenomic.org/releases/release214/214.1/bac120_metadata_r214.tsv.gz"
)
expected_sha256 <- c(
  `tj-hug-official.tre` = "9829bbe7c058d7807c10fa63f7e6977087206e4355b60162ece4a45086540c61",
  `tj-bac120_r214.tree` = "618451e96277ce9d38dea510770885680fe3315023ba1d79fbfe19c2eaf96064",
  `tj-gtdb-tax.tsv.gz` = "7d45f99de329707d146a2423579ad224cf8d4eeb31dcb5833d51d8cb37402c1b",
  `tj-Makona_1610_genomes_2016-06-23.ml.tree` = "4940be72a8f3048980babf57a6b5afa42768c6993abee084bbc07fe32f3db1d3",
  `tj-gtdb-meta.tsv.gz` = "de0cdb2cefd5b11811f918482c4b53436f67e6131216905bf35b92c99a56a4d9"
)
for (name in names(sources)) {
  target <- file.path(source_dir, name)
  if (!file.exists(target)) download.file(sources[[name]], target, method = "libcurl", mode = "wb")
  digest <- strsplit(system2("sha256sum", target, stdout = TRUE), " +")[[1]][1]
  if (!identical(digest, expected_sha256[[name]])) stop("Source checksum mismatch: ", name)
}
output_dir <- file.path(root, "inst", "extdata")
dir.create(output_dir, recursive = TRUE, showWarnings = FALSE)

major_group <- function(x, n = 6L) {
  top <- names(sort(table(x), decreasing = TRUE))[seq_len(n)]
  ifelse(x %in% top, x, NA_character_)
}

life <- read.tree(file.path(source_dir, "tj-hug-official.tre"))
stopifnot(length(life$tip.label) == 3083L)
set.seed(16048)
life_keep <- sort(sample(seq_along(life$tip.label), 1500L))
life <- drop.tip(life, setdiff(life$tip.label, life$tip.label[life_keep]))
write.tree(life, file.path(output_dir, "life_tree.nwk"))
life_parts <- strsplit(life$tip.label, "_", fixed = TRUE)
life_data <- data.frame(label = life$tip.label,
                        domain = vapply(life_parts, `[`, "", 1L),
                        phylum = vapply(life_parts, function(x) if (length(x) > 1L) x[2] else "Unknown", ""),
                        class = vapply(life_parts, function(x) if (length(x) > 2L) x[3] else "Unknown", ""),
                        root_to_tip = round(node.depth.edgelength(life)[seq_along(life$tip.label)], 5),
                        terminal_length = round(life$edge.length[match(seq_along(life$tip.label), life$edge[, 2])], 5),
                        stringsAsFactors = FALSE)
life_data$major_phylum <- major_group(life_data$phylum)
write.csv(life_data, file.path(output_dir, "life_metadata.csv"), row.names = FALSE)

bacteria <- read.tree(file.path(source_dir, "tj-bac120_r214.tree"))
stopifnot(length(bacteria$tip.label) == 80789L)
tax_path <- file.path(source_dir, "tj-gtdb-tax.tsv.gz")
tax <- read.delim(gzfile(tax_path), header = FALSE, col.names = c("label", "taxonomy"),
                  quote = "", stringsAsFactors = FALSE)
ix <- match(bacteria$tip.label, tax$label)
stopifnot(!anyNA(ix))
ranks <- strsplit(tax$taxonomy[ix], ";", fixed = TRUE)
phyla <- vapply(ranks, function(x) sub("^p__", "", x[2]), "")
set.seed(214)
by_phylum <- split(seq_along(phyla), phyla)
weights <- sqrt(lengths(by_phylum))
allocation <- floor(1200 * weights / sum(weights))
allocation <- pmin(allocation, lengths(by_phylum))
while (sum(allocation) < 1200L) {
  remaining <- lengths(by_phylum) - allocation
  j <- which.max(ifelse(remaining > 0, weights / (allocation + 1), -Inf))
  allocation[j] <- allocation[j] + 1L
}
bacteria_keep <- sort(unlist(Map(function(ids, n) sample(ids, n), by_phylum, allocation), use.names = FALSE))
bacteria <- drop.tip(bacteria, setdiff(bacteria$tip.label, bacteria$tip.label[bacteria_keep]))
write.tree(bacteria, file.path(output_dir, "bacteria_tree.nwk"))
ix <- match(bacteria$tip.label, tax$label)
ranks <- strsplit(tax$taxonomy[ix], ";", fixed = TRUE)
bac_data <- data.frame(label = bacteria$tip.label,
                       phylum = vapply(ranks, function(x) sub("^p__", "", x[2]), ""),
                       class = vapply(ranks, function(x) sub("^c__", "", x[3]), ""),
                       order = vapply(ranks, function(x) sub("^o__", "", x[4]), ""),
                       stringsAsFactors = FALSE)
meta <- read.delim(gzfile(file.path(source_dir, "tj-gtdb-meta.tsv.gz")), quote = "", stringsAsFactors = FALSE,
                   colClasses = "character")
mi <- match(bac_data$label, meta$accession)
stopifnot(!anyNA(mi))
bac_data$genome_size_mb <- round(as.numeric(meta$genome_size[mi]) / 1e6, 3)
bac_data$gc_percentage <- as.numeric(meta$gc_percentage[mi])
bac_data$coding_density <- as.numeric(meta$coding_density[mi])
bac_data$checkm_completeness <- as.numeric(meta$checkm_completeness[mi])
bac_data$protein_count <- as.integer(meta$protein_count[mi])
bac_data$major_phylum <- major_group(bac_data$phylum)
write.csv(bac_data, file.path(output_dir, "bacteria_metadata.csv"), row.names = FALSE)

virus <- read.nexus(file.path(source_dir, "tj-Makona_1610_genomes_2016-06-23.ml.tree"))
stopifnot(length(virus$tip.label) == 1610L)
virus$tip.label <- sub("'$", "", sub("^'", "", virus$tip.label))
write.tree(virus, file.path(output_dir, "virus_tree.nwk"))
parts <- strsplit(virus$tip.label, "|", fixed = TRUE)
virus_data <- data.frame(label = virus$tip.label,
                         accession = vapply(parts, function(x) if (length(x) >= 3L) x[3] else "", ""),
                         country = vapply(parts, function(x) if (length(x) >= 4L) x[4] else "", ""),
                         division = vapply(parts, function(x) if (length(x) >= 5L) x[5] else "", ""),
                         sampling_date = vapply(parts, function(x) if (length(x) >= 6L) x[6] else "", ""),
                         stringsAsFactors = FALSE)
virus_data$year <- suppressWarnings(as.integer(substr(virus_data$sampling_date, 1L, 4L)))
virus_data$decimal_year <- round(as.numeric(format(as.Date(virus_data$sampling_date), "%Y")) +
                                   (as.numeric(format(as.Date(virus_data$sampling_date), "%j")) - 1) / 365, 3)
virus_data$root_to_tip <- round(node.depth.edgelength(virus)[seq_along(virus$tip.label)], 6)
virus_data$terminal_length <- round(virus$edge.length[match(seq_along(virus$tip.label), virus$edge[, 2])], 6)
write.csv(virus_data, file.path(output_dir, "virus_metadata.csv"), row.names = FALSE)

codeml <- treeio::read.codeml_mlc(system.file("extdata/PAML_Codeml", "mlc", package = "treeio"))
codeml_phylo <- treeio::as.phylo(codeml)
codeml_phylo$node.label <- NULL
write.tree(codeml_phylo, file.path(output_dir, "codeml_tree.nwk"))
codeml_file <- read.tree(file.path(output_dir, "codeml_tree.nwk"))
node_key <- function(phy) {
  n <- length(phy$tip.label)
  c(phy$tip.label, vapply(prop.part(phy), function(i) paste(sort(phy$tip.label[i]), collapse = "|"), ""))[seq_len(n + phy$Nnode)]
}
codeml_data <- as.data.frame(treeio::get.data(codeml))
codeml_data$node <- match(node_key(codeml_phylo)[codeml_data$node], node_key(codeml_file))
stopifnot(!anyNA(codeml_data$node), !anyDuplicated(codeml_data$node))
write.csv(codeml_data[order(codeml_data$node), ], file.path(output_dir, "codeml_metadata.csv"), row.names = FALSE)

files <- unlist(lapply(c("codeml", "life", "bacteria", "virus"), function(key) {
  paste0(key, c("_tree.nwk", "_metadata.csv"))
}))
contents <- stats::setNames(lapply(file.path(output_dir, files), function(path) {
  paste0(paste(readLines(path, warn = FALSE), collapse = "\n"), "\n")
}), files)
writeLines(paste0("export const EXAMPLE_FILES = ",
                  jsonlite::toJSON(contents, auto_unbox = TRUE), ";"),
           file.path(root, "webgl", "src", "exampledata.js"), useBytes = TRUE)
