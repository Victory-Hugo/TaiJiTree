# Position plot legends

Place legends around the plot panel and adjust their offsets.

## Usage

``` r
adjust_legend_position(
  x,
  position = "right",
  hjust = 0,
  vjust = 0,
  relative = c(0, 0)
)
```

## Arguments

- x:

  A `taijitree` object.

- position:

  Legend location, `"right"`, `"left"`, `"top"`, `"bottom"`, or
  `"none"`.

- hjust:

  Horizontal shift in millimeters, positive to the right.

- vjust:

  Vertical shift in millimeters, positive upward.

- relative:

  Horizontal and vertical shifts as fractions of panel width and height.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
  adjust_legend_position("bottom")

```
