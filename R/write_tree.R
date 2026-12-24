# Tree file output: Newick, NEXUS, phyloXML.
#
# Labels are quoted according to format rules and stored verbatim (spaces are not changed to underscores); branch lengths use 15 significant digits.
# Newick / NEXUS express only topology, names and branch lengths; phyloXML also writes scalar node annotations as <property>.

.tree_text_formats <- c("newick", "nexus", "phyloxml")

# Labels needing quotes: whitespace, parentheses, comma, colon, semicolon, quotes; NEXUS adds its own punctuation set.
newick_quote <- function(label, nexus = FALSE) {
  label <- as.character(label)
  label[is.na(label)] <- ""
  pattern <- if (nexus) "[][(){}/\\\\,;:=*'\"`+<>\\s-]" else "[][():;,'\"\\s]"
  need <- grepl(pattern, label, perl = TRUE)
  label[need] <- paste0("'", gsub("'", "''", label[need], fixed = TRUE), "'")
  label
}

# Numeric text: 15 significant digits first, 16 or 17 when the value cannot be restored losslessly.
number_text <- function(x) {
  out <- as.character(x)
  for (digits in c(16L, 17L)) {
    bad <- !is.na(x) & as.numeric(out) != x
    if (!any(bad)) break
    out[bad] <- sprintf(paste0("%.", digits, "g"), x[bad])
  }
  out
}

# Branch length text; NA means no branch length and gives an empty string.
length_text <- function(len) {
  out <- character(length(len))
  ok <- !is.na(len)
  out[ok] <- paste0(":", number_text(len[ok]))
  out
}

# Adjacency needed for node traversal: root and children in edge order.
export_children <- function(phy) {
  n <- length(phy$tip.label)
  total <- n + phy$Nnode
  list(n = n, total = total, root = n + 1L,
       kids = unname(as.list(tree_child_index(phy))))
}

export_labels <- function(phy) {
  n <- length(phy$tip.label)
  internal <- if (is.null(phy$node.label)) rep("", phy$Nnode) else phy$node.label
  internal[is.na(internal)] <- ""
  c(phy$tip.label, internal)
}

# Branch length above each node (indexed by node number), NA if absent.
export_branch_lengths <- function(phy) {
  total <- length(phy$tip.label) + phy$Nnode
  len <- rep(NA_real_, total)
  if (!is.null(phy$edge.length)) len[phy$edge[, 2]] <- phy$edge.length
  len
}

# Preorder traversal building nested text: `open(v)` gives the opening of v, `close(v)` its closing; siblings are separated by `sep`.
walk_tree_text <- function(info, open_text, close_text, sep) {
  out <- character(3L * info$total + 2L)
  k <- 0L
  stack <- integer(2L * info$total + 2L)
  sp <- 1L
  stack[1L] <- info$root
  while (sp > 0L) {
    item <- stack[sp]
    sp <- sp - 1L
    if (item == 0L) {
      k <- k + 1L
      out[k] <- sep
    } else if (item < 0L) {
      k <- k + 1L
      out[k] <- close_text[-item]
    } else {
      k <- k + 1L
      out[k] <- open_text[item]
      ch <- info$kids[[item]]
      m <- length(ch)
      if (m > 0L) {
        sp <- sp + 1L
        stack[sp] <- -item
        if (m == 1L) {
          sp <- sp + 1L
          stack[sp] <- ch
        } else {
          seq_items <- c(rbind(rev(ch), 0L))[-(2L * m)]
          stack[sp + seq_along(seq_items)] <- seq_items
          sp <- sp + length(seq_items)
        }
      }
    }
  }
  paste(out[seq_len(k)], collapse = "")
}

newick_string <- function(phy, nexus = FALSE) {
  info <- export_children(phy)
  label <- newick_quote(export_labels(phy), nexus)
  len <- length_text(export_branch_lengths(phy))
  root_edge <- phy$root.edge
  len[info$root] <- if (is.null(root_edge) || is.na(root_edge) || root_edge <= 0) "" else length_text(root_edge)
  is_tip <- seq_len(info$total) <= info$n
  open_text <- ifelse(is_tip, paste0(label, len), "(")
  close_text <- paste0(")", label, len)
  close_text[is_tip] <- ""
  paste0(walk_tree_text(info, open_text, close_text, ","), ";")
}

nexus_string <- function(phy) {
  tips <- newick_quote(phy$tip.label, nexus = TRUE)
  paste0(
    "#NEXUS\n\n",
    "BEGIN TAXA;\n  DIMENSIONS NTAX=", length(tips), ";\n  TAXLABELS\n",
    paste0("    ", tips, collapse = "\n"), "\n  ;\nEND;\n\n",
    "BEGIN TREES;\n  TREE tree1 = [&R] ", newick_string(phy, nexus = TRUE), "\nEND;\n"
  )
}

xml_escape <- function(x) {
  x <- gsub("&", "&amp;", x, fixed = TRUE)
  x <- gsub("<", "&lt;", x, fixed = TRUE)
  x <- gsub(">", "&gt;", x, fixed = TRUE)
  gsub("\"", "&quot;", x, fixed = TRUE)
}

