# Show composition and distributions

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

The tracks in [Add annotation tracks to a tree](annotation-tracks.md)
show one value per tip. Often a tip has more: the parts that make up a
total, or repeated measurements of the same thing. This tutorial draws
both.

## Two tables with several rows per tip

The example tree is a random 120-tip test tree that comes with the
package. We keep 30 tips so the tracks stay readable. The two tables
hold made-up data, which keeps the example simple and makes no claim
about real organisms.

``` r
library(taijitree)

tree <- ape::read.tree(
  system.file("extdata", "example_tree.nwk", package = "taijitree")
)
tips <- tree$tip.label[1:30]
tree <- ape::keep.tip(
  tree,
  tips
)

x <- taijitree(
  tree,
  width = 50,
  height = 60,
  verbose = FALSE
)
```

The first table is a composition: for each sample, the number of genes
in three parts of a genome. One row is one part of one sample.

``` r
genes <- read.csv(
  system.file("extdata", "compositional_data.csv", package = "taijitree")
)
genes <- genes[genes$sample_id %in% tips, ]
genes$component <- factor(
  genes$component,
  levels = c("core", "accessory", "mobile")
)
head(genes)
#>   sample_id component count
#> 1        t1      core    10
#> 2        t1 accessory    14
#> 3        t1    mobile    10
#> 4        t2      core    13
#> 5        t2 accessory    14
#> 6        t2    mobile    10
```

The second table holds repeated measurements: eight replicates per
sample. One row is one measurement.

``` r
replicates <- read.csv(
  system.file("extdata", "replicate_measurements.csv", package = "taijitree")
)
replicates <- replicates[replicates$sample_id %in% tips, ]
head(replicates)
#>   sample_id measure
#> 1        t1   26.85
#> 2        t1   28.70
#> 3        t1   23.86
#> 4        t1   30.50
#> 5        t1   38.61
#> 6        t1   25.06
```

Neither table has a `label` column, so every layer below gets
`by = c(label = "sample_id")`: the tree’s `label` matches the table’s
`sample_id`. Turning `component` into a factor fixes the order of the
parts in the bars and the legend.

## Stack the parts of a whole

[`add_extra_absolute_bar()`](../reference/add_extra_absolute_bar.md)
stacks the counts, so the length of each bar is the total.
[`add_extra_relative_bar()`](../reference/add_extra_relative_bar.md)
scales every bar to 1, so you compare shares instead.

``` r
gene_colours <- c(
  core = "#0072B2",
  accessory = "#E69F00",
  mobile = "#CC79A7"
)

x |>
  add_tree() |>
  add_tip_labels() |>
  add_extra_absolute_bar(
    data = genes,
    by = c(label = "sample_id"),
    value = count,
    color = component,
    palette = gene_colours,
    width = 0.6,
    gap = 0.18,
    axis = TRUE
  )

x |>
  add_tree() |>
  add_tip_labels() |>
  add_extra_relative_bar(
    data = genes,
    by = c(label = "sample_id"),
    value = count,
    color = component,
    palette = gene_colours,
    width = 0.6,
    gap = 0.18,
    axis = TRUE
  )
```

![](composition-distributions_files/figure-html/bars-1.png)

![](composition-distributions_files/figure-html/bars-2.png)

The left plot shows that t4 and t22 have far fewer genes than their
neighbours. The right plot hides that, but shows that t28 has no core
genes at all. Keep absolute values when the totals mean something, and
switch to shares when samples differ in size for reasons you are not
interested in, such as sequencing depth.

## Summarise repeated measurements

Box plots, violins and ridges all summarise the eight replicates of each
tip, each in its own way.

``` r
x |>
  add_tree() |>
  add_tip_labels() |>
  add_extra_boxplot(
    data = replicates,
    by = c(label = "sample_id"),
    value = measure,
    width = 0.6,
    gap = 0.18,
    axis = TRUE,
    legend = FALSE
  )

x |>
  add_tree() |>
  add_tip_labels() |>
  add_extra_violin(
    data = replicates,
    by = c(label = "sample_id"),
    value = measure,
    width = 0.6,
    gap = 0.18,
    axis = TRUE,
    legend = FALSE
  )

x |>
  add_tree() |>
  add_tip_labels() |>
  add_extra_ridge(
    data = replicates,
    by = c(label = "sample_id"),
    value = measure,
    width = 0.6,
    gap = 0.18,
    axis = TRUE,
    legend = FALSE
  )
```

![](composition-distributions_files/figure-html/distributions-1.png)

![](composition-distributions_files/figure-html/distributions-2.png)

![](composition-distributions_files/figure-html/distributions-3.png)

The box plot reads off quartiles and flags outliers, such as the single
high value of t6. Violins and ridges show the shape of each
distribution, which is honest only with enough replicates: with eight
values, a bump may be one point. Ridges overlap less than violins when
tips are close together, so they suit dense trees better.

## Wrap them around a circle

The same layers work on circular trees. Shares are the easier read on a
ring because every bar ends at the same circle.

``` r
x |>
  add_circular_tree() |>
  add_extra_relative_bar(
    data = genes,
    by = c(label = "sample_id"),
    value = count,
    color = component,
    palette = gene_colours,
    width = 0.4,
    gap = 0.05
  )
```

![](composition-distributions_files/figure-html/circular-1.png)

## Next

[Combine multiple annotation tracks](multiple-tracks.md) stacks several
of these tracks and controls their order and spacing.
