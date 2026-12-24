doc <- jsonlite::fromJSON(test_path("fixtures", "clades", "cases.json"), simplifyVector = FALSE)

chars <- function(x) as.character(unlist(x))
tips_below <- function(tree, node) {
  sort(ape::extract.clade(tree, node)$tip.label, method = "radix")
}
map_of <- function(rows) {
  data.frame(tip_label = vapply(rows, `[[`, "", 1L), clade_id = vapply(rows, `[[`, "", 2L), stringsAsFactors = FALSE)
}
with_clades <- function(tree, clades) {
  x <- taijitree(tree, verbose = FALSE)
  x$clades <- data.frame(
    id = vapply(clades, `[[`, "", "id"),
    node = vapply(clades, function(e) as.integer(ape::getMRCA(tree, chars(e$tips))), 1L),
    collapsed = vapply(clades, function(e) e$collapsed %||% TRUE, TRUE),
    stringsAsFactors = FALSE)
  x
}

for (case in doc$force) {
  test_that(paste("clade force:", case$name), {
    tree <- ape::read.tree(text = case$tree)
    x <- taijitree(tree, verbose = FALSE)
    if (!is.null(case$existing)) {
      x <- with_clades(tree, lapply(case$existing, function(e) c(e, list(collapsed = TRUE))))
    }
    strict <- match_clade_map(x, map_of(case$map))
    expect_setequal(unique(strict$conflicts$type), chars(case$strictConflicts))
    r <- match_clade_map(x, map_of(case$map), force = TRUE)
    expect_equal(r$ok, case$ok)
    expect_setequal(unique(r$conflicts$type), chars(case$conflicts))
    expect_equal(r$clades$id, vapply(case$clades, `[[`, "", "id"))
    for (i in seq_along(case$clades)) {
      w <- case$clades[[i]]
      expect_equal(tips_below(tree, r$clades$node[i]), chars(w$tips))
      expect_equal(c(r$clades$source[i], r$clades$matched[i], r$clades$extra[i]), c(w$source, w$matched, w$extra))
    }
    expect_equal(r$merges$id, rep(vapply(case$merges, `[[`, "", "id"), lengths(lapply(case$merges, `[[`, "from"))))
    expect_equal(r$merges$from, chars(lapply(case$merges, `[[`, "from")))
    expect_equal(r$renames$from, chars(lapply(case$renames, `[[`, "from")))
    expect_equal(r$renames$to, chars(lapply(case$renames, `[[`, "to")))
    if (!is.null(case$reused)) expect_equal(r$clades$id[r$clades$reused], chars(case$reused))
  })
}

test_that("adjust_collapse(force = TRUE) applies the settled clades", {
  tree <- ape::read.tree(text = doc$force[[1]]$tree)
  map <- map_of(doc$force[[1]]$map)
  x <- taijitree(tree, verbose = FALSE)
  expect_error(adjust_collapse(x, map), class = "clade_conflict")
  p <- adjust_collapse(x, map, force = TRUE)
  expect_equal(clade_info(p)$clade_id, "A_merged")
  expect_equal(p$clade_report$merges$from, c("A", "B"))
})

for (case in doc$match) {
  test_that(paste("clade match:", case$name), {
    tree <- ape::read.tree(text = case$tree)
    x <- taijitree(tree, verbose = FALSE)
    if (!is.null(case$existing)) {
      x <- with_clades(tree, lapply(case$existing, function(e) c(e, list(collapsed = TRUE))))
    }
    r <- match_clade_map(x, map_of(case$map))
    expect_equal(r$ok, case$ok)
    expect_setequal(unique(r$conflicts$type), chars(case$conflicts))
    if (!is.null(case$clades)) {
      got <- r$clades[order(r$clades$id, method = "radix"), , drop = FALSE]
      want <- case$clades[order(vapply(case$clades, `[[`, "", "id"), method = "radix")]
      expect_equal(got$id, vapply(want, `[[`, "", "id"))
      for (i in seq_along(want)) {
        w <- want[[i]]
        expect_equal(tips_below(tree, got$node[i]), chars(w$tips))
        expect_equal(got$source[i], w$source)
        expect_equal(got$matched[i], w$matched)
        expect_equal(got$covered[i], w$covered)
        expect_equal(got$extra[i], w$extra)
        expect_equal(got$root[i], w$root)
        expect_equal(sort(got$unmatched[[i]], method = "radix"), chars(w$unmatched))
      }
    }
    if (!is.null(case$skipped)) {
      expect_equal(r$skipped$id, as.character(vapply(case$skipped, `[[`, "", "id")))
      expect_equal(r$skipped$reason, as.character(vapply(case$skipped, `[[`, "", "reason")))
      for (i in seq_along(case$skipped)) {
        if (!is.null(case$skipped[[i]]$tip)) expect_equal(r$skipped$tip[i], case$skipped[[i]]$tip)
      }
    }
    for (key in names(case$totals)) expect_equal(r$totals[[key]], case$totals[[key]], label = key)
    if (!is.null(case$reused)) expect_equal(r$clades$id[r$clades$reused], chars(case$reused))
    expect_equal(r$unrooted, isTRUE(case$unrooted))
  })
}

