# Reuse clade definitions across trees

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

Trees rarely come alone. A study grows, new samples arrive, the tree is
rebuilt, and the clades you named last month need to be found again.
Node numbers do not carry over between trees, but sample names do. This
tutorial stores clades as a table of samples and reapplies it to a
second tree.

## Two trees from one study

We imitate two rounds of a study with the GTDB bacteria example. The
first tree holds every third genome of the six largest phyla, 148
genomes in all. The second tree holds all 442 genomes of those phyla.

``` r
library(taijitree)

bac <- taijiread_tree(
  system.file("extdata", "bacteria_tree.nwk", package = "taijitree")
)
meta <- read.csv(
  system.file("extdata", "bacteria_metadata.csv", package = "taijitree")
)

major <- meta[!is.na(meta$major_phylum), ]
first <- major[seq(1, nrow(major), by = 3), ]

tree_a <- ape::keep.tip(
  bac,
  first$label
)
tree_b <- ape::keep.tip(
  bac,
  major$label
)
```

## Define clades on the first tree

[`adjust_collapse()`](../reference/adjust_collapse.md) takes a table
with one row per sample: a column of tip labels and a column of clade
names. Every sample listed under the same name belongs to the same
clade, and TaiJiTree folds the smallest clade of the tree that contains
all of them. The `phylum` column is also joined as tip data, so the
folded shapes can be coloured by it.

``` r
phylum_colours <- c(
  Pseudomonadota  = "#3B6FB6",
  Bacteroidota    = "#E3A33B",
  Bacillota_A     = "#6AA66E",
  Bacillota       = "#A6CF8C",
  Actinomycetota  = "#C8553D",
  Patescibacteria = "#8E7CC3"
)

a <- taijitree(
  tree_a,
  width = 40,
  height = 50,
  verbose = FALSE
) |>
  add_extra_data(
    first[c("label", "phylum")],
    quiet = TRUE
  ) |>
  adjust_collapse(
    first,
    tip_col = "label",
    clade_col = "phylum"
  )

a |>
  add_tree(
    collapse_fill_by = list(column = "phylum", palette = phylum_colours)
  )
```

![](clade-maps_files/figure-html/clade-a-1.png)

[`clade_info()`](../reference/clade_info.md) lists the clades with their
node, size and nesting. All six are top-level clades here, so
`parent_id` is empty and `depth` is 0.

``` r
clade_info(a)
#>          clade_id node n_tips     state parent_id depth
#> 1    Bacteroidota  151     27 collapsed      <NA>     0
#> 2  Pseudomonadota  177     37 collapsed      <NA>     0
#> 3 Patescibacteria  214     15 collapsed      <NA>     0
#> 4  Actinomycetota  229     24 collapsed      <NA>     0
#> 5     Bacillota_A  253     26 collapsed      <NA>     0
#> 6       Bacillota  278     19 collapsed      <NA>     0
```

[`clade_map()`](../reference/clade_map.md) turns the folded clades back
into a table of samples. This is the table to keep: it does not depend
on node numbers, only on sample names.

``` r
map <- clade_map(a)
head(map)
#>            tip_label     clade_id
#> 1 GB_GCA_022360355.1 Bacteroidota
#> 2 RS_GCF_936981045.1 Bacteroidota
#> 3 GB_GCA_013298025.1 Bacteroidota
#> 4 GB_GCA_903881215.1 Bacteroidota
#> 5 GB_GCA_018711925.1 Bacteroidota
#> 6 GB_GCA_016285455.1 Bacteroidota
nrow(map)
#> [1] 148
```

`write_clade_map(a, "clades.csv")` saves the same table as CSV, TSV or
Excel, and TaiJiTree Studio reads and writes these files too.

## Apply them to the second tree

On the second tree, the samples are matched by tip label and each clade
is again folded at the common ancestor of its matched samples.

``` r
b <- taijitree(
  tree_b,
  width = 40,
  height = 50,
  verbose = FALSE
) |>
  add_extra_data(
    major[c("label", "phylum")],
    quiet = TRUE
  ) |>
  adjust_collapse(map)

b |>
  add_tree(
    collapse_fill_by = list(column = "phylum", palette = phylum_colours)
  )
```

![](clade-maps_files/figure-html/clade-b-1.png)

