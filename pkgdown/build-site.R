# Builds the documentation site into `site/`. Run from the package root:
#   Rscript pkgdown/build-site.R
# The site is built from a staged copy that holds only the files a package
# source tree needs, so that top-level working notes are not published.
stopifnot(file.exists("DESCRIPTION"), file.exists("_pkgdown.yml"))

keep <- c("DESCRIPTION", "NAMESPACE", "NEWS.md", "LICENSE", "LICENSE.md",
          "_pkgdown.yml", "R", "man", "data", "vignettes", "inst", "pkgdown")
stage <- tempfile("taijitree-site-")
dir.create(stage)
file.copy(keep[file.exists(keep)], stage, recursive = TRUE)

# Quarto renders the articles in separate R processes, so the package is
# installed into a library that they can all find.
lib <- tempfile("taijitree-lib-")
dir.create(lib)
install.packages(stage, repos = NULL, type = "source", lib = lib,
                 INSTALL_opts = "--no-docs", quiet = TRUE)
Sys.setenv(R_LIBS = paste(c(lib, Sys.getenv("R_LIBS")), collapse = .Platform$path.sep))
.libPaths(c(lib, .libPaths()))

pkgdown::build_site(stage, preview = FALSE, new_process = FALSE, install = FALSE)

unlink("site", recursive = TRUE)
file.copy(file.path(stage, "site"), ".", recursive = TRUE)
unlink(c(stage, lib), recursive = TRUE)
