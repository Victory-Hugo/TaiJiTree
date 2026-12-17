# save_plot: save to file + automatic size measurement
test_that("save_plot 保存单图 png 且文件非空", {
  p <- taijitree(ape::rtree(5)) |> add_tree() |> add_tip_labels()
  f <- tempfile(fileext = ".png")
  on.exit(unlink(f), add = TRUE)

  out <- save_plot(p, f, view_plot = FALSE)
  expect_true(file.exists(f))
  expect_gt(file.info(f)$size, 0)
  expect_identical(out, p)
})

test_that("width/height 为 NA 时自动测量出正数尺寸", {
  p <- taijitree(ape::rtree(6)) |> add_tree() |> add_tip_labels()
  dims <- get_layout_size(list(p$plot), "mm")$max
  expect_false(anyNA(dims))
  expect_gt(dims[["width"]], 0)
  expect_gt(dims[["height"]], 0)
})

test_that("save_plot 接受 taijitree 列表并存多页 PDF", {
  p <- taijitree(ape::rtree(5)) |> add_tree()
  f <- tempfile(fileext = ".pdf")
  on.exit(unlink(f), add = TRUE)

  save_plot(list(p, p), f, view_plot = FALSE)
  expect_true(file.exists(f))
  expect_gt(file.info(f)$size, 0)
})

test_that("multiple_files = TRUE 时 burst 成多个文件", {
  p <- taijitree(ape::rtree(5)) |> add_tree()
  f <- tempfile(fileext = ".png")
  saved <- burst_filename(f, 2)
  on.exit(unlink(saved), add = TRUE)

  save_plot(list(p, p), f, multiple_files = TRUE, view_plot = FALSE)
  expect_true(all(file.exists(saved)))
})

test_that("burst_filename 生成带序号文件名", {
  expect_equal(
    burst_filename("plot.pdf", 2),
    c("plot_1.pdf", "plot_2.pdf")
  )
})

test_that("非法输入报错", {
  expect_error(save_plot(data.frame(a = 1), tempfile()), "taijitree")
})