The picture looks almost the same, but the clades now hold three times
as many genomes. The matching report says how this happened.

``` r
b$clade_report$clades[, c("id", "source", "matched", "covered", "extra")]
#>                id source matched covered extra
#> 1    Bacteroidota     27      27      80    53
#> 2  Pseudomonadota     37      37     112    75
#> 3 Patescibacteria     15      15      44    29
#> 4  Actinomycetota     24      24      71    47
#> 5     Bacillota_A     26      26      80    54
#> 6       Bacillota     19      19      55    36
```

`source` is the number of samples the table lists for a clade, `matched`
how many of them were found in the tree, and `covered` how many tips the
folded clade actually contains. The difference is `extra`: tips that sit
inside the clade although the table never mentioned them.

## Find the extra samples

Here the extra tips are the genomes added in the second round, so
finding them is good news. In other cases an extra tip is a warning
sign: a sample that does not belong to the group has landed inside it,
or the group is not a clade in the new tree. Either way it is worth
looking at them.

``` r
covered <- clade_map(b)
extra <- setdiff(
  covered$tip_label,
  map$tip_label
)
length(extra)
#> [1] 294
```

Mark them in orange on the unfolded second tree.

``` r
round_two <- data.frame(
  label = extra,
  round = "added later"
)

taijitree(
  tree_b,
  width = 60,
  height = 60,
  verbose = FALSE
) |>
  add_extra_data(
    round_two,
    quiet = TRUE
  ) |>
  add_circular_tree(
    color = "grey55",
    linewidth = 0.2
  ) |>
  add_tip_points(
    color = round,
    size = 0.7,
    palette = c("added later" = "#D55E00"),
    na_color = "transparent"
  ) |>
  adjust_legend_position("none")
```

![](clade-maps_files/figure-html/extra-plot-1.png)

The new genomes are spread across all six clades, which is what we
expect from sampling every third genome.

## Summarise what each clade holds

Once clades are folded,
[`clade_summary()`](../reference/clade_summary.md) and
[`clade_pivot()`](../reference/clade_pivot.md) summarise sample data
clade by clade. They count every tip a clade covers, the hidden ones and
the extra ones included, not just the samples listed in the table.

``` r
traits <- major[c("label", "genome_size_mb", "gc_percentage")]

sizes <- clade_summary(
  b,
  data = traits,
  by = "label"
)
sizes[, c(
  "clade_id",
  "n_tips",
  "genome_size_mb.median",
  "gc_percentage.median"
)]
#>          clade_id n_tips genome_size_mb.median gc_percentage.median
#> 1    Bacteroidota     80                3.1830             41.94915
#> 2  Pseudomonadota    112                3.6900             59.01661
#> 3 Patescibacteria     44                0.7985             41.42374
#> 4  Actinomycetota     71                3.5730             69.34277
#> 5     Bacillota_A     80                2.2605             46.77132
#> 6       Bacillota     55                2.4410             38.55639
#> 7           (all)    442                2.6215             47.34547
```

Patescibacteria stand out with a median genome of under 1 Mb, and
Actinomycetota with a median GC content close to 70%.

[`clade_pivot()`](../reference/clade_pivot.md) builds a cross table.
Here it checks that every folded clade on the second tree contains
genomes from exactly one phylum.

``` r
clade_pivot(
  b,
  data = major[c("label", "phylum")],
  by = "label",
  rows = "clade_id",
  cols = "phylum"
)
#>          clade_id Actinomycetota Bacillota Bacillota_A Bacteroidota
#> 1    Bacteroidota              0         0           0           80
#> 2  Pseudomonadota              0         0           0            0
#> 3 Patescibacteria              0         0           0            0
#> 4  Actinomycetota             71         0           0            0
#> 5     Bacillota_A              0         0          80            0
#> 6       Bacillota              0        55           0            0
#> 7           (all)             71        55          80           80
#>   Patescibacteria Pseudomonadota
#> 1               0              0
#> 2               0            112
#> 3              44              0
#> 4               0              0
#> 5               0              0
#> 6               0              0
#> 7              44            112
```

All counts sit on the diagonal, so none of the six clades has absorbed a
genome from another phylum.

## Next

Part 5 moves data next to the tree: [Add annotation tracks to a
tree](annotation-tracks.md).
