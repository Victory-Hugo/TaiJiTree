# Add a map panel

Display geographic sites on a projected map.

## Usage

``` r
add_map_panel(
  fig,
  data = NULL,
  id = NULL,
  longitude = NULL,
  latitude = NULL,
  site = NULL,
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
  extent = "sites",
  projection = c("natural_earth", "equal_earth", "equirectangular", "mercator"),
  central_meridian = "auto",
  central_parallel = "auto",
  basemap = c("offline", "osm"),
  graticule = FALSE,
  graticule_labels = TRUE,
  land_color = "#e6e6e6",
  land_border_color = "#a8a8a8",
  ocean_color = "#ffffff",
  legend_position = c("topright", "topleft", "bottomright", "bottomleft", "right",
    "bottom", "none"),
  legend_direction = NULL,
  legend_ncol = NULL,
  legend_text_size = NULL,
  legend_title_size = NULL,
  legend_key_size = NULL,
  legend_spacing = NULL,
  legend_titles = NULL,
  legend_hidden = NULL,
  legend_offset = NULL,
  width = 100,
  height = 60,
  unit = "mm"
)
```

## Arguments

- fig:

  A `taijifigure` object.

- data:

  Data frame of sites or samples, or `NULL` for an empty map.

- id:

  Optional panel ID.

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

- extent:

  Use `"sites"`, `"world"`, a continent, country code, or
  `c(west, south, east, north)`.

- projection:

  Map projection, `"natural_earth"`, `"equal_earth"`,
  `"equirectangular"`, or `"mercator"`.

- central_meridian:

  Center longitude in degrees or `"auto"` for automatic centering.

- central_parallel:

  Center latitude in degrees or `"auto"` for the extent midpoint.

- basemap:

  Bundled `"offline"` map or online `"osm"` tiles in Mercator
  projection.

- graticule:

  Whether to draw meridians and parallels.

- graticule_labels:

  Whether to label meridians and parallels.

- land_color:

  Land fill color.

- land_border_color:

  Land boundary color.

- ocean_color:

  Ocean color.

- legend_position:

  Corner (`"topright"`, `"topleft"`, `"bottomright"`, `"bottomleft"`),
  `"right"`, `"bottom"`, or `"none"`.

- legend_direction:

  Legend orientation, `"vertical"` or `"horizontal"`.

- legend_ncol:

  Number of category legend columns.

- legend_text_size:

  Legend font size in points.

- legend_title_size:

  Legend title font size in points.

- legend_key_size:

  Legend key size in points.

- legend_spacing:

  Space between legends in points.

- legend_titles:

  Named list of layer legend titles.

- legend_hidden:

  Names of legends to hide.

- legend_offset:

  Horizontal and vertical shifts as panel fractions, positive right and
  up.

- width:

  Map panel width.

- height:

  Map panel height.

- unit:

  Unit of measurement for the plot panel.

## Value

A `taijifigure` object.

## Examples

``` r
d <- read.csv(system.file("extdata", "map_points.csv", package = "taijitree"))
taijifigure() |> add_map_panel(d, longitude = "longitude", latitude = "latitude", site = "site_id")

```
