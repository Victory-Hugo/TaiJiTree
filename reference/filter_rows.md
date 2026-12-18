# Filter annotation rows

Restrict a layer to rows satisfying all conditions.

## Usage

``` r
filter_rows(...)
```

## Arguments

- ...:

  Unquoted logical conditions that must all hold, excluding missing
  results.

## Value

A row selection function.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_annotation_text(label = node, data = filter_rows(!isTip))

```