for (case in doc$inherit) {
  test_that(paste("clades carry over:", case$name), {
    tree <- ape::read.tree(text = case$tree)
    x <- with_clades(tree, case$clades)
    out <- if (!is.null(case$remove)) {
      remove_tip(x, chars(case$remove))
    } else if (!is.null(case$keep)) {
      remove_tip_except(x, chars(case$keep))
    } else {
      adjust_prune(x, tips = chars(case$prune))
    }
    info <- clade_info(out)
    expect_equal(info$clade_id, as.character(vapply(case$expect, `[[`, "", "id")))
    expect_equal(info$state, as.character(vapply(case$expect, `[[`, "", "state")))
    for (i in seq_along(case$expect)) {
      expect_equal(tips_below(out$tree, node_index_of(out, info$node[i])), chars(case$expect[[i]]$tips))
    }
    dropped <- out$clade_dropped
    expect_equal(if (is.null(dropped)) character(0) else dropped$id, as.character(vapply(case$dropped, `[[`, "", "id")))
    if (length(case$dropped) > 0L) {
      expect_equal(dropped$reason, vapply(case$dropped, `[[`, "", "reason"))
      for (i in seq_along(case$dropped)) {
        if (!is.null(case$dropped[[i]]$tip)) expect_equal(dropped$tip[i], case$dropped[[i]]$tip)
        if (!is.null(case$dropped[[i]]$into)) expect_equal(dropped$into[i], case$dropped[[i]]$into)
      }
    }
    if (!is.null(case$memory)) expect_equal(out$clades$id[!out$clades$collapsed], chars(case$memory))
  })
}

stats_fixture <- function() {
  s <- doc$stats
  tree <- ape::read.tree(text = s$tree)
  list(x = with_clades(tree, s$clades),
       data = utils::read.delim(text = s$data, na.strings = c("", "NA"), check.names = FALSE, stringsAsFactors = FALSE))
}

expect_table <- function(got, columns, rows) {
  expect_equal(names(got), chars(columns))
  expect_equal(nrow(got), length(rows))
  for (i in seq_along(rows)) {
    for (j in seq_along(rows[[i]])) {
      want <- rows[[i]][[j]]
      have <- got[[j]][i]
      label <- paste(names(got)[j], "/", rows[[i]][[1]])
      if (is.null(want)) {
        expect_true(is.na(have), label = label)
      } else if (is.numeric(want)) {
        expect_equal(as.numeric(have), want, tolerance = 1e-9, label = label)
      } else {
        expect_equal(as.character(have), want, label = label)
      }
    }
  }
}

test_that("clade summary: counts, shares, missing values and statistics", {
  f <- stats_fixture()
  expect_table(clade_summary(f$x, f$data), doc$stats$summary$columns, doc$stats$summary$rows)
})

for (p in doc$stats$pivots) {
  test_that(paste("clade pivot:", p$name), {
    f <- stats_fixture()
    args <- c(list(f$x, f$data), p$spec)
    expect_table(do.call(clade_pivot, args), p$columns, p$rows)
  })
}

test_that("a collapsed clade is drawn from tips of the current tree, also on another tree", {
  a <- ape::read.tree(text = "((A:1,B:1,C:1,D:1,E:1):1,(u:1,v:1):1);")
  b <- ape::read.tree(text = "(((B:1,F:1):1,(C:1,G:1):1,D:1):1,(x:1,y:1):1);")
  pa <- taijitree(a, verbose = FALSE) |> adjust_collapse(tips = list(Clade_1 = c("A", "E")))
  file <- tempfile(fileext = ".tsv")
  on.exit(unlink(file))
  write_clade_map(pa, file)
  pb <- taijitree(b, verbose = FALSE) |> adjust_collapse(file)
  r <- pb$clade_report
  expect_equal(r$clades$id, "Clade_1")
  expect_equal(c(r$clades$source, r$clades$matched, r$clades$covered, r$clades$extra), c(5L, 3L, 5L, 2L))
  expect_setequal(r$unmatched, c("A", "E"))
  drawn <- suppressMessages(add_rectangular_tree(pb))
  expect_setequal(ape::extract.clade(b, drawn$collapse_state$nodes)$tip.label, c("B", "C", "D", "F", "G"))
  expect_equal(clade_map(pb)$clade_id, c(rep("Clade_1", 5L), "", ""))
  expect_equal(clade_map(pb)$tip_label, b$tip.label)
})

