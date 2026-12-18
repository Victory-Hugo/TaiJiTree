# Summarize clade attributes

Compute numeric summaries and category frequencies for each clade.

## Usage

``` r
clade_summary(x, data = NULL, by = NULL, vars = NULL)
```

## Arguments

- x:

  A `taijitree` object.

- data:

  Tip attribute table or file path, or `NULL` for joined data.

- by:

  Column containing tip labels.

- vars:

  Columns to summarize, or `NULL` for all nonkey columns.

## Value

A data frame with `clade_id`, `n_tips`, `state`, attribute statistics,
and missing counts.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |>
  adjust_collapse(tips = list(A = c("E", "O"))) |>
  clade_summary()
#> Collapsed 1 clades covering 2 tips; 0 tips of the table are not in the tree, 0 groups were skipped.
#>   clade_id n_tips     state t.mean t.median       t.sd t.min t.max t.n
#> 1        A      2 collapsed 0.0395   0.0395 0.01202082 0.031 0.048   2
#> 2    (all)      2           0.0395   0.0395 0.01202082 0.031 0.048   2
#>   t.missing N.mean N.median N.sd  N.min  N.max N.n N.missing S.mean S.median
#> 1         0 1514.9   1514.9    0 1514.9 1514.9   2         0  633.1    633.1
#> 2         0 1514.9   1514.9    0 1514.9 1514.9   2         0  633.1    633.1
#>   S.sd S.min S.max S.n S.missing dN_vs_dS.mean dN_vs_dS.median dN_vs_dS.sd
#> 1    0 633.1 633.1   2         0       0.05895         0.05895   0.0072832
#> 2    0 633.1 633.1   2         0       0.05895         0.05895   0.0072832
#>   dN_vs_dS.min dN_vs_dS.max dN_vs_dS.n dN_vs_dS.missing dN.mean dN.median
#> 1       0.0538       0.0641          2                0  0.0023    0.0023
#> 2       0.0538       0.0641          2                0  0.0023    0.0023
#>          dN.sd dN.min dN.max dN.n dN.missing dS.mean dS.median      dS.sd
#> 1 0.0004242641  0.002 0.0026    2          0  0.0395    0.0395 0.01272792
#> 2 0.0004242641  0.002 0.0026    2          0  0.0395    0.0395 0.01272792
#>   dS.min dS.max dS.n dS.missing N_x_dN.mean N_x_dN.median N_x_dN.sd N_x_dN.min
#> 1 0.0305 0.0485    2          0         3.5           3.5 0.7071068          3
#> 2 0.0305 0.0485    2          0         3.5           3.5 0.7071068          3
#>   N_x_dN.max N_x_dN.n N_x_dN.missing S_x_dS.mean S_x_dS.median S_x_dS.sd
#> 1          4        2              0          25            25  8.061017
#> 2          4        2              0          25            25  8.061017
#>   S_x_dS.min S_x_dS.max S_x_dS.n S_x_dS.missing
#> 1       19.3       30.7        2              0
#> 2       19.3       30.7        2              0
```
