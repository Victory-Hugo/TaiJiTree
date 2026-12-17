#' Read a phylogenetic tree
#'
#' Import a tree and available node annotations.
#'
#' @param file Path to a tree or analysis file.
#' @param format Format name or `"auto"` to inspect file contents and
#'   extension.
#' @param tree_index One-based tree index in a file containing multiple trees.
#' @param ... Parser arguments, including companion files such as `mlcfile` or
#'   `ancseq`.
#'
#' @return A `phylo` or `treedata` object.
#'
#' @examples
#' path <- tempfile(fileext = ".nwk")
#' writeLines("((A:1,B:1):1,C:2);", path)
#' taijiread_tree(path)
#'
#' @export
taijiread_tree <- function(file, format = "auto", tree_index = 1L, ...) {
  if (!is.character(file) || length(file) != 1L || !file.exists(file)) {
    stop("`file` must be an existing file path.", call. = FALSE)
  }
  if (length(tree_index) != 1L || !is.finite(tree_index) || tree_index < 1 || tree_index != as.integer(tree_index)) {
    stop("`tree_index` must be a positive integer.", call. = FALSE)
  }
  formats <- c("auto", "newick", "nexus", "nhx", "phyloxml", "jplace", "phylip", "nextstrain",
               "beast", "beast_newick", "iqtree", "raxml", "codeml", "codeml_mlc", "paml_rst",
               "hyphy", "mrbayes", "mcmctree", "r8s", "astral", "mega", "jtree", "taijitree")
  format <- match.arg(format, formats)
  if (format == "auto") format <- taiji_detect_tree(file)
  dots <- list(...)
  if (format == "taijitree") {
    if (!requireNamespace("jsonlite", quietly = TRUE)) stop("Install 'jsonlite' to read JSON.", call. = FALSE)
    return(taiji_from_json(jsonlite::fromJSON(file, simplifyVector = FALSE)))
  }
  if (format == "newick") {
    head <- readLines(file, n = 50L, warn = FALSE)
    annotated <- any(grepl("[", head, fixed = TRUE))
    if (annotated) {
      format <- if (any(grepl("&&NHX:", head, fixed = TRUE))) "nhx" else "beast_newick"
    } else {
      result <- taiji_read_newick(file, ...)
      return(taiji_select_tree(result, tree_index))
    }
  }
  if (format == "phylip") {
    first <- trimws(readLines(file, n = 1L, warn = FALSE))
    if (!grepl("^[0-9]+$", first)) {
      stop("This is not a PHYLIP tree file with a tree count; sequence alignments are not trees.", call. = FALSE)
    }
    body <- readLines(file, warn = FALSE)[-1L]
    if (sum(grepl(";", body, fixed = TRUE)) != as.integer(first)) {
      stop("PHYLIP tree count does not match the number of Newick trees.", call. = FALSE)
    }
  }
  if (format == "nexus") {
    head <- readLines(file, n = 100L, warn = FALSE)
    if (!any(grepl("\\[&[^RrUu]", head))) {
      return(taiji_select_tree(ape::read.nexus(file = file, ...), tree_index))
    }
    format <- "beast"
  }
  if (!requireNamespace("treeio", quietly = TRUE)) {
    stop("Format '", format, "' requires the optional 'treeio' package.", call. = FALSE)
  }
  if (format == "beast" && !grepl("^\\s*#nexus", readLines(file, n = 1L, warn = FALSE), ignore.case = TRUE)) {
    format <- "beast_newick"
  }
  readers <- c(nhx = "read.nhx", phyloxml = "read.phyloxml", jplace = "read.jplace",
               phylip = "read.phylip.tree", nextstrain = "read.nextstrain.json", beast = "read.beast",
               beast_newick = "read.beast.newick", iqtree = "read.iqtree", raxml = "read.raxml",
               codeml = "read.codeml", codeml_mlc = "read.codeml_mlc", paml_rst = "read.paml_rst",
               hyphy = "read.hyphy", mrbayes = "read.mrbayes", mcmctree = "read.mcmctree",
               r8s = "read.r8s", astral = "read.astral", mega = "read.mega", jtree = "read.jtree")
  if (format == "codeml" && is.null(dots$mlcfile)) stop("codeml requires `file` (rst) and `mlcfile`.", call. = FALSE)
  if (format == "hyphy" && is.null(dots$ancseq)) stop("hyphy requires `file` (Newick) and `ancseq`.", call. = FALSE)
  if (format %in% c("raxml", "iqtree")) {
    lines <- readLines(file, n = 200L, warn = FALSE)
    tree_text <- paste(lines, collapse = "")
    if (!grepl("^\\s*\\(", tree_text)) {
      stop("The analysis report is not a tree topology file; supply the Newick tree file.", call. = FALSE)
    }
    if (format == "raxml" && !grepl("\\[[0-9]+\\]", tree_text)) {
      return(taiji_select_tree(ape::read.tree(file), tree_index))
    }
    if (format == "iqtree" && !grepl("[0-9.]+/[0-9.]+", tree_text)) {
      return(taiji_select_tree(ape::read.tree(file), tree_index))
    }
  }
  reader <- getExportedValue("treeio", readers[[format]])
  result <- do.call(reader, c(list(file), dots))
  result <- taiji_select_tree(result, tree_index)
  if (!inherits(result, "phylo") && !inherits(result, "treedata")) {
    stop("The parser did not return a tree; sequence-only analysis outputs cannot be used as trees.", call. = FALSE)
  }
  result
}

