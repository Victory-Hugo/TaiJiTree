# phylo is returned unchanged; treedata is passed on unchanged to keep node annotations; a table with `parent` and
# `node` columns becomes a treedata; other types are converted via treeio::as.phylo() with a warning.
normalize_input_tree <- function(tree) {
  if (inherits(tree, "phylo")) {
    return(tree)
  }
  if (!requireNamespace("treeio", quietly = TRUE)) {
    stop("Handling a non-`phylo` tree needs the 'treeio' package. ",
         "Install it (from Bioconductor) with ",
         "BiocManager::install(\"treeio\"), or pass an already-converted ",
         "`ape::phylo` object instead.", call. = FALSE)
  }
  if (inherits(tree, "treedata")) {
    return(tree)
  }
  if (is.data.frame(tree) && all(c("parent", "node") %in% names(tree))) {
    return(tree_table_to_treedata(tree))
  }
  phylo <- tryCatch(
    treeio::as.phylo(tree),
    error = function(e) {
      stop("`tree` could not be converted to an `ape::phylo`: ",
           conditionMessage(e), ". Pass an `ape::phylo` or a ",
           "`treeio::treedata` object instead.", call. = FALSE)
    }
  )
  if (!inherits(phylo, "phylo")) {
    stop("`tree` could not be converted to an `ape::phylo`. Pass an ",
         "`ape::phylo` or a `treeio::treedata` object instead.",
         call. = FALSE)
  }
  warning(
    "`tree` was auto-converted to an `ape::phylo` via `treeio::as.phylo()`; ",
    "only the topology was kept and any node annotations were dropped. It is ",
    "strongly recommended to convert it yourself first -- use ",
    "`treeio::as.phylo(x)` (topology only) or a `treeio::treedata` (keeps ",
    "annotations) -- before calling `taijitree()`.", call. = FALSE
  )
  phylo
}

# A table in the tidytree layout (one row per node, the root is its own parent), such as `as_tibble()` of a tree or
# that table read back from a file. Checked here because tidytree accepts some malformed tables without an error.
tree_table_to_treedata <- function(tree) {
  dat <- as.data.frame(tree, stringsAsFactors = FALSE)
  bad <- function(msg) {
    stop("`tree` looks like a tree table (`parent` and `node` columns) but ",
         msg, ".", call. = FALSE)
  }
  as_id <- function(v, col) {
    if (is.factor(v)) v <- as.character(v)
    num <- suppressWarnings(as.numeric(v))
    if (anyNA(num) || any(num != round(num))) {
      bad(paste0("`", col, "` must contain whole numbers without missing values"))
    }
    as.integer(num)
  }
  dat$parent <- as_id(dat$parent, "parent")
  dat$node <- as_id(dat$node, "node")
  n <- nrow(dat)
  if (n < 2L) bad("it needs at least two rows")
  if (anyDuplicated(dat$node)) bad("`node` has duplicated values")
  if (!setequal(dat$node, seq_len(n))) bad("`node` must number the rows 1 to the row count")
  root <- dat$node[dat$parent == dat$node]
  if (length(root) != 1L) bad("it needs exactly one root row, whose `parent` equals its `node`")
  if (!all(dat$parent %in% dat$node)) bad("some `parent` values are not in `node`")
  is_tip <- !dat$node %in% dat$parent[dat$parent != dat$node]
  n_tip <- sum(is_tip)
  if (!all(dat$node[is_tip] %in% seq_len(n_tip)) || root != n_tip + 1L) {
    bad("tips must be numbered 1 to the tip count and the root right after them")
  }
  if ("branch.length" %in% names(dat)) {
    bl <- suppressWarnings(as.numeric(dat$branch.length))
    if (any(is.na(bl) & !is.na(dat$branch.length))) bad("`branch.length` must be numeric")
    dat$branch.length <- bl
  }
  dat$label <- if ("label" %in% names(dat)) as.character(dat$label) else NA_character_
  class(dat) <- c("tbl_tree", "tbl_df", "tbl", "data.frame")
  td <- tryCatch(treeio::as.treedata(dat), error = function(e) bad(conditionMessage(e)))
  phy <- treeio::as.phylo(td)
  if (length(phy$tip.label) + phy$Nnode != n) bad("its rows do not form a single tree")
  td
}

