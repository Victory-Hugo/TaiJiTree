# Reroot a phylogenetic tree

Place the root at a node or along a branch.

## Usage

``` r
adjust_reroot(
  x,
  node = NULL,
  tips = NULL,
  branch = FALSE,
  position = 0.5,
  reset = FALSE
)
```

## Arguments

- x:

  A `taijitree` object without a tree layer.

- node:

  New root node or child of the selected branch, numbered as in the
  input tree.

- tips:

  Tip labels identifying the most recent common ancestor (MRCA).

- branch:

  Whether to place the root on the branch above the selected node.

- position:

  Fraction of the selected branch between the new root and `node`.

- reset:

  Whether to restore the tree before rerooting.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> adjust_reroot(node = 1, branch = TRUE) |>
  add_tree()

```
