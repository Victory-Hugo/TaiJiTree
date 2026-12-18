# Set a legend title

Change legend title text and its appearance.

## Usage

``` r
adjust_legend_title(
  x,
  title = ggplot2::waiver(),
  fontsize = NULL,
  family = NULL,
  face = NULL,
  color = NULL,
  ...,
  field = NULL
)
```

## Arguments

- x:

  A `taijitree` object.

- title:

  Legend title or `NULL` to remove it.

- fontsize:

  Font size in points.

- family:

  Font family.

- face:

  Font face, `"plain"`, `"italic"`, `"bold"`, or `"bold.italic"`.

- color:

  Legend title color.

- ...:

  Additional text styling arguments.

- field:

  Current legend title or `NULL` to target mapped aesthetics.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN) |>
  adjust_legend_title("Nonsynonymous substitutions")

```
