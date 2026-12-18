# Rotate or mirror a tree

Rotate or reflect the tree and its annotations together.

## Usage

``` r
adjust_tree_rotation(
  x,
  angle = 0,
  mirror = c("none", "horizontal", "vertical")
)
```

## Arguments

- x:

  A `taijitree` object.

- angle:

  Clockwise rotation in degrees.

- mirror:

  Reflection direction.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_tree_rotation(angle = 90)

```
