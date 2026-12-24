# Clades as data, independent of drawing. A tip label identifies a sample, the MRCA of the matched tips is the node a group
# resolves to, and a Clade ID only names the group. `x$clades` holds the clades of a taijitree object: data.frame(id, node,
# collapsed); node numbers follow the tree through every edit. webgl/src/clades.js implements the same rules and
# tests/testthat/fixtures/clades/cases.json holds their common expectations.

clade_all_row <- "(all)"
clade_missing_level <- "(missing)"

clade_id_problem <- function(id) {
  if (is.na(id) || !nzchar(trimws(id))) return("empty")
  if (!identical(id, trimws(id)) || nchar(id) > 200L || identical(id, clade_all_row) ||
      grepl("[[:cntrl:]]", id)) {
    return("invalid")
  }
  NA_character_
}

as_phylo_input <- function(x) {
  if (inherits(x, "taijitree")) return(x$tree)
  if (inherits(x, "phylo")) return(x)
  stop("`x` must be a taijitree or phylo object.", call. = FALSE)
}

# Position of the tips in depth-first order, the tip range of every node and the parent of every node.
clade_tree_index <- function(tree) {
  adj <- phylo_adjacency(tree)
  order <- adjacency_preorder(adj)
  n <- adj$n
  total <- length(adj$par)
  rank <- integer(total)
  tips <- order[order <= n]
  rank[tips] <- seq_along(tips)
  lo <- rep(.Machine$integer.max, total)
  hi <- integer(total)
  lo[tips] <- rank[tips]
  hi[tips] <- rank[tips]
  for (v in rev(order)) {
    p <- adj$par[v]
    if (p > 0L) {
      if (lo[v] < lo[p]) lo[p] <- lo[v]
      if (hi[v] > hi[p]) hi[p] <- hi[v]
    }
  }
  preorder <- integer(total)
  preorder[order] <- seq_along(order)
  list(n = n, root = adj$root, par = adj$par, lo = lo, hi = hi, tips = tips, preorder = preorder)
}

# MRCA of the tip ranges [lo, hi]: all groups climb together, so the work is one vector step per level of the tree.
clade_mrca <- function(index, lo, hi) {
  cur <- index$par[index$tips[lo]]
  open <- which(!(index$lo[cur] <= lo & hi <= index$hi[cur]))
  while (length(open) > 0L) {
    cur[open] <- index$par[cur[open]]
    open <- open[!(index$lo[cur[open]] <= lo[open] & hi[open] <= index$hi[cur[open]])]
  }
  cur
}

clade_conflict <- function(type, id = NA_character_, tip = NA_character_, ids = NA_character_,
                           existing = NA_character_) {
  data.frame(type = type, id = id, tip = tip, ids = ids, existing = existing, stringsAsFactors = FALSE)
}

# Groups of a two-column table, in the order of first appearance, with the problems of the table itself.
clade_groups_of_table <- function(tips, ids) {
  tips <- trimws(ifelse(is.na(tips), "", as.character(tips)))
  ids <- trimws(ifelse(is.na(ids), "", as.character(ids)))
  empty_tip_rows <- sum(tips == "" & ids != "")
  has_tip <- tips != ""
  file_tips <- length(unique(tips[has_tip]))
  use <- has_tip & ids != ""
  tips <- tips[use]
  ids <- ids[use]
  conflicts <- list()
  bad <- vapply(unique(ids), function(id) !is.na(clade_id_problem(id)), logical(1))
  bad_ids <- unique(ids)[bad]
  for (id in bad_ids) conflicts[[length(conflicts) + 1L]] <- clade_conflict("invalidId", id = id)
  keep <- !ids %in% bad_ids
  tips <- tips[keep]
  ids <- ids[keep]
  pair_dup <- duplicated(paste(tips, ids, sep = "\r"))
  duplicate_rows <- sum(pair_dup)
  tips <- tips[!pair_dup]
  ids <- ids[!pair_dup]
  repeated <- unique(tips[duplicated(tips)])
  for (tip in repeated) {
    conflicts[[length(conflicts) + 1L]] <- clade_conflict(
      "tipMultipleClades", tip = tip, ids = paste(ids[tips == tip], collapse = ", "))
  }
  first <- !duplicated(tips)
  tips <- tips[first]
  ids <- ids[first]
  list(groups = split(tips, factor(ids, levels = unique(ids))), conflicts = conflicts,
       totals = list(fileTips = file_tips, assignedTips = length(tips),
                     unassignedTips = file_tips - length(tips), duplicateRows = duplicate_rows,
                     emptyTipRows = empty_tip_rows))
}

