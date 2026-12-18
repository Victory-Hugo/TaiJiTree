# Draw the root branch

Extend a branch from the root.

## Usage

``` r
add_root_edge(
  x,
  rootedge = NULL,
  color = "black",
  linewidth = "auto",
  type = 1,
  alpha = 1,
  lineend = "round",
  ...
)
```

## Arguments

- x:

  A `taijitree` plot with a rooted tree layer.

- rootedge:

  Root branch length or `NULL` to use the tree's root edge.

- color:

  Line color.

- linewidth:

  Line width or `"auto"` to scale by tip count.

- type:

  Numeric or named line type.

- alpha:

  Opacity between 0 and 1.

- lineend:

  Line cap style, such as `"round"`, `"butt"`, or `"square"`.

- ...:

  Additional line styling arguments.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  add_root_edge(rootedge = 0.2)

```
