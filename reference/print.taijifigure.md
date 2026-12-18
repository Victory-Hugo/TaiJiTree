# Draw a multi-panel figure

Display all panels and links on a new page.

## Usage

``` r
# S3 method for class 'taijifigure'
print(x, ...)
```

## Arguments

- x:

  A `taijifigure` object.

- ...:

  Unused.

## Value

`x`, invisibly.

## Examples

``` r
fig <- taijifigure() |> add_map_panel(id = "map")
print(fig)

```
