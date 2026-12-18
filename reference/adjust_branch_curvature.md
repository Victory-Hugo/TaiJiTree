# Adjust branch curvature

Smooth branch corners in the tree layout.

## Usage

``` r
adjust_branch_curvature(x, curvature = 0)
```

## Arguments

- x:

  A `taijitree` object.

- curvature:

  Curvature between 0 and 1.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_branch_curvature(0.5)

```
