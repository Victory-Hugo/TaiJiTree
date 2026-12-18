# Draw node intervals

Draw interval bars along the branch length axis.

## Usage

``` r
add_node_range(
  x,
  range,
  center = "auto",
  color = "#0072b2",
  linewidth = 1,
  alpha = 0.5,
  palette = NULL,
  na_color = NULL,
  ...
)
```

## Arguments

- x:

  A rooted `taijitree` plot with original branch lengths.

- range:

  Unquoted annotation column containing pairs of interval bounds.

- center:

  Numeric column to anchor at each node or `"auto"` for interval
  midpoints.

- color:

  Color or an annotation column.

- linewidth:

  Line width.

- alpha:

  Opacity between 0 and 1.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional interval line styling arguments.

## Value

A `taijitree` object.

## Examples

``` r
d <- data.frame(node = 1:28)
d$bounds <- rep(list(c(0.1, 0.2)), nrow(d))
taiji_example_codeml_tree |> taijitree() |> add_extra_data(d, by = "node") |> add_tree() |>
  add_node_range(bounds)

```
