# Mark the root

Draw point symbols at the root.

## Usage

``` r
add_root_point(
  x,
  size = "auto",
  color = "black",
  shape = "dot",
  palette = NULL,
  na_color = NULL,
  ...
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

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_root_point()

```
