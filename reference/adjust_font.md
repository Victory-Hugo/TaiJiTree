# Set the plot font

Apply shared text styling to subsequent layers.

## Usage

``` r
adjust_font(
  x,
  family = NULL,
  fontsize = NULL,
  color = NULL,
  bold = NULL,
  italic = NULL,
  reset = FALSE
)
```

## Arguments

- x:

  A `taijitree` object before adding text layers.

- family:

  Font family.

- fontsize:

  Font size in points or `"auto"` to scale by tip count.

- color:

  Text color for layers without explicit colors.

- bold:

  Whether to use bold text.

- italic:

  Whether to use italic text.

- reset:

  Whether to clear global font settings first.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> adjust_font(bold = TRUE) |>
  add_tip_labels()

```
