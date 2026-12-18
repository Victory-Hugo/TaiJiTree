# Style plot legends

Adjust legend font size and spacing.

## Usage

``` r
adjust_legend_style(x, text_size = NULL, spacing = NULL)
```

## Arguments

- x:

  A `taijitree` object.

- text_size:

  Legend font size in points.

- spacing:

  Space between legends in points.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
  adjust_legend_style(text_size = 10)

```
