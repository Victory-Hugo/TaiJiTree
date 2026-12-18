# Add a raster layer

Overlay a GeoTIFF on a map panel.

## Usage

``` r
add_map_raster_layer(
  fig,
  file,
  panel = NULL,
  name = NULL,
  visible = TRUE,
  crs = NULL,
  mode = c("auto", "rgb", "continuous", "categorical"),
  bands = NULL,
  range = NULL,
  palette = NULL,
  alpha = 1,
  resample = c("auto", "nearest", "bilinear"),
  nodata = NULL,
  legend_titles = NULL,
  legend_hidden = NULL
)
```

## Arguments

- fig:

  A `taijifigure` object.

- file:

  GeoTIFF path.

- panel:

  Target map panel ID or `NULL` for the last map panel.

- name:

  Layer name.

- visible:

  Whether to draw the layer.

- crs:

  Coordinate reference system for files without one.

- mode:

  Raster display mode, `"auto"`, `"rgb"`, `"continuous"`, or
  `"categorical"`.

- bands:

  One band index or three indices in red, green, blue order.

- range:

  Lower and upper bounds of the continuous color scale.

- palette:

  Color palette name or vector of colors, optionally named by category.

- alpha:

  Opacity between 0 and 1.

- resample:

  Resampling method, `"auto"`, `"nearest"`, or `"bilinear"`.

- nodata:

  Value to treat as missing.

- legend_titles:

  Named list of layer legend titles.

- legend_hidden:

  Use `"color"` to hide the color legend.

## Value

A `taijifigure` object.

## Examples

``` r
file <- system.file("extdata", "sites.tif", package = "taijitree")
taijifigure() |> add_map_panel() |> add_map_raster_layer(file)

```
