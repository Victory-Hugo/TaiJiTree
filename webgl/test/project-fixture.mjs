import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Complex workspace: BEAST time tree, joined annotation table (with missing values and quoted text), nested collapse, several layers, colour mapping, legends, theme, selection, zoom and UI state.
export async function buildWorkspace(page, dir) {
  const nex = readFileSync(join(root, "data", "ref-timetree.nex"), "utf8");
  await page.evaluate((text) => window.taijitree.load(text, { name: "timetree.nex" }), nex);
  const n = await page.evaluate(() => window.taijitree.tree.n);
  const rows = ["label,group,score,when,flag,note"];
  for (let i = 0; i < n; i++) rows.push(`t${i + 1},${["A", "B", "C"][i % 3]},${i % 5 === 0 ? "" : (i * 1.37 + 0.1).toFixed(3)},${i % 4 === 0 ? "" : `2020-0${(i % 9) + 1}-1${i % 9}`},${i % 2 ? "TRUE" : "FALSE"},"x, ""y"" ${i}"`);
  writeFileSync(join(dir, "meta.csv"), rows.join("\n"));
  await page.setInputFiles("#dvImportFile", join(dir, "meta.csv"));
  await page.waitForFunction(() => window.taijitree.extraData.size > 0);
  await page.evaluate(() => {
    const a = window.taijitree;
    a.setLayout("circular");
    a.setLadderize(true, false);
    const internals = [];
    for (let v = a.tree.n; v < a.tree.N; v++) if (v !== a.tree.root && a.tree.tipCount[v] >= 2) internals.push(v);
    a.toggleCollapse(internals[2]);
    const inner = internals.find((v) => v !== internals[2] && a.tree.tipLo[v] >= a.tree.tipLo[internals[2]] && a.tree.tipLo[v] + a.tree.tipCount[v] <= a.tree.tipLo[internals[2]] + a.tree.tipCount[internals[2]]);
    if (inner !== undefined) a.collapsed[inner] = 1;
    a.toggleCollapse(internals[6]);
    a.addLayer("node_range", { range: "height_0.95_HPD", center: "height_median", linewidth: 2, alpha: 0.4 });
    const range = a.layers.at(-1);
    a.setColorBy(range.id, { field: "height", continuous: true });
    a.addLayer("scale_grid", { time: "age", reverse: true, unit: "Ma", position: [0, 0.25, 0.5], labelPosition: "bottom" });
    a.addLayer("tip_points", { size: 2, shape: 17 });
    a.setColorBy(a.layers.at(-1).id, { data: [...a.extraData.keys()][0], field: "group" });
    a.addHighlight(internals[9]);
    a.addCladeLabel(internals[10], "Clade ü 测试", { barOffset: 0.1, labelOffset: 0.3, hjust: 0.5, angle: "auto" });
    a.addLayer("annotation_text", { scope: "nodes", nodes: [internals[4], internals[5]], source: "text", text: "α" });
    a.setLegend({ position: "bottom", titles: { group: "组别" } });
    a.applyTheme({ ...a.theme, bgcolor: "#FFF8E7" }, { ...a.themeExplicit, bgcolor: "#FFF8E7" });
    a.applyPanel({ width: 120, height: 100, unit: "mm" });
    a.select(internals[3]);
    a.view.sx *= 1.7;
    a.view.sy = a.view.sx;
    a.view.cx += 0.31;
    a.view.cy -= 0.17;
    window.taijitreeGui.applyUi({ lang: "en", appearance: "dark", panel: { open: true, width: 333 }, code: { open: true, height: 210 }, groups: { "gh-layout": false }, treeFormat: "nexus", export: { labels: "all" }, diagnostics: true });
    a.activeLayer = range.id;
    a.renderNow(true);
  });
  await page.waitForTimeout(300);
}
