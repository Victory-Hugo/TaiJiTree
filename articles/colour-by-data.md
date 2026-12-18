# Colour the tree by data

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

Colour is the quickest way to put data on a tree. This tutorial explains
where branch colours come from, how to bring in your own sample table,
and how to pick palettes that look good and read well.

## Where the colours come from

In [Draw your first tree](taijitree.md) a single argument coloured the
branches by `dN`.

``` r
library(taijitree)

p <- taijitree(
  taiji_example_codeml_tree,
  verbose = FALSE
)

p |>
  add_tree(color = dN) |>
  add_tip_labels()
```

![](colour-by-data_files/figure-html/dn-1.png)

[`node_info()`](../reference/node_info.md) shows the table behind the
picture.

``` r
info <- node_info(p)
columns <- c("node", "parent", "label", "isTip", "branch.length", "dN")
info[c(1, 2, 15:18), columns]
#>    node parent label isTip branch.length     dN
#> 1     1     16     K  TRUE      0.081785 0.0020
#> 2     2     16     N  TRUE      0.062341 0.0007
#> 15   15     28     M  TRUE      0.009195 0.0007
#> 16   16     16  <NA> FALSE      0.000000     NA
#> 17   17     16  <NA> FALSE      0.231628 0.0033
#> 18   18     17  <NA> FALSE      0.059308 0.0053
```

Each row is a node. Tips come first (nodes 1 to 15, `isTip` is `TRUE`),
then the internal nodes. The root is node 16, and its `parent` is
itself.

A value stored on a node describes the branch that leads *into* that
node from its parent. So the `dN` on row 1 belongs to the terminal
branch of tip K, and the `dN` on row 17 belongs to the long internal
branch above node 17. The root has no incoming branch, which is why its
`dN` is missing and the root line is grey.

Keep this rule in mind when you bring in your own values: tip data
colour the terminal branches, node data colour the internal branches.

## Match a table to the tips

Most of the time the data sit in a separate table. The bacteria example
pairs a 1,200-genome tree from the Genome Taxonomy Database (GTDB) with
a metadata table. Let’s start with just two columns.

``` r
bac <- taijiread_tree(
  system.file("extdata", "bacteria_tree.nwk", package = "taijitree")
)
meta <- read.csv(
  system.file("extdata", "bacteria_metadata.csv", package = "taijitree")
)

groups <- meta[c("label", "major_phylum")]
groups[c(1, 230, 460, 690, 920, 1150), ]
#>                   label    major_phylum
#> 1    RS_GCF_008329965.1            <NA>
#> 230  GB_GCA_016717285.1    Bacteroidota
#> 460  GB_GCA_002470565.1  Pseudomonadota
#> 690  GB_GCA_001823925.1 Patescibacteria
#> 920  GB_GCA_019415925.1     Bacillota_A
#> 1150 GB_GCA_016194625.1            <NA>
table(
  groups$major_phylum,
  useNA = "ifany"
)
#> 
#>  Actinomycetota       Bacillota     Bacillota_A    Bacteroidota Patescibacteria 
#>              71              55              80              80              44 
#>  Pseudomonadota            <NA> 
#>             112             758
```

Each row is one genome. `label` holds the genome accession, exactly as
it appears at the tips of the tree, and `major_phylum` is a category. It
names the six largest phyla in the sample and is `NA` for genomes from
all other phyla.

[`add_extra_data()`](../reference/add_extra_data.md) joins the table to
the tree. It looks for a column whose values match the tip labels, and
reports what it found.

``` r
x <- taijitree(
  bac,
  width = 65,
  height = 65,
  verbose = FALSE
) |>
  add_extra_data(groups)
#> add_extra_data() guessed join key: tree_by = "label", data_by = "label" (1200/1200 matched, 100%).
```

All 1,200 rows found their tip. The order of the rows does not matter,
because rows are matched by label and not by position. Shuffle the table
and the result is the same:

``` r
set.seed(1)
shuffled <- groups[sample(nrow(groups)), ]

y <- taijitree(
  bac,
  verbose = FALSE
) |>
  add_extra_data(
    shuffled,
    quiet = TRUE
  )

identical(
  node_info(x)$major_phylum,
  node_info(y)$major_phylum
)
#> [1] TRUE
```

### Finding rows that do not match

Real tables are rarely that clean. Here five rows are missing and one
label has a typo.

``` r
messy <- groups[-(1:5), ]
messy$label[1] <- "GCF_typo"

z <- taijitree(
  bac,
  verbose = FALSE
) |>
  add_extra_data(messy)
#> add_extra_data() guessed join key: tree_by = "label", data_by = "label" (1194/1200 matched, 99.5%).
```

The message says 1,194 of 1,200 tips found a row. Two lines of base R
tell you which ones did not.

