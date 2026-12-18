# Set branch line type

Change the line pattern of existing branches.

## Usage

``` r
adjust_branch_line(
  x,
  type = c("solid", "dash", "dot", "dotdash", "longdash", "twodash", "blank")
)
```

## Arguments

- x:

  A `taijitree` object with a tree layer.

- type:

  Numeric or named line type.

## Value

A `taijitree` object.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_branch_line("dashed")

```