test_that("a conflict stops the whole table and changes nothing", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE) |> adjust_collapse(tips = list(keep = c("f", "g")))
  bad <- data.frame(tip_label = c("a", "c", "b", "d"), clade_id = c("A", "A", "B", "B"))
  err <- expect_error(adjust_collapse(x, bad), "one MRCA", class = "clade_conflict")
  expect_equal(err$report$conflicts$type, "sameMrca")
  expect_equal(clade_info(x)$clade_id, "keep")
})

test_that("applying a table again changes nothing", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  map <- data.frame(tip_label = c("a", "b", "f", "g"), clade_id = c("C1", "C1", "C2", "C2"))
  once <- taijitree(tree, verbose = FALSE) |> adjust_collapse(map)
  twice <- adjust_collapse(once, map)
  expect_equal(twice$clades, once$clades)
  expect_true(all(twice$clade_report$clades$reused))
})

test_that("clade IDs: automatic numbers, renaming, duplicates and state", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE) |> adjust_collapse(tips = list(Clade_7 = c("a", "b")))
  x <- adjust_collapse(x, tips = list(c("f", "g")))
  expect_setequal(clade_info(x)$clade_id, c("Clade_7", "Clade_8"))
  renamed <- adjust_clade(x, "Clade_7", new_id = "Lineage A")
  expect_setequal(clade_info(renamed)$clade_id, c("Lineage A", "Clade_8"))
  expect_equal(renamed$clades$node, x$clades$node)
  expect_error(adjust_clade(x, "Clade_7", new_id = "Clade_8"), "already used")
  expect_error(adjust_clade(x, "Clade_7", new_id = " "), "not a valid")
  expect_error(adjust_clade(x, "nope", new_id = "z"), "not a clade")
  open <- adjust_clade(x, "Clade_7", collapsed = FALSE)
  expect_equal(clade_info(open)$clade_id, "Clade_8")
  again <- adjust_clade(open, "Clade_7", collapsed = TRUE)
  expect_setequal(clade_info(again)$clade_id, c("Clade_7", "Clade_8"))
})

test_that("nested clades: the outer one is drawn, the inner one keeps its state", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE) |>
    adjust_collapse(tips = list(outer = c("a", "c"), inner = c("d", "e")))
  info <- clade_info(x)
  expect_equal(info$clade_id, c("outer", "inner"))
  expect_equal(info$state, c("collapsed", "nested"))
  expect_equal(info$parent_id, c(NA, "outer"))
  drawn <- suppressMessages(add_rectangular_tree(x))
  expect_equal(drawn$collapse_state$nodes, info$node[1])
  open <- adjust_clade(x, "outer", collapsed = FALSE)
  expect_equal(clade_info(open)$state, "collapsed")
  drawn <- suppressMessages(add_rectangular_tree(open))
  expect_equal(drawn$collapse_state$nodes, info$node[2])
})

test_that("keep_collapse = FALSE gives a tree without clades", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE) |> adjust_collapse(tips = list(C1 = c("a", "b")))
  expect_equal(nrow(clade_info(remove_tip(x, "h", keep_collapse = FALSE))), 0L)
  expect_equal(nrow(clade_info(adjust_prune(x, tips = c("a", "c"), keep_collapse = FALSE))), 0L)
  expect_error(remove_tip(x, "h", keep_collapse = NA), "keep_collapse")
})

