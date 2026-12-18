# Explore the GTDB bacterial tree

Inspect the complete bacterial representative tree from GTDB release
232.

## Usage

``` r
taiji_example_GTDB_tree
```

## Format

A `treedata` object with 189,801 tips. Tip labels are genome accessions.
Tip annotations give `domain`, `phylum`, `class`, `order`, `family`,
`genus`, and `species` without rank prefixes.

## Source

[Genome Taxonomy Database, release
232.0](https://data.gtdb.ecogenomic.org/releases/release232/232.0/). The
bac120 tree and matched classification data are licensed under CC BY-SA
4.0.

## Examples

``` r
x <- taiji_example_GTDB_tree |> taijitree(verbose = FALSE)
head(x$layout_data$phylum)
#> [1] "Pseudomonadota" "Pseudomonadota" "Pseudomonadota" "Pseudomonadota"
#> [5] "Pseudomonadota" "Pseudomonadota"
```
