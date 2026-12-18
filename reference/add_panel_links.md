# Connect figure panels

Link corresponding identifiers across two panels.

## Usage

``` r
add_panel_links(
  fig,
  data,
  from,
  from_id,
  to,
  to_id,
  shape = c("curve", "straight"),
  curvature = 0.5,
  color = "#7f7f7f",
  linewidth = 0.3,
  alpha = 0.7,
  linetype = c("solid", "dashed", "dotted", "dotdash", "longdash", "twodash"),
  color_by = NULL,
  palette = NULL,
  na_color = "#7F7F7F",
  show = TRUE
)
```

## Arguments

- fig:

  A `taijifigure` object.

- data:

  Data frame of relationships between panels.

- from:

  Source panel ID.

- from_id:

  Source identifier column in `data`.

- to:

  Destination panel ID distinct from `from`.

- to_id:

  Destination identifier column distinct from `from_id`.

- shape:

  Straight or curved links.

- curvature:

  Link curvature from 0 (straight) to 1.

- color:

  Link color.

- linewidth:

  Line width.

- alpha:

  Opacity between 0 and 1.

- linetype:

  Named line type for links.

- color_by:

  Optional column mapping relationships to colors.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- show:

  Whether to draw links.

## Value

A `taijifigure` object.

## Examples

``` r
p <- taiji_example_codeml_tree |> taijitree() |> add_tree()
d <- data.frame(a = "E", b = "O")
taijifigure() |> add_tree_panel(p, "A") |> add_tree_panel(p, "B") |>
  add_panel_links(d, "A", "a", "B", "b")

```
