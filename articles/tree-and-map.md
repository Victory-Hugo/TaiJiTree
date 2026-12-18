# Connect tips to a map

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

When samples come from known places, a map next to the tree shows
whether related samples also live close together. This tutorial draws
the map on its own, places it next to a tree and links every tip to its
sampling site.

## Two tables: sites and samples

The example has 48 samples, P01 to P48, collected at 24 cities, two
samples per city. Tree, sites and assignments are made up for teaching.
The site table has one row per place with its coordinates.

``` r
library(taijitree)

sites <- read.csv(
  system.file("extdata", "map_points.csv", package = "taijitree")
)
head(
  sites,
  4
)
#>   site_id longitude latitude
#> 1 Beijing    116.40    39.90
#> 2 Chengdu    104.07    30.67
#> 3 Kunming    102.71    25.04
#> 4   Lhasa     91.11    29.65
```

The sample table says which site each sample came from. It has no
coordinates; those come from the site table.

``` r
samples <- read.csv(
  system.file("extdata", "phylogeo_links.csv", package = "taijitree")
)
head(
  samples,
  4
)
#>   sample_id     site_id
#> 1       P01   Anchorage
#> 2       P02   Anchorage
#> 3       P03 Mexico City
#> 4       P04 Mexico City
```

Keeping the two apart avoids typing the same coordinates twice and makes
a wrong coordinate easy to fix in one place.

## Draw the sites on a map

A figure starts with [`taijifigure()`](../reference/taijifigure.md).
[`add_map_panel()`](../reference/add_map_panel.md) adds a map from a
table with one row per site, using the bundled offline world map.

``` r
taijifigure() |>
  add_map_panel(
    sites,
    id = "map",
    longitude = "longitude",
    latitude = "latitude",
    site = "site_id"
  )
```

![](tree-and-map_files/figure-html/map-1.png)

## Colour the tree by clade

The tree has four clades: P01–P08, P09–P21, P22–P34 and P35–P48. We give
each a name and a colour, and use the same named colours on the map
below.

``` r
tree <- ape::read.tree(
  system.file("extdata", "phylogeo_tree.nwk", package = "taijitree")
)

number <- as.integer(sub("P", "", samples$sample_id))
samples$clade <- cut(
  number,
  breaks = c(0, 8, 21, 34, 48),
  labels = c("I", "II", "III", "IV")
)

clade_colours <- c(
  I = "#0072B2",
  II = "#E69F00",
  III = "#009E73",
  IV = "#CC79A7"
)

tree_plot <- taijitree(
  tree,
  width = 40,
  height = 85,
  verbose = FALSE
) |>
  add_extra_data(
    samples[c("sample_id", "clade")],
    by = c(label = "sample_id"),
    quiet = TRUE
  ) |>
  add_tree(
    color = clade,
    palette = clade_colours,
    internal_dominant_color = TRUE
  ) |>
  add_tip_points(
    color = clade,
    palette = clade_colours,
    size = 0.8
  ) |>
  adjust_legend_position("none")

tree_plot
```

![](tree-and-map_files/figure-html/tree-1.png)

## Summarise each site with a pie

Each city has two samples, and they need not belong to the same clade.
For the map we join the coordinates to the sample table, so each row is
one sample at one place, and let the map count clades per site. With
`glyph = "pie"` each site becomes a pie of its clades.

``` r
located <- merge(
  samples,
  sites,
  by = "site_id"
)
head(
  located,
  4
)
#>     site_id sample_id clade longitude latitude
#> 1 Anchorage       P01     I    -149.9    61.22
#> 2 Anchorage       P02     I    -149.9    61.22
#> 3   Beijing       P41    IV     116.4    39.90
#> 4   Beijing       P42    IV     116.4    39.90
```

``` r
taijifigure() |>
  add_map_panel(
    located,
    id = "map",
    longitude = "longitude",
    latitude = "latitude",
    site = "site_id",
    sample = "sample_id",
    category = "clade",
    glyph = "pie",
    size_by = "none",
    size = 2.5,
    palette = clade_colours,
    legend_position = "bottomleft"
  )
```

![](tree-and-map_files/figure-html/pies-1.png)

Every pie is a single colour except one: Nairobi has one sample from
clade II and one from clade III. Since every site has two samples, all
pies have the same size (`size_by = "none"`).

## Put the tree and the map side by side