# Node annotation columns that can be written as <property>: scalar numeric, character and logical columns.
property_columns <- function(node_data) {
  if (is.null(node_data) || !nrow(node_data) || !"node" %in% names(node_data)) {
    return(list(scalar = character(0), skipped = character(0)))
  }
  cols <- setdiff(names(node_data), c("node", "parent", "label", "branch.length", "isTip", "x", "y", "r", "theta"))
  ok <- vapply(cols, function(col) {
    v <- node_data[[col]]
    !is.list(v) && (is.numeric(v) || is.character(v) || is.logical(v) || is.factor(v))
  }, logical(1))
  list(scalar = cols[ok], skipped = cols[!ok])
}

property_datatype <- function(v) {
  if (is.logical(v)) "xsd:boolean" else if (is.numeric(v)) "xsd:double" else "xsd:string"
}

phyloxml_string <- function(phy, node_data = NULL) {
  info <- export_children(phy)
  label <- export_labels(phy)
  len <- export_branch_lengths(phy)
  root_edge <- phy$root.edge
  if (!is.null(root_edge) && !is.na(root_edge) && root_edge > 0) len[info$root] <- root_edge
  head_text <- paste0(
    ifelse(nzchar(label), paste0("<name>", xml_escape(label), "</name>"), ""),
    ifelse(is.na(len), "",
           paste0("<branch_length>", number_text(len), "</branch_length>"))
  )
  props <- property_columns(node_data)
  if (length(props$scalar)) {
    row <- match(seq_len(info$total), node_data$node)
    prop_text <- rep("", info$total)
    for (col in props$scalar) {
      v <- node_data[[col]][row]
      shown <- if (is.numeric(v)) number_text(v) else as.character(v)
      has <- !is.na(v) & !is.na(row)
      prop_text[has] <- paste0(
        prop_text[has], "<property ref=\"taijitree:", xml_escape(col), "\" datatype=\"",
        property_datatype(node_data[[col]]), "\" applies_to=\"node\">", xml_escape(shown[has]), "</property>"
      )
    }
    head_text <- paste0(head_text, prop_text)
  }
  open_text <- paste0("<clade>", head_text)
  open_text[seq_len(info$n)] <- paste0(open_text[seq_len(info$n)], "</clade>")
  close_text <- rep("</clade>", info$total)
  paste0(
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n",
    "<phyloxml xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" ",
    "xsi:schemaLocation=\"http://www.phyloxml.org http://www.phyloxml.org/1.10/phyloxml.xsd\" ",
    "xmlns=\"http://www.phyloxml.org\">\n<phylogeny rooted=\"true\">\n",
    walk_tree_text(info, open_text, close_text, ""),
    "\n</phylogeny>\n</phyloxml>\n"
  )
}

# phylo and node annotations used for output: a taijitree object takes the current or the initial input tree according to `scope`.
export_tree_source <- function(tree, scope = c("current", "original")) {
  scope <- match.arg(scope)
  if (inherits(tree, "taijitree")) {
    if (scope == "original" && !is.null(tree$input)) {
      return(list(phy = tree$input$tree, node_data = tree$input$node_data))
    }
    phy <- tree$source_tree %||% tree$tree
    # When the input tree has no branch lengths, the drawing length (1) added during editing is not written.
    if (!is.null(tree$input) && is.null(tree$input$tree$edge.length)) phy$edge.length <- NULL
    node_data <- tree$node_data
    if (!is.null(node_data)) node_data$node <- node_index_of(tree, node_data$node)
    return(list(phy = phy, node_data = node_data))
  }
  if (inherits(tree, "treedata")) {
    return(list(phy = treeio::as.phylo(tree), node_data = extract_treedata_node_data(tree)))
  }
  if (!inherits(tree, "phylo")) {
    stop("`tree` must be a phylo, treedata or taijitree object.", call. = FALSE)
  }
  list(phy = tree, node_data = NULL)
}

# Node annotations the format cannot express: report instead of dropping silently.
note_dropped_annotations <- function(node_data, format) {
  props <- property_columns(node_data)
  dropped <- if (format == "phyloxml") props$skipped else c(props$scalar, props$skipped)
  if (length(dropped)) {
    message(
      toupper(format), " cannot store these node annotation column(s); they were not written: ",
      paste(dropped, collapse = ", "), if (format != "phyloxml") ". Use format = \"phyloxml\" or \"taijitree\" to keep them." else "."
    )
  }
  invisible(dropped)
}

# Text form of the tree (no file written), used by taijiwrite_tree() and tests.
tree_to_text <- function(tree, format = c("newick", "nexus", "phyloxml"), scope = c("current", "original"),
                         notify = TRUE) {
  format <- match.arg(format)
  src <- export_tree_source(tree, scope)
  if (notify) note_dropped_annotations(src$node_data, format)
  switch(format,
    newick = paste0(newick_string(src$phy), "\n"),
    nexus = nexus_string(src$phy),
    phyloxml = phyloxml_string(src$phy, src$node_data)
  )
}