# With `force`, conflicts that only concern names are settled: groups with one MRCA become one clade named
# `<first ID>_merged` (`merges`), and an ID that is taken, or a node already collapsed under another ID, gives the clade
# another ID (`renames`).
clade_resolve <- function(tree, parsed, existing = NULL, force = FALSE) {
  index <- clade_tree_index(tree)
  labels <- tree$tip.label
  labels[is.na(labels)] <- ""
  groups <- parsed$groups
  conflicts <- parsed$conflicts
  ids <- names(groups)
  group_of <- rep(seq_along(groups), lengths(groups))
  sources <- unlist(groups, use.names = FALSE)
  if (is.null(sources)) sources <- character(0)
  hit <- match(sources, labels)
  repeated <- unique(labels[labels != "" & duplicated(labels)])
  for (i in which(!is.na(hit) & sources %in% repeated)) {
    conflicts[[length(conflicts) + 1L]] <- clade_conflict("ambiguousTip", id = ids[group_of[i]], tip = sources[i])
  }
  rank <- index$preorder * NA_integer_
  rank[index$tips] <- seq_along(index$tips)
  tip_rank <- rank[hit]
  matched <- !is.na(hit)
  source_n <- lengths(groups)
  n_groups <- length(groups)
  lo <- rep(NA_integer_, n_groups)
  hi <- rep(NA_integer_, n_groups)
  count <- integer(n_groups)
  if (any(matched)) {
    by <- group_of[matched]
    lows <- tapply(tip_rank[matched], by, min)
    highs <- tapply(tip_rank[matched], by, max)
    at <- as.integer(names(lows))
    lo[at] <- as.integer(lows)
    hi[at] <- as.integer(highs)
    count[at] <- as.integer(table(by))
  }
  missing_of <- split(sources[!matched], factor(group_of[!matched], levels = seq_len(n_groups)))
  ok <- which(count > 0L & lo != hi)
  node <- rep(NA_integer_, n_groups)
  if (length(ok) > 0L) node[ok] <- clade_mrca(index, lo[ok], hi[ok])
  n_tips <- index$hi - index$lo + 1L

  skipped <- data.frame(id = character(0), reason = character(0), source = integer(0), tip = character(0),
                        stringsAsFactors = FALSE)
  for (i in which(count <= 1L | (count > 0L & lo == hi))) {
    skipped[nrow(skipped) + 1L, ] <- list(
      ids[i], if (count[i] == 0L) "noMatch" else "singleTip", as.integer(source_n[[i]]),
      if (count[i] == 0L) NA_character_ else labels[index$tips[lo[i]]])
  }
  clades <- data.frame(id = ids[ok], node = node[ok], source = as.integer(source_n[ok]), matched = count[ok],
                       covered = n_tips[node[ok]], stringsAsFactors = FALSE)
  clades$extra <- clades$covered - clades$matched
  clades$root <- clades$node == index$root
  clades$reused <- rep(FALSE, nrow(clades))
  clades$unmatched <- I(unname(missing_of[ok]))

  merges <- data.frame(id = character(0), from = character(0), stringsAsFactors = FALSE)
  renames <- data.frame(from = character(0), to = character(0), stringsAsFactors = FALSE)
  taken <- clades$id
  if (!is.null(existing) && nrow(existing) > 0L) {
    taken <- c(taken, existing$id[clade_is_listed(existing, index$root)])
  }
  next_number <- next_clade_number(taken)
  fresh_id <- function() {
    while (paste0("Clade_", next_number) %in% taken) next_number <<- next_number + 1L
    id <- paste0("Clade_", next_number)
    taken <<- c(taken, id)
    id
  }
  if (force && anyDuplicated(clades$node) > 0L) {
    out <- clades[!duplicated(clades$node), , drop = FALSE]
    for (i in seq_len(nrow(out))) {
      rows <- which(clades$node == out$node[i])
      if (length(rows) < 2L) next
      wanted <- paste0(substr(clades$id[rows[1L]], 1L, 193L), "_merged")
      id <- if (wanted %in% taken) fresh_id() else wanted
      taken <- c(taken, id)
      merges <- rbind(merges, data.frame(id = id, from = clades$id[rows], stringsAsFactors = FALSE))
      out$id[i] <- id
      out$source[i] <- sum(clades$source[rows])
      out$matched[i] <- sum(clades$matched[rows])
      out$extra[i] <- out$covered[i] - out$matched[i]
      out$unmatched[[i]] <- as.character(unlist(clades$unmatched[rows], use.names = FALSE))
    }
    clades <- out
  }

  same <- split(clades$id, clades$node)
  for (nd in names(same)) {
    if (length(same[[nd]]) > 1L) {
      conflicts[[length(conflicts) + 1L]] <- clade_conflict("sameMrca", ids = paste(same[[nd]], collapse = ", "))
    }
  }
  if (!is.null(existing) && nrow(existing) > 0L) {
    listed <- existing[existing$collapsed | existing$node == index$root, , drop = FALSE]
    for (i in seq_len(nrow(clades))) {
      held <- listed$node[match(clades$id[i], listed$id)]
      here <- listed$id[match(clades$node[i], listed$node)]
      in_use <- !is.na(held) && held != clades$node[i]
      other_id <- !is.na(here) && here != clades$id[i]
      if (force && other_id) {
        renames <- rbind(renames, data.frame(from = clades$id[i], to = here, stringsAsFactors = FALSE))
        clades$id[i] <- here
        clades$reused[i] <- TRUE
      } else if (force && in_use) {
        to <- fresh_id()
        renames <- rbind(renames, data.frame(from = clades$id[i], to = to, stringsAsFactors = FALSE))
        clades$id[i] <- to
      } else if (in_use) {
        conflicts[[length(conflicts) + 1L]] <- clade_conflict("idInUse", id = clades$id[i])
      } else if (other_id) {
        conflicts[[length(conflicts) + 1L]] <- clade_conflict("nodeHasOtherId", id = clades$id[i], existing = here)
      } else {
        clades$reused[i] <- !is.na(here)
      }
    }
  }
  drawn <- clades[!clades$root, , drop = FALSE]
  drawn <- drawn[order(index$preorder[drawn$node]), , drop = FALSE]
  covered_tips <- 0L
  end <- 0L
  for (nd in drawn$node) {
    if (index$lo[nd] > end) {
      covered_tips <- covered_tips + n_tips[nd]
      end <- index$hi[nd]
    }
  }
  unmatched <- sources[!matched]
  totals <- c(parsed$totals, list(
    matchedTips = sum(matched), unmatchedTips = length(unmatched), foldable = nrow(drawn),
    rootClades = nrow(clades) - nrow(drawn), coveredTips = covered_tips,
    extraTips = covered_tips - sum(drawn$matched), skipped = nrow(skipped)))
  kids <- length(tree_child_index(tree)[[index$root]])
  conflicts <- if (length(conflicts) > 0L) do.call(rbind, conflicts) else clade_conflict("")[0L, ]
  structure(list(ok = nrow(conflicts) == 0L, conflicts = conflicts, clades = clades, merges = merges,
                 renames = renames, skipped = skipped,
                 unmatched = unmatched, unrooted = kids > 2L, totals = totals),
            class = "clade_report")
}

clade_table_columns <- function(map, tip_col, clade_col) {
  if (!is.data.frame(map)) stop("`map` must be a data.frame or a file path.", call. = FALSE)
  pick <- function(col, default, position, arg) {
    if (is.null(col)) col <- if (default %in% names(map)) default else position
    if (is.numeric(col) && (length(col) != 1L || !col %in% seq_along(map))) {
      stop("`", arg, "` is not a column of `map`.", call. = FALSE)
    }
    if (is.character(col) && (length(col) != 1L || !col %in% names(map))) {
      stop("`", arg, "` is not a column of `map`: ", paste(col, collapse = ", "), call. = FALSE)
    }
    if (ncol(map) < position && is.null(col)) stop("`map` needs a tip column and a clade column.", call. = FALSE)
    as.character(map[[col]])
  }
  if (ncol(map) < 2L) stop("`map` needs a tip column and a clade column.", call. = FALSE)
  list(tips = pick(tip_col, "tip_label", 1L, "tip_col"), ids = pick(clade_col, "clade_id", 2L, "clade_col"))
}

