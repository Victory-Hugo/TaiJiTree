# Rename tip labels

Change displayed names while retaining original tip IDs.

## Usage

``` r
adjust_rename_label(x, data = NULL, id = NULL, name = NULL, reset = FALSE)
```

## Arguments

- x:

  A `taijitree` object.

- data:

  Data frame mapping original tip IDs to names, omitted for reset.

- id:

  Original tip ID column.

- name:

  Display name column.

- reset:

  Whether to restore original labels when `data` is omitted.

## Value

A `taijitree` object.

## Examples

``` r
d <- data.frame(id = "E", name = "Sample A")
taiji_example_codeml_tree |> taijitree() |> add_tree() |>
  adjust_rename_label(d, "id", "name") |> add_tip_labels()

```
