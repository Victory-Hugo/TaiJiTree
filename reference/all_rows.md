# Select all rows

Include every annotation row in a layer.

## Usage

``` r
all_rows()
```

## Value

A row selection function.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_annotation_text(label = node, data = all_rows())

```
