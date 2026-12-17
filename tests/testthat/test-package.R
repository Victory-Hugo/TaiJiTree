# Smoke test: the package loads and the namespace is usable.
test_that("包可以加载", {
  expect_true(requireNamespace("taijitree", quietly = TRUE))
})
