# Read clade assignments

Import tip labels and clade IDs from a table.

## Usage

``` r
read_clade_map(file, tip_col = NULL, clade_col = NULL, sheet = NULL)
```

## Arguments

- file:

  Path to a CSV, TSV, TXT, or XLSX file.

- tip_col:

  Column containing tip labels.

- clade_col:

  Column containing clade IDs.

- sheet:

  Spreadsheet sheet name or index.

## Value

A data frame with `tip_label` and `clade_id` columns.

## Examples

``` r
file <- tempfile(fileext = ".csv")
writeLines(c("tip_label,clade_id", "t1,A", "t2,A"), file)
read_clade_map(file)
#>   tip_label clade_id
#> 1        t1        A
#> 2        t2        A
```
