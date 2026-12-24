import { stats } from "./common.mjs";

export async function measureClicks(page, type, layout) {
  const phases = [], controls = [];
  const targeted = type === "caterpillar" && layout === "rectangular";
  async function click(i, blank) {
    const target = await page.evaluate(([i, blank]) => window.ttBench.caterpillarTarget(i, blank), [i, blank]);
    await page.mouse.click(target.x, target.y);
    const result = await page.evaluate(() => window.ttBench.caterpillarResult());
    if (result.actualId !== target.expectedId) {
      throw Error(`Click ${i} (${target.kind}): expected ${target.expectedId}, selected ${result.actualId}`);
    }
    return { ...target, ...result };
  }
  for (let i = 0; i < 40; i++) {
    if (targeted) {
      phases.push(await click(i, false));
      if (i % 10 === 9) controls.push(await click(i, true));
    } else {
      const box = await page.locator("#gl").boundingBox();
      await page.mouse.click(box.x + 80 + ((i * 197) % (box.width - 160)), box.y + 60 + ((i * 131) % (box.height - 120)));
      phases.push(await page.evaluate(() => window.ttBench.clickPhases()));
    }
  }
  if (targeted) {
    if (new Set(phases.map(p => p.expectedId)).size !== 40) throw Error("Duplicate click targets");
    await page.evaluate(() => window.taijitree.fit());
  }
  return {
    phases,
    ...(targeted && { hits: phases.filter(p => p.actualId === p.expectedId).length, controls }),
    totalMs: stats(phases.map((p) => p.total)),
    pickMs: stats(phases.map((p) => p.pick)),
    highlightMs: stats(phases.map((p) => p.highlight)),
    renderMs: stats(phases.map((p) => p.render)),
    maxSubtreeTipsClicked: Math.max(...phases.map((p) => p.subtreeTips)),
  };
}
