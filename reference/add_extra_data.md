# Join annotations to a tree

Match external records to tips or internal nodes using a shared key.

## Usage

``` r
add_extra_data(
  x,
  data,
  by = NULL,
  tree_by = NULL,
  data_by = NULL,
  join = c("left", "inner", "right", "full"),
  suffix = c(".tree", ".extra"),
  sheet = NULL,
  quiet = FALSE,
  ...
)
```

## Arguments

- x:

  A `taijitree` object.

- data:

  Data frame or path to a CSV, TSV, TXT, XLS, or XLSX file.

- by:

  Shared key or named mapping such as `c(label = "sample_id")`, inferred
  when `NULL`.

- tree_by:

  Explicit key column in the tree.

- data_by:

  Explicit key column in `data`.

- join:

  Join type controlling which rows to retain.

- suffix:

  Two suffixes. Tree fields keep their names. Conflicting annotation
  fields use the second suffix (default `.extra`), followed by 2, 3,
  etc. if needed to keep all joined names unique.

- sheet:

  Spreadsheet sheet name or index.

- quiet:

  Whether to suppress matching messages.

- ...:

  Additional file reading arguments.

## Value

A `taijitree` object.

## Examples

``` r
d <- data.frame(label = LETTERS[1:15], group = rep(1:3, each = 5))
taiji_example_codeml_tree |> taijitree() |> add_extra_data(d, by = "label")
#> ── taijitree ────────────────────────────────────
#>  tips: 15   internal nodes: 13   layout: rectangular
#>  branch length: from tree   join keys: node, label
#> ┌──────┬───────┬───────────────┐
#> │ node │ label │ branch.length │
#> ├──────┼───────┼───────────────┤
#> │ 1    │ K     │ 0.082         │
#> │ 2    │ N     │ 0.062         │
#> │ 3    │ D     │ 0.082         │
#> │ 4    │ L     │ 0.006         │
#> │ 5    │ J     │ 0.014         │
#> └──────┴───────┴───────────────┘
#>  showing 5 of 28 nodes  (x/y/r/theta/isTip/parent hidden)
#>  annotation columns (9): t, N, S, dN_vs_dS, dN, dS, N_x_dN, S_x_dS,
#>                          group
#>  ▶ Show all 28 nodes as taiji_nodes: node_info(name = "taiji_nodes", card = 1)
```
