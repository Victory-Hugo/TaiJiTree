# Rotate branches at internal nodes

Reorder child branches at selected internal nodes.

## Usage

``` r
adjust_rotate(x, node = NULL, tips = NULL, times = 1L, reset = FALSE)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- node:

  Internal node numbers of the input tree.

- tips:

  Tip labels identifying an MRCA, or a list of such vectors.

- times:

  Rotation count, negative to reverse direction or zero to clear
  rotations.

- reset:

  Whether to clear selected rotations, or all rotations without a
  selection.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> adjust_rotate(tips = c("E", "O")) |>
  add_tree()

```
