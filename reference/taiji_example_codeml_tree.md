# Plot the codeml example tree

Explore substitution estimates for 15 tips and their ancestral branches.

## Usage

``` r
taiji_example_codeml_tree
```

## Format

A `treedata` object with 27 annotated branches. The fields `t`, `N`,
`S`, `dN_vs_dS`, `dN`, `dS`, `N_x_dN`, and `S_x_dS` follow the node
numbering of `codeml_tree.nwk`.

## Source

PAML codeml output (`mlc`).

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN)
```
