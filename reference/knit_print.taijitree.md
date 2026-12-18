# Show a tree plot in a knitr or Quarto document

A tree plot with a fixed panel size needs a figure at least as large as
the panel plus its labels, legends and margins. When the chunk's figure
size (`fig.width`, `fig.height`) is smaller, the figure is drawn at the
size the plot needs, so nothing is cut at the figure edge; otherwise the
chunk's size is used as usual.

## Usage

``` r
# S3 method for class 'taijitree'
knit_print(x, options = knitr::opts_current$get(), ...)
```

## Arguments

- x:

  A `taijitree` object.

- options:

  The chunk options.

- ...:

  Passed to
  [`knitr::knit_print()`](https://rdrr.io/pkg/knitr/man/knit_print.html).

## Value

The figure for knitr to include.