taiji_select_tree <- function(x, index) {
  if (inherits(x, "multiPhylo") || inherits(x, "treedataList")) {
    if (index > length(x)) stop("`tree_index` exceeds the number of trees.", call. = FALSE)
    return(x[[index]])
  }
  if (index != 1L) stop("The file contains one tree; use `tree_index = 1`.", call. = FALSE)
  if (is.null(x)) stop("The file contains no tree.", call. = FALSE)
  x
}

taiji_detect_tree <- function(file) {
  text <- paste(readLines(file, n = 100L, warn = FALSE), collapse = "\n")
  ext <- tolower(tools::file_ext(file))
  if (grepl("^\\s*#nexus", text, ignore.case = TRUE)) return("nexus")
  if (grepl("^\\s*<", text)) return("phyloxml")
  if (grepl("^\\s*\\{", text)) {
    if (!requireNamespace("jsonlite", quietly = TRUE)) stop("Install 'jsonlite' to detect JSON formats.", call. = FALSE)
    j <- jsonlite::fromJSON(file, simplifyVector = FALSE)
    if (!is.null(j$taijitree_version)) return("taijitree")
    if (!is.null(j$placements) && is.character(j$tree)) return("jplace")
    if (is.list(j$tree)) return("nextstrain")
    stop("Unknown JSON schema: specify `format` explicitly.", call. = FALSE)
  }
  if (grepl("&&NHX:", text, fixed = TRUE)) return("nhx")
  if (grepl("[&", text, fixed = TRUE)) return("beast_newick")
  if (grepl("^\\s*[0-9]+\\s*\n", text)) return("phylip")
  if (grepl("^\\s*[0-9]+\\s+[0-9]+", text)) stop("PHYLIP sequence alignment is not a tree.", call. = FALSE)
  special <- c(iqtree = "iqtree", mlc = "codeml_mlc", rst = "paml_rst")
  if (ext %in% names(special)) return(unname(special[[ext]]))
  "newick"
}

#' Write a phylogenetic tree
#'
#' Export a tree in the selected format.
#'
#' @param tree A `phylo`, `treedata`, or `taijitree` object.
#' @param file Output file path.
#' @param format Use `"newick"` or `"nexus"` without annotations, `"phyloxml"`
#'   for scalar annotations, or `"taijitree"` to retain complex values.
#' @param scope Export the current or original tree for a `taijitree` input.
#'
#' @return The output path, invisibly.
#'
#' @examples
#' taijiwrite_tree(taiji_example_codeml_tree, tempfile(fileext = ".json"))
#'
#' @export
taijiwrite_tree <- function(tree, file, format = c("taijitree", "newick", "nexus", "phyloxml"),
                            scope = c("current", "original")) {
  format <- match.arg(format)
  scope <- match.arg(scope)
  if (!is.character(file) || length(file) != 1L || is.na(file)) {
    stop("`file` must be a single file path.", call. = FALSE)
  }
  if (format != "taijitree") {
    text <- tree_to_text(tree, format, scope)
    writeBin(charToRaw(enc2utf8(text)), file)
    return(invisible(file))
  }
  if (!requireNamespace("jsonlite", quietly = TRUE)) stop("Install 'jsonlite' to export JSON.", call. = FALSE)
  from_object <- inherits(tree, "taijitree")
  original <- from_object && scope == "original" && !is.null(tree$input)
  source <- if (original) tree$input$tree else if (from_object) tree$tree else tree
  node_data <- if (original) tree$input$node_data else if (from_object) tree$node_data else extract_treedata_node_data(source)
  phy <- if (inherits(source, "treedata")) treeio::as.phylo(source) else source
  if (from_object && !original && !is.null(tree$source_tree)) phy <- tree$source_tree
  if (!inherits(phy, "phylo")) stop("`tree` must be phylo, treedata or taijitree.", call. = FALSE)
  n <- length(phy$tip.label)
  N <- n + phy$Nnode
  edge <- ape::reorder.phylo(phy, "cladewise")$edge
  root <- setdiff(edge[, 1], edge[, 2])
  order <- c(root, edge[, 2])
  parent <- rep(NA_integer_, N)
  parent[edge[, 2]] <- match(edge[, 1], order) - 1L
  parent[root] <- -1L
  branch <- rep(NA_real_, N)
  if (!is.null(phy$edge.length)) branch[phy$edge[, 2]] <- phy$edge.length
  labels <- c(phy$tip.label, phy$node.label %||% rep("", phy$Nnode))
  attrs <- list()
  if (!is.null(node_data) && "node" %in% names(node_data)) {
    for (key in setdiff(names(node_data), c("node", "parent", "label", "branch.length", "isTip", "x", "y"))) {
      attrs[[key]] <- as.list(node_data[[key]][match(order, node_data$node)])
    }
  }
  extra <- attr(source, "taijitree_import_extra")
  if (inherits(source, "treedata")) {
    # Keep the analysis data attached by the parser instead of returning only the per-node table.
    slots <- setdiff(methods::slotNames(source), c("phylo", "data"))
    extra <- c(extra, lapply(stats::setNames(slots, slots), function(s) methods::slot(source, s)))
  }
  source_ids <- attr(source, "taijitree_source_ids")
  stable_ids <- if (!is.null(source_ids)) unname(source_ids[as.character(order)]) else unname(order)
  payload <- list(taijitree_version = 1L, parent = unname(parent[order]), branch = unname(branch[order]),
                  label = unname(labels[order]), id = stable_ids, rootEdge = phy$root.edge,
                  attributes = attrs, extra = extra)
  jsonlite::write_json(payload, file, auto_unbox = TRUE, null = "null", na = "null", digits = NA,
                       dataframe = "rows", force = TRUE)
  invisible(file)
}

