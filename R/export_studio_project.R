#' Export a Studio project
#'
#' Save a tree plot or figure for editing in TaiJiTree Studio.
#'
#' @param x A drawn `taijitree` plot or a `taijifigure` with a tree first.
#' @param file Project path, typically ending in `.taijitree.gz`.
#' @param tree_expr Tree expression as text for exported R code.
#'
#' @return A character vector of unsupported settings, invisibly.
#'
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree() |>
#'   export_studio_project(tempfile(fileext = ".taijitree.gz"))
#'
#' @export
export_studio_project <- function(x, file, tree_expr = NULL) {
  if (inherits(x, "taijifigure")) {
    project <- figure_project(x, tree_expr %||% paste(deparse(substitute(x), width.cutoff = 500L), collapse = " "))
    issues <- unlist(lapply(project$panels, function(p) if (length(p$project$issues) && !identical(p$type, "map")) paste0(p$id, ": ", p$project$issues)))
    issues <- as.character(issues)
    write_studio_project(project, file, issues)
    return(invisible(issues))
  }
  check_taijitree(x)
  if (!requireNamespace("jsonlite", quietly = TRUE)) {
    stop("`export_studio_project()` needs the 'jsonlite' package.", call. = FALSE)
  }
  if (!isTRUE(x$has_tree)) {
    stop("`x` has no tree layer yet; add one with an `add_*_tree()` function.", call. = FALSE)
  }
  if (!is.character(file) || length(file) != 1L || is.na(file) || !nzchar(file)) {
    stop("`file` must be a single file path.", call. = FALSE)
  }
  if (!x$layout %in% c(webgl_layouts, "equal_angle")) {
    stop("The '", x$layout, "' layout cannot be opened in TaiJiTree Studio; use one of: ",
         paste(webgl_layouts, collapse = ", "), ".", call. = FALSE)
  }
  if (is.null(tree_expr)) tree_expr <- webgl_tree_expr(substitute(x), x)
  data <- webgl_widget_data(x, tree_expr)
  issues <- studio_project_issues(x)
  project <- list(
    format = "taijitree-studio-project", version = 2L, minReader = 2L, kind = "r-plot",
    created = format(Sys.time(), "%Y-%m-%dT%H:%M:%SZ", tz = "UTC"),
    writer = paste("TaiJiTree", utils::packageVersion(utils::packageName())),
    plot = data, issues = I(issues)
  )
  write_studio_project(project, file, issues)
  invisible(issues)
}

write_studio_project <- function(project, file, issues) {
  if (!requireNamespace("jsonlite", quietly = TRUE)) {
    stop("`export_studio_project()` needs the 'jsonlite' package.", call. = FALSE)
  }
  if (!is.character(file) || length(file) != 1L || is.na(file) || !nzchar(file)) {
    stop("`file` must be a single file path.", call. = FALSE)
  }
  json <- jsonlite::toJSON(project, dataframe = "columns", null = "null", na = "null",
                           auto_unbox = TRUE, digits = 17, use_signif = TRUE, force = TRUE,
                           rownames = FALSE, keep_vec_names = TRUE)
  con <- gzfile(file, "wb")
  on.exit(close(con))
  writeBin(charToRaw(enc2utf8(as.character(json))), con)
  if (length(issues) > 0L) {
    warning("Not represented in the studio project:\n", paste0("* ", issues, collapse = "\n"), call. = FALSE)
  }
}

# Settings of `x` that the studio project does not carry; they are written into the project and shown when it opens.
studio_project_issues <- function(x) {
  out <- character(0)
  if (identical(x$layout, "equal_angle")) out <- c(out, "layout \"equal_angle\" is opened as \"ape\"")
  extra <- setdiff(x$theme_params$elements, c("legend.text", "legend.title", "legend.background", "legend.key"))
  if (length(extra) > 0L) out <- c(out, paste0("adjust_tree_theme() elements: ", paste(extra, collapse = ", ")))
  if (isTRUE(x$legend_title_unscoped)) out <- c(out, "adjust_legend_title() without `field`")
  family <- x$font$family
  if (!is.null(family) && !family %in% c("sans", "serif", "mono")) out <- c(out, paste0("adjust_font(family = \"", family, "\")"))
  for (l in x$layers) {
    family <- l$params$family
    if (!is.null(family) && !family %in% c("sans", "serif", "mono")) {
      out <- c(out, paste0(layer_fn_name(l$type), "(font_family = \"", family, "\")"))
    }
  }
  dots <- names(x$branch_draw$dots)
  if (length(x$branch_draw$dots) > 0L) out <- c(out, paste0("tree layer arguments passed through `...`: ", paste(dots, collapse = ", ")))
  if (is.character(x$branch_length_spec) && !x$branch_length_spec %in% c("branch.length", "none")) {
    if (is.null(x$source_tree) || !identical(unname(x$source_tree$edge), unname(x$tree$edge))) {
      out <- c(out, paste0("branch.length = \"", x$branch_length_spec, "\" without the source tree"))
    }
  }
  unknown <- setdiff(vapply(x$layers, `[[`, "", "type"), c("tree", studio_layer_types, webgl_table_types))
  if (length(unknown) > 0L) out <- c(out, paste0("layers: ", paste(unique(unknown), collapse = ", ")))
  unique(out)
}

studio_layer_types <- c("highlight", "balance_highlight", "clade_label", "tip_labels", "annotation_text", "link",
                        "node_range", "tip_points", "node_points", "root_point", "tip_point_lines", "node_labels",
                        "branch_lengths", "root_edge", "scale_grid", "scale_bar")

layer_fn_name <- function(type) {
  if (identical(type, "extra_line")) "add_extra_tip_connect_line" else paste0("add_", type)
}
