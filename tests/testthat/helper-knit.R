base64enc_png <- function(html) {
  b64 <- sub('.*data:image/png;base64,([A-Za-z0-9+/=]+)".*', "\\1", html)
  f <- tempfile(fileext = ".png")
  writeBin(jsonlite::base64_dec(b64), f)
  f
}
