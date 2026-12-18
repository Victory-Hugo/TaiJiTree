# Draw a scale bar

Show a reference distance in branch length units.

## Usage

``` r
add_scale_bar(
  x,
  length = "auto",
  position = "bottom_left",
  unit = NULL,
  color = "black",
  linewidth = 0.5,
  fontsize = "auto",
  font_family = NULL,
  bold = NULL,
  italic = NULL
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- length:

  Bar length in branch length units or `"auto"` for automatic sizing.

- position:

  Corner, `"bottom_left"`, `"bottom_right"`, `"top_left"`, or
  `"top_right"`.

- unit:

  Optional text following the scale value.

- color:

  Bar and label color.

- linewidth:

  Bar line width in millimeters.

- fontsize:

  Font size in points or `"auto"` to scale by tip count.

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
taiji_example_codeml_tree |> taijitree() |> add_tree() |> add_scale_bar()

```
