# 🌳 TaiJiTree v1.1.0

[English](README.md) · **简体中文**

TaiJiTree 是一个用于系统发育树可视化与注释的 R 包。你可以在 R 中绘制适合论文发表的图形，也可以在基于 WebGL2 的 **TaiJiTree Studio** 中交互式探索同一棵树。

## 📦 安装

请使用 R 4.1 或更高版本，并选择与之兼容的 [Bioconductor 版本](https://bioconductor.org/install/)。如果安装时出现提示，请选择一个 CRAN 镜像。带注释的示例树使用 `treeio`，Studio 需要 `htmlwidgets` 和 `jsonlite`。

```r
install.packages(c("remotes", "BiocManager", "htmlwidgets", "jsonlite"))
BiocManager::install("treeio", ask = FALSE, update = FALSE)
remotes::install_github("Victory-Hugo/TaiJiTree")
```

### 在 Linux 上从源码安装

从源码编译依赖包需要 R 开发工具，包括 GNU Make 和 C、C++、Fortran 编译器。如果安装 [fs](https://cran.r-project.org/package=fs) 时提示缺少 `uv.h`，请在 Debian 或 Ubuntu 上安装 `libuv1-dev`，在 Fedora 上安装 `libuv-devel`。

如果已安装 CMake，也可以先在 R 中运行以下命令，让当前会话使用 `fs` 自带的 libuv，然后重新执行上面的安装命令。

```r
Sys.setenv(USE_BUNDLED_LIBUV = "1")
```

## 🚀 快速上手

```r
library(taijitree)

p <- taiji_example_codeml_tree |> taijitree() |> add_tree(color = dN)
print(p)
show_webgl(p, gui = TRUE)
```

## 🌿 示例树

包内提供了三棵带注释的示例树。加载 R 包后即可直接使用，无需联网。

| 对象名 | 叶节点数 |
| --- | ---: |
| `taiji_example_codeml_tree` | 15 |
| `taiji_example_life_tree` | 1,500 |
| `taiji_example_GTDB_tree` | 189,801 |

## 🖥️ Studio

打开 [TaiJiTree Studio](https://www.taijitree.top/) 即可体验交互示例并下载原始数据。选择 **脚本和数据**（Script + data） 可将 R 脚本和输入文件一起下载。解压 ZIP 后，在解压目录中运行脚本。

R 包已包含编译好的 Studio 组件。如需从源码构建独立的网页版应用，请先安装 Node.js 和 npm，再从仓库根目录执行以下命令。

```sh
cd webgl
npm ci
npm run build
```

使用支持 WebGL2 的浏览器打开 `webgl/index.html`。

## 📄 许可证

本软件采用 [MIT 许可证](LICENSE.md) 发布。另请参阅[第三方版权声明](inst/COPYRIGHTS)和[示例数据来源与许可](inst/extdata/DATA_SOURCES.md)。
