# Draw pie chart slices

Size the pie chart for the current plot panel.

## Usage

``` r
# S3 method for class 'taijitree_pie'
makeContent(x)
```

## Arguments

- x:

  A `taijitree_pie` graphical object.

## Value

A pie chart graphical object with its slices.

## Examples

``` r
d <- data.frame(node = 17, A = 3, B = 5)
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_node_pie(d, by = "node", columns = c("A", "B")) |> print()

```
