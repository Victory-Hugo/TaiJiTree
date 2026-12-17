test_that("codeml and life annotations use the node IDs of the packaged trees", {
  skip_if_not_installed("treeio")
  path <- system.file("extdata", package = "taijitree")
  for (key in c("codeml", "life")) {
    x <- if (key == "codeml") taiji_example_codeml_tree else taiji_example_life_tree
    tree <- ape::read.tree(file.path(path, paste0(key, "_tree.nwk")))
    meta <- read.csv(file.path(path, paste0(key, "_metadata.csv")))
    p <- taijitree(x, verbose = FALSE)
    expect_identical(p$tree, tree)
    rows <- if (key == "codeml") match(meta$node, p$layout_data$node) else
      match(meta$label, p$layout_data$label)
    expect_false(anyNA(rows))
    for (field in names(meta)) {
      expect_equal(p$layout_data[[field]][rows], meta[[field]])
    }
  }
  # The original codeml object and the Newick file number tips differently.
  expect_true(isTRUE(ape::all.equal.phylo(Example_tree@phylo, taiji_example_codeml_tree@phylo)))
  by_clade <- function(x) {
    tree <- x@phylo
    labels <- c(tree$tip.label, vapply(ape::prop.part(tree), function(ids) {
      paste(sort(tree$tip.label[ids]), collapse = "|")
    }, ""))
    d <- as.data.frame(x@data)
    rownames(d) <- labels[d$node]
    d[order(rownames(d)), setdiff(names(d), "node")]
  }
  expect_equal(by_clade(Example_tree), by_clade(taiji_example_codeml_tree))
})

test_that("the full GTDB representative tree maps taxonomy by accession", {
  skip_if_not_installed("treeio")
  x <- taiji_example_GTDB_tree
  tags <- x@data
  expect_equal(ape::Ntip(x@phylo), 189801L)
  expect_identical(tags$node, seq_along(x@phylo$tip.label))
  expect_identical(names(tags), c("node", "domain", "phylum", "class", "order",
                                  "family", "genus", "species"))
  expect_false(anyNA(tags))
  expect_true(all(tags$domain == "Bacteria"))
  p <- taijitree(x, verbose = FALSE)
  expect_identical(p$tree, x@phylo)
  tips <- p$layout_data[p$layout_data$isTip, ]
  expect_identical(tips$phylum, tags$phylum[match(tips$label, x@phylo$tip.label)])
  expect_equal(tips$species[tips$label == "RS_GCF_001579805.1"], "Aquipseudomonas azotoformans_A")
})
