# Collapse clades by tip membership

Group tips at their most recent common ancestor (MRCA).

## Usage

``` r
adjust_collapse(
  x,
  map = NULL,
  tips = NULL,
  tip_col = NULL,
  clade_col = NULL,
  force = FALSE
)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- map:

  Data frame or file path mapping tips to clade IDs.

- tips:

  Named list of tip label vectors identifying clades, used instead of
  `map`.

- tip_col:

  Column containing tip labels.

- clade_col:

  Column containing clade IDs.

- force:

  Whether to merge IDs sharing an MRCA and rename conflicting IDs.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> adjust_collapse(tips = list(A = c("E", "O"))) |>
  add_tree()
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.

```
