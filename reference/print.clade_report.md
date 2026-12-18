# Print a clade matching report

Show matched tips, clade assignments, and conflicts.

## Usage

``` r
# S3 method for class 'clade_report'
print(x, ...)
```

## Arguments

- x:

  A `clade_report` object.

- ...:

  Unused.

## Value

`x`, invisibly.

## Examples

``` r
map <- data.frame(tip_label = c("E", "O"), clade_id = "A")
taiji_example_codeml_tree |> taijitree() |> match_clade_map(map) |> print()
#> Tips in the table: 2 (2 with a Clade ID); matched 2, unmatched 0
#> Clades: 1 to collapse, covering 2 tips (0 not in the table); skipped 0
```
