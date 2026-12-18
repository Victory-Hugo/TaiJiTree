# Label a clade

Draw a labeled bar beside a clade or a range of tips.

## Usage

``` r
add_clade_label(
  x,
  node = NULL,
  begin = NULL,
  end = NULL,
  label,
  bar_offset = 0,
  label_offset = 0,
  color = "black",
  bar_color = NULL,
  linewidth = 0.5,
  fontsize = "auto",
  font_family = NULL,
  angle = 0,
  align = FALSE,
  extend = 0,
  label_box = FALSE,
  fill_color = "white",
  ...,
  bold = NULL,
  italic = NULL
)
```

## Arguments

- x:

  A `taijitree` object.

- node:

  Internal node number, mutually exclusive with `begin` and `end`.

- begin:

  Endpoint specified by tip label or node number.

- end:

  Endpoint specified by tip label or node number.

- label:

  Label text.

- bar_offset:

  Distance from tips to the bar.

- label_offset:

  Distance from the bar to the label.

- color:

  Bar and text color.

- bar_color:

  Bar color or `NULL` to use `color`.

- linewidth:

  Line width.

- fontsize:

  Font size in points or `"auto"` to scale by tip count.

- font_family:

  Font family.

- angle:

  Text rotation in degrees or `"auto"` to follow the bar.

- align:

  Whether to align the bar with the farthest tip.

- extend:

  Extra length at each end in tip spacings.

- label_box:

  Whether to draw a background behind each label.

- fill_color:

  Background color when `label_box = TRUE`.

- ...:

  Additional text styling arguments.

- bold:

  Whether to use bold text.

- italic:

  Whether to use italic text.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_clade_label(begin = "E", end = "O", label = "A")

```