``` r
setdiff(messy$label, bac$tip.label)      # rows without a tip
#> [1] "GCF_typo"
head(setdiff(bac$tip.label, messy$label)) # tips without a row
#> [1] "RS_GCF_008329965.1" "GB_GCA_003246505.1" "GB_GCA_900315435.1"
#> [4] "GB_GCA_024684115.1" "GB_GCA_009786675.1" "GB_GCA_002308875.1"
```

Tips without a row get `NA` and are drawn in the missing-value colour,
so nothing breaks. Duplicated sample IDs are a different matter. A tip
cannot take two rows, so
[`add_extra_data()`](../reference/add_extra_data.md) stops with an
error:

``` r
twice <- rbind(
  groups,
  groups[1:2, ]
)

taijitree(
  bac,
  verbose = FALSE
) |>
  add_extra_data(twice)
#> Error:
#> ! `data_by` contains duplicated keys. `add_extra_data()` requires one annotation row per tree node or tip.
```

## Colour the tips by a category

With the table joined, `major_phylum` can be used like any built-in
annotation. Start with the tips.

``` r
x |>
  add_circular_tree(color = "grey60") |>
  add_tip_points(
    color = major_phylum,
    size = 0.7
  )
```

![](colour-by-data_files/figure-html/tip-points-1.png)

The six phyla form clean blocks on the tree. The grey points are genomes
from smaller phyla, which have `NA` in this column.

What happens if you colour the branches instead?

``` r
x |>
  add_circular_tree(
    color = major_phylum,
    linewidth = 0.25
  )

x |>
  add_circular_tree(
    color = major_phylum,
    linewidth = 0.25,
    internal_dominant_color = TRUE
  )
```

![](colour-by-data_files/figure-html/branch-tips-only-1.png)

![](colour-by-data_files/figure-html/branch-tips-only-2.png)

On the left only the terminal branches get a colour. The phylum is known
for the sampled genomes, not for their ancestors, so the internal
branches have no value and stay grey. On the right,
`internal_dominant_color = TRUE` paints each internal branch with the
most frequent category among the tips below it. That makes the groups
easier to see, but it is a drawing convenience, not an ancestral state
reconstruction. Say so in your figure legend if you use it.

## Colour branches by a continuous value

Numbers get a colour gradient. Back on the codeml tree, `dS` is the
number of synonymous substitutions per synonymous site, estimated for
every branch.

``` r
p |>
  add_tree(
    color = dS,
    palette = "viridis",
    linewidth = 0.8
  ) |>
  add_tip_labels()

p |>
  add_tree(
    color = dS,
    palette = "viridis",
    linewidth = 0.8,
    continuous = FALSE
  ) |>
  add_tip_labels()
```

![](colour-by-data_files/figure-html/continuous-1.png)

![](colour-by-data_files/figure-html/continuous-2.png)

By default the colour of a branch blends from the value of its parent
branch into its own value, which makes trends easy to follow along a
lineage. With `continuous = FALSE` (right) every branch is painted in a
single colour, its own value. Look at the branches leading to D and to J
and L: on the left they start yellow, inherited from the long branch
above them, and on the right they are plainly blue. When each value
belongs strictly to one branch, as codeml estimates do, the flat version
is the more literal one.

## Choose a colour palette

The `palette` argument takes the name of a built-in palette, a vector of
colours, or a named vector.
[`taijitree_palettes()`](../reference/taijitree_palettes.md) lists the
names by type.

``` r
taijitree_palettes("discrete")
#>  [1] "friendly"      "seaside"       "apple"         "friendly_long"
#>  [5] "okabeito"      "ibm"           "metro"         "candy"        
#>  [9] "alger"         "rainbow"       "Set2"
taijitree_palettes("continuous")
#> [1] "viridis"        "magma"          "inferno"        "plasma"        
#> [5] "cividis"        "rocket"         "mako"           "turbo"         
#> [9] "bluepinkyellow"
```

There are also diverging palettes and the full MetBrewer and lisa
collections of palettes inspired by paintings, about 200 names in all.
Here is a selection of palettes for categories, each shown with seven
levels.

![](colour-by-data_files/figure-html/discrete-card-1.png)

A palette with fewer colours than levels is stretched by interpolation,
so `seaside` and `metro`, with five colours each, gain in-between
shades. For many categories, pick a palette with at least as many
colours as you have levels.

And here are some for continuous values. The last three are diverging
palettes, light or dark in the middle, for values that run in two
directions from a midpoint.

![](colour-by-data_files/figure-html/continuous-card-1.png)

Both cards are drawn with TaiJiTree itself, as tile and heatmap tracks
beside an invisible star-shaped tree.

### The same tree, four palettes

