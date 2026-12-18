# Get the node table of a tree

Return one row per node with its topology, branch length, and all
annotation columns, including those joined by
[`add_extra_data()`](add_extra_data.md).

## Usage

``` r
node_info(x = NULL, name = NULL, envir = globalenv(), card = NULL)
```

## Arguments

- x:

  A `taijitree` object. If omitted, the tree of `card`, or else of the
  most recently printed overview, is used.

- name:

  Optional variable name. When given, the table is also stored under
  this name in `envir`, so it appears in the Environment pane of RStudio
  or the Variables pane of Positron. An existing variable is replaced
  only if it holds a table stored by a previous call and has not been
  changed since; otherwise a numbered name such as `taiji_nodes_2` is
  used.

- envir:

  Environment to store the table in when `name` is given.

- card:

  Number of a printed overview, as used by the link on its last line.
  The latest 10 overviews are kept.

## Value

A data frame with columns `node`, `parent`, `label`, `branch.length`,
`isTip`, and the annotation columns, one row per node in node order.
`branch.length` is the length used for drawing, so it follows the
`branch.length` argument of [`taijitree()`](taijitree.md). Returned
invisibly when `name` is given.

## Examples

``` r
p <- taijitree(taiji_example_codeml_tree, verbose = FALSE)
head(node_info(p))
#>   node parent label branch.length isTip     t      N     S dN_vs_dS     dN
#> 1    1     16     K      0.081785  TRUE 0.082 1514.9 633.1   0.0224 0.0020
#> 2    2     16     N      0.062341  TRUE 0.062 1514.9 633.1   0.0095 0.0007
#> 3    3     17     D      0.082021  TRUE 0.082 1514.9 633.1   0.0385 0.0033
#> 4    4     18     L      0.005508  TRUE 0.006 1514.9 633.1   0.0001 0.0000
#> 5    5     19     J      0.013996  TRUE 0.014 1514.9 633.1   0.0457 0.0007
#> 6    6     20     G      0.045746  TRUE 0.046 1514.9 633.1   0.1621 0.0060
#>       dS N_x_dN S_x_dS
#> 1 0.0878    3.0   55.6
#> 2 0.0689    1.0   43.6
#> 3 0.0849    5.0   53.8
#> 4 0.0062    0.0    3.9
#> 5 0.0143    1.0    9.0
#> 6 0.0373    9.2   23.6
```
