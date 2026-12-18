# Package index

## Create and draw a tree

Build the object from a tree and draw it in a layout.

- [`taijitree()`](taijitree.md) : Initialize a phylogenetic tree plot
- [`add_tree()`](add_tree.md) : Draw a phylogenetic tree
- [`add_rectangular_tree()`](add_rectangular_tree.md) : Draw a
  rectangular tree
- [`add_dendrogram_tree()`](add_dendrogram_tree.md) : Draw a dendrogram
- [`add_slanted_tree()`](add_slanted_tree.md) : Draw a slanted tree
- [`add_ellipse_tree()`](add_ellipse_tree.md) : Draw a tree with
  elliptical branches
- [`add_roundrect_tree()`](add_roundrect_tree.md) : Draw a tree with
  rounded corners
- [`add_circular_tree()`](add_circular_tree.md) : Draw a circular tree
- [`add_fan_tree()`](add_fan_tree.md) : Draw a fan tree
- [`add_radial_tree()`](add_radial_tree.md) : Draw a radial tree
- [`add_inward_circular_tree()`](add_inward_circular_tree.md) : Draw an
  inward circular tree
- [`add_equal_angle_tree()`](add_equal_angle_tree.md) : Draw an
  equal-angle tree
- [`add_ape_tree()`](add_ape_tree.md) : Draw an equal-angle tree
- [`add_daylight_tree()`](add_daylight_tree.md) : Draw an equal-daylight
  tree
- [`summary(`*`<taijitree>`*`)`](summary.taijitree.md) : Summarize a
  phylogenetic tree
- [`print(`*`<taijitree>`*`)`](print.taijitree.md) : Display a tree plot
- [`node_info()`](node_info.md) : Get the node table of a tree

## Read and write trees

- [`taijiread_tree()`](taijiread_tree.md) : Read a phylogenetic tree
- [`taijiwrite_tree()`](taijiwrite_tree.md) : Write a phylogenetic tree

## Example data

Trees that load with the package and run offline.

- [`taiji_example_codeml_tree`](taiji_example_codeml_tree.md) : Plot the
  codeml example tree
- [`taiji_example_life_tree`](taiji_example_life_tree.md) : Plot the
  tree of life
- [`taiji_example_GTDB_tree`](taiji_example_GTDB_tree.md) : Explore the
  GTDB bacterial tree
- [`Example_tree`](Example_tree.md) : Explore an annotated codeml tree

## Tip and node annotation

- [`add_tip_labels()`](add_tip_labels.md) : Draw tip labels
- [`add_tip_points()`](add_tip_points.md) : Mark tips
- [`add_tip_point_lines()`](add_tip_point_lines.md) : Connect tips to
  labels
- [`add_node_labels()`](add_node_labels.md) : Draw internal node labels
- [`add_node_points()`](add_node_points.md) : Mark internal nodes
- [`add_branch_lengths()`](add_branch_lengths.md) : Label branch lengths
- [`add_annotation_text()`](add_annotation_text.md) : Label selected
  nodes
- [`add_node_pie()`](add_node_pie.md) : Draw pie charts at nodes
- [`add_node_range()`](add_node_range.md) : Draw node intervals
- [`add_root_edge()`](add_root_edge.md) : Draw the root branch
- [`add_root_point()`](add_root_point.md) : Mark the root

## Clades and links

- [`add_highlight()`](add_highlight.md) : Highlight selected clades
- [`add_balance_highlight()`](add_balance_highlight.md) : Highlight two
  sister clades
- [`add_clade_label()`](add_clade_label.md) : Label a clade
- [`add_link()`](add_link.md) : Link tips or nodes

## Scales

- [`add_scale_bar()`](add_scale_bar.md) : Draw a scale bar
- [`add_scale_grid()`](add_scale_grid.md) : Draw a scale grid

## Outer tracks and data

- [`add_extra_data()`](add_extra_data.md) : Join annotations to a tree
- [`add_extra_heatmap()`](add_extra_heatmap.md) : Draw a tip heatmap
- [`add_extra_tile()`](add_extra_tile.md) : Draw categorical tip tiles
- [`add_extra_absolute_bar()`](add_extra_absolute_bar.md) : Draw bars
  for tip values
- [`add_extra_relative_bar()`](add_extra_relative_bar.md) : Draw
  proportional bars for tips
- [`add_extra_point()`](add_extra_point.md) : Plot tip values as points
- [`add_extra_boxplot()`](add_extra_boxplot.md) : Draw boxplots for tips
- [`add_extra_violin()`](add_extra_violin.md) : Draw violin plots for
  tips
