test_that("R import keeps topology, lengths, annotations and stable IDs", {
  skip_if_not_installed("treeio")
  skip_if_not_installed("jsonlite")
  nhx <- tempfile(fileext = ".nhx")
  writeLines("(a[&&NHX:S=human]:1,b:2)root:3;", nhx)
  tree <- taijiread_tree(nhx)
  phy <- treeio::as.phylo(tree)
  expect_equal(sort(phy$tip.label), c("a", "b"))
  expect_equal(sort(phy$edge.length), c(1, 2))
  expect_equal(phy$root.edge, 3)
  expect_true("S" %in% names(tree@data))
  file <- tempfile(fileext = ".json")
  taijiwrite_tree(tree, file)
  copy <- taijiread_tree(file)
  expect_equal(treeio::as.phylo(copy)$edge, phy$edge)
  expect_equal(treeio::as.phylo(copy)$edge.length, phy$edge.length)
  expect_equal(copy@data$S, tree@data$S[match(copy@data$node, tree@data$node)])
  second <- tempfile(fileext = ".json")
  taijiwrite_tree(copy, second)
  a <- jsonlite::fromJSON(file)
  b <- jsonlite::fromJSON(second)
  expect_equal(b$id, a$id)
  expect_equal(b$parent, a$parent)
  expect_equal(b$branch, a$branch)
})

test_that("R import distinguishes tree files and malformed inputs", {
  n <- tempfile(fileext = ".nex")
  writeLines(c("#NEXUS", "BEGIN TREES;", "TREE first = (a:1,b:2);", "TREE second = (c:3,d:4);", "END;"), n)
  expect_equal(sort(taijiread_tree(n, tree_index = 2)$tip.label), c("c", "d"))
  expect_error(taijiread_tree(n, tree_index = 3), "exceeds")
  ph <- tempfile(fileext = ".phylip")
  writeLines(c("2 4", "a ACGT", "b ACGT"), ph)
  expect_error(taijiread_tree(ph), "alignment")
  source_ph <- file.path("..", "..", "webgl", "test", "fixtures", "phylip-trees.phy")
  if (file.exists(source_ph) && requireNamespace("treeio", quietly = TRUE)) {
    expect_equal(sort(taijiread_tree(source_ph, tree_index = 2L)$tip.label), c("c", "d"))
  }
  malformed <- tempfile(fileext = ".json")
  writeLines('{"taijitree_version":1,"parent":[-1,0],"branch":[null,1],"label":["r","a"],"attributes":{"x":[1]}}', malformed)
  expect_error(taijiread_tree(malformed), "Invalid attribute length")
  writeLines('{"taijitree_version":2,"parent":[-1,0],"branch":[null,1],"label":["r","a"]}', malformed)
  expect_error(taijiread_tree(malformed), "version")
})

test_that("installed scientific examples are readable offline", {
  for (entry in list(c("life", 1500), c("bacteria", 1200), c("virus", 1610))) {
    tree <- taijiread_tree(system.file("extdata", paste0(entry[1], "_tree.nwk"), package = "taijitree"))
    expect_length(tree$tip.label, as.integer(entry[2]))
    expect_true(all(nzchar(tree$tip.label)))
    expect_false(any(grepl("'$", tree$tip.label)))
  }
})

test_that("treeio analysis formats read real package fixtures", {
  skip_if_not_installed("treeio")
  root <- system.file("extdata", package = "treeio")
  cases <- c(nhx = "NHX/ADH.nhx", phyloxml = "phyloxml/test_x2.xml",
             jplace = "sample.jplace", nextstrain = "nextstrain.json/minimal_v2.json",
             beast = "BEAST/beast_mcc.tree", raxml = "RAxML/RAxML_bipartitionsBranchLabels.H3",
             codeml_mlc = "PAML_Codeml/mlc", paml_rst = "PAML_Codeml/rst",
             mrbayes = "MrBayes/Gq_nxs.tre", mcmctree = "MCMCTree/mcmctree_output.tree",
             mega = "MEGA7/mtCDNA_timetree.nex", r8s = "r8s/H3_r8s_output.log")
  for (kind in names(cases)) {
    tree <- suppressWarnings(taijiread_tree(file.path(root, cases[[kind]]), format = kind))
    phy <- if (inherits(tree, "treedata")) treeio::as.phylo(tree) else tree
    expect_true(inherits(phy, "phylo"), info = kind)
    expect_true(length(phy$tip.label) > 1, info = kind)
    expect_equal(nrow(phy$edge), length(phy$tip.label) + phy$Nnode - 1L)
  }
  hyphy <- taijiread_tree(file.path(root, "HYPHY/labelledtree.tree"), format = "hyphy",
                          ancseq = file.path(root, "HYPHY/ancseq.nex"))
  expect_s3_class(treeio::as.phylo(hyphy), "phylo")
  expect_error(taijiread_tree(file.path(root, "HYPHY/labelledtree.tree"), format = "hyphy"), "ancseq")
  if (requireNamespace("jsonlite", quietly = TRUE)) {
    placed <- taijiread_tree(file.path(root, "sample.jplace"), format = "jplace")
    output <- tempfile(fileext = ".json")
    taijiwrite_tree(placed, output)
    payload <- jsonlite::fromJSON(output, simplifyVector = FALSE)
    expect_gt(length(payload$extra$placements), 0)
    expect_equal(length(treeio::as.phylo(taijiread_tree(output))$tip.label), 13)
  }
})

test_that("format = 'beast' reads annotated Newick files as well as NEXUS", {
  skip_if_not_installed("treeio")
  file <- testthat::test_path("fixtures", "annotation", "beast.nwk")
  tree <- taijiread_tree(file, format = "beast")
  expect_s4_class(tree, "treedata")
  expect_true("height_0.95_HPD" %in% names(tree@data))
})
