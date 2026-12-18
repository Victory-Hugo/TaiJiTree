# Draw bars for tip values

Show absolute values as bars in an outer annotation track.

## Usage

``` r
add_extra_absolute_bar(
  x,
  value,
  data = NULL,
  by = NULL,
  color = "steelblue",
  position = "stack",
  palette = NULL,
  limits = NULL,
  na_color = "grey90",
  track = NULL,
  width = NULL,
  gap = NULL,
  border_color = NA,
  linewidth = 0,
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

- position:

  Use `"stack"` for stacked bars or `"dodge"` for adjacent bars.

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

- border_color:

  Border color.

- linewidth:

  Line width.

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
  add_extra_absolute_bar(value = dN)

```
