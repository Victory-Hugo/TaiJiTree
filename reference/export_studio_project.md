# Export a Studio project

Save a tree plot or figure for editing in TaiJiTree Studio.

## Usage

``` r
export_studio_project(x, file, tree_expr = NULL)
```

## Arguments

- x:

  A drawn `taijitree` plot or a `taijifigure` with a tree first.

- file:

  Project path, typically ending in `.taijitree.gz`.

- tree_expr:

  Tree expression as text for exported R code.

## Value

A character vector of unsupported settings, invisibly.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  export_studio_project(tempfile(fileext = ".taijitree.gz"))
```
