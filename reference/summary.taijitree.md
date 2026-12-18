# Summarize a phylogenetic tree

Print a summary of the tree and its annotations.

## Usage

``` r
# S3 method for class 'taijitree'
summary(object, ...)
```

## Arguments

- object:

  A `taijitree` object.

- ...:

  Unused.

## Value

`object`, invisibly.

## Examples

``` r
summary(taiji_example_codeml_tree |> taijitree())
#> ── taijitree ────────────────────────────────────
#>  tips: 15   internal nodes: 13   layout: rectangular
#>  branch length: from tree   join keys: node, label
#> ┌──────┬───────┬───────────────┐
#> │ node │ label │ branch.length │
#> ├──────┼───────┼───────────────┤
#> │ 1    │ K     │ 0.082         │
#> │ 2    │ N     │ 0.062         │
#> │ 3    │ D     │ 0.082         │
#> │ 4    │ L     │ 0.006         │
#> │ 5    │ J     │ 0.014         │
#> └──────┴───────┴───────────────┘
#>  showing 5 of 28 nodes  (x/y/r/theta/isTip/parent hidden)
#>  annotation columns (8): t, N, S, dN_vs_dS, dN, dS, N_x_dN, S_x_dS
#>  ▶ Show all 28 nodes as taiji_nodes: node_info(name = "taiji_nodes", card = 3)
```
