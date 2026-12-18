# Display an interactive tree

Explore a tree or edit a figure in TaiJiTree Studio.

## Usage

``` r
show_webgl(
  tree,
  width = NULL,
  height = NULL,
  panel = TRUE,
  elementId = NULL,
  layout = c("rectangular", "fan", "circular", "ape", "radial", "inward_circular",
    "slanted", "dendrogram"),
  collapse_nodes = NULL,
  collapse_shape = c("max", "min", "mixed"),
  collapse_isosceles = NULL,
  ladderize = NULL,
  right = NULL,
  open_angle = NULL,
  color = NULL,
  code = FALSE,
  gui = FALSE,
  linewidth = NULL,
  geo_embed = 25
)
```

## Arguments

- tree:

  A `phylo`, `treedata`, `taijitree`, or `taijifigure` with a tree
  first.

- width:

  Widget width or `NULL` to fill the container.

- height:

  Widget height or `NULL` to fill the container.

- panel:

  Whether to show the selected node panel outside Studio.

- elementId:

  Optional widget element ID.

- layout:

  Initial tree layout, inherited from a drawn tree when omitted.

- collapse_nodes:

  Internal node numbers to collapse initially.

- collapse_shape:

  Clade shape, `"max"`, `"min"`, or `"mixed"`.

- collapse_isosceles:

  Whether to center collapsed clades between their outermost tips in
  rooted layouts.

- ladderize:

  Whether to order branches by descendant tip count.

- right:

  Whether to ladderize to the right when `ladderize = TRUE`.

- open_angle:

  Angular gap in degrees.

- color:

  Branch color or annotation column, omitted for an already drawn tree.

- code:

  Whether to display reproducible R code.

- gui:

  Whether to open the Studio editor.

- linewidth:

  Branch line width or `"auto"` for one pixel.

- geo_embed:

  Size limit in MB per geographic layer, above which Studio receives a
  reduced copy.

## Value

An interactive tree widget.

## Examples

``` r
show_webgl(taiji_example_codeml_tree)

{"x":{"tree":{"n":15,"parent":"/////wAAAAAAAAAAAAAAAAMAAAADAAAABQAAAAUAAAAHAAAABwAAAAkAAAAJAAAACwAAAAwA\nAAAMAAAADgAAAA4AAAALAAAAEQAAABEAAAATAAAAEwAAABUAAAAVAAAAFwAAABcAAAAZAAAA\nGQAAAA==","branch":"AAAAAOV+pz1HWX895C9tPqD6pz3y7HI9dHy0OymVcDx7T2U8HF87PShgOz0T8sE8c7yCPAYq\n4zwqcgg80c3+PIszRj1rfRE63xasPOvHpjzZe3E8QmBlOxecAT1sQAQ8GmkpPLHb5zzb39k7\noKYWPA==","id":"EAAAAAEAAAACAAAAEQAAAAMAAAASAAAABAAAABMAAAAFAAAAFAAAAAYAAAAVAAAAFgAAAAcA\nAAAXAAAACAAAAAkAAAAYAAAACgAAABkAAAALAAAAGgAAAAwAAAAbAAAADQAAABwAAAAOAAAA\nDwAAAA==","label":["","K","N","","D","","L","","J","","G","","","C","","E","O","","H","","I","","B","","A","","F","M"]},"layout":"rectangular","collapse_nodes":[],"collapse_shape":"max","collapse_isosceles":false,"ladderize":false,"right":false,"open_angle":15,"linewidth":"auto","tree_expr":"taiji_example_codeml_tree","annotations":[],"panel":true,"code":false,"gui":false},"evals":[],"jsHooks":[]}
```
