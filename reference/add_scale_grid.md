# Draw a scale grid

Mark distances or times with lines and optional labels.

## Usage

``` r
add_scale_grid(
  x,
  position = NULL,
  labels = TRUE,
  extent = c("tree", "panel"),
  color = "grey80",
  linewidth = 0.5,
  linetype = "dashed",
  alpha = 0.8,
  label_position = NULL,
  fontsize = 6,
  label_color = "grey40",
  to_bottom = TRUE,
  time = "auto",
  reference = NULL,
  reverse = FALSE,
  unit = NULL,
  font_family = NULL,
  bold = NULL,
  italic = NULL,
  interval = NULL,
  label_offset_x = 0,
  label_offset_y = 0
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- position:

  Label values for lines, chosen automatically when both `position` and
  `interval` are `NULL`.

- labels:

  Whether to show labels, or one string per line.

- extent:

  Whether lines span the tree or the entire plot panel.

- color:

  Line color.

- linewidth:

  Line width.

- linetype:

  Numeric or named line type.

- alpha:

  Opacity between 0 and 1.

- label_position:

  Label side, `"top"`, `"bottom"`, `"left"`, or `"right"`, depending on
  layout.

- fontsize:

  Font size in points.

- label_color:

  Label color.

- to_bottom:

  Whether to place this layer behind existing layers.

- time:

  Use `"branch"`, `"age"`, or `"calendar"`. With `"auto"`, reliable node
  heights select ages, otherwise labels show branch distances.

- reference:

  Deepest tip value, required for calendar dates and zero by default for
  ages.

- reverse:

  Whether to reverse values along the depth axis.

- unit:

  Optional time unit beside labels.

- font_family:

  Font family.

- bold:

  Whether to use bold text.

- italic:

  Whether to use italic text.

- interval:

  Positive step between regularly spaced lines, with at most 500 lines.

- label_offset_x:

  Horizontal offset in points, positive to the right.

- label_offset_y:

  Vertical offset in points, positive upward.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_scale_grid()

```
