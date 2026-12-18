# Draw your first tree

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

Four lines of code and you have a phylogenetic tree.

``` r
library(taijitree)

taiji_example_codeml_tree |>
  taijitree() |>
  add_tree() |>
  add_tip_labels()
```

![](taijitree_files/figure-html/first-tree-1.png)

That is the whole recipe. The rest of the TaiJiTree tutorials add to it
one line at a time.

## What each line does

`taiji_example_codeml_tree` is a small example tree that ships with the
package. It has 15 tips, labelled A to O, and comes from a codeml
analysis in PAML, so every branch carries its own substitution
estimates.

[`taijitree()`](../reference/taijitree.md) turns the tree into a
TaiJiTree object. It reads the topology, the branch lengths and any
annotations, and sets up a plotting panel of 50 × 50 mm. Nothing is
drawn yet.

[`add_tree()`](../reference/add_tree.md) draws the branches. The default
layout is rectangular, with the root on the left and the tips on the
right.

[`add_tip_labels()`](../reference/add_tip_labels.md) writes the tip
names next to the tips.

Every function after [`taijitree()`](../reference/taijitree.md) adds one
layer, and the native pipe `|>` passes the object from one step to the
next. Layers are drawn in the order you add them, so a later layer sits
on top of an earlier one.

> **Note**
>
> The example trees are `treedata` objects, which need the
> [treeio](https://bioconductor.org/packages/treeio/) package from
> Bioconductor. Install it once with `BiocManager::install("treeio")`.

## Colour the branches by data

The codeml tree stores several values for every branch. One of them is
`dN`, the estimated number of nonsynonymous substitutions per
nonsynonymous site along that branch. Give the column name to `color`
and the branches take on a colour scale.

``` r
taiji_example_codeml_tree |>
  taijitree() |>
  add_tree(color = dN) |>
  add_tip_labels()
```

![](taijitree_files/figure-html/colour-dn-1.png)

A legend appears without being asked for. The short vertical line at the
root stays grey because the root has no branch of its own and therefore
no `dN` value. TaiJiTree draws missing values in grey rather than
guessing one.

Curious which other columns the tree carries? Print the object before
any layer is added.

``` r
taiji_example_codeml_tree |>
  taijitree()
```

The card lists the tips and internal nodes, the keys that external
tables can be matched on, and the eight annotation columns. Any of them
can go into `color`.

## Try another layout

Each layout has its own `add_*_tree()` function and they all take the
same arguments. Swap [`add_tree()`](../reference/add_tree.md) for
[`add_dendrogram_tree()`](../reference/add_dendrogram_tree.md) and keep
everything else.

``` r
taiji_example_codeml_tree |>
  taijitree() |>
  add_tree(color = dN) |>
  add_tip_labels()

taiji_example_codeml_tree |>
  taijitree() |>
  add_dendrogram_tree(color = dN) |>
  add_tip_labels()
```

![](taijitree_files/figure-html/layouts-1.png)

![](taijitree_files/figure-html/layouts-2.png)

Same tree, same colours, now standing upright with the root at the top.
Branch length runs down the page instead of across it. Fans, circles and
unrooted layouts work the same way and are compared in [Choose a tree
layout](layouts.md).

## Save the figure

Assign the plot to a name and pass it to
[`save_plot()`](../reference/save_plot.md). The file extension picks the
format: PDF, SVG and PNG all work.

``` r
p <- taiji_example_codeml_tree |>
  taijitree() |>
  add_tree(color = dN) |>
  add_tip_labels()

save_plot(
  p,
  "tree.pdf"
)
```

![](taijitree_files/figure-html/save-1.png)

[`save_plot()`](../reference/save_plot.md) writes the file to your
working directory and shows the plot once more so you can see what was
saved. The page size follows the panel size plus a small margin, so the
50 mm tree stays 50 mm in the PDF. Change the panel size in
[`taijitree()`](../reference/taijitree.md), for example
`taijitree(width = 120, height = 90)`.

## Where to go next

- Have a tree of your own? [Choose a tree layout](layouts.md) shows how
  to read Newick and NEXUS files and compares all twelve layouts.
- Want to explore a large tree by clicking around? [TaiJiTree
  Studio](studio.md) opens the same tree in an interactive editor and
  writes the R code for you.