- [`add_extra_ridge()`](add_extra_ridge.md) : Draw ridgelines for tips
- [`add_extra_tip_connect_line()`](add_extra_tip_connect_line.md) :
  Connect values across tips
- [`all_rows()`](all_rows.md) : Select all rows
- [`filter_rows()`](filter_rows.md) : Filter annotation rows

## Appearance

- [`adjust_branch_line()`](adjust_branch_line.md) : Set branch line type
- [`adjust_branch_curvature()`](adjust_branch_curvature.md) : Adjust
  branch curvature
- [`adjust_clade_color()`](adjust_clade_color.md) : Color selected
  clades
- [`adjust_tip_label_color()`](adjust_tip_label_color.md) : Color
  selected tip labels
- [`adjust_font()`](adjust_font.md) : Set the plot font
- [`adjust_tree_theme()`](adjust_tree_theme.md) : Set the tree theme
- [`adjust_tree_rotation()`](adjust_tree_rotation.md) : Rotate or mirror
  a tree
- [`adjust_size()`](adjust_size.md) : Resize the plot panel
- [`adjust_legend_title()`](adjust_legend_title.md) : Set a legend title
- [`adjust_legend_position()`](adjust_legend_position.md) : Position
  plot legends
- [`adjust_legend_style()`](adjust_legend_style.md) : Style plot legends
- [`adjust_legend_guide()`](adjust_legend_guide.md) : Configure a legend
- [`taijitree_palettes()`](taijitree_palettes.md) : List color palettes

## Tree editing

- [`adjust_reroot()`](adjust_reroot.md) : Reroot a phylogenetic tree
- [`adjust_rotate()`](adjust_rotate.md) : Rotate branches at internal
  nodes
- [`adjust_prune()`](adjust_prune.md) : Extract a subtree
- [`remove_clade()`](remove_clade.md) : Remove selected clades
- [`remove_tip()`](remove_tip.md) : Remove selected tips
- [`remove_tip_except()`](remove_tip_except.md) : Keep selected tips
- [`adjust_rename_label()`](adjust_rename_label.md) : Rename tip labels

## Collapsed clades

Collapse clades from tables of tips, across trees with partly other
tips, and summarize their attributes.

- [`adjust_collapse()`](adjust_collapse.md) : Collapse clades by tip
  membership
- [`match_clade_map()`](match_clade_map.md) : Check clade assignments
- [`print(`*`<clade_report>`*`)`](print.clade_report.md) : Print a clade
  matching report
- [`read_clade_map()`](read_clade_map.md) : Read clade assignments
- [`clade_map()`](clade_map.md) : List tip assignments
- [`write_clade_map()`](write_clade_map.md) : Save clade assignments
- [`clade_info()`](clade_info.md) : Inspect clades
- [`adjust_clade()`](adjust_clade.md) : Edit a clade
- [`clade_summary()`](clade_summary.md) : Summarize clade attributes
- [`clade_pivot()`](clade_pivot.md) : Tabulate clade attributes

## Figures of linked panels

- [`taijifigure()`](taijifigure.md) : Create a multi-panel figure
- [`print(`*`<taijifigure>`*`)`](print.taijifigure.md) : Draw a
  multi-panel figure
- [`plot(`*`<taijifigure>`*`)`](plot.taijifigure.md) : Draw a
  multi-panel figure
- [`grid.draw(`*`<taijifigure>`*`)`](grid.draw.taijifigure.md) : Draw a
  multi-panel figure
- [`add_tree_panel()`](add_tree_panel.md) : Add a tree panel
- [`add_panel_links()`](add_panel_links.md) : Connect figure panels
- [`add_map_panel()`](add_map_panel.md) : Add a map panel
- [`add_map_layer()`](add_map_layer.md) : Add a map layer
- [`add_map_vector_layer()`](add_map_vector_layer.md) : Add a vector
  layer
- [`add_map_raster_layer()`](add_map_raster_layer.md) : Add a raster
  layer
- [`set_panel_layout()`](set_panel_layout.md) : Position a figure panel

## Output

- [`save_plot()`](save_plot.md) : Save a plot
- [`show_interactive()`](show_interactive.md) : Display tree tooltips

## TaiJiTree Studio

- [`show_webgl()`](show_webgl.md) : Display an interactive tree
- [`apply_webgl_config()`](apply_webgl_config.md) : Restore a tree view
- [`export_studio_project()`](export_studio_project.md) : Export a
  Studio project
