# Add a tree panel

Place a tree plot in a figure.

## Usage

``` r
add_tree_panel(fig, plot, id = NULL)
```

## Arguments

- fig:

  A `taijifigure` object.

- plot:

  A `taijitree` object with branches drawn.

- id:

  Optional panel ID.

## Value

A `taijifigure` object.

## Examples

``` r
p <- taiji_example_codeml_tree |> taijitree() |> add_tree()
taijifigure() |> add_tree_panel(p)

```
