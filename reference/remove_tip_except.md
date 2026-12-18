# Keep selected tips

Remove all tips outside a specified set.

## Usage

``` r
remove_tip_except(x, tips, keep_collapse = TRUE)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- tips:

  At least two unique tip labels to retain.

- keep_collapse:

  Whether to retain collapsed clades with at least two remaining tips.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> remove_tip_except(c("E", "C", "A")) |>
  add_tree()

```