[`add_tree_panel()`](../reference/add_tree_panel.md) places the tree in
the same figure. `split = 0.3` gives the first panel 30% of the width.

``` r
fig <- taijifigure(
  width = 180,
  height = 90,
  split = 0.3
) |>
  add_tree_panel(
    tree_plot,
    id = "tree"
  ) |>
  add_map_panel(
    located,
    id = "map",
    longitude = "longitude",
    latitude = "latitude",
    site = "site_id",
    sample = "sample_id",
    category = "clade",
    glyph = "pie",
    size_by = "none",
    size = 2.5,
    palette = clade_colours,
    legend_position = "none"
  )
```

The map legend is switched off here. The links would run through it, and
the clade colours are already explained by the tree.

## Link each tip to its site

[`add_panel_links()`](../reference/add_panel_links.md) reads the sample
table: `sample_id` names a tip in the tree panel, `site_id` names a site
in the map panel. Every row becomes one line, so a site with two samples
receives two lines.

``` r
fig |>
  add_panel_links(
    samples,
    from = "tree",
    from_id = "sample_id",
    to = "map",
    to_id = "site_id",
    color_by = "clade",
    palette = clade_colours,
    alpha = 0.5
  )
```

![](tree-and-map_files/figure-html/links-1.png)

The answer to our question shows at a glance: clade I lives in the
Americas, II in Europe and Africa, III in a belt from Moscow to Kunming,
and IV in East and Southeast Asia and Australia. Only the Nairobi
samples break the pattern.

## Many samples per site

Real surveys rarely have the same number of samples everywhere. The
`map_pies.csv` example has 261 made-up samples at the same 24 sites,
each with a haplogroup from A to E, and between 1 and 22 samples per
site.

``` r
survey <- read.csv(
  system.file("extdata", "map_pies.csv", package = "taijitree")
)
head(
  survey,
  3
)
#>   sample_id site_id longitude latitude haplogroup
#> 1      S001 Beijing     116.4     39.9          D
#> 2      S002 Beijing     116.4     39.9          C
#> 3      S003 Beijing     116.4     39.9          C
```

Bubbles sized by the number of samples show where the effort went; pies
sized the same way also show what was found.

``` r
taijifigure() |>
  add_map_panel(
    survey,
    longitude = "longitude",
    latitude = "latitude",
    site = "site_id",
    sample = "sample_id",
    glyph = "bubble",
    size_by = "count",
    max_size = 6,
    legend_position = "right"
  )

taijifigure() |>
  add_map_panel(
    survey,
    longitude = "longitude",
    latitude = "latitude",
    site = "site_id",
    sample = "sample_id",
    category = "haplogroup",
    glyph = "pie",
    size_by = "count",
    max_size = 6,
    palette = "okabeito",
    legend_position = "right"
  )
```

![](tree-and-map_files/figure-html/survey-maps-1.png)

![](tree-and-map_files/figure-html/survey-maps-2.png)

Small pies deserve caution: Seoul’s single sample is a whole pie of one
colour, and it says much less than Jakarta’s 22.

## Add your own map layers

[`add_map_vector_layer()`](../reference/add_map_vector_layer.md) reads a
zipped shapefile, and
[`add_map_raster_layer()`](../reference/add_map_raster_layer.md) reads a
GeoTIFF. The two small files in the package cover a few degrees in
southern China and contain synthetic values.

``` r
taijifigure() |>
  add_map_panel(
    extent = c(98, 20, 106, 28),
    projection = "equirectangular"
  ) |>
  add_map_raster_layer(
    system.file("extdata", "sites.tif", package = "taijitree"),
    palette = "viridis",
    alpha = 0.7
  ) |>
  add_map_vector_layer(
    system.file("extdata", "sites.zip", package = "taijitree"),
    color = "black",
    size = 3
  )
```

![](tree-and-map_files/figure-html/layers-1.png)

## Save the figure

``` r
phylogeography <- fig |>
  add_panel_links(
    samples,
    from = "tree",
    from_id = "sample_id",
    to = "map",
    to_id = "site_id",
    color_by = "clade",
    palette = clade_colours,
    alpha = 0.5
  )

save_plot(
  phylogeography,
  "phylogeography.pdf",
  view_plot = FALSE
)
```

## Next

[TaiJiTree Studio](studio.md) opens the same kinds of figures in an
interactive editor.
