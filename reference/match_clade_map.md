# Check clade assignments

Match tip labels to the tree and report conflicting clade assignments.

## Usage

``` r
match_clade_map(x, map, tip_col = NULL, clade_col = NULL, force = FALSE)
```

## Arguments

- x:

  A `phylo` or `taijitree` object.

- map:

  Data frame or file path mapping tips to clade IDs.

- tip_col:

  Column containing tip labels.

- clade_col:

  Column containing clade IDs.

- force:

  Whether to merge IDs sharing an MRCA and rename conflicting IDs.

## Value

A `clade_report` list of matches, conflicts, and proposed clades.

## Examples

``` r
map <- data.frame(tip_label = c("E", "O"), clade_id = "A")
taiji_example_codeml_tree |> taijitree() |> match_clade_map(map)
#> Tips in the table: 2 (2 with a Clade ID); matched 2, unmatched 0
#> Clades: 1 to collapse, covering 2 tips (0 not in the table); skipped 0
```
