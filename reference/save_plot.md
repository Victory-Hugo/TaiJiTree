# Save a plot

Export tree plots or a figure to a graphics file.

## Usage

``` r
save_plot(
  x,
  filename,
  width = NA,
  height = NA,
  units = c("mm", "cm", "in"),
  padding = 0.1,
  multiple_files = FALSE,
  view_plot = TRUE,
  ...
)
```

## Arguments

- x:

  A tree plot, compatible plot, list of plots, or `taijifigure` object.

- filename:

  Output path with a file extension specifying the format.

- width:

  Output width or `NA` for automatic sizing.

- height:

  Output height or `NA` for automatic sizing.

- units:

  Measurement unit, `"mm"`, `"cm"`, or `"in"`.

- padding:

  Fractional margin around automatically measured dimensions.

- multiple_files:

  Whether to save a list of plots as separate PDF files.

- view_plot:

  Whether to display the plot after saving.

- ...:

  Additional graphics export arguments, such as `bg` for the page
  background.

## Value

`x`, invisibly.

## Details

The page background is `bg` when given. Otherwise it is the background
set with [`adjust_tree_theme()`](adjust_tree_theme.md) or a figure's
canvas, and white when none is set. Use `bg = "transparent"` for a
transparent image.

A `width` or `height` smaller than the plot cuts the plot at the page
edge; `save_plot()` keeps the page size and warns with the size the plot
needs.

## Examples

``` r
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  save_plot(tempfile(fileext = ".pdf"), view_plot = FALSE)
#> save_plot: saved to /tmp/Rtmp2hPQWk/fileb4a0b7b06af1e.pdf
```
