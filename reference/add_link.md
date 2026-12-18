# Link tips or nodes

Connect pairs of tips or nodes with straight or curved lines.

## Usage

``` r
add_link(
  x,
  begin,
  end,
  curve = 0.5,
  smooth = 1,
  direction = c("auto", "outward", "inward"),
  color = "black",
  linewidth = 0.5,
  alpha = 1,
  type = 1,
  ...
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- begin:

  Endpoint specified by tip label or node number.

- end:

  Endpoint specified by tip label or node number.

- curve:

  Curvature, with zero producing straight lines.

- smooth:

  Number of control points per curve.

- direction:

  Curve direction in polar layouts.

- color:

  Line color.

- linewidth:

  Line width.

- alpha:

  Opacity between 0 and 1.

- type:

  Numeric or named line type.

- ...:

  Additional line styling arguments.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_link("E", "F")

```