describe_branch_length <- function(branch.length) {
  if (is.character(branch.length)) {
    bl <- branch.length[1]
    if (identical(bl, "none")) return("none (cladogram)")
    if (identical(bl, "branch.length")) return("from tree")
    return(paste0("annotation: ", bl))
  }
  if (is.numeric(branch.length) && length(branch.length) == 1) {
    return(paste0("fixed = ", format(branch.length)))
  }
  "from tree"
}

#' Initialize a phylogenetic tree plot
#'
#' Prepare a phylogenetic tree for plotting and annotation.
#'
#' @param tree A `phylo` or `treedata` object, or a tree table with one row per
#'   node and columns `parent` and `node` (optionally `branch.length`, `label`
#'   and annotation columns), such as `as_tibble()` of a tree or that table read
#'   back from a file. Conversion of other S4 trees drops node annotations.
#' @param branch.length Use `"branch.length"` for original lengths, `"none"`
#'   for a cladogram, or a nonnegative number for uniform lengths. For
#'   `treedata`, a numeric annotation column name is also accepted.
#' @param width Plot panel width.
#' @param height Plot panel height.
#' @param unit Unit of measurement for the plot panel.
#' @param branch_length Deprecated alias for `branch.length`.
#' @param verbose Whether to print a tree summary.
#'
#' @return A `taijitree` object. Before a layout is added, printing it shows an
#'   overview of the nodes; [node_info()] returns the full node table.
#'
#' @details Node numbers are those of the input tree and do not change when the
#'   tree is edited: after [adjust_reroot()], [remove_tip()], [remove_clade()] or
#'   [adjust_prune()], every `node` argument and the `node` column of the node
#'   table still refer to the input tree. A node an edit adds (the root placed on
#'   a branch) gets the next unused number.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN)
#'
#' @export
taijitree <- function(tree, branch.length = c("branch.length", "none"),
                      width = 50, height = 50, unit = "mm",
                      branch_length = NULL, verbose = TRUE) {
  if (!is.null(branch_length)) {
    if (!missing(branch.length) && !identical(branch.length, branch_length)) {
      stop("Use only one of `branch.length` or `branch_length`.",
           call. = FALSE)
    }
    branch.length <- branch_length
  }
  tree <- normalize_input_tree(tree)
  bl_desc <- describe_branch_length(branch.length)
  node_data <- extract_treedata_node_data(tree)
  input_tree <- if (inherits(tree, "treedata")) treeio::as.phylo(tree) else tree
  tree <- set_phylo_branch_length(tree, branch.length)
  native_length <- is.character(branch.length) && identical(branch.length[1], "branch.length")
  layout <- tree_to_layout(tree)
  layout$nodes <- merge_node_data(layout$nodes, node_data)
  tips <- layout$nodes[layout$nodes$isTip, ]

  plot <- ggplot2::ggplot() +
    ggplot2::theme_void() +
    .panel_size_theme(width, height, unit)

  obj <- list(
    plot = plot,
    tree = tree,
    input = list(tree = input_tree, node_data = node_data),
    source_tree = if (native_length) NULL else input_tree,
    layout_data = layout$nodes,
    segments = layout$segments,
    arcs = layout$arcs,
    curves = layout$curves,
    layout = "rectangular",
    layout_params = list(open_angle = 15, daylight_max_iter = 5,
                         daylight_tolerance = 0.05),
    node_data = node_data,
    node_ids = seq_len(nrow(layout$nodes)),
    node_id_max = nrow(layout$nodes),
    has_tree = FALSE,
    branch_layers = integer(0),
    color_scale_count = 0L,
    current_color_scale = NULL,
    collapse_data = data.frame(),
    collapse_state = list(nodes = integer(0), hidden = integer(0),
                          hidden_to_collapsed = integer(0),
                          counts = integer(0)),
    tip_label_params = list(color = "black", align = FALSE),
    tip_pos = tips[, c("label", "y")],
    branch_length_desc = bl_desc,
    branch_length_spec = if (is.character(branch.length)) branch.length[1] else branch.length,
    verbose = isTRUE(verbose),
    width = width,
    height = height,
    unit = unit
  )
  class(obj) <- "taijitree"
  obj
}

