# Explore an annotated codeml tree

Inspect substitution estimates for a phylogenetic tree with 15 tips.

## Usage

``` r
Example_tree
```

## Format

A `treedata` object with node annotations `t`, `N`, `S`, `dN_vs_dS`,
`dN`, `dS`, `N_x_dN`, and `S_x_dS`.

## Source

PAML codeml output (`mlc`).

## Examples

``` r
Example_tree |> taijitree() |> add_tree(color = "dN")
#> Loading required namespace: tidytree
```
