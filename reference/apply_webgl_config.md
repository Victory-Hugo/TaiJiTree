# Restore a tree view

Apply a saved interactive view to a tree.

## Usage

``` r
apply_webgl_config(tree, config)
```

## Arguments

- tree:

  Source tree or plot, or `NULL` when the configuration includes the
  tree.

- config:

  View configuration as a JSON string or list.

## Value

A `taijitree` object.

## Examples

``` r
cfg <- list(layout = "rectangular", source = list(kind = "widget"))
apply_webgl_config(taiji_example_codeml_tree, cfg)

```
