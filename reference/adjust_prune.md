# Extract a subtree

Keep the descendants of one internal node and discard existing plot
layers.

## Usage

``` r
adjust_prune(x, node = NULL, tips = NULL, keep_collapse = TRUE)
```

## Arguments

- x:

  A `taijitree` object.

- node:

  Internal node number of the subtree root in the input tree.

- tips:

  Tip labels identifying the most recent common ancestor (MRCA).

- keep_collapse:

  Whether to retain collapsed clades among surviving tips.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> adjust_prune(tips = c("E", "F")) |>
  add_tree()

```
