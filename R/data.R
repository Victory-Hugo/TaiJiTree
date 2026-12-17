#' Explore an annotated codeml tree
#'
#' Inspect substitution estimates for a phylogenetic tree with 15 tips.
#'
#' @format A `treedata` object with node annotations `t`, `N`, `S`,
#'   `dN_vs_dS`, `dN`, `dS`, `N_x_dN`, and `S_x_dS`.
#' @source PAML codeml output (`mlc`).
#' @examples
#' Example_tree |> taijitree() |> add_tree(color = "dN")
"Example_tree"

#' Plot the codeml example tree
#'
#' Explore substitution estimates for 15 tips and their ancestral branches.
#'
#' @format A `treedata` object with 27 annotated branches. The fields
#'   `t`, `N`, `S`, `dN_vs_dS`, `dN`, `dS`, `N_x_dN`, and `S_x_dS` follow
#'   the node numbering of `codeml_tree.nwk`.
#' @source PAML codeml output (`mlc`).
#' @examples
#' taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN)
"taiji_example_codeml_tree"

#' Plot the tree of life
#'
#' Explore a ribosomal protein tree with 1,500 tips.
#'
#' @format A `treedata` object with tip fields `domain`, `phylum`, `class`,
#'   `major_phylum`, `root_to_tip`, and `terminal_length`.
#' @source Hug et al. (2016), Supplementary Dataset 2, \doi{10.1038/nmicrobiol.2016.48}.
#'   Pruned to 1,500 tips under CC BY 4.0.
#' @examples
#' taiji_example_life_tree |> taijitree() |> add_fan_tree(color = domain)
"taiji_example_life_tree"

#' Explore the GTDB bacterial tree
#'
#' Inspect the complete bacterial representative tree from GTDB release 232.
#'
#' @format A `treedata` object with 189,801 tips. Tip labels are genome
#'   accessions. Tip annotations give `domain`, `phylum`, `class`, `order`,
#'   `family`, `genus`, and `species` without rank prefixes.
#' @source [Genome Taxonomy Database, release 232.0](https://data.gtdb.ecogenomic.org/releases/release232/232.0/).
#'   The bac120 tree and matched classification data are licensed under CC BY-SA 4.0.
#' @examples
#' x <- taiji_example_GTDB_tree |> taijitree(verbose = FALSE)
#' head(x$layout_data$phylum)
"taiji_example_GTDB_tree"
