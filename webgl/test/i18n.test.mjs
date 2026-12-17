import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { dictionaries } from "../src/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const zh = dictionaries["zh-CN"];
const en = dictionaries.en;
const params = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

test("中英词典键集一致且无空值", () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort());
  for (const k of Object.keys(zh)) {
    assert.ok(zh[k].trim() && en[k].trim(), k);
    assert.equal(params(zh[k]), params(en[k]), `${k} 占位符不一致`);
  }
});

test("英文词条不含汉字", () => {
  for (const [k, v] of Object.entries(en)) assert.ok(!/[一-鿿]/.test(v), k);
});

test("中文术语：簇、折叠簇、末端节点、末端节点标签；数据字段名与函数名不翻译", () => {
  const word = /(?<![A-Za-z_{/])(Clade|Tips?|tips?)(?![A-Za-z_}.])/;
  for (const [k, v] of Object.entries(zh)) assert.ok(!word.test(v), `${k}: ${v}`);
  assert.equal(zh["export.clades"], "折叠簇信息");
  assert.equal(zh["collapse.keepStateTip"], "根据保留的末端节点重新确定每个折叠簇的 MRCA，并沿用其簇 ID");
  // "族" means a clade nowhere in the interface; the font family keeps its own term.
  for (const [k, v] of Object.entries(zh)) if (k !== "font.hint") assert.ok(!v.includes("族"), `${k}: ${v}`);
  assert.equal(zh["search.scopeTips"], "末端节点标签");
  assert.equal(en["export.clades"], "Collapsed clades", "英文界面不变");
});

test("界面与源码引用的键均已定义", () => {
  const used = new Set();
  const html = readFileSync(join(root, "index.html"), "utf8");
  for (const m of html.matchAll(/data-i18n(?:-title|-aria)?="([\w.]+)"/g)) used.add(m[1]);
  for (const f of readdirSync(join(root, "src")).filter((n) => n.endsWith(".js") && n !== "i18n.js")) {
    const src = readFileSync(join(root, "src", f), "utf8");
    for (const m of src.matchAll(/\btr?\("([\w.]+)"/g)) used.add(m[1]);
    for (const m of src.matchAll(/showError\("([\w.]+)"/g)) used.add(m[1]);
  }
  for (const k of used) assert.ok(k in zh, `缺少键 ${k}`);
});

test("index.html 不含硬编码汉字", () => {
  const html = readFileSync(join(root, "index.html"), "utf8").replace(/<button[^>]*lang="zh-CN"[^>]*>中文<\/button>/, "").replace(/<footer id="icp">[\s\S]*?<\/footer>/, "");
  const text = html.replace(/<[^>]+>/g, " ");
  assert.ok(!/[一-鿿]/.test(text));
});
