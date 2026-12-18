# Read a phylogenetic tree

Import a tree and available node annotations.

## Usage

``` r
taijiread_tree(file, format = "auto", tree_index = 1L, ...)
```

## Arguments

- file:

  Path to a tree or analysis file.

- format:

  Format name or `"auto"` to inspect file contents and extension.

- tree_index:

  One-based tree index in a file containing multiple trees.

- ...:

  Parser arguments, including companion files such as `mlcfile` or
  `ancseq`.

## Value

A `phylo` or `treedata` object.

## Examples

``` r
path <- tempfile(fileext = ".nwk")
writeLines("((A:1,B:1):1,C:2);", path)
taijiread_tree(path)
#> 
#> Phylogenetic tree with 3 tips and 2 internal nodes.
#> 
#> Tip labels:
#>   A, B, C
#> 
#> Rooted; includes branch length(s).
```
