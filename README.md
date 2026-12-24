# 🌳 TaiJiTree v1.1.0

**English** · [简体中文](README.zh-CN.md)

TaiJiTree is an R package for visualizing and annotating phylogenetic trees. Create publication-quality figures in R and explore the same trees interactively in **TaiJiTree Studio**, a WebGL2 application.

## 📦 Installation

Use R 4.1 or later with a compatible [Bioconductor release](https://bioconductor.org/install/). Choose a CRAN mirror if prompted. The annotated examples use `treeio`, and Studio uses `htmlwidgets` and `jsonlite`.

```r
install.packages(c("remotes", "BiocManager", "htmlwidgets", "jsonlite"))
BiocManager::install("treeio", ask = FALSE, update = FALSE)
remotes::install_github("Victory-Hugo/TaiJiTree")
```

### Installing from source on Linux

Source builds of dependencies require the R development tools, including GNU Make and C, C++ and Fortran compilers. If [fs](https://cran.r-project.org/package=fs) reports that `uv.h` is missing, install `libuv1-dev` on Debian or Ubuntu, or `libuv-devel` on Fedora. Alternatively, with CMake installed, run the following in R before repeating the installation commands to use the bundled libuv for this session.

```r
Sys.setenv(USE_BUNDLED_LIBUV = "1")
```

## 🚀 Quick start

```r
library(taijitree)

p <- taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN)
print(p)
show_webgl(p, gui = TRUE)
```

## 🌿 Example trees

The package includes three annotated example trees, available offline after loading the package.

| Object | Tips |
| --- | ---: |
| `taiji_example_codeml_tree` | 15 |
| `taiji_example_life_tree` | 1,500 |
| `taiji_example_GTDB_tree` | 189,801 |

## 🖥️ Studio

Open [TaiJiTree Studio](https://www.taijitree.top/) to explore the interactive examples and download their inputs. Choose **Script + data** to save the R script and its input files together. Extract the ZIP and run the script from the extracted folder.

The R package includes the compiled Studio widget. To build the standalone web application from source, run the following commands from the repository root with Node.js and npm installed.

```sh
cd webgl
npm ci
npm run build
```

Open `webgl/index.html` in a WebGL2-capable browser.

## 📄 License

The software is distributed under the [MIT License](LICENSE.md). See the [third-party notices](inst/COPYRIGHTS) and [example data sources and licenses](inst/extdata/DATA_SOURCES.md).
