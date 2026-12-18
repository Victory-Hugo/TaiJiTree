# Draw an equal-daylight tree

Spread unrooted clades to balance the angular gaps between them.

## Usage

``` r
add_daylight_tree(
  x,
  max_iter = 5,
  tolerance = 0.05,
  color = "black",
  linewidth = "auto",
  lineend = "round",
  ladderize = TRUE,
  right = FALSE,
  show_all_tip = FALSE,
  auto_collapse_min_tips = 20000,
  collapse_min = 200,
  collapse_max = 500,
  collapse_fill_color = NULL,
  collapse_fill_by = NULL,
  collapse_border_color = "grey50",
  collapse_alpha = 0.8,
  collapse_nodes = NULL,
  collapse_shape = c("max", "min", "mixed"),
  collapse_isosceles = FALSE,
  continuous = TRUE,
  palette = NULL,
  na_color = NULL,
  internal_dominant_color = FALSE,
  ...
)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- max_iter:

  Maximum number of daylight iterations.

- tolerance:

  Stopping threshold for average maximum rotation in multiples of pi.

- color:

  Branch color or an annotation column.

- linewidth:

  Branch line width or `"auto"` to scale by tip count.

- lineend:

  Line cap style, such as `"round"`, `"butt"`, or `"square"`.

- ladderize:

  Whether to order branches by descendant tip count.

- right:

  Whether to ladderize to the right when `ladderize = TRUE`.

- show_all_tip:

  Whether to disable automatic clade collapse.

- auto_collapse_min_tips:

  Tree tip count above which automatic collapse applies.

- collapse_min:

  Minimum descendant tip count for automatic collapse.

- collapse_max:

  Maximum descendant tip count for automatic collapse.

- collapse_fill_color:

  Fixed fill colors in node order, or `NULL` for mapped or inherited
  colors.

- collapse_fill_by:

  Annotation column or mapping list for collapsed clade fills.

- collapse_border_color:

  Border color shared by collapsed clades or supplied in node order.

- collapse_alpha:

  Collapsed clade fill opacity between 0 and 1.

- collapse_nodes:

  Nonoverlapping internal node numbers to collapse, excluding the root,
  overriding automatic selection.

- collapse_shape:

  Clade shape, with `"min"` and `"mixed"` restricted to rectangular
  layouts and `"max"` available throughout.

- collapse_isosceles:

  Whether to center collapsed clades between their outermost tips in
  rooted layouts.

- continuous:

  Whether to interpolate numeric colors along each branch.

- palette:

  Color palette name or vector of colors, optionally named by category.

- na_color:

  Color for missing values.

- internal_dominant_color:

  Whether to color internal branches by the most frequent descendant tip
  category.

- ...:

  Additional branch styling arguments.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_daylight_tree()

```
