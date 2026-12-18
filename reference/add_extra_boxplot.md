# Draw boxplots for tips

Summarize each tip distribution with a box and whiskers in an outer
annotation track.

## Usage

``` r
add_extra_boxplot(
  x,
  value = NULL,
  data = NULL,
  by = NULL,
  stats = NULL,
  box_width = 0.65,
  coef = 1.5,
  outliers = TRUE,
  fill = "steelblue",
  color = "grey30",
  palette = NULL,
  linewidth = 0.4,
  alpha = 1,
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

  Numeric observations per tip when `stats` is omitted.

- data:

  Data frame matched to tips, or `NULL` for previously joined
  annotations.

- by:

  Shared key or named mapping such as `c(label = "sample_id")`, inferred
  when `NULL`.

- stats:

  Column mapping for `ymin`, `lower`, `middle`, `upper`, `ymax`, and
  optionally `outliers`.

- box_width:

  Width as a fraction of the spacing between tips.

- coef:

  Whisker length in interquartile ranges.

- outliers:

  Whether to draw outliers.

- fill:

  Fill color or a column with one value per tip.

- color:

  Outline color or the same column as `fill`.

- palette:

  Color palette name or vector of colors, optionally named by category.

- linewidth:

  Line width.

- alpha:

  Fill opacity between 0 and 1.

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
d <- data.frame(node = rep(1:15, each = 5), measure = seq_len(75))
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_extra_boxplot(measure, data = d, by = "node")

```
