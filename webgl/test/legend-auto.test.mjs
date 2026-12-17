import test from "node:test";
import assert from "node:assert/strict";
import { LEGEND_AUTO_MAX, arrangeLegends, crowdedFields, layoutLegends, markHidden, toggleLegend } from "../src/legend.js";
import { mergeLegends } from "../src/figure.js";

const discrete = (field, n) => ({ field, title: field, kind: "discrete", items: Array.from({ length: n }, (_, i) => ({ label: `${field}${i}`, rgba: [i % 256, 0, 0, 255] })) });
const measure = (s, px) => s.length * px * 0.5;

test("legend auto visibility: 50 categories or fewer shown, more hidden", () => {
  assert.equal(LEGEND_AUTO_MAX, 50);
  for (const [n, hidden] of [[49, false], [50, false], [51, true], [100, true], [500, true]]) {
    const [lg] = arrangeLegends([discrete("g", n)], {});
    assert.equal(lg.hidden, hidden, `${n} categories`);
    assert.equal(lg.auto, hidden);
    // nothing is dropped: every category stays in the legend
    assert.equal(lg.items.length, n);
  }
});

test("legend auto visibility: continuous and size legends never count as crowded", () => {
  const cont = { field: "rate", title: "rate", kind: "continuous", lo: 0, hi: 1, ramp: Array.from({ length: 64 }, () => [0, 0, 0, 255]) };
  const size = { field: "n", title: "n", kind: "size", items: Array.from({ length: 80 }, (_, i) => ({ label: String(i), px: 4 })) };
  assert.deepEqual(crowdedFields([cont, size]), []);
  assert.deepEqual(arrangeLegends([cont, size], {}).map((l) => l.hidden), [false, false]);
});

test("legend auto visibility: hand settings win over the rule and survive rebuilds", () => {
  let st = { hidden: [], shown: [] };
  const big = () => [discrete("host", 500)];
  st = toggleLegend(st, "host", true);
  assert.deepEqual(st, { hidden: [], shown: ["host"] });
  // a rebuild makes the legend again from the data: the hand setting is kept
  for (let k = 0; k < 3; k++) assert.equal(arrangeLegends(big(), st)[0].hidden, false);
  // all 500 categories are laid out
  const lay = layoutLegends(arrangeLegends(big(), st), { position: "right" }, 4000, 40000, measure);
  assert.equal(lay.texts.filter((t) => !t.bold).length, 500);
  st = toggleLegend(st, "host", false);
  assert.deepEqual(st, { hidden: ["host"], shown: [] });
  assert.equal(arrangeLegends(big(), st)[0].hidden, true);
  assert.equal(arrangeLegends(big(), st)[0].auto, false);
  // switched off by hand, it stays off when its categories drop under the threshold
  assert.equal(arrangeLegends([discrete("host", 3)], st)[0].hidden, true);
  // switched on by hand while small, it stays on once it grows
  assert.equal(arrangeLegends([discrete("host", 300)], toggleLegend({ hidden: [], shown: [] }, "host", true))[0].hidden, false);
});

test("legend auto visibility: each legend is counted and switched on its own", () => {
  const all = [discrete("a", 30), discrete("b", 51), discrete("c", 120), { field: "d", title: "d", kind: "continuous", lo: 0, hi: 1, ramp: [[0, 0, 0, 255]] }];
  assert.deepEqual(crowdedFields(all), ["b", "c"]);
  const st = toggleLegend({ hidden: [], shown: [] }, "c", true);
  assert.deepEqual(arrangeLegends(all, st).map((l) => [l.field, l.hidden]), [["a", false], ["b", true], ["c", false], ["d", false]]);
  // legends of the same field go together: one crowded legend hides both
  const twin = markHidden([discrete("x", 10), discrete("x", 60)], {});
  assert.deepEqual(twin.map((l) => l.hidden), [true, true]);
  // hidden legends take no room in the layout
  const shown = layoutLegends(arrangeLegends(all, {}), { position: "right" }, 800, 3000, measure);
  assert.deepEqual(shown.texts.filter((t) => t.bold).map((t) => t.s), ["a", "d"]);
});

test("legend auto visibility: the figure legend area gathers only the shown legends of each panel", () => {
  const panel = (id, legends, st) => arrangeLegends(legends, st).filter((l) => !l.hidden).map((l) => ({ ...l, panel: id }));
  const list = [...panel("p1", [discrete("g", 40), discrete("h", 80)], {}), ...panel("p2", [discrete("g", 40), discrete("h", 80)], { shown: ["h"] })];
  assert.deepEqual(list.map((l) => [l.panel, l.field]), [["p1", "g"], ["p2", "g"], ["p2", "h"]]);
  const merged = mergeLegends(list);
  assert.equal(merged.find((l) => l.field === "h").items.length, 80);
});
