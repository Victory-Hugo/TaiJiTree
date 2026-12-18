# Mark internal nodes

Draw point symbols at internal nodes.

## Usage

``` r
add_node_points(
  x,
  size = "auto",
  color = "black",
  shape = "dot",
  palette = NULL,
  na_color = NULL,
  ...,
  data = NULL
)
```

## Arguments

- x:

  A `taijitree` object.

- size:

  Point size or `"auto"` to scale by tip count.

- color:

  Color or an annotation column.

- shape:

  Numeric or named point shape.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional point styling arguments.

- data:

  A row selector such as [`filter_rows()`](filter_rows.md) choosing
  which of the layer's rows to draw, or `NULL` for all of them.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_node_points()

```
