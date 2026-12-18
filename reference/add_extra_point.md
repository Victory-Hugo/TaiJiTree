# Plot tip values as points

Position points by numeric value in an outer annotation track.

## Usage

``` r
add_extra_point(
  x,
  value,
  data = NULL,
  by = NULL,
  color = "black",
  size = 1.5,
  size_range = c(1, 5),
  shape = "dot",
  palette = NULL,
  limits = NULL,
  na_color = "grey90",
  track = NULL,
  width = NULL,
  gap = NULL,
  alpha = 1,
  axis = FALSE,
  grid = FALSE,
  legend = TRUE
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- value:

  Numeric value column.

- data:

  Data frame matched to tips, or `NULL` for previously joined
  annotations.

- by:

  Shared key or named mapping such as `c(label = "sample_id")`, inferred
  when `NULL`.

- color:

  Color or a data column.

- size:

  Point size or a numeric column.

- size_range:

  Minimum and maximum mapped sizes.

- shape:

  Numeric or named point shape.

- palette:

  Color palette name or vector of colors, optionally named by category.

- limits:

  Lower and upper limits of the value axis.

- na_color:

  Color for missing values.

- track:

  Positive outer annotation track number, or `NULL` to append a track.

- width:

  Track width relative to tree depth.

- gap:

  Space before the track relative to tree depth.

- alpha:

  Opacity between 0 and 1.

- axis:

  Whether to draw a value axis.

- grid:

  Whether to draw lines at axis breaks.

- legend:

  Whether to show layer legends.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_extra_point(value = dN)

```
