# Highlight two sister clades

Highlight the two groups descending from a binary internal node.

## Usage

``` r
add_balance_highlight(
  x,
  node,
  fill_color = "steelblue",
  border_color = "white",
  alpha = 0.5,
  linewidth = 0.5,
  linetype = 1,
  extend = 0,
  extendto = NULL,
  expand = 0,
  to_bottom = FALSE,
  ...
)
```

## Arguments

- x:

  A `taijitree` object.

- node:

  Number of an internal node with exactly two children.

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
  add_balance_highlight(node = 21)

```
