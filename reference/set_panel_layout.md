# Position a figure panel

Set the position and dimensions of a panel on a fixed canvas.

## Usage

``` r
set_panel_layout(fig, panel, x, y, width, height, units = NULL)
```

## Arguments

- fig:

  A `taijifigure` object.

- panel:

  Panel ID.

- x:

  Left offset from the canvas origin.

- y:

  Top offset from the canvas origin.

- width:

  Panel width of at least 5 mm.

- height:

  Panel height of at least 5 mm.

- units:

  Measurement unit or `NULL` to use canvas units.

## Value

A `taijifigure` object.

## Examples

``` r
taijifigure(width = 150, height = 100) |>
  add_map_panel(id = "map") |>
  set_panel_layout("map", 10, 10, 130, 80)

```
