# Draw a multi-panel figure

Render the figure on the current page.

## Usage

``` r
# S3 method for class 'taijifigure'
grid.draw(x, recording = TRUE)
```

## Arguments

- x:

  A `taijifigure` object.

- recording:

  Unused.

## Value

`x`, invisibly.

## Examples

``` r
fig <- taijifigure() |> add_map_panel(id = "map")
getS3method("grid.draw", "taijifigure", envir = asNamespace("taijitree"))(fig)

```
