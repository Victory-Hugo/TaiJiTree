# Choose a tree layout

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

The same tree can be drawn as a ladder, a circle, an upright dendrogram
or a star-shaped network. This tutorial starts from a tree file,
compares the layouts that matter most, and ends with a gallery of all
twelve.

## Read your own tree

[`taijiread_tree()`](../reference/taijiread_tree.md) reads a tree file
and works out the format from its contents. The package ships the codeml
tree from [Draw your first tree](taijitree.md) as a plain Newick file,
so let’s read that one.

``` r
library(taijitree)

path <- system.file(
  "extdata",
  "codeml_tree.nwk",
  package = "taijitree"
)
tree <- taijiread_tree(path)
tree
#> 
#> Phylogenetic tree with 15 tips and 13 internal nodes.
#> 
#> Tip labels:
#>   K, N, D, L, J, G, ...
#> 
#> Unrooted; includes branch length(s).
```

The result is an ordinary `phylo` object from the ape package. Use your
own file path in place of `path`. Newick, NEXUS, NHX, phyloXML and
jplace files are recognised, and so is the output of BEAST, IQ-TREE,
RAxML, MrBayes, PAML and several other programs. When the detection
guesses wrong, name the format:
`taijiread_tree(path, format = "nexus")`.

Already have a tree in R? [`taijitree()`](../reference/taijitree.md)
takes a `phylo` object from ape and a `treedata` object from treeio
directly, so a tree read with
[`ape::read.tree()`](https://rdrr.io/pkg/ape/man/read.tree.html) or
[`treeio::read.beast()`](https://rdrr.io/pkg/treeio/man/beast-parser.html)
needs no conversion.

``` r
tree |>
  taijitree() |>
  add_tree() |>
  add_tip_labels()
```

![](layouts_files/figure-html/phylo-1.png)

The plain Newick file has the topology and the branch lengths but none
of the codeml estimates, so there is nothing to colour by yet.

## Rectangular, circular, fan or unrooted

Each layout has its own `add_*_tree()` function. Here are four of them
on the same tree, with nothing else changed.

``` r
p <- taijitree(
  tree,
  verbose = FALSE
)

p |> add_tree() |> add_tip_labels()
p |> add_circular_tree() |> add_tip_labels()
p |> add_fan_tree(open_angle = 120) |> add_tip_labels()
p |> add_equal_angle_tree() |> add_tip_labels()
```

![](layouts_files/figure-html/four-layouts-1.png)

![](layouts_files/figure-html/four-layouts-2.png)

![](layouts_files/figure-html/four-layouts-3.png)

![](layouts_files/figure-html/four-layouts-4.png)

`verbose = FALSE` keeps [`taijitree()`](../reference/taijitree.md) quiet
when the object is stored for later use.

The **rectangular** tree (top left) is the easiest to read. Labels sit
in one straight column and branch lengths can be compared along a single
axis. Choose it when people need to read every tip name.

The **circular** tree (top right) wraps the same column of tips around a
circle. It packs many tips into a square figure, which is why large
trees are so often drawn this way. The price is rotated labels, and less
room near the centre: tips N and K split off right at the root on short
branches, so their labels crowd each other.

The **fan** (bottom left) is a circle with a gap. `open_angle` sets the
size of the gap in degrees, and the gap is a handy place for a legend or
a scale.

The **unrooted** equal-angle tree (bottom right) ignores the position of
the root and spreads the branches evenly in all directions. Use it when
the root is unknown or irrelevant and the question is which groups
separate from which.

## Large trees

Fifteen labels fit nicely. Fifteen hundred call for a different plan.
The tree of life example has 1,500 tips and a `domain` annotation for
each of them.

``` r
domain_colours <- c(
  Archaea = "#E69F00",
  Archaeplastida = "#009E73",
  Bacteria = "#0072B2",
  Eukaryota = "#CC79A7"
)

life <- taijitree(
  taiji_example_life_tree,
  width = 70,
  height = 70,
  verbose = FALSE
)

life |>
  add_tree(
    color = domain,
    palette = domain_colours,
    linewidth = 0.2,
    internal_dominant_color = TRUE
  ) |>
  adjust_legend_position("none")

life |>
  add_circular_tree(
    color = domain,
    palette = domain_colours,
    linewidth = 0.2,
    internal_dominant_color = TRUE
  ) |>
  adjust_legend_position("none")
```

![](layouts_files/figure-html/big-tree-1.png)

![](layouts_files/figure-html/big-tree-2.png)

Bacteria are blue, Archaea orange, Eukaryota pink and the few
Archaeplastida green. The legends are switched off so that both trees
get the full width. Only the tips carry a domain, so
`internal_dominant_color = TRUE` colours each internal branch by the
most common domain among the tips below it. This is a display choice,
not an inference about ancestors.

In the rectangular layout every tip gets less than 0.05 mm of height and
the deep splits are squeezed against the left edge. The circular layout
gives the tips a circumference instead of a side, about three times more
room, and the four groups become easy to see.

## Branch lengths or a cladogram

By default the horizontal position of each node is its distance from the
root, the sum of the branch lengths along the way. In the codeml tree a
branch length is the expected number of nucleotide substitutions per
codon. [`add_scale_bar()`](../reference/add_scale_bar.md) adds a bar
that translates distance on the page back into those units.

``` r
p |>
  add_tree() |>
  add_tip_labels() |>
  add_scale_bar(
    length = 0.05,
    unit = "substitutions/codon"
  )
```

![](layouts_files/figure-html/scale-bar-1.png)

With `branch.length = "none"` every branch gets the same length and only
the branching order is drawn. This is a cladogram. Tips line up in a
column because they are all the same number of steps from the root,
which here says nothing about how much they have changed.

``` r
tree |>
  taijitree(branch.length = "none") |>
  add_tree() |>
  add_tip_labels()
```

![](layouts_files/figure-html/cladogram-1.png)

A cladogram helps when a few very long branches squash the rest of the
tree, as they do around tips N and K. Keep the original lengths whenever
the amount of change matters to the story.

## All twelve layouts

The gallery below uses a 40-tip random tree. Every layout function takes
the same arguments as [`add_tree()`](../reference/add_tree.md), so
anything you learn on one of them carries over. Click a name to open its
reference page.

``` r
gallery <- taijiread_tree(
  system.file("extdata", "example_tree.nwk", package = "taijitree")
)
gallery <- ape::keep.tip(
  gallery,
  gallery$tip.label[1:40]
)
g <- taijitree(
  gallery,
  width = 36,
  height = 36,
  verbose = FALSE
)
```

![](layouts_files/figure-html/gallery-1.png)

[add_tree()](../reference/add_tree.md)

![](layouts_files/figure-html/gallery-2.png)

[add_slanted_tree()](../reference/add_slanted_tree.md)

![](layouts_files/figure-html/gallery-3.png)

[add_ellipse_tree()](../reference/add_ellipse_tree.md)

![](layouts_files/figure-html/gallery-4.png)

[add_roundrect_tree()](../reference/add_roundrect_tree.md)

![](layouts_files/figure-html/gallery-5.png)

[add_dendrogram_tree()](../reference/add_dendrogram_tree.md)

![](layouts_files/figure-html/gallery-6.png)

[add_circular_tree()](../reference/add_circular_tree.md)

![](layouts_files/figure-html/gallery-7.png)

[add_fan_tree()](../reference/add_fan_tree.md)

![](layouts_files/figure-html/gallery-8.png)

[add_radial_tree()](../reference/add_radial_tree.md)

![](layouts_files/figure-html/gallery-9.png)

[add_inward_circular_tree()](../reference/add_inward_circular_tree.md)

![](layouts_files/figure-html/gallery-10.png)

[add_equal_angle_tree()](../reference/add_equal_angle_tree.md)

![](layouts_files/figure-html/gallery-11.png)

[add_ape_tree()](../reference/add_ape_tree.md)

![](layouts_files/figure-html/gallery-12.png)

[add_daylight_tree()](../reference/add_daylight_tree.md)

The first row keeps the root on the left (or at the top, for the
dendrogram) and changes only the shape of the connecting lines. The
second row bends the tree around a centre.
[`add_inward_circular_tree()`](../reference/add_inward_circular_tree.md)
turns it inside out, with the root on the outer ring and the tips
pointing inwards. The last row holds the three unrooted layouts, which
differ in how they spread the branches to avoid overlaps.

In the unrooted layouts distance from the root is no longer a
coordinate, so reference grids, time axes and node age bars are not
available there.

## Next

[Make a tree easier to read](readable-trees.md) works on labels, branch
style and figure size until the tree is ready for a paper.
