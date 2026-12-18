# Resize the plot panel

Change physical dimensions of the tree plot panel.

## Usage

``` r
adjust_size(x, width = NULL, height = NULL, unit = NULL)
```

## Arguments

- x:

  A `taijitree` object.

- width:

  Panel width, `NULL` to retain it, or `NA` for flexible sizing.

- height:

  Panel height, `NULL` to retain it, or `NA` for flexible sizing.

- unit:

  Measurement unit or `NULL` to retain the current unit.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_size(width = 80)

```