test_that("carrying clades over keeps tips, branch lengths and node data", {
  tree <- ape::read.tree(text = "(((a:1,b:2):3,(c:4,(d:5,e:6):7):8):9,((f:10,g:11):12,h:13):14);")
  traits <- data.frame(label = tree$tip.label, v = seq_along(tree$tip.label))
  x <- taijitree(tree, verbose = FALSE) |>
    add_extra_data(traits, by = "label", quiet = TRUE) |>
    adjust_collapse(tips = list(C1 = c("c", "e")))
  out <- remove_tip(x, "d")
  plain <- remove_tip(taijitree(tree, verbose = FALSE), "d")
  expect_equal(out$tree$edge.length, plain$tree$edge.length)
  expect_equal(out$tree$tip.label, plain$tree$tip.label)
  expect_equal(out$node_data$v[match(node_id(out, seq_along(out$tree$tip.label)), out$node_data$node)],
               traits$v[match(out$tree$tip.label, traits$label)])
  expect_equal(tips_below(out$tree, node_index_of(out, clade_info(out)$node)), c("c", "e"))
})

test_that("files keep labels as text and can be read back in every format", {
  tree <- ape::read.tree(text = "((001:1,002:1):1,(1e5:1,(c,d:1):1):1);")
  x <- taijitree(tree, verbose = FALSE) |> adjust_collapse(tips = list(`Clade 1` = c("001", "002")))
  for (ext in c("csv", "tsv", "txt", "xlsx")) {
    file <- tempfile(fileext = paste0(".", ext))
    write_clade_map(x, file)
    back <- read_clade_map(file)
    expect_equal(back$tip_label, tree$tip.label, label = ext)
    expect_equal(back$clade_id, clade_map(x)$clade_id, label = ext)
    y <- taijitree(tree, verbose = FALSE) |> adjust_collapse(back)
    expect_equal(y$clades$node, x$clades$node, label = ext)
    unlink(file)
  }
  file <- tempfile(fileext = ".xlsx")
  write_clade_map(x, file)
  expect_equal(readxl::excel_sheets(file), c("Tip Mapping", "Clade Summary", "Pivot Table"))
  unlink(file)
})

test_that("read_clade_map() takes any column names and reports wrong ones", {
  file <- tempfile(fileext = ".tsv")
  writeLines(c("sample\tother\tgroup", "007\tx\tC1", "008\ty\tC1"), file)
  got <- read_clade_map(file, tip_col = "sample", clade_col = "group")
  expect_equal(got$tip_label, c("007", "008"))
  expect_equal(got$clade_id, c("C1", "C1"))
  expect_error(read_clade_map(file, tip_col = "nope"), "not a column")
  unlink(file)
  expect_error(read_clade_map("no-such-file.tsv"), "existing file")
})

test_that("the tree file writers do not see clades", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1);")
  plain <- suppressMessages(add_rectangular_tree(taijitree(tree, verbose = FALSE), show_all_tip = TRUE))
  x <- suppressMessages(add_rectangular_tree(taijitree(tree, verbose = FALSE) |> adjust_collapse(tips = list(C = c("a", "b")))))
  expect_null(plain$clades)
  expect_equal(x$tree$edge, plain$tree$edge)
  expect_equal(x$tree$edge.length, plain$tree$edge.length)
})

test_that("clades are drawn in every layout and with ladderized trees", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE) |>
    adjust_collapse(tips = list(outer = c("a", "c"), inner = c("d", "e"), other = c("f", "g")))
  for (draw in list(add_rectangular_tree, add_slanted_tree, add_dendrogram_tree, add_ellipse_tree,
                    add_roundrect_tree, add_circular_tree, add_fan_tree, add_radial_tree,
                    add_inward_circular_tree, add_ape_tree)) {
    drawn <- suppressMessages(draw(x))
    expect_equal(sort(drawn$collapse_state$nodes), sort(clade_info(x)$node[clade_info(x)$state == "collapsed"]))
    expect_equal(length(unique(drawn$collapse_data$group)), 2L)
    expect_false(any(c("a", "b", "c", "d", "e", "f", "g") %in% drawn$tip_pos$label))
  }
  flipped <- suppressMessages(add_rectangular_tree(x, ladderize = TRUE, right = TRUE))
  expect_equal(sort(flipped$collapse_state$nodes), sort(clade_info(x)$node[clade_info(x)$state == "collapsed"]))
  expect_equal(flipped$tip_pos$label, "h")
  drawn <- suppressMessages(add_rectangular_tree(x))
  expect_equal(clade_info(drawn)$clade_id, c("outer", "inner", "other"))
  expect_equal(clade_map(drawn)$clade_id, c("outer", "outer", "outer", "inner", "inner", "other", "other", ""))
})

