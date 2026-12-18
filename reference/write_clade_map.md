# Save clade assignments

Write tip labels and clade IDs to a table.

## Usage

``` r
write_clade_map(x, file, format = NULL, summary = NULL)
```

## Arguments

- x:

  A `taijitree` object.

- file:

  Output file path.

- format:

  Output format, `"csv"`, `"tsv"`, `"txt"`, or `"xlsx"`, inferred when
  `NULL`.

- summary:

  Optional data frame for the workbook's pivot table sheet.

## Value

`file`, invisibly.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |>
  adjust_collapse(tips = list(A = c("E", "O"))) |>
  write_clade_map(tempfile(fileext = ".csv"))
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.
```
