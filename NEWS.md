# TaiJiTree 1.1.0

* **Reproducible exports.** Studio's **Script + data** download includes the R
  script, the tree, tables used by the plot, available map inputs and a README
  with package versions and run instructions. The script restores column types
  and distinguishes missing values from literal text such as `"NA"`.
* **Interactive examples.** The standalone Studio now links to six interactive
  examples, their original inputs, an English guide and the software license.
* **Tree data and node IDs.** Use `node_info()` to inspect a tree as a table
  and pass tables with `parent` and `node` columns to `taijitree()`. Surviving
  nodes retain their original IDs through tree edits in R and Studio.
* **Rendering and editing.** Studio respects row filters on point and label
  layers. Multi-panel figures reserve space for outside legends. Studio
  checks table contents before sharing data between panels and warns before
  replacing unsaved work with an example.
* **Online maps.** Studio asks before requesting OpenStreetMap tiles and keeps
  the offline map available when permission is declined.
* **Documentation.** Fourteen tutorials cover layouts, annotation, tree
  editing, multi-panel figures and working between R and Studio.