#' Read clade assignments
#'
#' Import tip labels and clade IDs from a table.
#'
#' @param file Path to a CSV, TSV, TXT, or XLSX file.
#' @param tip_col Column containing tip labels.
#' @param clade_col Column containing clade IDs.
#' @param sheet Spreadsheet sheet name or index.
#'
#' @return A data frame with `tip_label` and `clade_id` columns.
#'
#' @examples
#' file <- tempfile(fileext = ".csv")
#' writeLines(c("tip_label,clade_id", "t1,A", "t2,A"), file)
#' read_clade_map(file)
#'
#' @export
read_clade_map <- function(file, tip_col = NULL, clade_col = NULL, sheet = NULL) {
  if (!is.character(file) || length(file) != 1L || !file.exists(file)) {
    stop("`file` must be the path of an existing file.", call. = FALSE)
  }
  ext <- tolower(tools::file_ext(file))
  if (identical(ext, "xlsx")) {
    if (!requireNamespace("readxl", quietly = TRUE)) {
      stop("Reading Excel files requires the `readxl` package. ",
           "Install it with install.packages(\"readxl\").", call. = FALSE)
    }
    table <- as.data.frame(readxl::read_excel(file, sheet = sheet, col_types = "text", .name_repair = "minimal"),
                           stringsAsFactors = FALSE)
  } else if (ext %in% c("csv", "tsv", "txt")) {
    sep <- if (identical(ext, "csv")) "," else if (identical(ext, "tsv")) "\t" else {
      first <- readLines(file, n = 1L, warn = FALSE, encoding = "UTF-8")
      if (length(first) == 1L && !grepl("\t", first, fixed = TRUE) && grepl(",", first, fixed = TRUE)) "," else "\t"
    }
    table <- utils::read.table(file, header = TRUE, sep = sep, quote = "\"", comment.char = "",
                               colClasses = "character", na.strings = character(0), strip.white = TRUE,
                               check.names = FALSE, fill = TRUE, blank.lines.skip = TRUE,
                               encoding = "UTF-8", fileEncoding = "UTF-8-BOM")
  } else {
    stop("`file` must be a .csv, .tsv, .txt or .xlsx file.", call. = FALSE)
  }
  cols <- clade_table_columns(table, tip_col, clade_col)
  cols$ids[is.na(cols$ids)] <- ""
  data.frame(tip_label = cols$tips, clade_id = cols$ids, stringsAsFactors = FALSE)
}

#' Check clade assignments
#'
#' Match tip labels to the tree and report conflicting clade assignments.
#'
#' @param x A `phylo` or `taijitree` object.
#' @param map Data frame or file path mapping tips to clade IDs.
#' @param tip_col Column containing tip labels.
#' @param clade_col Column containing clade IDs.
#' @param force Whether to merge IDs sharing an MRCA and rename conflicting
#'   IDs.
#'
#' @return A `clade_report` list of matches, conflicts, and proposed clades.
#'
#' @examples
#' map <- data.frame(tip_label = c("E", "O"), clade_id = "A")
#' taiji_example_codeml_tree |> taijitree() |> match_clade_map(map)
#'
#' @export
match_clade_map <- function(x, map, tip_col = NULL, clade_col = NULL, force = FALSE) {
  report <- clade_map_report(x, map, tip_col, clade_col, force)
  if (inherits(x, "taijitree")) report <- clade_report_ids(x, report)
  report
}

# The report as clade_resolve() gives it, with `clades$node` in the ape numbering of the tree.
clade_map_report <- function(x, map, tip_col, clade_col, force) {
  tree <- as_phylo_input(x)
  if (is.character(map) && length(map) == 1L) map <- read_clade_map(map, tip_col, clade_col)
  cols <- clade_table_columns(map, tip_col, clade_col)
  clade_resolve(tree, clade_groups_of_table(cols$tips, cols$ids),
                if (inherits(x, "taijitree")) clades_of(x), force = force)
}

clade_report_ids <- function(x, report) {
  report$clades$node <- node_id(x, report$clades$node)
  report
}

#' Print a clade matching report
#'
#' Show matched tips, clade assignments, and conflicts.
#'
#' @param x A `clade_report` object.
#' @param ... Unused.
#'
#' @return `x`, invisibly.
#'
#' @examples
#' map <- data.frame(tip_label = c("E", "O"), clade_id = "A")
#' taiji_example_codeml_tree |> taijitree() |> match_clade_map(map) |> print()
#'
#' @export
print.clade_report <- function(x, ...) {
  t <- x$totals
  cat("Tips in the table: ", t$fileTips, " (", t$assignedTips, " with a Clade ID); matched ", t$matchedTips,
      ", unmatched ", t$unmatchedTips, "\n", sep = "")
  cat("Clades: ", t$foldable, " to collapse, covering ", t$coveredTips, " tips (", t$extraTips,
      " not in the table); skipped ", t$skipped, "\n", sep = "")
  for (i in seq_len(nrow(x$merges))) cat("Merged: ", x$merges$from[i], " -> ", x$merges$id[i], "\n", sep = "")
  for (i in seq_len(nrow(x$renames))) cat("Renamed: ", x$renames$from[i], " -> ", x$renames$to[i], "\n", sep = "")
  if (!x$ok) cat(clade_conflict_text(x), "\n", sep = "")
  invisible(x)
}

