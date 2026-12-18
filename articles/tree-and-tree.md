# Compare two trees

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

Two trees of the same samples rarely agree everywhere. Drawing them face
to face with a line between the two copies of each sample shows where
they agree and where they do not. This kind of figure is often called a
tanglegram.

## Two trees of the same genomes

We take 32 GTDB genomes, eight from each of four phyla. The left tree is
their phylogeny. The right tree groups the same genomes by three genome
features only: size, GC content and coding density. If those features
followed ancestry closely, the two trees would look alike.

``` r
library(taijitree)

bac <- taijiread_tree(
  system.file("extdata", "bacteria_tree.nwk", package = "taijitree")
)
meta <- read.csv(
  system.file("extdata", "bacteria_metadata.csv", package = "taijitree")
)

phyla <- c(
  "Actinomycetota",
  "Bacteroidota",
  "Patescibacteria",
  "Pseudomonadota"
)
set.seed(7)
pool <- meta[meta$phylum %in% phyla, ]
by_phylum <- split(
  pool,
  pool$phylum
)
genomes <- do.call(
  rbind,
  lapply(
    by_phylum,
    function(d) d[sample(nrow(d), 8), ]
  )
)

phylogeny <- ape::keep.tip(
  bac,
  genomes$label
)
```

For the trait tree we leave out three genomes, as if their genome
features had not been measured. This gives us samples that exist on one
side only.

``` r
measured <- genomes[-c(3, 12, 30), ]
features <- scale(
  measured[c("genome_size_mb", "gc_percentage", "coding_density")]
)
rownames(features) <- measured$label

trait_tree <- ape::as.phylo(
  hclust(
    dist(features),
    method = "average"
  )
)

c(phylogeny = ape::Ntip(phylogeny), traits = ape::Ntip(trait_tree))
#> phylogeny    traits 
#>        32        29
```

## Draw each tree on its own

Both trees use the same phylum colours. The right tree is mirrored with
[`adjust_tree_rotation()`](../reference/adjust_tree_rotation.md) so its
tips face left, towards the other tree.

``` r
phylum_colours <- c(
  Pseudomonadota  = "#3B6FB6",
  Bacteroidota    = "#E3A33B",
  Actinomycetota  = "#C8553D",
  Patescibacteria = "#8E7CC3"
)
groups <- genomes[c("label", "phylum")]

left <- taijitree(
  phylogeny,
  width = 45,
  height = 70,
  verbose = FALSE
) |>
  add_extra_data(
    groups,
    quiet = TRUE
  ) |>
  add_tree(
    color = phylum,
    palette = phylum_colours,
    internal_dominant_color = TRUE
  ) |>
  add_tip_points(
    color = phylum,
    palette = phylum_colours,
    size = 1.2
  ) |>
  adjust_legend_position("none")

right <- taijitree(
  trait_tree,
  width = 45,
  height = 70,
  verbose = FALSE
) |>
  add_extra_data(
    groups,
    quiet = TRUE
  ) |>
  adjust_tree_rotation(mirror = "horizontal") |>
  add_tree(
    color = phylum,
    palette = phylum_colours,
    internal_dominant_color = TRUE
  ) |>
  add_tip_points(
    color = phylum,
    palette = phylum_colours,
    size = 1.2
  ) |>
  adjust_legend_position("none")

left
right
```

![](tree-and-tree_files/figure-html/trees-1.png)

![](tree-and-tree_files/figure-html/trees-2.png)

The phylogeny keeps every phylum together, as it should. The trait tree
already mixes them: Actinomycetota, for instance, appear in two places.

## Put both trees on one canvas

[`taijifigure()`](../reference/taijifigure.md) creates a canvas, and
[`add_tree_panel()`](../reference/add_tree_panel.md) places a finished
tree on it with an ID that later steps refer to.

``` r
fig <- taijifigure(
  width = 140,
  height = 75
) |>
  add_tree_panel(
    left,
    id = "phylogeny"
  ) |>
  add_tree_panel(
    right,
    id = "traits"
  )
fig
```

![](tree-and-tree_files/figure-html/canvas-1.png)

## Link the matching tips

