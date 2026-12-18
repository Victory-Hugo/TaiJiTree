# Color selected clades

Set branch colors for individual tips or entire clades.

## Usage

``` r
adjust_clade_color(x, node = NULL, tips = NULL, color = NULL, reset = FALSE)
```

## Arguments

- x:

  A `taijitree` object.

- node:

  Node numbers for clades or individual tips.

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
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_clade_color(tips = c("E", "O"), color = "red")

```
