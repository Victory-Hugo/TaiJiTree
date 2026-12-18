# Inspect clades

List clades in tree order with their sizes and nesting relationships.

## Usage

``` r
clade_info(x)
```

## Arguments

- x:

  A `taijitree` object.

## Value

A data frame with `clade_id`, `node`, tip count `n_tips`, `state`,
`parent_id`, and nesting `depth`.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |>
  adjust_collapse(tips = list(A = c("E", "O"))) |>
  clade_info()
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.
#>   clade_id node n_tips     state parent_id depth
#> 1        A   23      2 collapsed      <NA>     0
```
