write_source <- function() {
  tr <- ape::read.tree(text = "((a:1.123456789012345,c_d:2,x:0.1)n1:0.5,(e:1e-10,f:3)95:2,(g,h:0.3):1)root:0.7;")
  tr$tip.label[1] <- "a b"
  tr$tip.label[3] <- "x'y"
  tr$root.edge <- 0.25
  tr
}

# XML parsing: name, branch length and child clades of every clade, returned as nested text independent of node numbering.
phyloxml_canon <- function(file) {
  doc <- xml2::read_xml(file)
  ns <- c(p = "http://www.phyloxml.org")
  walk <- function(node) {
    name <- xml2::xml_text(xml2::xml_find_first(node, "p:name", ns))
    if (is.na(name)) name <- ""
    len <- xml2::xml_text(xml2::xml_find_first(node, "p:branch_length", ns))
    kids <- xml2::xml_find_all(node, "p:clade", ns)
    inner <- if (length(kids)) paste0("(", paste(sort(vapply(kids, walk, "")), collapse = ","), ")") else ""
    paste0(inner, name, if (is.na(len)) "" else paste0(":", len))
  }
  walk(xml2::xml_find_first(doc, "//p:phylogeny/p:clade", ns))
}

canon_phylo <- function(tr) {
  n <- length(tr$tip.label)
  kids <- tree_child_index(tr)
  len <- rep(NA_real_, n + tr$Nnode)
  if (!is.null(tr$edge.length)) len[tr$edge[, 2]] <- tr$edge.length
  lab <- c(tr$tip.label, if (is.null(tr$node.label)) rep("", tr$Nnode) else tr$node.label)
  walk <- function(v) {
    suffix <- if (is.na(len[v])) "" else paste0(":", as.character(len[v]))
    if (v <= n) return(paste0(lab[v], suffix))
    paste0("(", paste(sort(vapply(kids[[v]], walk, "")), collapse = ","), ")", lab[v], suffix)
  }
  walk(n + 1L)
}

test_that("Newick quotes labels, keeps every digit and the root edge", {
  tr <- write_source()
  text <- tree_to_text(tr, "newick")
  expect_equal(
    text,
    "(('a b':1.123456789012345,c_d:2,'x''y':0.1)n1:0.5,(e:1e-10,f:3)95:2,(g,h:0.3):1)root:0.25;\n"
  )
  plain <- tr
  plain$tip.label <- c("a", "c_d", "x", "e", "f", "g", "h")
  plain$root.edge <- NULL
  back <- ape::read.tree(text = tree_to_text(plain, "newick"))
  expect_equal(ape::cophenetic.phylo(back), ape::cophenetic.phylo(plain)[back$tip.label, back$tip.label])
})

test_that("NEXUS has a taxa block and a rooted tree statement", {
  text <- tree_to_text(write_source(), "nexus")
  expect_match(text, "^#NEXUS\n", perl = TRUE)
  expect_match(text, "DIMENSIONS NTAX=7;", fixed = TRUE)
  expect_match(text, "    'a b'\n", fixed = TRUE)
  expect_match(text, "TREE tree1 = [&R] ((", fixed = TRUE)
  file <- tempfile(fileext = ".nex")
  plain <- write_source()
  plain$tip.label <- c("a", "c_d", "x", "e", "f", "g", "h")
  taijiwrite_tree(plain, file, format = "nexus")
  back <- ape::read.nexus(file)
  expect_equal(sort(back$tip.label), sort(plain$tip.label))
  expect_equal(sum(back$edge.length), sum(plain$edge.length) + 0.25 * 0 + 0.7 * 0, tolerance = 1e-9)
  unlink(file)
})

test_that("phyloXML is well formed and carries names and branch lengths", {
  tr <- write_source()
  file <- tempfile(fileext = ".xml")
  taijiwrite_tree(tr, file, format = "phyloxml")
  canon <- phyloxml_canon(file)
  expect_equal(canon, "((a b:1.123456789012345,c_d:2,x'y:0.1)n1:0.5,(e:1e-10,f:3)95:2,(g,h:0.3):1)root:0.25")
  doc <- xml2::read_xml(file)
  expect_equal(length(xml2::xml_find_all(doc, "//*[local-name()='clade']")), 11L)
  unlink(file)
})

test_that("special characters are escaped in phyloXML", {
  tr <- ape::read.tree(text = "(a,b);")
  tr$tip.label <- c("a<&>", "b\"c")
  text <- tree_to_text(tr, "phyloxml")
  expect_match(text, "<name>a&lt;&amp;&gt;</name>", fixed = TRUE)
  expect_match(text, "<name>b&quot;c</name>", fixed = TRUE)
  expect_silent(xml2::read_xml(text))
})

test_that("phyloXML keeps scalar node annotations and other formats report them", {
  skip_if_not_installed("treeio")
  skip_if_not_installed("tibble")
  phy <- ape::read.tree(text = "((a:1,b:2):1,(c:1,d:1):1);")
  td <- treeio::as.treedata(phy)
  td@data <- tibble::tibble(node = 5:7, rate = c(0.5, 0.25, 0.75), grp = c("x", "y", "z"))
  file <- tempfile(fileext = ".xml")
  expect_silent(taijiwrite_tree(td, file, format = "phyloxml"))
  text <- paste(readLines(file), collapse = "")
  expect_match(text, "<property ref=\"taijitree:rate\" datatype=\"xsd:double\" applies_to=\"node\">0.25</property>", fixed = TRUE)
  expect_match(text, "<property ref=\"taijitree:grp\" datatype=\"xsd:string\" applies_to=\"node\">z</property>", fixed = TRUE)
  expect_message(taijiwrite_tree(td, tempfile(), format = "newick"), "rate, grp")
  expect_message(taijiwrite_tree(td, tempfile(), format = "nexus"), "not written")
  p <- taijitree(td, verbose = FALSE)
  expect_message(taijiwrite_tree(p, tempfile(), format = "newick"), "rate, grp")
  unlink(file)
})

