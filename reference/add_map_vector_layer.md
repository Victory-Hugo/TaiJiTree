# Add a vector layer

Overlay geographic features from a shapefile on a map panel.

## Usage

``` r
add_map_vector_layer(
  fig,
  file,
  panel = NULL,
  name = NULL,
  visible = TRUE,
  crs = NULL,
  encoding = NULL,
  color_by = c("none", "category", "value"),
  field = NULL,
  palette = NULL,
  na_color = "#7F7F7F",
  color = "#DCE8F2",
  alpha = 1,
  border_color = "#8795a3",
  linewidth = 0.2,
  shape = c("circle", "triangle", "square", "diamond", "triangle_down"),
  size = 2,
  legend_titles = NULL,
  legend_hidden = NULL
)
```

## Arguments

- fig:

  A `taijifigure` object.

- file:

  Shapefile path or ZIP archive containing one shapefile.

- panel:

  Target map panel ID or `NULL` for the last map panel.

- name:

  Layer name.

- visible:

  Whether to draw the layer.

- crs:

  Coordinate reference system for files without one.

- encoding:

  Attribute table character encoding.

- color_by:

  Color mapping, `"none"`, `"category"`, or `"value"`.

- field:

  Attribute column required for mapped colors, numeric for `"value"`.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- color:

  Fixed feature color.

- alpha:

  Opacity between 0 and 1.

- border_color:

  Border color.

- linewidth:

  Line width.

- shape:

  Point symbol.

- size:

  Fixed symbol size.

- legend_titles:

  Named list of layer legend titles.

- legend_hidden:

  Use `"color"` to hide the color legend.

## Value

A `taijifigure` object.

## Examples

``` r
file <- system.file("extdata", "sites.zip", package = "taijitree")
taijifigure() |> add_map_panel() |> add_map_vector_layer(file)

```
