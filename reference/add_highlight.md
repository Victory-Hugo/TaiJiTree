# Highlight selected clades

Shade the area occupied by each selected clade.

## Usage

``` r
add_highlight(
  x,
  node,
  shape = c("auto", "rect", "encircle", "roundrect"),
  fill_color = "steelblue",
  border_color = NA,
  alpha = 0.5,
  linewidth = 0.5,
  linetype = 1,
  extend = 0,
  extendto = NULL,
  gradient = FALSE,
  gradient_direction = c("right", "left", "top", "bottom", "rt", "tr"),
  gradient_length = 2,
  expand = 0,
  to_bottom = FALSE,
  ...
)
```

## Arguments

- x:

  A `taijitree` object.

- node:

  Node numbers identifying clades to highlight.

- shape:

  Highlight shape, with `"auto"` enclosing unrooted clades and using
  bands elsewhere.

- fill_color:

  Highlight fill color.

- border_color:

  Border color or `NA` for no border.

- alpha:

  Opacity between 0 and 1.

- linewidth:

  Line width.

- linetype:

  Numeric or named line type.

- extend:

  Extra distance beyond the outer edge.

- extendto:

  Absolute position of the outer edge.

- gradient:

  Whether to fade the fill to white.

- gradient_direction:

  Fade direction, `"right"`, `"left"`, `"top"`, or `"bottom"`.

- gradient_length:

  Number of gradient stops.

- expand:

  Nonnegative padding in tree layout units.

- to_bottom:

  Whether to place this layer behind existing layers.

- ...:

  Additional highlight styling arguments.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_highlight(node = 17)

```
