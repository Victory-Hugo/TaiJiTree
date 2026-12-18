# Draw violin plots for tips

Show each tip distribution as a symmetric density curve in an outer
annotation track.

## Usage

``` r
add_extra_violin(
  x,
  value = NULL,
  data = NULL,
  by = NULL,
  stats = NULL,
  scale = "width",
  trim = TRUE,
  bw = "nrd0",
  adjust = 1,
  draw_quantiles = NULL,
  box_width = 0.65,
  fill = "steelblue",
  color = "grey30",
  palette = NULL,
  saturation = 1,
  linewidth = 0.25,
  alpha = 0.3,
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

  Numeric column with at least two distinct finite observations per tip
  unless using `stats`.

- data:

  Data frame matched to tips, or `NULL` for previously joined
  annotations.

- by:

  Shared key or named mapping such as `c(label = "sample_id")`, inferred
  when `NULL`.

- stats:

  Precomputed density columns named `y`, `density`, and optionally `n`.

- scale:

  Density scaling by `"width"`, `"area"`, or `"count"`.

- trim:

  Whether to trim densities to the observed range.

- bw:

  Density bandwidth or bandwidth selection rule.

- adjust:

  Bandwidth multiplier.

- draw_quantiles:

  Quantile probabilities strictly between 0 and 1, or `NULL` for none.

- box_width:

  Width as a fraction of the spacing between tips.

- fill:

  Fill color or a column with one value per tip.

- color:

  Outline color or the same column as `fill`.

- palette:

  Color palette name or vector of colors, optionally named by category.

- saturation:

  Fraction of color retained when blending with white, between 0 and 1.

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
  add_extra_violin(measure, data = d, by = "node")

```
