import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHex, hexToHsv, hsvToHex } from "../src/colorpicker.js";
import { hexRgba, rgbaHex } from "../src/colormap.js";

test("normalizeHex accepts #RRGGBB, RRGGBB and shorthand with whitespace", () => {
  assert.equal(normalizeHex("#0E3F87"), "#0e3f87");
  assert.equal(normalizeHex("  0e3f87 "), "#0e3f87");
  assert.equal(normalizeHex("#abc"), "#aabbcc");
  for (const bad of ["", "#12", "#12345", "#1234567", "rgb(1,2,3)", "#gggggg", "#0e3f87f"]) assert.equal(normalizeHex(bad), null, bad);
});

test("normalizeHex keeps an alpha other than opaque; transparent is R's #FFFFFF00", () => {
  assert.equal(normalizeHex("#0E3F8700"), "#0e3f8700");
  assert.equal(normalizeHex("0e3f8780"), "#0e3f8780");
  assert.equal(normalizeHex("#0e3f87FF"), "#0e3f87");
  assert.equal(normalizeHex(" Transparent "), "#ffffff00");
});

test("hexRgba and rgbaHex round-trip the alpha", () => {
  assert.deepEqual(hexRgba("#12345600"), [18, 52, 86, 0]);
  assert.deepEqual(hexRgba("#123456"), [18, 52, 86, 255]);
  assert.deepEqual(hexRgba("transparent"), [255, 255, 255, 0]);
  assert.equal(rgbaHex([18, 52, 86, 0]), "#12345600");
  assert.equal(rgbaHex([18, 52, 86, 255]), "#123456");
  assert.equal(rgbaHex([18, 52, 86]), "#123456");
});

test("hex round-trips through HSV for every channel combination sampled", () => {
  for (let i = 0; i < 4096; i++) {
    const hex = `#${((i * 4099 + 17) % 0x1000000).toString(16).padStart(6, "0")}`;
    assert.equal(hsvToHex(hexToHsv(hex)), hex);
  }
  assert.equal(hsvToHex(hexToHsv("#0e3f87")), "#0e3f87");
});
