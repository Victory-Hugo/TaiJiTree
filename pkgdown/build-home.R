# Renders pkgdown/home.qmd into the English home page `pkgdown/index.md`.
# Run from the package root: Rscript pkgdown/build-home.R
# Figures are written to pkgdown/assets, which pkgdown copies to the site root.
quarto::quarto_render("pkgdown/home.qmd", output_format = "gfm", output_file = "index.md")
unlink("pkgdown/assets/home_files", recursive = TRUE)
if (dir.exists("pkgdown/home_files")) {
  file.rename("pkgdown/home_files", "pkgdown/assets/home_files")
}
md <- readLines("pkgdown/index.md", encoding = "UTF-8")
writeLines(sub('data-fig-alt="', 'alt="', md, fixed = TRUE), "pkgdown/index.md", useBytes = TRUE)
