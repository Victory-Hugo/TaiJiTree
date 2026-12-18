# Tabulate clade attributes

Group and aggregate tip attributes by selected fields.

## Usage

``` r
clade_pivot(
  x,
  data = NULL,
  by = NULL,
  vars = NULL,
  rows = "clade_id",
  cols = NULL,
  group = NULL,
  values = NULL,
  fun = "count",
  filter = list(),
  sort = NULL
)
```

## Arguments

- x:

  A `taijitree` object.

- data:

  Tip attribute table or file path, or `NULL` for joined data.

- by:

  Column containing tip labels.

- vars:

  Columns to summarize, or `NULL` for all nonkey columns.

- rows:

  Row grouping field.

- cols:

  Optional column grouping field.

- group:

  Optional grouping column.

- values:

  Value field, optional for counts and proportions.

- fun:

  Statistic, `"count"`, `"prop"`, `"mean"`, `"median"`, `"sd"`, `"min"`,
  `"max"`, `"sum"`, `"n"`, or `"missing"`.

- filter:

  List of conditions with `field`, `op`, and `value` entries.

- sort:

  List specifying the sort column `by` and descending flag `desc`.

## Value

A data frame of grouped statistics with missing groups labeled
`(missing)`.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |>
  adjust_collapse(tips = list(A = c("E", "O"))) |>
  clade_pivot()
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.
#>   clade_id count
#> 1        A     2
#> 2    (all)     2
```
