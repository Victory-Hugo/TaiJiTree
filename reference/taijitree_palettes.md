# List color palettes

Find available color palette names by category.

## Usage

``` r
taijitree_palettes(
  type = c("all", "discrete", "continuous", "diverging", "metbrewer", "lisa")
)
```

## Arguments

- type:

  Color palette category.

## Value

A character vector of color palette names.

## Examples

``` r
taijitree_palettes("discrete")
#>  [1] "friendly"      "seaside"       "apple"         "friendly_long"
#>  [5] "okabeito"      "ibm"           "metro"         "candy"        
#>  [9] "alger"         "rainbow"       "Set2"         
```
