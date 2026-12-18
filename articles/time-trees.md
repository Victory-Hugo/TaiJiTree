# Show evolutionary time and uncertainty

[![TaiJiTree logo](figures/taijitree.svg)TaiJiTree](taijitree.md)

In a dated tree the branch lengths are times, so the horizontal axis can
be read like a calendar. This tutorial adds a time axis to such a tree
and draws the uncertainty of the node ages.

## A dated tree

Dated trees usually come from BEAST, MCMCTree or a similar program, and
[`taijiread_tree()`](../reference/taijiread_tree.md) reads them with
their node annotations. To keep this page self-contained we simulate one
instead: a coalescent tree of 24 samples, scaled so that one
branch-length unit is one year.

``` r
library(taijitree)

set.seed(2024)
dated <- ape::rcoal(24)
dated$edge.length <- dated$edge.length * 15
```

All 24 tips end at the same time, as if every sample had been collected
in the same year. The root sits about 31 years before them.

Each node also gets an age and a 95% interval for that age, the kind of
summary a Bayesian dating analysis reports as a highest posterior
density (HPD) interval. Here the bounds are simply 80% and 125% of the
age.

``` r
depth <- ape::node.depth.edgelength(dated)

ages <- data.frame(
  node = seq_along(depth),
  age = round(max(depth) - depth, 6)
)
ages$age_95 <- lapply(
  ages$age,
  function(a) c(0.8 * a, 1.25 * a)
)
ages$age_95[ages$age == 0] <- list(NULL)

ages[24:28, ]
#>    node       age              age_95
#> 24   24  0.000000                NULL
#> 25   25 30.673797  24.53904, 38.34225
#> 26   26 11.760045 9.408036, 14.700056
#> 27   27  9.597821 7.678257, 11.997276
#> 28   28  9.559459 7.647567, 11.949324
```

The table has one row per node. `age` is the time between the node and
the tips, and `age_95` is a list column: each entry holds the two bounds
of the interval. Tips have an age of zero and no interval.

``` r
x <- taijitree(
  dated,
  width = 80,
  height = 55,
  verbose = FALSE
) |>
  add_extra_data(
    ages,
    quiet = TRUE
  )
```

## Add a reference grid

[`add_scale_grid()`](../reference/add_scale_grid.md) draws dashed lines
across the tree at round values of the distance from the root.

``` r
x |>
  add_tree() |>
  add_scale_grid()
```

![](time-trees_files/figure-html/grid-1.png)

The labels count years from the root, which is accurate but awkward. For
a dated tree you usually want to count backwards from the present.

## Count years back from the tips

With `time = "age"` the labels count back from the most recent tip, so
the tips sit at 0 and the root at about 31 years ago. The geometry of
the tree is unchanged, only the labels differ.

``` r
x |>
  add_tree() |>
  add_scale_grid(time = "age")
```

![](time-trees_files/figure-html/age-1.png)

## Put calendar years on the axis

If you know when the most recent samples were taken, use
`time = "calendar"` and give that date as `reference`. Decimal years
work, so 2024.5 means the middle of 2024.

``` r
x |>
  add_tree() |>
  add_scale_grid(
    time = "calendar",
    reference = 2024
  )
```

![](time-trees_files/figure-html/calendar-1.png)

## Mark every ten years

`interval` puts a line at every multiple of a step, and `position` adds
lines at values of your choice. Here a line every ten years plus one for
2015, both in calendar years.

``` r
x |>
  add_tree() |>
  add_scale_grid(
    time = "calendar",
    reference = 2024,
    interval = 10,
    position = 2015,
    color = "grey70"
  )
```

![](time-trees_files/figure-html/interval-1.png)

## Draw node age intervals

[`add_node_range()`](../reference/add_node_range.md) draws the interval
stored in a list column as a bar through each node.

``` r
x |>
  add_tree() |>
  add_node_range(
    range = age_95,
    color = "#0072B2",
    linewidth = 1.6,
    alpha = 0.4
  ) |>
  add_scale_grid(
    time = "calendar",
    reference = 2024,
    interval = 5
  )
```

![](time-trees_files/figure-html/ranges-1.png)

Read each bar against the axis: the interval at the root runs from about
1986 to 1999. Bars are longer for older nodes because the simulated
interval grows with the age, which is also what real dating analyses
tend to show.

In a circular tree time runs outwards from the centre, so the grid
becomes rings and the bars point along the radius. A circular layout
follows the shape of its panel, so give it a square one.

``` r
x |>
  adjust_size(
    width = 55,
    height = 55
  ) |>
  add_tree() |>
  add_node_range(
    range = age_95,
    color = "#0072B2",
    linewidth = 1.2,
    alpha = 0.4
  ) |>
  add_scale_grid(
    time = "calendar",
    reference = 2024,
    interval = 10
  )

x |>
  adjust_size(
    width = 55,
    height = 55
  ) |>
  add_circular_tree() |>
  add_node_range(
    range = age_95,
    color = "#0072B2",
    linewidth = 1.2,
    alpha = 0.4
  ) |>
  add_scale_grid(
    time = "calendar",
    reference = 2024,
    interval = 10
  )
```

![](time-trees_files/figure-html/circular-1.png)

![](time-trees_files/figure-html/circular-2.png)

The rectangular version is easier to read precisely because every bar
lies along the same axis. The circular one makes better use of space
when the tree is large. Unrooted layouts have no time axis at all,
because they do not place the root anywhere special.

## Branch length is not always time

The grid labels follow whatever the branch lengths mean. In a tree from
maximum likelihood they are substitutions per site, and
`add_scale_grid(time = "calendar")` would turn those into meaningless
“years”. Use the time options only for trees whose branch lengths really
are times. For other trees, keep the default labels or use
[`add_scale_bar()`](../reference/add_scale_bar.md), as in [Choose a tree
layout](layouts.md).

## Next

Part 4 starts with [Reroot, rotate and subset a tree](tree-editing.md).