taiji_from_json <- function(j) {
  if (!identical(as.integer(j$taijitree_version), 1L)) stop("Unsupported Taijitree JSON version.", call. = FALSE)
  parent <- as.integer(unlist(j$parent))
  N <- length(parent)
  if (N < 1L || parent[1] != -1L || any(parent[-1] < 0L | parent[-1] >= seq_len(N - 1L))) {
    stop("Invalid preorder parent array.", call. = FALSE)
  }
  tip <- !seq_len(N) %in% (parent[-1] + 1L)
  n <- sum(tip)
  ids <- integer(N)
  ids[tip] <- seq_len(n)
  ids[!tip] <- n + seq_len(N - n)
  labels <- vapply(j$label, function(x) if (is.null(x)) "" else as.character(x), character(1))
  lengths <- vapply(j$branch, function(x) if (is.null(x)) NA_real_ else as.numeric(x), numeric(1))
  if (length(labels) != N || length(lengths) != N) stop("Inconsistent tree arrays.", call. = FALSE)
  edge <- cbind(ids[parent[-1] + 1L], ids[-1])
  phy <- structure(list(edge = edge, tip.label = labels[tip], node.label = labels[!tip],
                        Nnode = N - n, edge.length = lengths[-1]), class = "phylo")
  if (all(is.na(phy$edge.length))) phy$edge.length <- NULL
  if (!is.null(j$rootEdge)) phy$root.edge <- as.numeric(j$rootEdge)
  attrs <- j$attributes
  if (length(attrs)) {
    if (!requireNamespace("treeio", quietly = TRUE) || !requireNamespace("tibble", quietly = TRUE)) {
      stop("Annotated JSON requires 'treeio' and 'tibble'; annotations were not discarded.", call. = FALSE)
    }
    dat <- list(node = ids)
    for (key in names(attrs)) {
      values <- attrs[[key]]
      if (length(values) != N) stop("Invalid attribute length: ", key, call. = FALSE)
      scalar_num <- all(vapply(values, function(v) is.null(v) || (is.numeric(v) && length(v) == 1L), logical(1)))
      scalar_chr <- all(vapply(values, function(v) is.null(v) || (is.character(v) && length(v) == 1L), logical(1)))
      dat[[key]] <- if (scalar_num) vapply(values, function(v) if (is.null(v)) NA_real_ else v, numeric(1)) else
        if (scalar_chr) vapply(values, function(v) if (is.null(v)) NA_character_ else v, character(1)) else values
    }
    result <- treeio::as.treedata(phy)
    result@data <- tibble::as_tibble(dat)
  } else result <- phy
  attr(result, "taijitree_import_extra") <- j$extra
  if (!is.null(j$id)) {
    source_ids <- unlist(j$id)
    if (length(source_ids) != N || anyNA(source_ids) || anyDuplicated(source_ids)) stop("Invalid node ID array.", call. = FALSE)
    attr(result, "taijitree_source_ids") <- stats::setNames(source_ids, ids)
  }
  result
}