clade_conflict_text <- function(report) {
  lines <- apply(report$conflicts, 1L, function(r) {
    switch(r[["type"]],
           invalidId = paste0("invalid Clade ID: ", r[["id"]]),
           tipMultipleClades = paste0("tip ", r[["tip"]], " is in several clades: ", r[["ids"]]),
           ambiguousTip = paste0("tip ", r[["tip"]], " of clade ", r[["id"]], " is not unique in the tree"),
           sameMrca = paste0("clades with one MRCA: ", r[["ids"]]),
           idInUse = paste0("Clade ID ", r[["id"]], " is already used by another clade"),
           nodeHasOtherId = paste0("clade ", r[["id"]], " is already collapsed as ", r[["existing"]]),
           r[["type"]])
  })
  paste(lines, collapse = "\n")
}

# The clades of x: x$clades, or the clades drawn when a tree was collapsed by `collapse_nodes` or automatically.
clades_of <- function(x) {
  if (!is.null(x$clades)) return(x$clades)
  nodes <- x$collapse_state$nodes
  empty <- data.frame(id = character(0), node = integer(0), collapsed = logical(0), stringsAsFactors = FALSE)
  if (length(nodes) == 0L) return(empty)
  data.frame(id = paste0("Clade_", seq_along(nodes)), node = node_index_of(x, nodes), collapsed = TRUE,
             stringsAsFactors = FALSE)
}

next_clade_number <- function(ids) {
  numbers <- suppressWarnings(as.integer(sub("^Clade_([0-9]+)$", "\\1", ids[grepl("^Clade_[0-9]+$", ids)])))
  max(c(0L, numbers)) + 1L
}

clade_is_listed <- function(clades, root) clades$collapsed | clades$node == root

#' Collapse clades by tip membership
#'
#' Group tips at their most recent common ancestor (MRCA).
#'
#' @param x A `taijitree` object without a tree layer.
#' @param map Data frame or file path mapping tips to clade IDs.
#' @param tips Named list of tip label vectors identifying clades, used instead
#'   of `map`.
#' @param tip_col Column containing tip labels.
#' @param clade_col Column containing clade IDs.
#' @param force Whether to merge IDs sharing an MRCA and rename conflicting
#'   IDs.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   add_tree()
#'
#' @export
adjust_collapse <- function(x, map = NULL, tips = NULL, tip_col = NULL, clade_col = NULL, force = FALSE) {
  check_taijitree(x)
  check_not_drawn(x, "adjust_collapse")
  if (is.null(map) == is.null(tips)) {
    stop("`adjust_collapse()` needs exactly one of `map` or `tips`.", call. = FALSE)
  }
  existing <- clades_of(x)
  if (!is.null(tips)) {
    if (!is.list(tips) || !all(vapply(tips, is.character, logical(1)))) {
      stop("`tips` must be a list of character vectors of tip labels.", call. = FALSE)
    }
    ids <- names(tips)
    if (is.null(ids)) ids <- rep("", length(tips))
    first <- next_clade_number(c(existing$id, ids))
    free <- which(!nzchar(ids))
    ids[free] <- paste0("Clade_", first + seq_along(free) - 1L)
    unique_tips <- lapply(tips, function(s) unique(trimws(s)))
    conflicts <- list()
    for (id in unique(ids)) {
      if (!is.na(clade_id_problem(id))) conflicts[[length(conflicts) + 1L]] <- clade_conflict("invalidId", id = id)
    }
    if (anyDuplicated(ids)) {
      for (id in unique(ids[duplicated(ids)])) conflicts[[length(conflicts) + 1L]] <- clade_conflict("invalidId", id = id)
    }
    all_tips <- unique(unlist(unique_tips, use.names = FALSE))
    parsed <- list(groups = stats::setNames(unique_tips, ids), conflicts = conflicts,
                   totals = list(fileTips = length(all_tips), assignedTips = length(all_tips), unassignedTips = 0L,
                                 duplicateRows = 0L, emptyTipRows = 0L))
    report <- clade_resolve(x$tree, parsed, existing, force = force)
  } else {
    report <- clade_map_report(x, map, tip_col, clade_col, force)
  }
  if (!report$ok) {
    stop(structure(class = c("clade_conflict", "error", "condition"),
                   list(message = paste0("The clades cannot be applied; nothing was changed.\n",
                                         clade_conflict_text(report)),
                        call = NULL, report = clade_report_ids(x, report))))
  }
  added <- report$clades
  root <- clade_tree_index(x$tree)$root
  kept <- existing[!existing$node %in% added$node &
                     !(existing$id %in% added$id), , drop = FALSE]
  new_rows <- data.frame(id = added$id, node = added$node, collapsed = added$node != root,
                         stringsAsFactors = FALSE)
  x$clades <- rbind(kept, new_rows)
  x$clades <- x$clades[order(clade_tree_index(x$tree)$preorder[x$clades$node]), , drop = FALSE]
  rownames(x$clades) <- NULL
  x$clade_report <- clade_report_ids(x, report)
  if (isTRUE(x$verbose)) {
    t <- report$totals
    message("Collapsed ", t$foldable, " clades covering ", t$coveredTips, " tips; ", t$unmatchedTips,
            " tips of the table are not in the tree, ", t$skipped, " groups were skipped.")
  }
  x
}

#' Inspect clades
#'
#' List clades in tree order with their sizes and nesting relationships.
#'
#' @param x A `taijitree` object.
#'
#' @return A data frame with `clade_id`, `node`, tip count `n_tips`, `state`,
#'   `parent_id`, and nesting `depth`.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |>
#'   adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   clade_info()
#'
#' @export
clade_info <- function(x) {
  check_taijitree(x)
  out <- clade_entries(x$tree, clades_of(x))
  out$node <- node_id(x, out$node)
  out
}

clade_entries <- function(tree, clades, index = clade_tree_index(tree)) {
  listed <- clades[clade_is_listed(clades, index$root), , drop = FALSE]
  listed <- listed[order(index$preorder[listed$node]), , drop = FALSE]
  m <- nrow(listed)
  state <- rep("collapsed", m)
  parent <- rep(NA_character_, m)
  depth <- integer(m)
  stack <- integer(0)
  for (i in seq_len(m)) {
    v <- listed$node[i]
    while (length(stack) > 0L && index$lo[v] > index$hi[listed$node[stack[length(stack)]]]) {
      stack <- stack[-length(stack)]
    }
    # A node with one child has the tip range of that child: the preorder puts the upper one first.
    if (length(stack) > 0L) parent[i] <- listed$id[stack[length(stack)]]
    depth[i] <- length(stack)
    state[i] <- if (v == index$root) "root" else if (any(state[stack] != "root")) "nested" else "collapsed"
    stack <- c(stack, i)
  }
  data.frame(clade_id = listed$id, node = listed$node, n_tips = index$hi[listed$node] - index$lo[listed$node] + 1L,
             state = state, parent_id = parent, depth = depth, stringsAsFactors = FALSE)
}

