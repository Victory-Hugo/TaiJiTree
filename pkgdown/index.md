

# TaiJiTree

TaiJiTree draws phylogenetic trees with a pipeable grammar on top of
[ggplot2](https://ggplot2.tidyverse.org). A tree becomes a tidy
coordinate table once, and every layer after that reads the same table,
so layouts, annotations, outer tracks and styling combine freely and
reproducibly.

**TaiJiTree Studio**, shipped in the same package, is a WebGL2 editor
for the same figures. It handles large trees interactively, works
offline, and writes the R code that reproduces the figure on screen.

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

Install the package from
[GitHub](https://github.com/Victory-Hugo/TaiJiTree):

``` r
# install.packages("remotes")
remotes::install_github("Victory-Hugo/TaiJiTree")
```

The viewer and Studio are installed with the package; no web service or
JavaScript build is needed to use them. The `treeio` package is needed
only to read trees that carry node annotations (BEAST, MrBayes, PAML and
similar).

## Where to start

- [Quick start](articles/taijitree.html): draw your first tree in four
  lines.
- Tutorials, in seven parts: tree layouts and readable labels; colouring
  by data, clades and time; tree editing and clade maps; annotation
  tracks, compositions and distributions; and two-panel figures with a
  second tree or a map. All are listed under
  [Articles](articles/index.html).
- [TaiJiTree Studio](https://www.taijitree.top/): the interactive editor
  online.
- [Reference](reference/index.html): every function.
