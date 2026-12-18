# Draw pie charts at nodes

Show category proportions at matched nodes.

## Usage

``` r
add_node_pie(
  x,
  data,
  by = NULL,
  columns = NULL,
  category = NULL,
  value = NULL,
  tips = NULL,
  format = "auto",
  size = 4,
  size_unit = "mm",
  size_by = NULL,
  size_range = c(2, 8),
  palette = NULL,
  start_angle = 90,
  border_color = "white",
  linewidth = 0.2,
  alpha = 1,
  legend = TRUE
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- data:

  Data frame or file path, with unmatched rows skipped.

- by:

  Shared or mapped key, inferred from `node` then `label` unless using
  `tips`.

- columns:

  Nonnegative category columns with positive row totals in wide data.

- category:

  Category column in long data.

- value:

  Nonnegative values with a positive total per node in long data.

- tips:

  Column of separated tip labels or multiple tip columns identifying
  each MRCA.

- format:

  Data format, `"auto"`, `"wide"`, or `"long"`.

- size:

  Pie diameter.

- size_unit:

  Diameter unit, `"mm"` or `"data"` for branch length units.

- size_by:

  Numeric column controlling pie diameter.

- size_range:

  Minimum and maximum mapped sizes.

- palette:

  Color palette name or vector of colors, optionally named by category.

- start_angle:

  Angle of the first slice boundary in degrees.

- border_color:

  Border color.

- linewidth:

  Line width.

- alpha:

  Opacity between 0 and 1.

- legend:

  Whether to show layer legends.

## Value

A `taijitree` object.

## Examples

``` r
d <- data.frame(node = 17, A = 3, B = 5)
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_node_pie(d, by = "node", columns = c("A", "B"))

```
