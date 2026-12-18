# TaiJiTree Studio

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

TaiJiTree Studio is the interactive side of TaiJiTree. It draws large
trees with WebGL in the browser or the RStudio and Positron viewers, and
it works offline. Everything you set up there can return to R as code or
as a project file.

![](figures/studio-main.png)

TaiJiTree Studio with the 1,500-tip tree of life, a fan layout and three
outer tracks.

## Open Studio

[`show_webgl()`](../reference/show_webgl.md) with `gui = TRUE` opens
Studio on a tree. The tree can be an
[`ape::phylo`](https://rdrr.io/pkg/ape/man/read.tree.html) object, a
[`treeio::treedata`](https://rdrr.io/pkg/tidytree/man/treedata.html)
object, or a `taijitree` object that has already been drawn, in which
case its layout, branch colours and annotation layers carry over.

``` r
library(taijitree)

tree <- taijiread_tree(
  system.file("extdata", "life_tree.nwk", package = "taijitree")
)
show_webgl(
  tree,
  gui = TRUE,
  layout = "fan"
)
```

``` r
x <- taijitree(tree) |>
  add_fan_tree(linewidth = 0.4) |>
  add_tip_labels()

show_webgl(
  x,
  gui = TRUE,
  elementId = "tree"
)
```

The widget opens in the RStudio or Positron viewer, in a browser, in R
Markdown documents and in Shiny applications. Without `gui = TRUE`,
[`show_webgl()`](../reference/show_webgl.md) shows the tree with a panel
for the selected node.

Studio includes three offline scientific examples, with 1,500 (life),
1,200 (bacteria) and 1,610 (virus) tips, that can be loaded from the
interface. Their sources and licences are described in `DATA_SOURCES.md`
in the `extdata` directory of the installed package.

## What Studio can do

| Area         | Contents                                                                                                                                                                                                                                                          |
|--------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Layout       | rectangular, fan, circular, ape, radial, inward circular, slanted and dendrogram layouts; ladderize; rotation and mirroring; branch curvature                                                                                                                     |
| Tree         | branch colour and width, colour mapped from data, collapsing and expanding clades                                                                                                                                                                                 |
| Node actions | selecting a node, expanding or collapsing it, rotating its children, extracting a subtree, re-rooting, copying the tip labels of a clade                                                                                                                          |
| Layers       | tip labels, tip and node symbols, node labels, branch lengths, highlights, clade labels, links, node ranges, node pies, outer heatmaps, tiles, bars, points, boxplots and tip lines, scale bar and scale grid; layers can be shown, hidden, reordered and deleted |
| Data         | importing annotation tables, a data viewer, searching tips                                                                                                                                                                                                        |
| Export       | PNG, SVG and PDF of the current view; Studio projects; an R script                                                                                                                                                                                                |

## Move between Studio and R

**R code panel.** The panel under the canvas shows the R code that
reproduces the current figure. It updates as settings change. *Copy*
places the code on the clipboard and *Download script* saves a runnable
script.

**Project files.** *Export* offers a Studio project, a self-contained,
compressed file with the tree, stable node identifiers, annotation
tables, layers and their settings, collapsed clades, zoom and selection.
*Import* restores it on another computer, offline. From R,
[`export_studio_project()`](../reference/export_studio_project.md)
writes the same kind of file from a finished plot, so a figure built in
R can be opened and refined in Studio:

``` r
export_studio_project(
  x,
  "tree.taijitree.gz"
)
```

**Tree files.** *Import* opens Newick, NEXUS, NHX, BEAST Newick,
phyloXML, jplace, PHYLIP tree files, Nextstrain JSON and the TaiJiTree
JSON format directly in the browser. Output of other programs, such as
IQ-TREE, PAML, HyPhy or MrBayes, is read in R with
[`taijiread_tree()`](../reference/taijiread_tree.md) and converted with
[`taijiwrite_tree()`](../reference/taijiwrite_tree.md) to the format
that Studio imports:

``` r
taijiwrite_tree(
  tree,
  "tree.taijitree.json",
  format = "taijitree"
)
```

**Shiny.** The state of the interface is reported as
`input$<elementId>_config`.
[`apply_webgl_config()`](../reference/apply_webgl_config.md) turns it
back into a `taijitree` object that can be saved with
[`save_plot()`](../reference/save_plot.md):

``` r
p <- apply_webgl_config(
  x,
  input$tree_config
)
save_plot(
  p,
  "tree.pdf"
)
```

## Typical workflow

1.  Call `show_webgl(tree, gui = TRUE)` on a tree, or on a `taijitree`
    object.
2.  Choose a layout and adjust the branches in the side panel.
3.  Import an annotation table, then add layers: labels, symbols,
    highlights, outer tracks.
4.  Click nodes to collapse clades, rotate children or re-root.
5.  Export the picture, or copy the R code and continue in R.

## Large trees

Studio draws only what is visible and updates the view on demand.
Collapsing clades keeps the topology, node identifiers, branch lengths
and data intact. The render performance panel in the top bar reports the
time spent in each stage. Timing results and their measurement
conditions are recorded in `webgl/BENCHMARK.md` of the source
repository.