original_of <- function(p) tree_to_text(p, "newick", scope = "original")

test_that("current and original trees follow adjust_reroot() and adjust_prune()", {
  tr <- ape::read.tree(text = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99:2,i:4)R;")
  p <- taijitree(tr, verbose = FALSE)
  r <- adjust_reroot(p, tips = c("d", "e"))
  original <- tree_to_text(r, "newick", scope = "original")
  current <- tree_to_text(r, "newick", scope = "current")
  expect_equal(original, tree_to_text(tr, "newick"))
  expect_false(identical(original, current))
  back <- ape::read.tree(text = current)
  expect_equal(back$tip.label |> sort(), sort(tr$tip.label))
  d_cur <- ape::cophenetic.phylo(back)
  d_orig <- ape::cophenetic.phylo(tr)
  expect_equal(d_cur[rownames(d_orig), colnames(d_orig)], d_orig)

  sub <- adjust_prune(p, tips = c("c", "h"))
  expect_equal(tree_to_text(sub, "newick"), "(c:1,(d:1,e:2)80:1,(f:1,g:1,h:1)70:1)99;\n")
  expect_equal(tree_to_text(sub, "newick", scope = "original"), original_of(p))
  ps <- adjust_reroot(sub, tips = c("f", "g"))
  expect_equal(tree_to_text(ps, "newick", scope = "original"), original_of(p))
})

test_that("branch.length modes and drawing do not change the written tree", {
  tr <- ape::read.tree(text = "((a:1,b:2)95:3,(c:1,(d:1,e:2)80:1)99:2,i:4)R;")
  base <- tree_to_text(tr, "newick")
  for (spec in list("none", 5)) {
    p <- taijitree(tr, branch.length = spec, verbose = FALSE)
    expect_equal(tree_to_text(p, "newick"), base)
    r <- adjust_reroot(p, tips = c("d", "e"))
    back <- ape::read.tree(text = tree_to_text(r, "newick"))
    expect_equal(ape::cophenetic.phylo(back)[tr$tip.label, tr$tip.label], ape::cophenetic.phylo(tr))
  }
  p <- taijitree(tr, verbose = FALSE)
  drawn <- p |> add_circular_tree(ladderize = TRUE, right = TRUE) |> add_tip_labels()
  expect_equal(tree_to_text(drawn, "newick"), base)
  expect_equal(tree_to_text(drawn, "phyloxml"), tree_to_text(p, "phyloxml"))
})

test_that("a tree without branch lengths is written without lengths, also after re-rooting", {
  tr <- ape::read.tree(text = "((a,b),(c,(d,e)));")
  p <- taijitree(tr, verbose = FALSE)
  expect_equal(tree_to_text(p, "newick"), "((a,b),(c,(d,e)));\n")
  r <- adjust_reroot(p, tips = c("d", "e"))
  expect_false(grepl(":", tree_to_text(r, "newick"), fixed = TRUE))
  expect_false(grepl("branch_length", tree_to_text(r, "phyloxml"), fixed = TRUE))
})

test_that("large trees are written quickly and read back", {
  set.seed(1)
  big <- ape::rtree(20000)
  system.time(text <- tree_to_text(big, "newick")) -> elapsed
  expect_lt(elapsed[["elapsed"]], 10)
  back <- ape::read.tree(text = text)
  expect_equal(ape::Ntip(back), 20000L)
  expect_true(ape::all.equal.phylo(back, big, use.edge.length = TRUE, use.tip.label = TRUE))
})

test_that("taijiwrite_tree() validates its arguments and keeps the JSON default", {
  tr <- ape::read.tree(text = "(a:1,b:2);")
  expect_error(taijiwrite_tree(tr, c("a", "b")), "single file path")
  expect_error(taijiwrite_tree(tr, tempfile(), format = "gml"), "should be one of")
  skip_if_not_installed("jsonlite")
  file <- tempfile(fileext = ".json")
  taijiwrite_tree(tr, file)
  expect_equal(jsonlite::fromJSON(file)$taijitree_version, 1L)
  back <- taijiread_tree(file)
  expect_equal(back$tip.label, c("a", "b"))
  unlink(file)
})

test_that("files written by Studio are identical to the R writers", {
  dir <- testthat::test_path("fixtures", "treefiles")
  tree <- ape::read.tree(text = "((a:1.5,b:2.25)n1:0.5,(c:1,d:1,e:0.75)95:2,(g:1,h:0.3):1)R;")
  tree$root.edge <- 0.2
  p <- adjust_reroot(taijitree(tree, verbose = FALSE), tips = c("c", "d"), branch = TRUE, position = 0.25)
  ext <- c(newick = "nwk", nexus = "nex", phyloxml = "xml")
  for (f in names(ext)) {
    read <- function(name) paste(readLines(file.path(dir, paste0(name, ".", ext[[f]])), warn = FALSE), collapse = "\n")
    expect_equal(paste0(read("studio-original"), "\n"), tree_to_text(p, f, scope = "original"), info = f)
    expect_equal(paste0(read("studio-current"), "\n"), tree_to_text(p, f, scope = "current"), info = f)
  }
  back <- ape::read.tree(file.path(dir, "studio-current.nwk"))
  expect_equal(ape::cophenetic.phylo(back)[tree$tip.label, tree$tip.label], ape::cophenetic.phylo(tree)[tree$tip.label, tree$tip.label])
})
