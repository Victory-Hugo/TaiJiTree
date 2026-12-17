import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PAGE_SIZE, PAGE_SIZES, TableEditor, editedFileName, keyIssues, pageWindow, parseCell, tableToCsv, zipStore } from "../src/datatable.js";
import { readDelimited } from "../src/table.js";
import { tableFromText } from "../src/meta.js";

const CSV = "node,score,group,flag,when\n1,1.5,a,TRUE,2020-01-02\n2,NA,b,FALSE,2020-01-03\n3,-4,a,,\n4,10,c,TRUE,2021-05-06\n";
const table = () => tableFromText(CSV, "t.csv");

test("cell text is validated against the column type and never changes it", () => {
  const t = table();
  const col = (n) => t.columns.find((c) => c.name === n);
  assert.equal(col("score").type, "num");
  assert.equal(parseCell(col("score"), " 2.5e1 "), 25);
  assert.equal(parseCell(col("score"), "NA"), null);
  assert.equal(parseCell(col("score"), ""), null);
  assert.equal(parseCell(col("score"), "-Inf"), -Infinity);
  assert.throws(() => parseCell(col("score"), "abc"), { code: "num" });
  assert.throws(() => parseCell(col("score"), "1,5"), { code: "num" });
  assert.equal(parseCell(col("flag"), "F"), false);
  assert.throws(() => parseCell(col("flag"), "yes"), { code: "lgl" });
  assert.equal(parseCell(col("group"), "zz"), "zz");
  assert.throws(() => parseCell({ type: "chr", levels: ["a", "b"] }, "c"), { code: "level" });
});

test("edits live in a sparse draft; undo, redo and reset restore the base", () => {
  const t = table();
  const ed = new TableEditor(t);
  const score = 1;
  assert.equal(ed.set(0, score, "7"), true);
  assert.equal(ed.get(0, score), 7);
  assert.equal(t.columns[score].values[0], 1.5, "the base table is untouched");
  assert.equal(ed.set(0, score, "7"), false, "an unchanged value is not an edit");
  ed.set(1, score, "3");
  assert.deepEqual(ed.changedColumns(), ["score"]);
  assert.equal(ed.edits.size, 2);
  ed.undo();
  assert.equal(ed.get(1, score), null);
  assert.equal(ed.edits.size, 1);
  ed.redo();
  assert.equal(ed.get(1, score), 3);
  ed.set(0, score, "1.5");
  assert.equal(ed.edits.size, 1, "setting a cell back to its base value removes the edit");
  ed.reset();
  assert.equal(ed.dirty, false);
  assert.equal(ed.get(1, score), null);
  assert.throws(() => ed.set(0, score, "x"), { code: "num" });
  assert.equal(ed.dirty, false);
});

test("materialize copies only the edited columns and keeps types and names", () => {
  const t = table();
  const ed = new TableEditor(t);
  ed.set(2, 1, "NA");
  ed.set(0, 2, "q");
  ed.set(3, 3, "");
  const m = ed.materialize();
  assert.equal(m.edited, true);
  assert.equal(m.nrow, 4);
  assert.deepEqual(m.columns.map((c) => c.type), t.columns.map((c) => c.type));
  assert.equal(m.columns[0], t.columns[0], "unedited columns are shared");
  assert.equal(m.columns[4], t.columns[4]);
  assert.deepEqual(m.columns[1].values, [1.5, null, null, 10]);
  assert.deepEqual(m.columns[2].values, ["q", "b", "a", "c"]);
  assert.deepEqual(m.columns[3].values, [true, false, null, null]);
  assert.deepEqual(t.columns[1].values, [1.5, null, -4, 10]);
});

test("sorting, searching and filtering only build a row view", () => {
  const ed = new TableEditor(table());
  ed.setSort(1, "asc");
  assert.deepEqual([...ed.rows], [2, 0, 3, 1], "numeric ascending, missing last");
  ed.setSort(1, "desc");
  assert.deepEqual([...ed.rows], [3, 0, 2, 1]);
  ed.setSort(1, null);
  assert.equal(ed.rows, null);
  ed.setFilter(1, ">1");
  assert.deepEqual([...ed.rows], [0, 3]);
  ed.setFilter(1, "-5..2");
  assert.deepEqual([...ed.rows], [0, 2]);
  ed.setFilter(1, "NA");
  assert.deepEqual([...ed.rows], [1]);
  ed.setFilter(1, "");
  ed.setFilter(2, "A");
  assert.deepEqual([...ed.rows], [0, 2]);
  ed.setSearch("2021");
  assert.deepEqual([...ed.rows].length, 0, "filters and search combine");
  ed.setFilter(2, "");
  assert.deepEqual([...ed.rows], [3]);
  assert.equal(ed.nrow, 4);
  assert.equal(ed.get(ed.rowAt(0), 0), 4, "view rows map back to the original row");
});

test("editing a row seen through a sorted view changes the original row", () => {
  const ed = new TableEditor(table());
  ed.setSort(1, "desc");
  const r = ed.rowAt(0);
  ed.set(r, 2, "top");
  assert.equal(ed.table.columns[0].values[r], 4);
  assert.equal(ed.materialize().columns[2].values[3], "top");
  assert.equal(ed.rowAt(0), r, "the view order is not recomputed by an edit");
});

