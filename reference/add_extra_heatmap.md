# Draw a tip heatmap

Map numeric values to cell colors in an outer annotation track.

## Usage

``` r
add_extra_heatmap(
  x,
  data = NULL,
  by = NULL,
  columns = NULL,
  variable = NULL,
  value = NULL,
  palette = NULL,
  limits = NULL,
  na_color = "grey90",
  track = NULL,
  width = NULL,
  gap = NULL,
  border_color = NA,
  linewidth = 0,
  alpha = 1,
  show_colnames = TRUE,
  legend = TRUE
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- data:

  Data frame matched to tips, or `NULL` for previously joined
  annotations.

- by:

  Shared key or named mapping such as `c(label = "sample_id")`, inferred
  when `NULL`.

- columns:

  Columns to display from wide data.

- variable:

  Variable name column in long data.

- value:

  Numeric value column in long data.

- palette:

  Color palette name or vector of colors, optionally named by category.

- limits:

  Lower and upper limits of the continuous color scale.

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

- show_colnames:

  Whether to show column names.

- legend:

  Whether to show layer legends.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_extra_heatmap(columns = c("dN", "dS"))

```