To compare palettes fairly, keep only the six large phyla so that every
branch has a category.

``` r
major <- meta[!is.na(meta$major_phylum), ]
bac6 <- ape::keep.tip(
  bac,
  major$label
)

x6 <- taijitree(
  bac6,
  width = 55,
  height = 55,
  verbose = FALSE
) |>
  add_extra_data(
    major[c("label", "phylum")],
    quiet = TRUE
  )
```

``` r
x6 |>
  add_circular_tree(
    color = phylum,
    palette = "friendly",
    linewidth = 0.3,
    internal_dominant_color = TRUE
  )
x6 |>
  add_circular_tree(
    color = phylum,
    palette = "Set2",
    linewidth = 0.3,
    internal_dominant_color = TRUE
  )
x6 |>
  add_circular_tree(
    color = phylum,
    palette = "Juarez",
    linewidth = 0.3,
    internal_dominant_color = TRUE
  )
x6 |>
  add_circular_tree(
    color = phylum,
    palette = "Isfahan2",
    linewidth = 0.3,
    internal_dominant_color = TRUE
  )
```

![](colour-by-data_files/figure-html/four-palettes-1.png)

![](colour-by-data_files/figure-html/four-palettes-2.png)

![](colour-by-data_files/figure-html/four-palettes-3.png)

![](colour-by-data_files/figure-html/four-palettes-4.png)

`friendly` (top left) is the default. Its colours come from the
Okabe-Ito set, which stays distinguishable for most readers with colour
vision deficiency. `Set2` is softer, and the two MetBrewer palettes,
`Juarez` and `Isfahan2`, bring a bit of character. Whatever you choose,
check that neighbouring groups do not end up with similar colours.

### Your own colours

A vector of colours works as a palette. Name the colours and each
category gets exactly the colour you assign, no matter the order of the
levels. That is the best way to keep colours consistent across several
figures.

``` r
phylum_colours <- c(
  Pseudomonadota  = "#3B6FB6",
  Bacteroidota    = "#E3A33B",
  Bacillota_A     = "#6AA66E",
  Bacillota       = "#A6CF8C",
  Actinomycetota  = "#C8553D",
  Patescibacteria = "#8E7CC3"
)

x6 |>
  add_circular_tree(
    color = phylum,
    palette = phylum_colours,
    linewidth = 0.3,
    internal_dominant_color = TRUE
  )
```

![](colour-by-data_files/figure-html/named-palette-1.png)

The two Bacillota phyla get two shades of green on purpose: in GTDB,
Bacillota_A was split off from Bacillota, and the colours echo that.

### Missing values and transparent colours

Missing values use `na_color`. Back on the full tree, a pale grey lets
the six large phyla stand out against everything else.

``` r
x |>
  add_circular_tree(
    color = major_phylum,
    palette = phylum_colours,
    na_color = "grey85",
    linewidth = 0.25,
    internal_dominant_color = TRUE
  )
```

![](colour-by-data_files/figure-html/na-colour-1.png)

Any colour, palette entry or `na_color` can also be `"transparent"`. A
transparent category is simply not drawn, which is a neat way to mark
only some tips. Here we flag the genomes whose estimated completeness is
below 70%, which are likely to be fragmentary assemblies.

``` r
meta$completeness <- ifelse(
  meta$checkm_completeness < 70,
  "below 70%",
  "70% or more"
)

taijitree(
  bac,
  width = 65,
  height = 65,
  verbose = FALSE
) |>
  add_extra_data(
    meta[c("label", "completeness")],
    quiet = TRUE
  ) |>
  add_circular_tree(
    color = "grey70",
    linewidth = 0.2
  ) |>
  add_tip_points(
    color = completeness,
    size = 0.8,
    palette = c("below 70%" = "#D55E00", "70% or more" = "transparent")
  )
```

![](colour-by-data_files/figure-html/flag-1.png)

## Tidy up the legend

Legends take their titles from column names, which are not always what
you want readers to see.
[`adjust_legend_title()`](../reference/adjust_legend_title.md) renames
one legend, picked by its current title, and
[`adjust_legend_position()`](../reference/adjust_legend_position.md)
moves the legends.

``` r
x6 |>
  add_circular_tree(
    color = phylum,
    palette = phylum_colours,
    linewidth = 0.3,
    internal_dominant_color = TRUE
  ) |>
  adjust_legend_title(
    "Phylum (GTDB)",
    field = "phylum"
  ) |>
  adjust_legend_position("bottom") |>
  adjust_legend_style(text_size = 6.5)
```

![](colour-by-data_files/figure-html/legend-1.png)

## Next

Colour by itself already tells a story. To point at one particular
group, see [Highlight clades and annotate nodes](clades-and-nodes.md).
