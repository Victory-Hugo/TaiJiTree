# Draw internal node labels

Display labels at internal nodes.

## Usage

``` r
add_node_labels(
  x,
  fontsize = "auto",
  font_family = NULL,
  color = "black",
  hjust = 1,
  palette = NULL,
  na_color = NULL,
  ...,
  vjust = 0.5,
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

  Horizontal justification of node labels.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- ...:

  Additional text styling arguments.

- vjust:

  Vertical justification.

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
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_node_labels()

```
