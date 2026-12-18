# Combine multiple annotation tracks

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

One track answers one question. A figure for a paper often answers four
or five at once, and the work lies in keeping that readable. This
tutorial builds a figure one track at a time and ends with the complete
code.

## The data

We reuse the 148 GTDB genomes from [Add annotation tracks to a
tree](annotation-tracks.md). This time the whole table is joined at
once, so every track can pick its columns from it.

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
genomes$complete <- genomes$checkm_completeness
tree <- ape::keep.tip(
  bac,
  genomes$label
)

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
    genomes,
    quiet = TRUE
  )
```

`complete` is a short copy of `checkm_completeness`, the estimated
percentage of the genome that was recovered. Column names appear under
the tracks, and short names fit there.

## Add one track at a time

Each `add_extra_*()` call appends a new track outside the previous one.
Start with the phylum strip, add genome completeness as a one-column
heatmap, then genome size as bars.

``` r
step_1 <- x |>
  add_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02
  )
step_1 |>
  adjust_legend_position("none")

step_2 <- step_1 |>
  add_extra_heatmap(
    columns = complete,
    palette = "viridis",
    width = 0.05,
    gap = 0.01
  )
step_2 |>
  adjust_legend_position("none")

step_3 <- step_2 |>
  add_extra_absolute_bar(
    value = genome_size_mb,
    color = "grey40",
    width = 0.25,
    gap = 0.02,
    axis = TRUE
  )
step_3 |>
  adjust_legend_position("none")
```

![](multiple-tracks_files/figure-html/build-1.png)

![](multiple-tracks_files/figure-html/build-2.png)

![](multiple-tracks_files/figure-html/build-3.png)

Legends are hidden here to keep the three steps the same size; the final
figure shows them. Two small gaps (`gap = 0.02` and `0.01`) keep the
strip and the heatmap apart without wasting space. The dark cells in the
heatmap mark the least complete genomes, and several of them fall in
Patescibacteria. Their genomes are small and lack some of the marker
genes that completeness estimates rely on, so low values there are
expected.

## Overlay two layers in one track

A new layer can also share a track with an earlier one: pass `track`
with the number of that track. Both layers then use one value axis. Here
GC content is drawn as a line through the tips and as points coloured by
phylum.

``` r
x |>
  add_tree(linewidth = 0.3) |>
  add_extra_tip_connect_line(
    value = gc_percentage,
    color = "grey60",
    width = 0.3,
    gap = 0.02,
    axis = TRUE,
    legend = FALSE
  ) |>
  add_extra_point(
    value = gc_percentage,
    track = 1,
    color = phylum,
    palette = phylum_colours,
    size = 0.8,
    legend = FALSE
  )

x |>
  add_tree(
    linewidth = 0.3,
    ladderize = FALSE
  ) |>
  add_extra_tip_connect_line(
    value = gc_percentage,
    color = "grey60",
    width = 0.3,
    gap = 0.02,
    axis = TRUE,
    legend = FALSE
  ) |>
  add_extra_point(
    value = gc_percentage,
    track = 1,
    color = phylum,
    palette = phylum_colours,
    size = 0.8,
    legend = FALSE
  )
```

![](multiple-tracks_files/figure-html/overlay-1.png)

![](multiple-tracks_files/figure-html/overlay-2.png)

The two panels hold identical data. Only the tree differs: the right one
is not ladderized, so its tips come in another order. The line joins
tips in the order they appear on the page, so its shape changes with
them. Read the line as a guide for the eye, not as a trend: neighbouring
tips are not neighbouring measurements of anything.

## Order, size and space the rings

On a circular tree the same tracks become rings, from the inside out in
the order you add them. Put the categories that define the groups
closest to the tree, and the numbers people will compare further out. A
circular layout needs a square panel to stay round, so we set that
first.

``` r
x |>
  adjust_size(
    width = 70,
    height = 70
  ) |>
  add_circular_tree(linewidth = 0.3) |>
  add_extra_tile(
    columns = phylum,
    palette = phylum_colours,
    width = 0.05,
    gap = 0.02,
    show_colnames = FALSE
  ) |>
  add_extra_heatmap(
    columns = complete,
    palette = "viridis",
    width = 0.05,
    gap = 0.01,
    show_colnames = FALSE
  ) |>
  add_extra_absolute_bar(
    value = genome_size_mb,
    color = "grey40",
    width = 0.2,
    gap = 0.02
  ) |>
  add_extra_point(
    value = gc_percentage,
    color = phylum,
    palette = phylum_colours,
    size = 0.6,
    width = 0.2,
    gap = 0.02,
    grid = TRUE,
    legend = FALSE
  ) |>
  adjust_legend_title(
    "Completeness (%)",
    field = "complete"
  )
```

![](multiple-tracks_files/figure-html/final-1.png)

From the inside out: phylum, completeness, genome size and GC content.
`grid = TRUE` draws faint circles at the axis breaks of the outer ring,
which replace an axis that would have no good place on a circle. The
points reuse the phylum colours, so they need no legend of their own.

Write the caption so readers can decode every ring without the code, for
example: “Rings from inside: phylum; CheckM completeness; genome size
(bars); GC content (points, grid lines at 30, 40, 50, 60 and 70%).”

## Next

Part 7 puts a second panel next to the tree: [Compare two
trees](tree-and-tree.md) and [Connect tips to a map](tree-and-map.md).
