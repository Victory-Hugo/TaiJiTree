# Edit a clade

Rename a clade or change its collapse state.

## Usage

``` r
adjust_clade(x, clade_id, new_id = NULL, collapsed = NULL)
```

## Arguments

- x:

  A `taijitree` object, without a tree layer when changing collapse
  state.

- clade_id:

  Existing clade ID.

- new_id:

  Replacement clade ID without surrounding whitespace or control
  characters.

- collapsed:

  Whether to collapse the clade, or `NULL` to retain its state.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |>
  adjust_collapse(tips = list(A = c("E", "O"))) |>
  adjust_clade("A", new_id = "B")
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.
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
#>  ▶ Show all 28 nodes as taiji_nodes: node_info(name = "taiji_nodes", card = 2)
```
