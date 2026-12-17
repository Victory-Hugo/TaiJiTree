# Startup banner: the TaiJiTree emblem drawn with half-block characters in colour terminals.
.onAttach <- function(libname, pkgname) {
  version <- as.character(utils::packageVersion(pkgname))
  title <- paste("TaiJiTree", version)
  if (!banner_colour_supported()) {
    packageStartupMessage(title)
    return(invisible())
  }
  packageStartupMessage(paste(banner_lines(title), collapse = "\n"))
}

banner_colour_supported <- function() {
  nzchar(Sys.getenv("NO_COLOR")) == FALSE &&
    !identical(Sys.getenv("TERM"), "dumb") &&
    !isTRUE(getOption("knitr.in.progress")) &&
    isTRUE(l10n_info()[["UTF-8"]]) &&
    (interactive() || isatty(stderr()) || nzchar(Sys.getenv("RSTUDIO")))
}

banner_lines <- function(title) {
  # Rotate the upper tree and exchange the two halves of the disc.
  upper <- c(
    "      BBBBBB      ",
    "    OWBBBBBBBB    ",
    "   OWBBBBBBBWWB   ",
    "  OOWBBBBWWWWBBB  ",
    " OOOWBBBBWBBWWBBB ",
    " OOOOWBWWWBBBBBBB ",
    "OOOOOWBWBWWWWWBBBB",
    "OOOOOOWWBBBBBBBBBB",
    "OOOOOOOWWWWBBBBBBB"
  )
  rows <- strsplit(upper, "")
  lower <- lapply(rev(rows), function(row) chartr("BO", "OB", rev(row)))
  rows <- c(rows, lower)
  palette <- c(B = 67, O = 173, W = 231)
  esc <- function(code) paste0("\033[", code, "m")
  fg <- function(k) esc(paste0("38;5;", palette[[k]]))
  bg <- function(k) esc(paste0("48;5;", palette[[k]]))
  reset <- esc(0)
  lines <- vapply(seq(1L, length(rows), by = 2L), function(i) {
    cells <- mapply(function(top, bottom) {
      if (top == bottom) {
        if (top == " ") " " else paste0(bg(top), " ", reset)
      } else if (bottom == " ") {
        paste0(fg(top), "\u2580", reset)
      } else if (top == " ") {
        paste0(fg(bottom), "\u2584", reset)
      } else {
        paste0(fg(top), bg(bottom), "\u2580", reset)
      }
    }, rows[[i]], rows[[i + 1L]])
    paste(cells, collapse = "")
  }, character(1))
  lines[5L] <- paste0(lines[5L], "  ", esc("1"), fg("O"), title, reset)
  lines
}
