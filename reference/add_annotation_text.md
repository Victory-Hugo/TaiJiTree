# Label selected nodes

Display annotation values beside selected tips or internal nodes.

## Usage

``` r
add_annotation_text(
  x,
  label,
  data = all_rows(),
  fontsize = "auto",
  font_family = NULL,
  color = "black",
  hjust = 0.5,
  vjust = 0.5,
  label_box = FALSE,
  fill_color = "white",
  palette = NULL,
  na_color = NULL,
  ...,
  border = TRUE,
  border_color = NULL,
  border_linewidth = 0.25,
  alpha = 1,
  bold = NULL,
  italic = NULL,
  digits = NULL,
  left = "[",
  right = "]",
  sep = ", "
)
```

## Arguments

- x:

  A `taijitree` object.

- label:

  Text or an unquoted annotation column.

- data:

  Row selector from [`all_rows()`](all_rows.md) or
  [`filter_rows()`](filter_rows.md).

- fontsize:

  Font size in points or `"auto"` to scale by tip count.

- font_family:

  Font family.

- color:

  Text color or an annotation column.

- hjust:

  Horizontal justification.

- vjust:

  Vertical justification.

- label_box:

  Whether to draw a background behind each label.

- fill_color:

  Background color when `label_box = TRUE`.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional text styling arguments.

- border:

  Whether to outline the label background.

- border_color:

  Border color.

- border_linewidth:

  Nonnegative border width in millimeters.

- alpha:

  Opacity between 0 and 1.

- bold:

  Whether to use bold text.

- italic:

  Whether to use italic text.

- digits:

  Decimal places from 0 to 15, or `NULL` to preserve values.

- left:

  Opening delimiter for multiple values.

- right:

  Closing delimiter for multiple values.

- sep:

  Separator between values.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_annotation_text(label = node, data = filter_rows(!isTip))

```
