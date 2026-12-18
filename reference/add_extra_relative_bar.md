# Draw proportional bars for tips

Show each category as a proportion of its tip total in an outer
annotation track.

## Usage

``` r
add_extra_relative_bar(
  x,
  value,
  data = NULL,
  by = NULL,
  color = "steelblue",
  palette = NULL,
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

  Nonnegative numeric value column.

- data:

  Data frame matched to tips, or `NULL` for previously joined
  annotations.

- by:

  Shared key or named mapping such as `c(label = "sample_id")`, inferred
  when `NULL`.

- color:

  Color or a data column.

- palette:

  Color palette name or vector of colors, optionally named by category.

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
d <- data.frame(node = rep(1:15, each = 2), group = c("A", "B"), count = 1:30)
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_extra_relative_bar(data = d, by = "node", value = count, color = group)

```
