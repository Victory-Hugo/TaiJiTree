# Initialize a phylogenetic tree plot

Prepare a phylogenetic tree for plotting and annotation.

## Usage

``` r
taijitree(
  tree,
  branch.length = c("branch.length", "none"),
  width = 50,
  height = 50,
  unit = "mm",
  branch_length = NULL,
  verbose = TRUE
)
```

## Arguments

- tree:

  A `phylo` or `treedata` object, or a tree table with one row per node
  and columns `parent` and `node` (optionally `branch.length`, `label`
  and annotation columns), such as `as_tibble()` of a tree or that table
  read back from a file. Conversion of other S4 trees drops node
  annotations.

- branch.length:

  Use `"branch.length"` for original lengths, `"none"` for a cladogram,
  or a nonnegative number for uniform lengths. For `treedata`, a numeric
  annotation column name is also accepted.

- width:

  Plot panel width.

- height:

  Plot panel height.

- unit:

  Unit of measurement for the plot panel.

- branch_length:

  Deprecated alias for `branch.length`.

- verbose:

  Whether to print a tree summary.

## Value

A `taijitree` object. Before a layout is added, printing it shows an
overview of the nodes; [`node_info()`](node_info.md) returns the full
node table.

## Details

Node numbers are those of the input tree and do not change when the tree
is edited: after [`adjust_reroot()`](adjust_reroot.md),
[`remove_tip()`](remove_tip.md), [`remove_clade()`](remove_clade.md) or
[`adjust_prune()`](adjust_prune.md), every `node` argument and the
`node` column of the node table still refer to the input tree. A node an
edit adds (the root placed on a branch) gets the next unused number.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN)

```
