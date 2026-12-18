# Add a map layer

Draw another set of site symbols on a map.

## Usage

``` r
add_map_layer(
  fig,
  data,
  panel = NULL,
  longitude,
  latitude,
  site,
  sample = NULL,
  category = NULL,
  count = NULL,
  categories = NULL,
  value = NULL,
  value_stat = c("mean", "sum", "max", "min"),
  mode = c("raw", "long", "wide"),
  glyph = c("point", "bubble", "pie"),
  name = NULL,
  visible = TRUE,
  color_by = NULL,
  size_by = NULL,
  shape_by = c("none", "category"),
  shape = c("circle", "triangle", "square", "diamond", "triangle_down"),
  palette = NULL,
  na_color = "#7F7F7F",
  color = "#1f77b4",
  alpha = 0.85,
  size = NULL,
  min_size = NULL,
  max_size = NULL,
  border_color = "#333333",
  linewidth = 0.2,
  legend_titles = NULL,
  legend_hidden = NULL
)
```

## Arguments

- fig:

  A `taijifigure` object.

- data:

  Data frame of sites or samples.

- panel:

  Target map panel ID or `NULL` for the last map panel.

- longitude:

  Longitude column in degrees.

- latitude:

  Latitude column in degrees.

- site:

  Site identifier column.

- sample:

  Optional sample identifier column in raw data.

- category:

  Category column in raw or long data.

- count:

  Count column in long data.

- categories:

  Category count columns in wide data.

- value:

  Numeric column for site color or size.

- value_stat:

  Site summary, `"mean"`, `"sum"`, `"min"`, or `"max"`.

- mode:

  Input format, `"raw"`, `"long"`, or `"wide"`.

- glyph:

  Site symbol, `"point"`, `"bubble"`, or `"pie"`.

- name:

  Layer name.

- visible:

  Whether to draw the layer.

- color_by:

  Color mapping, `"none"`, `"category"`, or `"value"`.

- size_by:

  Size mapping, `"none"`, `"count"`, or `"value"`.

- shape_by:

  Point shape mapping, `"none"` or `"category"`.

- shape:

  Point symbol.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- color:

  Fixed feature color.

- alpha:

  Opacity between 0 and 1.

- size:

  Fixed symbol size.

- min_size:

  Minimum mapped symbol size.

- max_size:

  Maximum mapped symbol size.

- border_color:

  Border color.

- linewidth:

  Line width.

- legend_titles:

  Named list of layer legend titles.

- legend_hidden:

  Names of legends to hide.

## Value

A `taijifigure` object.

## Examples

``` r
d <- read.csv(system.file("extdata", "map_points.csv", package = "taijitree"))
taijifigure() |> add_map_panel() |>
  add_map_layer(d, longitude = "longitude", latitude = "latitude", site = "site_id")

```
