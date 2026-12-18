# Display a tree plot

Display the plot or, before drawing branches, a summary when `verbose`
is enabled.

## Usage

``` r
# S3 method for class 'taijitree'
print(x, ...)
```

## Arguments

- x:

  A `taijitree` object.

- ...:

  Additional plotting arguments.

## Value

`x`, invisibly.

## Examples

``` r
print(taiji_example_codeml_tree |> taijitree() |> add_tree())

```