test_that("a drawn tree collapsed by collapse_nodes has clades that carry over", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  node <- as.integer(ape::getMRCA(tree, c("d", "e")))
  drawn <- suppressMessages(add_rectangular_tree(taijitree(tree, verbose = FALSE), collapse_nodes = node))
  expect_equal(clade_info(drawn)$clade_id, "Clade_1")
  sub <- adjust_prune(drawn, tips = c("a", "c"))
  expect_equal(clade_info(sub)$clade_id, "Clade_1")
  expect_equal(tips_below(sub$tree, node_index_of(sub, clade_info(sub)$node)), c("d", "e"))
})

test_that("clades reach the widget data and survive a re-rooting of unchanged clades", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE) |>
    adjust_collapse(tips = list(outer = c("a", "c"), inner = c("d", "e")))
  drawn <- suppressMessages(add_rectangular_tree(x))
  data <- webgl_widget_data(drawn, "drawn")
  expect_equal(vapply(data$clades, function(c) c$id, ""), c("outer", "inner"))
  expect_equal(unlist(data$collapse_nodes), clade_info(x)$node[1])
  moved <- adjust_reroot(taijitree(tree, verbose = FALSE) |> adjust_collapse(tips = list(inner = c("d", "e"))),
                         tips = c("f", "g"))
  expect_equal(tips_below(moved$tree, node_index_of(moved, clade_info(moved)$node)), c("d", "e"))
})

test_that("the configuration of Studio restores clades in R", {
  tree <- ape::read.tree(text = "(((a:1,b:1):1,(c:1,(d:1,e:1):1):1):1,((f:1,g:1):1,h:2):1);")
  x <- taijitree(tree, verbose = FALSE)
  outer <- as.integer(ape::getMRCA(tree, c("a", "c")))
  inner <- as.integer(ape::getMRCA(tree, c("d", "e")))
  config <- list(
    version = 5L, nodeRefs = "id", source = list(kind = "widget", ladderize = FALSE, right = FALSE, reroots = list()),
    layout = "rectangular", openAngle = 15, lineWidth = "auto", branchLength = list(mode = "tree"),
    collapse = list(nodes = list(outer), shape = "max", isosceles = FALSE,
                    style = list(fill = "#D9D9D9", border = "#7F7F7F", alpha = 0.8), styleExplicit = list(),
                    height = list(rel = 1),
                    clades = list(list(ref = outer, id = "O", collapsed = TRUE),
                                  list(ref = inner, id = "I", collapsed = TRUE))),
    layers = list(list(id = "tree", type = "tree")))
  out <- suppressMessages(apply_webgl_config(x, config))
  expect_equal(clade_info(out)$clade_id, c("O", "I"))
  expect_equal(clade_info(out)$state, c("collapsed", "nested"))
  expect_equal(out$collapse_state$nodes, outer)
})

test_that("a table with sample colours and data columns from Studio reads by column name", {
  tree <- ape::read.tree(text = "((a:1,b:1):1,(c:1,d:1):1,e:2);")
  file <- tempfile(fileext = ".tsv")
  writeLines(enc2utf8(c("tip_label\tclade_id\tcolor_hex\tethnicity\tclade_fill",
                        "a\tK\t#E64B35\t藏族\t#123456", "b\tK\t#4DBBD5\t彝族\t#123456",
                        "c\t\t#00A087\t汉族\t", "d\t\t#00A087\t\t", "e\t\t#E64B35\t藏族\t")), file, useBytes = TRUE)
  map <- read_clade_map(file)
  expect_equal(map$clade_id, c("K", "K", "", "", ""))
  p <- taijitree(tree, verbose = FALSE) |> adjust_collapse(map = file)
  expect_equal(clade_info(p)$clade_id, "K")
  raw <- utils::read.delim(file, colClasses = "character", na.strings = character(0), encoding = "UTF-8")
  colored <- adjust_clade_color(p, tips = as.list(raw$tip_label), color = raw$color_hex)
  eff <- clade_color_values(colored)
  expect_equal(unname(eff[match(raw$tip_label, tree$tip.label)]), raw$color_hex)
})

test_that("match_clade_map() reports node numbers of the input tree after an edit", {
  set.seed(2)
  p <- taijitree(ape::rtree(12), verbose = FALSE) |> remove_tip("t1")
  tips <- p$tree$tip.label[1:3]
  map <- data.frame(tip_label = tips, clade_id = "A")
  expected <- node_id(p, ape::getMRCA(p$tree, tips))
  expect_identical(match_clade_map(p, map)$clades$node, expected)
  q <- adjust_collapse(p, map)
  expect_identical(clade_info(q)$node, expected)
  expect_identical(q$clade_report$clades$node, expected)
})
