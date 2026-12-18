# Plot the tree of life

Explore a ribosomal protein tree with 1,500 tips.

## Usage

``` r
taiji_example_life_tree
```

## Format

A `treedata` object with tip fields `domain`, `phylum`, `class`,
`major_phylum`, `root_to_tip`, and `terminal_length`.

## Source

Hug et al. (2016), Supplementary Dataset 2,
[doi:10.1038/nmicrobiol.2016.48](https://doi.org/10.1038/nmicrobiol.2016.48)
. Pruned to 1,500 tips under CC BY 4.0.

## Examples

``` r
taiji_example_life_tree |> taijitree() |> add_fan_tree(color = domain)
```
