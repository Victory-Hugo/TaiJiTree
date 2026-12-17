

# TaiJiTree

TaiJiTree draws phylogenetic trees with a pipeable grammar on top of
[ggplot2](https://ggplot2.tidyverse.org). A tree becomes a tidy
coordinate table once, and every layer after that reads the same table,
so layouts, annotations, outer tracks and styling combine freely and
reproducibly.

**TaiJiTree Studio**, shipped in the same package, is a WebGL2 editor
for the same figures. It handles large trees interactively, works
offline, and writes the R code that reproduces the figure on screen.

``` r
library(taijitree)

tree <- taijiread_tree(system.file("extdata", "example_tree.nwk", package = "taijitree"))
meta <- read.csv(system.file("extdata", "tip_metadata.csv", package = "taijitree"))

taijitree(tree, width = 100, height = 100) |>
  add_extra_data(meta, quiet = TRUE) |>
  add_circular_tree(color = "host", palette = "Set2", linewidth = 0.4) |>
  add_highlight(node = 123, fill_color = "#E69F00", alpha = 0.2) |>
  add_clade_label(node = 123, label = "Clade A", bar_offset = 0.1, fontsize = 9) |>
  add_extra_tile(columns = "host", palette = "Set2", legend = FALSE) |>
  add_extra_heatmap(columns = c("dN", "dS"), palette = "viridis") |>
  add_extra_absolute_bar(value = abundance, color = "grey40")
```

<img src="home_files/figure-commonmark/hero-1.png" style="width:100.0%"
alt="A circular phylogenetic tree with a highlighted clade and three outer tracks." />

## Features

- **Twelve layouts** from one set of arguments: rectangular, dendrogram,
  slanted, ellipse, roundrect, circular, fan, radial, inward circular,
  equal angle, ape and daylight.
- **A pipeable grammar**: `add_*()` layers annotate tips, nodes and
  clades, `add_extra_*()` draws heatmaps, tiles, bars, points and
  boxplots around the tree, and `adjust_*()` changes appearance or edits
  the tree.
- **Data-driven colour** with built-in palettes, legends and fonts that
  stay consistent between layers.
- **Publication output** to PNG, PDF and SVG, with searchable text in
  PDF.
- **TaiJiTree Studio**: an offline WebGL2 editor that renders large
  trees interactively and generates the matching R code.

## Installation

Install the package from its source directory or from a source tarball:

``` r
# install.packages("remotes")
remotes::install_local("path/to/taijitree")
```

The viewer and Studio are installed with the package; no web service or
JavaScript build is needed to use them. The `treeio` package is needed
only to read trees that carry node annotations (BEAST, MrBayes, PAML and
similar).

See the [function reference](reference/index.html) for all available functions.
