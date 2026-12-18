# Configure a legend

Set visibility and display order for a mapped variable.

## Usage

``` r
adjust_legend_guide(x, field, show = TRUE, order = NULL)
```

## Arguments

- x:

  A `taijitree` object.

- field:

  Mapped variable identifying the legend.

- show:

  Whether to show the legend.

- order:

  Positive integer specifying legend order.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
  adjust_legend_guide("dN", show = FALSE)

```
