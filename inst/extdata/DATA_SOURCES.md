# TaiJiTree Studio scientific examples

These three offline examples use published tree topology, original sample labels and branch lengths. Trees were pruned or reformatted for display; this does not make their topology independently validated. The examples contain no simulated values: every annotation is either published metadata or computed directly from the tree.

| Example | Source | Adaptation | Real metadata | License |
| --- | --- | --- | --- | --- |
| Life, 1500 tips | Hug LA et al. 2016, *Nature Microbiology* 1:16048, Supplementary Dataset 2, DOI [10.1038/nmicrobiol.2016.48](https://doi.org/10.1038/nmicrobiol.2016.48) | Deterministic 1500-tip pruning (seed 16048) of the 3083-tip ribosomal-protein tree | `domain`, `phylum`, `class` parsed from original labels; `major_phylum` (six most frequent phyla, others NA); `root_to_tip`, `terminal_length` computed from the tree | CC BY 4.0; license in `CC-BY-4.0.txt` |
| Bacteria, 1200 tips | GTDB release 214.1 `bac120_r214.tree` and `bac120_taxonomy_r214.tsv.gz`, [official release](https://data.gtdb.ecogenomic.org/releases/release214/214.1/) | Stratified 1200-tip pruning across phyla (seed 214) of the 80789-tip representative tree | `phylum`, `class`, `order` from the taxonomy file and `genome_size_mb`, `gc_percentage`, `coding_density`, `checkm_completeness`, `protein_count` from `bac120_metadata_r214.tsv.gz` (same release), matched by accession; `major_phylum` as above | [CC BY-SA 4.0](https://gtdb.ecogenomic.org/licenses); license in `CC-BY-SA-4.0.txt` |
| Virus, 1610 tips | Dudas G et al. 2017, *Nature* 544:309–315, DOI [10.1038/nature22040](https://doi.org/10.1038/nature22040); [analysis repository](https://github.com/ebov/space-time), `Data/Makona_1610_genomes_2016-06-23.ml.tree` | Converted NEXUS to Newick, retaining all 1610 sample labels and branch lengths; removed enclosing quote characters from labels | `accession`, `country`, `division`, `sampling_date`, `year`, `decimal_year` parsed from original labels; `root_to_tip`, `terminal_length` computed from the tree | Repository CC BY-SA 4.0; license in `CC-BY-SA-4.0.txt` |

The GTDB and Ebola derived data remain under CC BY-SA 4.0. The software's MIT license applies to software code, not those files. The 120-tip random tree remains a testing fixture and is not a scientific example.

To reproduce source extraction and derivation, run `Rscript webgl/tools/build-scientific-examples.R` from the project root. The script downloads the five original source files when needed and verifies their SHA-256 digests. It writes the 3 trees and 3 metadata tables into `inst/extdata`; the Studio copy in `webgl/src/exampledata.js` is generated from those exact files. The original input SHA-256 values are recorded in the script. All names in the Newick files are taken from the respective source tree without replacement by simulated names.

## Help examples

- `Example_tree` comes from the PAML codeml output distributed with treeio at `extdata/PAML_Codeml/mlc`.
- `sites.zip` and `sites.tif` contain synthetic points and cell values in WGS 84 for the map layer examples.

## R example objects

- `taiji_example_codeml_tree` pairs `codeml_tree.nwk` with `codeml_metadata.csv` by node number. The legacy `Example_tree` retains the original numbering from the codeml output. Match by tip labels and clades when comparing them.
- `taiji_example_life_tree` pairs `life_tree.nwk` with `life_metadata.csv` by exact tip label. The Hug et al. attribution and CC BY 4.0 terms above apply.
- `taiji_example_GTDB_tree` contains the complete bacterial representative tree from the [Genome Taxonomy Database, release 232.0](https://data.gtdb.ecogenomic.org/releases/release232/232.0/), released 15 April 2026. The GTDB contributors' tree and derived annotations are distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), with the full text in `CC-BY-SA-4.0.txt`. The 189,801 tip accessions were matched exactly to the 878,998-row taxonomy file. The seven ranks were split into columns and rank prefixes removed. No tips were pruned. The smaller Studio bacteria example remains based on release 214.1.

Run `Rscript data-raw/build-example-trees.R` at the source root to regenerate these objects. The script verifies both GTDB downloads against the [release MD5 sums](https://data.gtdb.ecogenomic.org/releases/release232/232.0/MD5SUM.txt). The source archives are excluded from the installed package. The objects load offline.

| GTDB file | MD5 |
| --- | --- |
| `bac120_r232.tree.gz` | `58a23a44a2c51b0f69f58e2484aed437` |
| `bac120_taxonomy_r232.tsv.gz` | `807e3221f5553142eb0544ce3247d079` |

## Studio simulations and Codeml

The default Studio tree and four tables are simulated together by
`showcaseData()` (seed 2025). The sampling sites use real place coordinates
with simulated observations and phylogeographic links from `mapexamples.js`.
These project examples are distributed under the software MIT license.
They are separate from the small testing fixture in extdata.

The Studio Codeml files derive from PAML output in treeio's
`extdata/PAML_Codeml/mlc`. Internal labels were removed and estimates were
matched to the exported tree by descendant labels. Consult the original
PAML and treeio distribution terms for reuse.
