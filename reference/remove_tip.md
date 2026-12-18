# Remove selected tips

Delete tips by their original labels.

## Usage

``` r
remove_tip(x, tips, keep_collapse = TRUE)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- tips:

  Unique tip labels to remove, leaving at least two tips.

- keep_collapse:

  Whether to retain collapsed clades with at least two remaining tips.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> remove_tip("E") |> add_tree()

```