# The clades drawn: collapsed ones not inside another collapsed one.
clade_draw_nodes <- function(x) {
  if (is.null(x$clades) || !any(x$clades$collapsed)) return(NULL)
  entries <- clade_entries(x$tree, x$clades)
  entries$node[entries$state == "collapsed"]
}

#' Edit a clade
#'
#' Rename a clade or change its collapse state.
#'
#' @param x A `taijitree` object, without a tree layer when changing collapse
#'   state.
#' @param clade_id Existing clade ID.
#' @param new_id Replacement clade ID without surrounding whitespace or control
#'   characters.
#' @param collapsed Whether to collapse the clade, or `NULL` to retain its
#'   state.
#'
#' @return A `taijitree` object.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |>
#'   adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   adjust_clade("A", new_id = "B")
#'
#' @export
adjust_clade <- function(x, clade_id, new_id = NULL, collapsed = NULL) {
  check_taijitree(x)
  clades <- clades_of(x)
  if (!is.character(clade_id) || length(clade_id) != 1L || !clade_id %in% clades$id) {
    stop("`clade_id` is not a clade of the tree: ", paste(clade_id, collapse = ", "), call. = FALSE)
  }
  i <- match(clade_id, clades$id)
  if (!is.null(new_id)) {
    if (!is.character(new_id) || length(new_id) != 1L || !is.na(clade_id_problem(new_id))) {
      stop("`new_id` is not a valid Clade ID.", call. = FALSE)
    }
    root <- clade_tree_index(x$tree)$root
    other <- clades[-i, , drop = FALSE]
    if (new_id %in% other$id[clade_is_listed(other, root)]) {
      stop("Clade ID ", new_id, " is already used by another clade.", call. = FALSE)
    }
    # An expanded clade only remembers its ID; the ID goes to the clade that is listed.
    clades <- clades[!(clades$id == new_id & seq_len(nrow(clades)) != i), , drop = FALSE]
    i <- match(clade_id, clades$id)
    clades$id[i] <- new_id
  }
  if (!is.null(collapsed)) {
    check_not_drawn(x, "adjust_clade")
    if (!is.logical(collapsed) || length(collapsed) != 1L || is.na(collapsed)) {
      stop("`collapsed` must be TRUE or FALSE.", call. = FALSE)
    }
    if (collapsed && clades$node[i] == clade_tree_index(x$tree)$root) {
      stop("The root cannot be collapsed.", call. = FALSE)
    }
    clades$collapsed[i] <- collapsed
  }
  x$clades <- clades
  x
}

# Where the clades go when tips are removed: `from` gives the old tip of each new tip. Each clade is located again as the
# MRCA of the tips it keeps; no tip left removes it, one tip cannot be a clade, and of two clades on one node the inner one
# stays (a collapsed one before an expanded one). Returns the new table and what was dropped.
inherit_clades <- function(old_tree, new_tree, from, clades) {
  old <- clade_tree_index(old_tree)
  new <- clade_tree_index(new_tree)
  n_new <- length(new_tree$tip.label)
  old_rank <- integer(length(old$par))
  old_rank[old$tips] <- seq_along(old$tips)
  place <- rep(NA_integer_, length(old$tips))
  new_rank <- integer(length(new$par))
  new_rank[new$tips] <- seq_along(new$tips)
  place[old_rank[from[seq_len(n_new)]]] <- new_rank[seq_len(n_new)]
  clades <- clades[order(old$preorder[clades$node]), , drop = FALSE]
  kept <- list()
  dropped <- data.frame(id = character(0), reason = character(0), tip = character(0), into = character(0),
                        stringsAsFactors = FALSE)
  add_drop <- function(id, reason, tip = NA_character_, into = NA_character_) {
    dropped[nrow(dropped) + 1L, ] <<- list(id, reason, tip, into)
  }
  for (i in seq_len(nrow(clades))) {
    v <- clades$node[i]
    ranks <- place[old$lo[v]:old$hi[v]]
    ranks <- ranks[!is.na(ranks)]
    if (length(ranks) == 0L) {
      add_drop(clades$id[i], "noTips")
    } else if (length(ranks) == 1L) {
      add_drop(clades$id[i], "singleTip", tip = new_tree$tip.label[new$tips[ranks]])
    } else {
      node <- clade_mrca(new, min(ranks), max(ranks))
      key <- as.character(node)
      entry <- list(id = clades$id[i], node = node, collapsed = clades$collapsed[i] && node != new$root)
      was <- kept[[key]]
      if (!is.null(was) && was$collapsed && !entry$collapsed) {
        add_drop(entry$id, "merged", into = was$id)
      } else {
        if (!is.null(was)) add_drop(was$id, "merged", into = entry$id)
        kept[[key]] <- entry
      }
    }
  }
  table <- if (length(kept) > 0L) {
    out <- data.frame(id = vapply(kept, `[[`, "", "id"), node = vapply(kept, `[[`, 1L, "node"),
                      collapsed = vapply(kept, `[[`, TRUE, "collapsed"), stringsAsFactors = FALSE)
    rownames(out) <- NULL
    out[order(new$preorder[out$node]), , drop = FALSE]
  } else {
    data.frame(id = character(0), node = integer(0), collapsed = logical(0), stringsAsFactors = FALSE)
  }
  rownames(table) <- NULL
  list(clades = table, dropped = dropped)
}

check_keep_collapse <- function(keep_collapse) {
  if (!is.logical(keep_collapse) || length(keep_collapse) != 1L || is.na(keep_collapse)) {
    stop("`keep_collapse` must be TRUE or FALSE.", call. = FALSE)
  }
  invisible(keep_collapse)
}

