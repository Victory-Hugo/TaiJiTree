# Draw ridgelines for tips

Show density curves for individual tips in a panel or an outer
annotation track.

## Usage

``` r
add_extra_ridge(
  x,
  value = NULL,
  data = NULL,
  by = NULL,
  stats = NULL,
  scale = "width",
  bw = "nrd0",
  adjust = 1,
  trim = TRUE,
  points = 128,
  height = 0.85,
  side = "positive",
  baseline = TRUE,
  draw_quantiles = NULL,
  fill = "steelblue",
  color = "grey30",
  palette = NULL,
  saturation = 1,
  gradient = "none",
  linewidth = 0.25,
  linetype = "solid",
  alpha = 0.7,
  placement = "auto",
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

- bw:

  Density bandwidth or bandwidth selection rule.

- adjust:

  Bandwidth multiplier.

- trim:

  Whether to trim densities to the observed range.

- points:

  Number of evaluation points per density curve.

- height:

  Positive peak height relative to tip spacing.

- side:

  Ridge side, `"positive"`, `"negative"`, or `"both"`.

- baseline:

  Whether to draw each ridge baseline.

- draw_quantiles:

  Quantile probabilities strictly between 0 and 1, or `NULL` for none.

- fill:

  Fill color or a column with one value per tip.

- color:

  Outline color or the same column as `fill`.

- palette:

  Color palette name or vector of colors, optionally named by category.

- saturation:

  Fraction of color retained when blending with white, between 0 and 1.

- gradient:

  Fill gradient by `"value"` or `"density"`, or `"none"`.

- linewidth:

  Line width.

- linetype:

  Numeric or named line type.

- alpha:

  Fill opacity between 0 and 1.

- placement:

  Use `"track"` for rooted trees, `"panel"` for unrooted trees, or
  `"auto"` to follow the layout.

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
  add_extra_ridge(measure, data = d, by = "node")

```
