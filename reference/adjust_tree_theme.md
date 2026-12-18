# Set the tree theme

Control the panel background, axes, and text.

## Usage

``` r
adjust_tree_theme(
  x,
  preset = c("void", "tree2", "dendrogram"),
  bgcolor = "white",
  fgcolor = "black",
  fontsize = 7,
  ...
)
```

## Arguments

- x:

  A `taijitree` object.

- preset:

  Tree theme.

- bgcolor:

  Plot panel background color.

- fgcolor:

  Axis, tick, and text color.

- fontsize:

  Font size in points.

- ...:

  Additional theme settings.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_tree_theme("tree2")

```
