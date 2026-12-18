# Label branch lengths

Display each branch length beside its branch.

## Usage

``` r
add_branch_lengths(
  x,
  digits = 3,
  fontsize = "auto",
  color = "black",
  vjust = -0.3,
  palette = NULL,
  na_color = NULL,
  ...,
  font_family = NULL,
  bold = NULL,
  italic = NULL
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- digits:

  Number of decimal places.

- fontsize:

  Font size in points or `"auto"` to scale by tip count.

- color:

  Text color or an annotation column.

- vjust:

  Vertical justification.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional text styling arguments.

- font_family:

  Font family.

- bold:

  Whether to use bold text.

- italic:

  Whether to use italic text.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_branch_lengths()

```
