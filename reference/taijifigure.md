# Create a multi-panel figure

Prepare a canvas for up to two tree or map panels.

## Usage

``` r
taijifigure(
  arrange = c("horizontal", "vertical"),
  split = 0.5,
  legend = c("panels", "right", "bottom"),
  merge_legends = FALSE,
  legend_text_size = NULL,
  legend_title_size = NULL,
  legend_spacing = NULL,
  width = NULL,
  height = NULL,
  units = c("mm", "cm", "in"),
  background = "white",
  margin = NULL
)
```

## Arguments

- arrange:

  Horizontal or vertical panel arrangement.

- split:

  First panel's share of the figure, between 0.15 and 0.85.

- legend:

  Separate `"panels"` legends or a shared `"right"` or `"bottom"` area.

- merge_legends:

  Whether to combine compatible categorical map legends in a shared
  legend area.

- legend_text_size:

  Legend font size in points.

- legend_title_size:

  Legend title font size in points.

- legend_spacing:

  Space between legends in points.

- width:

  Optional canvas width in `units`.

- height:

  Optional canvas height in `units`.

- units:

  Measurement unit, `"mm"`, `"cm"`, or `"in"`.

- background:

  Canvas background color.

- margin:

  Canvas margin in `units`.

## Value

A `taijifigure` object.

## Examples

``` r
fig <- taijifigure() |> add_map_panel(id = "map")
fig

```
