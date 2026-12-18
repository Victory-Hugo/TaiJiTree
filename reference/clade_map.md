# List tip assignments

Match tips to their assigned clade IDs.

## Usage

``` r
clade_map(x)
```

## Arguments

- x:

  A `taijitree` object.

## Value

A data frame with `tip_label` and `clade_id` columns.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |>
  adjust_collapse(tips = list(A = c("E", "O"))) |>
  clade_map()
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.
#>    tip_label clade_id
#> 1          K         
#> 2          N         
#> 3          D         
#> 4          L         
#> 5          J         
#> 6          G         
#> 7          C         
#> 8          E        A
#> 9          O        A
#> 10         H         
#> 11         I         
#> 12         B         
#> 13         A         
#> 14         F         
#> 15         M         
```