test("key issues report missing, duplicate and unmatched keys without dropping rows", () => {
  const t = tableFromText("id,v\na,1\nb,2\nb,3\n,4\nz,5\n", "k.csv");
  const iss = keyIssues(t, "id", new Set(["a", "b", "c"]));
  assert.equal(iss.rows, 5);
  assert.equal(iss.missing, 1);
  assert.deepEqual(iss.duplicates, { count: 1, examples: ["b"] });
  assert.deepEqual(iss.unmatched, { count: 1, examples: ["z"] });
  assert.equal(keyIssues(t, "nope", null).missingColumn, true);
});

test("CSV export reads back to the same table", () => {
  const t = tableFromText('id,txt,n,ok\na,"x, ""y""",1.25,TRUE\nb,,NA,FALSE\n"c d",line,1e-7,\n', "r.csv");
  const csv = tableToCsv(t);
  const back = readDelimited(csv, "csv");
  assert.equal(back.nrow, t.nrow);
  for (let j = 0; j < t.columns.length; j++) {
    assert.equal(back.columns[j].name, t.columns[j].name);
    assert.equal(back.columns[j].type, t.columns[j].type);
    assert.deepEqual(back.columns[j].values, t.columns[j].values);
  }
  assert.equal(editedFileName("tips/Meta Data.xlsx"), "tips/Meta Data_edited.csv");
  assert.equal(editedFileName("composition"), "composition_edited.csv");
});

test("zipStore writes a readable archive", () => {
  const bytes = zipStore([{ name: "a.R", text: "x <- 1\n" }, { name: "数据_edited.csv", text: "a,b\n1,2\n" }]);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  assert.equal(dv.getUint32(eocd, true), 0x06054b50);
  assert.equal(dv.getUint16(eocd + 10, true), 2);
  let p = dv.getUint32(eocd + 16, true);
  const names = [];
  for (let k = 0; k < 2; k++) {
    assert.equal(dv.getUint32(p, true), 0x02014b50);
    const len = dv.getUint16(p + 28, true);
    const local = dv.getUint32(p + 42, true);
    const size = dv.getUint32(p + 20, true);
    names.push(new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + len)));
    const start = local + 30 + dv.getUint16(local + 26, true);
    assert.equal(new TextDecoder().decode(bytes.subarray(start, start + size)), k ? "a,b\n1,2\n" : "x <- 1\n");
    p += 46 + len;
  }
  assert.deepEqual(names, ["a.R", "数据_edited.csv"]);
});

test("display names drop table extensions and stay unique", async () => {
  const { displayName, displayLabels, uniqueEditedFiles } = await import("../src/datatable.js");
  assert.equal(displayName("demo_metadata.csv"), "demo_metadata");
  assert.equal(displayName("a.TSV"), "a");
  assert.equal(displayName("book.xlsx"), "book");
  assert.equal(displayName("notes.txt"), "notes");
  assert.equal(displayName("plain"), "plain");
  assert.equal(displayName("v1.2"), "v1.2", "only table extensions are removed");
  assert.equal(displayName("a.b.csv"), "a.b");
  assert.deepEqual(displayLabels(["a.csv", "a.tsv", "composition", "a.xlsx", "composition"]), ["a", "a (2)", "composition", "a (3)", "composition (2)"]);
  const files = uniqueEditedFiles([{ id: "meta", name: "a.csv" }, { id: "t1", name: "a.tsv", fileName: "a.tsv" }, { id: "t2", name: "plain" }, { id: "t3", name: "a.xlsx" }]);
  assert.deepEqual([...files.values()], ["a_edited.csv", "a_2_edited.csv", "plain_edited.csv", "a_3_edited.csv"]);
});

test("pages cover the view without dropping rows and stay in range", () => {
  assert.deepEqual(pageWindow(0, 3, 50), { page: 0, pages: 1, start: 0, end: 0 });
  assert.deepEqual(pageWindow(24, 0, 25), { page: 0, pages: 1, start: 0, end: 24 });
  assert.deepEqual(pageWindow(50, 1, 50), { page: 0, pages: 1, start: 0, end: 50 });
  assert.deepEqual(pageWindow(51, 1, 50), { page: 1, pages: 2, start: 50, end: 51 });
  assert.deepEqual(pageWindow(239, 9, 50), { page: 4, pages: 5, start: 200, end: 239 }, "a page past the end clamps to the last");
  assert.deepEqual(pageWindow(239, -2, 50).page, 0);
  for (const size of PAGE_SIZES) {
    let rows = 0;
    const { pages } = pageWindow(100001, 0, size);
    for (let p = 0; p < pages; p++) { const w = pageWindow(100001, p, size); rows += w.end - w.start; }
    assert.equal(rows, 100001);
  }
  assert.equal(DEFAULT_PAGE_SIZE, 50);
  assert.deepEqual(PAGE_SIZES, [25, 50, 100, 200]);
});
