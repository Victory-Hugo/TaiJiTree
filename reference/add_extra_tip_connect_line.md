# Connect values across tips

Connect observations in tip order in an outer annotation track.

## Usage

``` r
add_extra_tip_connect_line(
  x,
  value,
  data = NULL,
  by = NULL,
  group = NULL,
  color = "steelblue",
  palette = NULL,
  linewidth = 0.6,
  linetype = "solid",
  alpha = 1,
  na_action = "break",
  closed = FALSE,
  track = NULL,
  width = NULL,
  gap = NULL,
  limits = NULL,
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

- group:

  Grouping column or `NULL` to group by mapped line color.

- color:

  Line color or a categorical column.

- palette:

  Color palette name or vector of colors, optionally named by category.

- linewidth:

  Line width.

- linetype:

  Numeric or named line type.

- alpha:

  Opacity between 0 and 1.

- na_action:

  Use `"break"` for gaps or `"connect"` to skip missing values.

- closed:

  Whether to connect the last and first tips in circular or radial
  layouts.

- track:

  Positive outer annotation track number, or `NULL` to append a track.

- width:

  Track width relative to tree depth.

- gap:

  Space before the track relative to tree depth.

- limits:

  Lower and upper limits of the value axis.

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
  add_extra_tip_connect_line(value = dN)

```