#' Display a tree plot
#'
#' Display the plot or, before drawing branches, a summary when `verbose` is enabled.
#'
#' @param x A `taijitree` object.
#' @param ... Additional plotting arguments.
#'
#' @return `x`, invisibly.
#'
#' @examples
#' print(taiji_example_codeml_tree |> taijitree() |> add_tree())
#'
#' @export
print.taijitree <- function(x, ...) {
  # Print the overview card when there is no tree skeleton yet, otherwise render the tree.
  if (!isTRUE(x$has_tree) && isTRUE(x$verbose)) {
    .print_taijitree_summary(x)
  } else {
    print(taijitree_plot(x), ...)
  }
  invisible(x)
}

#' Summarize a phylogenetic tree
#'
#' Print a summary of the tree and its annotations.
#'
#' @param object A `taijitree` object.
#' @param ... Unused.
#'
#' @return `object`, invisibly.
#'
#' @examples
#' summary(taiji_example_codeml_tree |> taijitree())
#'
#' @export
summary.taijitree <- function(object, ...) {
  .print_taijitree_summary(object)
  invisible(object)
}

# Structural columns (coordinates, parent pointers) are not informative for keys or data and are not shown on the card.
.taijitree_struct_cols <- c("parent", "x", "y", "r", "theta", "isTip")

# Terminal colour switch: NO_COLOR / `taijitree.color` can override; disabled automatically when output is captured.
.taijitree_use_color <- function() {
  if (nzchar(Sys.getenv("NO_COLOR"))) return(FALSE)
  opt <- getOption("taijitree.color", NULL)
  if (!is.null(opt)) return(isTRUE(opt))
  if (identical(Sys.getenv("RSTUDIO"), "1")) return(TRUE)
  if (identical(Sys.getenv("TERM"), "dumb")) return(FALSE)
  isTRUE(tryCatch(isatty(stdout()), error = function(e) FALSE))
}

# Wrap text in ANSI codes; pad to width on the plain text first, otherwise escape sequences count in nchar.
.tj_paint <- function(x, code, use_color) {
  if (!use_color) return(x)
  paste0("\033[", code, "m", x, "\033[0m")
}

.tj_trunc <- function(x, n) {
  x <- as.character(x)
  long <- !is.na(x) & nchar(x) > n
  x[long] <- paste0(substr(x[long], 1L, n - 1L), "\u2026")
  x
}

.tj_fold <- function(items, prefix, width = 68L) {
  indent <- strrep(" ", nchar(prefix))
  lines <- character(0)
  cur <- prefix
  n_on_line <- 0L
  for (tok in items) {
    cand <- if (n_on_line == 0L) paste0(cur, tok) else paste0(cur, ", ", tok)
    if (nchar(cand) > width && n_on_line > 0L) {
      lines <- c(lines, paste0(cur, ","))
      cur <- paste0(indent, tok)
      n_on_line <- 1L
    } else {
      cur <- cand
      n_on_line <- n_on_line + 1L
    }
  }
  c(lines, cur)
}

