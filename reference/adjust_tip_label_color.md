# Color selected tip labels

Set label colors for individual tips or entire clades.

## Usage

``` r
adjust_tip_label_color(
  x,
  label = NULL,
  node = NULL,
  tips = NULL,
  color = NULL,
  reset = FALSE
)
```

## Arguments

- x:

  A `taijitree` object.

- label:

  Exact tip labels.

- node:

  Internal node numbers.

- tips:

  Tip labels identifying an MRCA, or a list of such vectors.

- color:

  One color or one per selection, with `NULL` or `NA` clearing colors.

- reset:

  Whether to clear all colors when no selection is given.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_tip_labels() |>
  adjust_tip_label_color(label = "E", color = "red")

```
