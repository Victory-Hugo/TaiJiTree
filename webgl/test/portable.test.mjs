import test from "node:test";
import assert from "node:assert/strict";
import { tableSnapshot } from "../src/portable.js";
import { zipStore } from "../src/datatable.js";
import { readDelimited } from "../src/table.js";
import { decodeExtraData } from "../src/rplot.js";
import { metaFromPayload } from "../src/meta.js";

test("portable CSV uses a collision-free missing token and round-trip numbers", () => {
  const values = ["NA", null, "", "NA_", "0001", "99999999999999999999", '梅,\n"a"'];
  const columns = [
    { name: "id", type: "chr", values },
    { name: "ratio", type: "num", values: values.map(() => Math.PI) },
    { name: "flag", type: "lgl", values: values.map(() => false) },
    { name: "group", type: "chr", levels: ["z", "a"], values: values.map(() => "a") },
  ];
  const { file, lines } = tableSnapshot({ nrow: values.length, columns }, "x.csv", ".input1");
  assert.match(file.text, /NA,3\.141592653589793,FALSE,a\nNA__,/);
  assert.match(file.text, /\n"",/);
  assert.match(file.text, /"梅,\n""a"""/);
  assert.match(lines.join("\n"), /na.strings = "NA__"[\s\S]+as.numeric[\s\S]+as.logical[\s\S]+levels = c\("z", "a"\)/);
  assert.equal(readDelimited("id\n99999999999999999999\n", "csv").columns[0].values[0], values[5]);
  assert.throws(() => tableSnapshot({ nrow: 1, columns }, "x.csv", "d"));
});

test("literal NA survives both R payload encodings", () => {
  const tree = { N: 2, nodeId: [1, 2] };
  for (const values of [["NA", null], ["NA", "NA"]]) {
    const x = metaFromPayload(tree, { name: { kind: "cat", literalNA: [1], values } });
    assert.deepEqual(x.columns.get("name").str, ["NA", null]);
    const y = decodeExtraData([{ id: "d", columns: [{ name: "name", type: "chr", missing: [2], values }] }]);
    assert.deepEqual(y.d.columns[0].values, ["NA", null]);
  }
});

test("ZIP rejects invalid entries before writing, then accepts binary and text", () => {
  const file = name => ({ name, text: "v" });
  for (const files of [[], [file("../a")], [file("/a")], [file("A"), file("a")], [file("d\\a")], [file("a".repeat(65536))]]) {
    assert.throws(() => zipStore(files));
  }
  assert.throws(() => zipStore([{ name: "large", bytes: { length: 512 * 1024 ** 2 + 1 } }]), /512 MiB/);
  const bytes = Uint8Array.of(0, 255, 130);
  assert.deepEqual(zipStore([{ name: "a", bytes }, file("b")]).slice(31, 34), bytes);
});
