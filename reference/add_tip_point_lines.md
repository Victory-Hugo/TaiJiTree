# Connect tips to labels

Draw guide lines between tips and their aligned labels.

## Usage

``` r
add_tip_point_lines(
  x,
  type = "dotted",
  linewidth = "auto",
  color = NULL,
  palette = NULL,
  na_color = NULL,
  ...
)
```

## Arguments

- x:

  A `taijitree` plot with aligned tip labels.

- type:

  Numeric or named line type.

- linewidth:

  Line width, `"auto"` to match branches, or zero or `"none"` to omit
  lines.

- color:

  Line color or annotation column, inheriting the latest label color
  when `NULL`.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional line styling arguments.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_tip_labels(align = TRUE) |> add_tip_point_lines()

```
