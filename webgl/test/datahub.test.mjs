import test from "node:test";
import assert from "node:assert/strict";
import { DataHub, localId, syncTables } from "../src/datahub.js";
import { readDelimited } from "../src/table.js";

// The part of a tree panel's engine the hub talks to.
const engine = () => ({
  extraData: new Map(),
  addTable(fields, id) {
    this.extraData.set(id, { id, sheet: null, ...fields });
    return id;
  },
});

test("数据集只导入一次，多个树画板以各自的表 id 引用并保留各自的连接键", () => {
  const hub = new DataHub();
  const t = readDelimited("label,g\nA,x\n", "csv");
  const id = hub.add({ name: "meta.csv", file: "meta.csv", format: "csv", table: t });
  assert.equal(id, "t1");
  const a = engine();
  const b = engine();
  b.addTable({ name: "own.csv", table: readDelimited("k\n1\n", "csv") }, "t1");
  syncTables(hub, a);
  syncTables(hub, b);
  assert.equal(a.extraData.get("t1").table, t, "同一张表对象，不复制");
  assert.equal(localId(b, "t1"), "t1_2", "画板自己的同名表不被覆盖");
  assert.equal(b.extraData.get("t1").hub, "t1_2", "画板自己的表成为另一个数据集");
  assert.equal(hub.list().length, 2, "画板自己的表也进入数据中心");
  a.extraData.get("t1").joinOpts = { dataBy: "label" };
  syncTables(hub, a);
  assert.deepEqual(a.extraData.get("t1").joinOpts, { dataBy: "label" });
  assert.equal(b.extraData.get("t1_2").joinOpts, undefined);
  syncTables(hub, a);
  assert.equal(a.extraData.size, 2, "再次同步不重复添加");
});

test("同一来源的表共用一个数据集；示例树带走的示例表被报告", () => {
  const hub = new DataHub();
  const t = readDelimited("x\n1\n", "csv");
  const a = engine();
  const b = engine();
  a.addTable({ name: "e.csv", builtin: "e.csv", example: "e", table: t }, "e");
  b.addTable({ name: "e.csv", builtin: "e.csv", example: "e", table: readDelimited("x\n1\n", "csv") }, "e");
  syncTables(hub, a);
  syncTables(hub, b);
  assert.equal(hub.list().length, 1);
  assert.equal(b.extraData.get("e").hub, "e");
  b.extraData.delete("e");
  assert.deepEqual(syncTables(hub, b), { dropped: ["e"], removed: [] });
  assert.equal(b.extraData.has("e"), false, "不把丢弃的示例表加回去");
  assert.deepEqual(syncTables(hub, b), { dropped: [], removed: [] }, "只报告一次");
  a.extraData.delete("e");
  assert.deepEqual(syncTables(hub, a), { dropped: ["e"], removed: [] });
  const c = engine();
  syncTables(hub, c);
  c.extraData.delete("e");
  assert.deepEqual(syncTables(hub, c), { dropped: ["e"], removed: [] });
  const own = hub.add({ name: "own", table: readDelimited("x\n1\n", "csv") });
  syncTables(hub, c);
  c.extraData.delete(own);
  assert.deepEqual(syncTables(hub, c).removed, [own], "画板移除自己的表即从图中移除");
  const r = engine();
  r.addTable({ name: "s", expr: "samples", table: readDelimited("x\n1\n", "csv") }, "t1");
  syncTables(hub, r);
  const s = engine();
  s.addTable({ name: "s", expr: "samples", table: readDelimited("x\n1\n", "csv") }, "t1");
  syncTables(hub, s);
  assert.equal(s.extraData.get("t1").hub, r.extraData.get("t1").hub, "同一 R 对象共用数据集");
  assert.equal(localId(s, s.extraData.get("t1").hub), "t1");
});

test("重命名、更换表与保存", () => {
  const hub = new DataHub();
  const id = hub.add({ name: "a.csv", table: readDelimited("x\n1\n", "csv") });
  hub.rename(id, "样本");
  assert.equal(hub.label(id), "样本");
  const t2 = { ...readDelimited("x\n2\n", "csv"), edited: true };
  hub.setTable(id, t2);
  assert.equal(hub.get(id).edited, true);
  assert.equal(hub.editedFiles().get(id), "a_edited.csv");
  assert.deepEqual(hub.state().map((d) => [d.id, d.title, d.table === t2]), [[id, "样本", true]]);
});

test("same expression and schema do not identify different values or sheets", () => {
  const hub = new DataHub();
  for (const [x, sheet] of [[1, "A"], [2, "A"], [1, "B"], [1, "A"]]) {
    const a = engine();
    a.addTable({ expr: "d", sheet, table: readDelimited("x\n" + x, "csv") }, "t1");
    syncTables(hub, a);
  }
  assert.deepEqual(hub.state().map(d => d.table.columns[0].values[0]), [1, 2, 1]);
});