.tj_box <- function(df, key_cols, use_color) {
  headers <- names(df)
  # NA to empty string: formatC fails on NA characters.
  cells <- lapply(df, function(col) {
    col <- as.character(col)
    col[is.na(col)] <- ""
    col
  })
  ncol <- length(headers)
  widths <- vapply(seq_len(ncol), function(j) {
    max(nchar(headers[j]), max(nchar(cells[[j]]), 0L))
  }, integer(1))
  border <- function(left, mid, right) {
    paste0(left,
           paste(vapply(widths, function(w) strrep("\u2500", w + 2L), ""),
                 collapse = mid),
           right)
  }
  make_row <- function(vals, paint_key) {
    fields <- vapply(seq_len(ncol), function(j) {
      f <- formatC(vals[j], width = widths[j], flag = "-")
      if (paint_key && headers[j] %in% key_cols) {
        f <- .tj_paint(f, "33", use_color)
      }
      paste0(" ", f, " ")
    }, character(1))
    paste0("\u2502", paste(fields, collapse = "\u2502"), "\u2502")
  }
  data_rows <- vapply(seq_len(nrow(df)), function(i) {
    make_row(vapply(cells, `[`, character(1), i), paint_key = FALSE)
  }, character(1))
  c(border("\u250c", "\u252c", "\u2510"),
    make_row(headers, paint_key = TRUE),
    border("\u251c", "\u253c", "\u2524"),
    data_rows,
    border("\u2514", "\u2534", "\u2518"))
}

.taijitree_summary_lines <- function(x, card) {
  use_color <- .taijitree_use_color()
  ld <- x$layout_data
  n_tip <- sum(ld$isTip, na.rm = TRUE)
  n_node <- sum(!ld$isTip, na.rm = TRUE)
  bl <- if (is.null(x$branch_length_desc)) "from tree" else x$branch_length_desc

  key_cols <- intersect(c("node", "label"), names(ld))
  core_cols <- intersect(c("node", "label", "branch.length"), names(ld))
  annot_cols <- setdiff(names(ld), c(.taijitree_struct_cols, core_cols))

  n_show <- min(5L, nrow(ld))
  preview <- ld[seq_len(n_show), core_cols, drop = FALSE]
  if ("node" %in% names(preview)) {
    preview$node <- format(preview$node, trim = TRUE)
  }
  if ("branch.length" %in% names(preview)) {
    preview$branch.length <- format(round(preview$branch.length, 3),
                                    trim = TRUE)
  }
  if ("label" %in% names(preview)) {
    preview$label <- .tj_trunc(preview$label, 30L)
  }

  title <- .tj_paint(paste0("\u2500\u2500 taijitree ", strrep("\u2500", 36L)),
                     "1;36", use_color)
  meta1 <- paste0(" tips: ", n_tip, "   internal nodes: ", n_node,
                  "   layout: ", x$layout)
  meta2 <- paste0(" branch length: ", bl, "   join keys: ",
                  .tj_paint(paste(key_cols, collapse = ", "), "33", use_color))
  box <- .tj_box(preview, key_cols, use_color)
  showing <- paste0(" showing ", n_show, " of ", nrow(ld),
                    " nodes  (x/y/r/theta/isTip/parent hidden)")
  annot_lines <- if (length(annot_cols) == 0L) {
    .tj_paint(" no annotation columns yet -- add_extra_data() to join",
              "2", use_color)
  } else {
    .tj_fold(annot_cols,
             paste0(" annotation columns (", length(annot_cols), "): "))
  }

  c(title, meta1, meta2, box, showing, annot_lines,
    .taijitree_view_line(nrow(ld), card, use_color))
}

# Clickable in consoles that run `x-r-run:` links (RStudio, Positron); elsewhere the call is printed for copying.
.taijitree_view_line <- function(n, card, use_color) {
  label <- paste0("Show all ", n, " nodes as taiji_nodes")
  call <- paste0('node_info(name = "taiji_nodes", card = ', card, ")")
  if (isTRUE(cli::ansi_hyperlink_types()$run)) {
    target <- paste0("taijitree::", call)
    link <- cli::format_inline("{.run [{label}]({target})}")
    return(paste0(" \u25b6 ", .tj_paint(link, "1;36", use_color)))
  }
  paste0(" \u25b6 ", label, ": ", .tj_paint(call, "36", use_color))
}

.print_taijitree_summary <- function(x) {
  card <- .register_card(x)
  message(paste(.taijitree_summary_lines(x, card), collapse = "\n"))
  invisible(x)
}
