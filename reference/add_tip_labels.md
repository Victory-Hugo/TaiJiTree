# Draw tip labels

Display tip names beside their branches.

## Usage

``` r
add_tip_labels(
  x,
  fontsize = "auto",
  font_family = NULL,
  color = "black",
  hjust = NULL,
  vjust = NULL,
  align = FALSE,
  label_margin = "auto",
  palette = NULL,
  na_color = NULL,
  ...,
  label_box = FALSE,
  fill_color = "white",
  border = TRUE,
  border_color = NULL,
  border_linewidth = 0.25,
  alpha = 1,
  bold = NULL,
  italic = NULL,
  data = NULL
)
```

## Arguments

- x:

  A `taijitree` object.

- fontsize:

  Font size in points or `"auto"` to scale by tip count.

- font_family:

  Font family.

- color:

  Text color or an annotation column.

- hjust:

  Horizontal justification or `NULL` to follow the tree layout.

- vjust:

  Vertical justification.

- align:

  Whether to align tip labels.

- label_margin:

  Outer margin in millimeters or `"auto"` to measure aligned labels.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional text styling arguments.

- label_box:

  Whether to draw a background behind each label.

- fill_color:

  Background color when `label_box = TRUE`.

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

- data:

  A row selector such as [`filter_rows()`](filter_rows.md) choosing
  which of the layer's rows to draw, or `NULL` for all of them.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_tip_labels()

```