# After x was given the tree `built`: its clades follow the tips, or are given up with keep_collapse = FALSE.
carry_clades <- function(x, old_tree, clades, built, keep_collapse) {
  if (!keep_collapse || nrow(clades) == 0L) {
    x$clades <- NULL
    return(x)
  }
  inherited <- inherit_clades(old_tree, x$tree, built$from, clades)
  x$clades <- inherited$clades
  x$clade_dropped <- inherited$dropped
  if (isTRUE(x$verbose) && nrow(inherited$dropped) > 0L) {
    message(nrow(inherited$dropped), " collapsed clades did not carry over: ",
            paste(utils::head(inherited$dropped$id, 5L), collapse = ", "))
  }
  x
}

remap_clades <- function(clades, old_tree, new_tree) {
  if (is.null(clades) || nrow(clades) == 0L) return(clades)
  target <- clade_match(old_tree, new_tree, clades$node)
  keep <- !is.na(target)
  if (!all(keep)) {
    warning(sum(!keep), " collapsed clade(s) were dropped because their clade no ",
            "longer exists after the tree edit.", call. = FALSE)
  }
  out <- clades[keep, , drop = FALSE]
  out$node <- target[keep]
  rownames(out) <- NULL
  out
}

#' List tip assignments
#'
#' Match tips to their assigned clade IDs.
#'
#' @param x A `taijitree` object.
#'
#' @return A data frame with `tip_label` and `clade_id` columns.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |>
#'   adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   clade_map()
#'
#' @export
clade_map <- function(x) {
  check_taijitree(x)
  tree <- x$tree
  index <- clade_tree_index(tree)
  entries <- clade_entries(tree, clades_of(x), index)
  by_rank <- rep("", index$n)
  for (i in seq_len(nrow(entries))) {
    v <- entries$node[i]
    by_rank[index$lo[v]:index$hi[v]] <- entries$clade_id[i]
  }
  rank <- integer(index$n)
  rank[index$tips] <- seq_along(index$tips)
  data.frame(tip_label = tree$tip.label, clade_id = by_rank[rank], stringsAsFactors = FALSE)
}

clade_cell_text <- function(s, delim) {
  need <- grepl("[\"\r\n]", s) | grepl(delim, s, fixed = TRUE)
  s[need] <- paste0("\"", gsub("\"", "\"\"", s[need], fixed = TRUE), "\"")
  s
}

#' Save clade assignments
#'
#' Write tip labels and clade IDs to a table.
#'
#' @param x A `taijitree` object.
#' @param file Output file path.
#' @param format Output format, `"csv"`, `"tsv"`, `"txt"`, or `"xlsx"`,
#'   inferred when `NULL`.
#' @param summary Optional data frame for the workbook's pivot table sheet.
#'
#' @return `file`, invisibly.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |>
#'   adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   write_clade_map(tempfile(fileext = ".csv"))
#'
#' @export
write_clade_map <- function(x, file, format = NULL, summary = NULL) {
  check_taijitree(x)
  if (!is.character(file) || length(file) != 1L) stop("`file` must be a single path.", call. = FALSE)
  format <- format %||% tolower(tools::file_ext(file))
  if (!format %in% c("csv", "tsv", "txt", "xlsx")) {
    stop("`format` must be one of \"csv\", \"tsv\", \"txt\" or \"xlsx\".", call. = FALSE)
  }
  map <- clade_map(x)
  if (identical(format, "xlsx")) {
    if (!requireNamespace("openxlsx", quietly = TRUE)) {
      stop("Writing Excel files requires the `openxlsx` package. ",
           "Install it with install.packages(\"openxlsx\").", call. = FALSE)
    }
    if (is.null(summary)) summary <- clade_summary(x, data = data.frame(tip_label = x$tree$tip.label))
    openxlsx::write.xlsx(list(`Tip Mapping` = map, `Clade Summary` = clade_info(x), `Pivot Table` = summary), file)
    return(invisible(file))
  }
  delim <- if (identical(format, "csv")) "," else "\t"
  lines <- paste0(clade_cell_text(map$tip_label, delim), delim, clade_cell_text(map$clade_id, delim))
  con <- file(file, open = "wb")
  on.exit(close(con))
  writeLines(enc2utf8(c(paste0("tip_label", delim, "clade_id"), lines)), con, sep = "\n", useBytes = TRUE)
  invisible(file)
}

# ---- Summaries ----

# The tip columns of `data` by the tips of the tree (tree order); `by` names the column of the tip labels.
clade_fields <- function(x, data, by, vars) {
  tree <- x$tree
  if (is.null(data)) data <- x$node_data
  if (is.null(data)) data <- data.frame(tip_label = tree$tip.label, stringsAsFactors = FALSE)
  if (is.character(data) && length(data) == 1L) data <- read_extra_data(data)
  if (!is.data.frame(data)) stop("`data` must be a data.frame or a file path.", call. = FALSE)
  if (is.null(by)) {
    known <- intersect(c("tip_label", "label"), names(data))
    by <- if (length(known) > 0L) known[1L] else names(data)[1L]
  }
  if (!is.character(by) || length(by) != 1L || !by %in% names(data)) {
    stop("`by` is not a column of `data`: ", paste(by, collapse = ", "), call. = FALSE)
  }
  keys <- as.character(data[[by]])
  labels <- tree$tip.label
  used <- keys[!is.na(keys) & keys %in% labels]
  if (anyDuplicated(used)) {
    stop("`data` has several rows for a tip: ", paste(utils::head(unique(used[duplicated(used)]), 5L), collapse = ", "),
         call. = FALSE)
  }
  at <- match(labels, keys)
  skip <- c(by, "node", "isTip", "parent", "branch.length")
  if (is.null(vars)) vars <- setdiff(names(data), skip)
  unknown <- setdiff(vars, names(data))
  if (length(unknown) > 0L) stop("`vars` not in `data`: ", paste(unknown, collapse = ", "), call. = FALSE)
  lapply(stats::setNames(vars, vars), function(v) {
    col <- data[[v]][at]
    if (is.numeric(col)) {
      col <- as.numeric(col)
      col[!is.finite(col)] <- NA_real_
      list(kind = "num", values = col)
    } else {
      col <- as.character(col)
      col[!is.na(col) & !nzchar(col)] <- NA_character_
      list(kind = "cat", values = col)
    }
  })
}

