# Add annotation tracks to a tree

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

Colouring the tree itself works for one variable. As soon as you want to
show two or three, the branches run out of room. Annotation tracks put
the data next to the tips instead: a column beside a rectangular tree, a
ring around a circular one.

## The data

We use 148 bacterial genomes from GTDB, every third genome of the six
largest phyla, with one row of data per genome.

``` r
library(taijitree)

bac <- taijiread_tree(
  system.file("extdata", "bacteria_tree.nwk", package = "taijitree")
)
meta <- read.csv(
  system.file("extdata", "bacteria_metadata.csv", package = "taijitree")
)

genomes <- meta[!is.na(meta$major_phylum), ]
genomes <- genomes[seq(1, nrow(genomes), by = 3), ]
tree <- ape::keep.tip(
  bac,
  genomes$label
)

head(genomes[c("label", "phylum", "genome_size_mb", "gc_percentage")])
#>                  label       phylum genome_size_mb gc_percentage
#> 162 GB_GCA_022360355.1 Bacteroidota          2.810      49.54430
#> 165 RS_GCF_936981045.1 Bacteroidota          1.137      36.70834
#> 168 GB_GCA_013298025.1 Bacteroidota          5.442      40.00050
#> 171 GB_GCA_903881215.1 Bacteroidota          4.994      41.96184
#> 174 GB_GCA_018711925.1 Bacteroidota          2.256      52.52862
#> 177 GB_GCA_016285455.1 Bacteroidota          2.151      46.66968
```

The `label` column holds the tip labels of the tree. We join only the
phylum for now and keep the colours from [Colour the tree by
data](colour-by-data.md).

``` r
phylum_colours <- c(
  Pseudomonadota  = "#3B6FB6",
  Bacteroidota    = "#E3A33B",
  Bacillota_A     = "#6AA66E",
  Bacillota       = "#A6CF8C",
  Actinomycetota  = "#C8553D",
  Patescibacteria = "#8E7CC3"
)

x <- taijitree(
  tree,
  width = 60,
  height = 70,
  verbose = FALSE
) |>
  add_extra_data(
    genomes[c("label", "phylum")],
    quiet = TRUE
  )
```

## Put a colour strip beside the tips

On the left, the phylum colours the tip points. On the right, the same
column becomes a strip next to the tree with
[`add_extra_tile()`](../reference/add_extra_tile.md).

``` r
x |>
  add_tree(linewidth = 0.3) |>
  add_tip_points(
    color = phylum,
    size = 1,
    palette = phylum_colours
  )

x |>
  add_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02
  )
```

![](annotation-tracks_files/figure-html/strip-1.png)

![](annotation-tracks_files/figure-html/strip-2.png)

The strip is easier to read: each phylum forms one solid block, and you
see at once that the six phyla are six clades of the tree. `width` and
`gap` are fractions of the tree depth, so 0.05 makes the strip one
twentieth as wide as the tree.

## Show several numbers as a heatmap

A heatmap shows several numeric columns side by side. All columns of one
heatmap share one colour scale, so put only columns on a comparable
scale in it. Genome size, GC content, coding density and protein count
are measured in different units, so we turn each into a z-score first: 0
is the average genome, +2 is two standard deviations above it.

``` r
traits <- data.frame(
  label = genomes$label,
  genome_size = as.numeric(scale(genomes$genome_size_mb)),
  gc = as.numeric(scale(genomes$gc_percentage)),
  coding = as.numeric(scale(genomes$coding_density)),
  proteins = as.numeric(scale(genomes$protein_count))
)
head(
  traits,
  3
)
#>                label genome_size         gc      coding   proteins
#> 1 GB_GCA_022360355.1  -0.1323652 -0.0311989  0.01194687  0.1623676
#> 2 RS_GCF_936981045.1  -0.9504713 -1.0343049 -3.27263991 -0.9398946
#> 3 GB_GCA_013298025.1   1.1546971 -0.7770290 -0.74325449  0.8459873
```

This table was never joined to `x`. Pass it to the layer as `data` and
only that layer uses it.

``` r
x |>
  add_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02
  ) |>
  add_extra_heatmap(
    data = traits,
    columns = c(genome_size, gc, coding, proteins),
    palette = "BuRd",
    limits = c(-3, 3),
    width = 0.2
  ) |>
  adjust_legend_title(
    "z-score",
    field = "value"
  )
```

![](annotation-tracks_files/figure-html/heatmap-1.png)

A diverging palette with symmetric `limits` keeps 0 white, so red is
above average and blue below. Genome size and protein count rise and
fall together, as you would expect, and Actinomycetota stand out in red
for GC content.

## Show one number as bars or points

For a single variable, the original units are better than z-scores. Here
genome size in megabases, again passed as `data` to the layer.

``` r
x |>
  add_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02
  ) |>
  add_extra_absolute_bar(
    data = genomes,
    value = genome_size_mb,
    color = "grey40",
    width = 0.3,
    axis = TRUE
  )

x |>
  add_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02
  ) |>
  add_extra_point(
    data = genomes,
    value = genome_size_mb,
    color = phylum,
    palette = phylum_colours,
    width = 0.3,
    axis = TRUE,
    legend = FALSE
  )
```

![](annotation-tracks_files/figure-html/bars-1.png)

![](annotation-tracks_files/figure-html/bars-2.png)

Both show the same thing: Patescibacteria genomes are tiny, around 1 Mb,
while some Actinomycetota exceed 10 Mb. Bars stress the amount; points
keep the track light when you add more layers. The axis below the track
is in megabases.

## Wrap the tracks around a circular tree

The same layers work on a circular tree, where each track becomes a
ring. Nothing in the track code changes except `show_colnames = FALSE`:
column names have no good place on a ring.

``` r
x |>
  add_circular_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02,
    show_colnames = FALSE
  ) |>
  add_extra_absolute_bar(
    data = genomes,
    value = genome_size_mb,
    color = "grey40",
    width = 0.3
  )
```

![](annotation-tracks_files/figure-html/circular-1.png)

A rectangular tree is better when readers need to read values off an
axis. A ring fits more tips in the same space and keeps the clades
visible as arcs.

## Next

[Show composition and distributions](composition-distributions.md) draws
tracks from tables with several rows per tip.
