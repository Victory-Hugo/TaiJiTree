# Write a phylogenetic tree

Export a tree in the selected format.

## Usage

``` r
taijiwrite_tree(
  tree,
  file,
  format = c("taijitree", "newick", "nexus", "phyloxml"),
  scope = c("current", "original")
)
```

## Arguments

- tree:

  A `phylo`, `treedata`, or `taijitree` object.

- file:

  Output file path.

- format:

  Use `"newick"` or `"nexus"` without annotations, `"phyloxml"` for
  scalar annotations, or `"taijitree"` to retain complex values.

- scope:

  Export the current or original tree for a `taijitree` input.

## Value

The output path, invisibly.

## Examples

``` r
taijiwrite_tree(taiji_example_codeml_tree, tempfile(fileext = ".json"))
```
