# Remove selected clades

Delete entire clades and their descendant tips.

## Usage

``` r
remove_clade(x, node = NULL, tips = NULL, keep_collapse = TRUE)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- node:

  Internal node numbers of the input tree, excluding the root.

- tips:

  At least two tip labels identifying an MRCA, or a list of such
  vectors.

- keep_collapse:

  Whether to retain collapsed clades with at least two remaining tips.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> remove_clade(tips = c("E", "O")) |>
  add_tree()

```