clade_numeric_values <- function(values) {
  out <- suppressWarnings(as.numeric(values))
  out[!is.finite(out)] <- NA_real_
  out
}

clade_stats <- function(values) {
  xs <- values[!is.na(values)]
  n <- length(xs)
  if (n == 0L) return(list(mean = NA_real_, median = NA_real_, sd = NA_real_, min = NA_real_, max = NA_real_, n = 0L))
  list(mean = mean(xs), median = stats::median(xs), sd = if (n > 1L) stats::sd(xs) else NA_real_,
       min = min(xs), max = max(xs), n = n)
}

clade_levels <- function(values) sort(unique(values[!is.na(values)]), method = "radix")

#' Summarize clade attributes
#'
#' Compute numeric summaries and category frequencies for each clade.
#'
#' @param x A `taijitree` object.
#' @param data Tip attribute table or file path, or `NULL` for joined data.
#' @param by Column containing tip labels.
#' @param vars Columns to summarize, or `NULL` for all nonkey columns.
#'
#' @return A data frame with `clade_id`, `n_tips`, `state`, attribute
#'   statistics, and missing counts.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |>
#'   adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   clade_summary()
#'
#' @export
clade_summary <- function(x, data = NULL, by = NULL, vars = NULL) {
  check_taijitree(x)
  tree <- x$tree
  index <- clade_tree_index(tree)
  entries <- clade_entries(tree, clades_of(x), index)
  fields <- clade_fields(x, data, by, vars)
  sets <- lapply(entries$node, function(v) index$tips[index$lo[v]:index$hi[v]])
  all_tips <- sort(unique(unlist(sets, use.names = FALSE)))
  if (is.null(all_tips)) all_tips <- integer(0)
  ranks <- integer(index$n)
  ranks[index$tips] <- seq_along(index$tips)
  all_tips <- all_tips[order(ranks[all_tips])]
  rows <- c(sets, list(all_tips))
  out <- data.frame(clade_id = c(entries$clade_id, clade_all_row), n_tips = lengths(rows),
                    state = c(entries$state, ""), stringsAsFactors = FALSE, check.names = FALSE)
  for (name in names(fields)) {
    f <- fields[[name]]
    if (f$kind == "num") {
      stats <- lapply(rows, function(tips) clade_stats(f$values[tips]))
      for (key in c("mean", "median", "sd", "min", "max")) {
        out[[paste0(name, ".", key)]] <- vapply(stats, function(s) s[[key]], numeric(1))
      }
      out[[paste0(name, ".n")]] <- vapply(stats, function(s) s$n, integer(1))
      out[[paste0(name, ".missing")]] <- lengths(rows) - out[[paste0(name, ".n")]]
    } else {
      for (level in clade_levels(f$values[all_tips])) {
        count <- vapply(rows, function(tips) sum(f$values[tips] == level, na.rm = TRUE), integer(1))
        present <- vapply(rows, function(tips) sum(!is.na(f$values[tips])), integer(1))
        out[[paste0(name, "[", level, "].n")]] <- count
        out[[paste0(name, "[", level, "].prop")]] <- ifelse(present > 0L, count / present, NA_real_)
      }
      out[[paste0(name, ".missing")]] <- vapply(rows, function(tips) sum(is.na(f$values[tips])), integer(1))
    }
  }
  out
}

clade_filter_pass <- function(values, cond) {
  op <- cond$op
  missing_value <- is.na(values) | (is.character(values) & !nzchar(values))
  if (identical(op, "missing")) return(missing_value)
  if (identical(op, "present")) return(!missing_value)
  text <- as.character(values)
  want <- cond$value
  if (identical(op, "contains")) {
    return(!missing_value & grepl(as.character(want %||% ""), text, fixed = TRUE))
  }
  if (!op %in% c("eq", "ne", "gt", "ge", "lt", "le")) stop("Unknown filter: ", op, call. = FALSE)
  compare <- switch(op, eq = `==`, ne = `!=`, gt = `>`, ge = `>=`, lt = `<`, le = `<=`)
  a <- clade_numeric_values(values)
  b <- clade_numeric_values(want)
  out <- rep(FALSE, length(values))
  num <- !is.na(a) & !is.na(b)
  if (any(num)) out[num] <- compare(a[num], b)
  rest <- !num & !missing_value
  if (any(rest)) {
    old <- Sys.getlocale("LC_COLLATE")
    Sys.setlocale("LC_COLLATE", "C")
    on.exit(Sys.setlocale("LC_COLLATE", old))
    out[rest] <- compare(text[rest], as.character(want %||% ""))
  }
  out
}

clade_cell <- function(fun, tips, field, denominator, level) {
  if (fun %in% c("count", "prop")) {
    c <- if (is.null(field)) length(tips) else sum(!is.na(field$values[tips]))
    if (fun == "count") return(c)
    if (identical(level, clade_missing_level) || denominator == 0) return(NA_real_)
    return(c / denominator)
  }
  xs <- clade_numeric_values(field$values[tips])
  if (fun == "n") return(sum(!is.na(xs)))
  if (fun == "missing") return(sum(is.na(xs)))
  if (fun == "sum") return(if (all(is.na(xs))) NA_real_ else sum(xs, na.rm = TRUE))
  clade_stats(xs)[[fun]]
}