Links come from a table with one row per pair: a column of tip labels
for each panel. Here the labels are identical in both trees, but they
need not be; any two columns that pair the samples will do.

``` r
links <- data.frame(
  phylogeny = genomes$label,
  traits = genomes$label,
  phylum = genomes$phylum
)
head(
  links,
  3
)
#>            phylogeny             traits         phylum
#> 1 RS_GCF_900119365.1 RS_GCF_900119365.1 Actinomycetota
#> 2 RS_GCF_016907455.1 RS_GCF_016907455.1 Actinomycetota
#> 3 GB_GCA_902405995.1 GB_GCA_902405995.1 Actinomycetota
```

Start with one link to check that the table points where you expect.

``` r
fig |>
  add_panel_links(
    links[1, ],
    from = "phylogeny",
    from_id = "phylogeny",
    to = "traits",
    to_id = "traits",
    color = "black"
  )
```

![](tree-and-tree_files/figure-html/one-link-1.png)

Then pass the whole table, coloured by phylum. Lower opacity keeps the
dense middle readable.

``` r
fig |>
  add_panel_links(
    links,
    from = "phylogeny",
    from_id = "phylogeny",
    to = "traits",
    to_id = "traits",
    color_by = "phylum",
    palette = phylum_colours,
    alpha = 0.6
  )
#> Warning: add_panel_links(): 29 of 32 relations linked.
#> * not found in `to`: GB_GCA_902405995.1, GB_GCA_902514625.1, RS_GCF_902833645.1
```

![](tree-and-tree_files/figure-html/all-links-1.png)

The warning lists the three genomes that have no partner in the trait
tree. Their tips on the left stay without a link; nothing is matched to
a wrong tip. Check this list every time: a typo in a label shows up here
too.

Most links cross the middle. Patescibacteria mostly end up in the upper
half of the trait tree and several Actinomycetota group at the bottom,
but size, GC and coding density on their own do not recover the
phylogeny.

## Reorder branches to untangle the links

Swapping the two children of a node changes neither tree, only the order
of its tips, and with it the number of crossings. Here the right tree is
drawn with `right = TRUE`, which ladderizes in the other direction.

``` r
right_flipped <- taijitree(
  trait_tree,
  width = 45,
  height = 70,
  verbose = FALSE
) |>
  add_extra_data(
    groups,
    quiet = TRUE
  ) |>
  adjust_tree_rotation(mirror = "horizontal") |>
  add_tree(
    color = phylum,
    palette = phylum_colours,
    internal_dominant_color = TRUE,
    right = TRUE
  ) |>
  add_tip_points(
    color = phylum,
    palette = phylum_colours,
    size = 1.2
  ) |>
  adjust_legend_position("none")

taijifigure(
  width = 140,
  height = 75
) |>
  add_tree_panel(
    left,
    id = "phylogeny"
  ) |>
  add_tree_panel(
    right_flipped,
    id = "traits"
  ) |>
  add_panel_links(
    links,
    from = "phylogeny",
    from_id = "phylogeny",
    to = "traits",
    to_id = "traits",
    color_by = "phylum",
    palette = phylum_colours,
    alpha = 0.6
  )
```

![](tree-and-tree_files/figure-html/untangle-1.png)

The Actinomycetota links at the top now run almost straight across.
Crossings that remain after reordering reflect real differences between
the trees; crossings that disappear were only a matter of display order.
For single nodes, [`adjust_rotate()`](../reference/adjust_rotate.md)
from [Reroot, rotate and subset a tree](tree-editing.md) gives finer
control.

## Save the figure

[`save_plot()`](../reference/save_plot.md) works for figures just as for
single trees. The canvas size set in
[`taijifigure()`](../reference/taijifigure.md) is the size of the
output.

``` r
tanglegram <- fig |>
  add_panel_links(
    links,
    from = "phylogeny",
    from_id = "phylogeny",
    to = "traits",
    to_id = "traits",
    color_by = "phylum",
    palette = phylum_colours,
    alpha = 0.6
  )

save_plot(
  tanglegram,
  "tanglegram.pdf",
  view_plot = FALSE
)
```

## Next

[Connect tips to a map](tree-and-map.md) uses the same canvas with a map
in the second panel.