#' Tabulate clade attributes
#'
#' Group and aggregate tip attributes by selected fields.
#'
#' @param x A `taijitree` object.
#' @param data Tip attribute table or file path, or `NULL` for joined data.
#' @param by Column containing tip labels.
#' @param vars Columns to summarize, or `NULL` for all nonkey columns.
#' @param rows Row grouping field.
#' @param cols Optional column grouping field.
#' @param group Optional grouping column.
#' @param values Value field, optional for counts and proportions.
#' @param fun Statistic, `"count"`, `"prop"`, `"mean"`, `"median"`, `"sd"`,
#'   `"min"`, `"max"`, `"sum"`, `"n"`, or `"missing"`.
#' @param filter List of conditions with `field`, `op`, and `value` entries.
#' @param sort List specifying the sort column `by` and descending flag `desc`.
#'
#' @return A data frame of grouped statistics with missing groups labeled
#'   `(missing)`.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |>
#'   adjust_collapse(tips = list(A = c("E", "O"))) |>
#'   clade_pivot()
#'
#' @export
clade_pivot <- function(x, data = NULL, by = NULL, vars = NULL, rows = "clade_id", cols = NULL, group = NULL,
                        values = NULL, fun = "count", filter = list(), sort = NULL) {
  check_taijitree(x)
  funs <- c("count", "prop", "mean", "median", "sd", "min", "max", "sum", "n", "missing")
  if (!is.character(fun) || length(fun) != 1L || !fun %in% funs) {
    stop("`fun` must be one of: ", paste(funs, collapse = ", "), ".", call. = FALSE)
  }
  if (!fun %in% c("count", "prop") && is.null(values)) stop("`", fun, "` needs `values`.", call. = FALSE)
  tree <- x$tree
  index <- clade_tree_index(tree)
  entries <- clade_entries(tree, clades_of(x), index)
  fields <- clade_fields(x, data, by, vars)
  field_of <- function(name) {
    if (is.null(fields[[name]])) stop("Unknown field: ", name, call. = FALSE)
    fields[[name]]
  }
  value_field <- if (!is.null(values)) field_of(values)
  uses_clade <- "clade_id" %in% c(rows, cols, group)
  level_of <- function(name) {
    if (is.null(name) || identical(name, "clade_id")) return(NULL)
    v <- field_of(name)$values
    function(tips) ifelse(is.na(v[tips]), clade_missing_level, as.character(v[tips]))
  }
  row_level <- level_of(rows)
  col_level <- level_of(cols)
  group_level <- level_of(group)
  keep <- rep(TRUE, index$n)
  for (cond in filter) {
    if (identical(cond$field, "clade_id")) {
      entries <- entries[clade_filter_pass(entries$clade_id, cond), , drop = FALSE]
    } else {
      keep <- keep & clade_filter_pass(field_of(cond$field)$values, cond)
    }
  }
  sets <- lapply(entries$node, function(v) {
    tips <- index$tips[index$lo[v]:index$hi[v]]
    tips[keep[tips]]
  })
  ranks <- integer(index$n)
  ranks[index$tips] <- seq_along(index$tips)
  all_tips <- unique(unlist(sets, use.names = FALSE))
  if (is.null(all_tips)) all_tips <- integer(0)
  all_tips <- all_tips[order(ranks[all_tips])]
  if (uses_clade) {
    tip <- unlist(sets, use.names = FALSE)
    if (is.null(tip)) tip <- integer(0)
    id <- rep(entries$clade_id, lengths(sets))
  } else {
    tip <- all_tips
    id <- rep(NA_character_, length(tip))
  }
  dim_of <- function(name, level) {
    if (is.null(name)) rep("", length(tip)) else if (is.null(level)) id else level(tip)
  }
  r <- dim_of(rows, row_level)
  g <- dim_of(group, group_level)
  k <- dim_of(cols, col_level)
  level_order <- function(name, values) {
    u <- unique(values)
    if (identical(name, "clade_id")) return(entries$clade_id[entries$clade_id %in% u])
    c(sort(setdiff(u, clade_missing_level), method = "radix"), intersect(u, clade_missing_level))
  }
  col_list <- if (is.null(cols)) "" else level_order(cols, k)
  row_keys <- unique(data.frame(g = g, r = r, stringsAsFactors = FALSE))
  group_rank <- if (is.null(group)) rep(1L, nrow(row_keys)) else match(row_keys$g, level_order(group, g))
  row_keys <- row_keys[order(group_rank, match(row_keys$r, level_order(rows, r))), , drop = FALSE]
  cell_tips <- split(tip, paste(g, r, k, sep = "\r"))
  counted <- function(tips) if (is.null(value_field)) length(tips) else sum(!is.na(value_field$values[tips]))
  make_row <- function(lists) {
    denominator <- if (is.null(cols)) counted(all_tips) else {
      sum(vapply(seq_along(col_list), function(j) {
        if (identical(col_list[j], clade_missing_level)) 0L else as.integer(counted(lists[[j]]))
      }, integer(1)))
    }
    vapply(seq_along(col_list), function(j) {
      as.numeric(clade_cell(fun, lists[[j]], value_field, denominator, col_list[j]))
    }, numeric(1))
  }
  body <- lapply(seq_len(nrow(row_keys)), function(i) {
    make_row(lapply(col_list, function(cl) {
      hit <- cell_tips[[paste(row_keys$g[i], row_keys$r[i], cl, sep = "\r")]]
      if (is.null(hit)) integer(0) else hit
    }))
  })
  total <- make_row(lapply(col_list, function(cl) {
    if (is.null(cols)) all_tips else if (is.null(col_level)) integer(0) else all_tips[col_level(all_tips) == cl]
  }))
  value_names <- if (is.null(cols)) fun else col_list
  matrix_of <- function(list_of_rows) {
    m <- matrix(unlist(list_of_rows), ncol = length(col_list), byrow = TRUE)
    colnames(m) <- value_names
    m
  }
  keys <- data.frame(row_keys$r, stringsAsFactors = FALSE)
  names(keys) <- rows
  if (!is.null(group)) {
    keys <- cbind(stats::setNames(data.frame(row_keys$g, stringsAsFactors = FALSE), group), keys)
  }
  out <- cbind(keys, as.data.frame(matrix_of(if (length(body)) body else list(rep(NA_real_, length(col_list))))[seq_along(body), , drop = FALSE],
                                   check.names = FALSE, stringsAsFactors = FALSE))
  rownames(out) <- NULL
  if (!is.null(sort)) {
    if (!sort$by %in% names(out)) stop("Unknown column: ", sort$by, call. = FALSE)
    column <- out[[sort$by]]
    rank <- if (is.numeric(column)) column else match(column, sort(unique(column), method = "radix"))
    if (isTRUE(sort$desc)) rank <- -rank
    out <- out[order(rank, na.last = TRUE), , drop = FALSE]
  }
  last <- out[0L, , drop = FALSE]
  last[1L, ] <- c(rep(list(clade_all_row), ncol(keys)), as.list(total))
  out <- rbind(out, last)
  rownames(out) <- NULL
  out
}
