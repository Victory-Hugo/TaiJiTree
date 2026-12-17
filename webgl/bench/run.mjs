import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { root, stats, fpsOf, serve, launch, newPage, startSampler, pssByRole, environment, inputDriven, dragDriven, MODES } from "./common.mjs";

const mode = process.env.MODE || "swiftshader";
const reps = Number(process.env.REPS || 3);
const layout = process.env.LAYOUT || "rectangular";
const plan = (process.env.CASES || "random:10000,random:50000,random:100000,random:500000,random:1000000,balanced:10000,balanced:100000,balanced:1000000,polytomy:10000,polytomy:100000,polytomy:1000000,caterpillar:10000,caterpillar:100000,caterpillar:1000000")
  .split(",")
  .map((c) => c.split(":"));
const CONFIGS = {
  none: { cull: false, lod: false },
  cull: { cull: true, lod: false },
  lod: { cull: false, lod: true },
  cull_lod: { cull: true, lod: true },
};

const { server, port } = await serve([root]);
const base = `http://127.0.0.1:${port}`;
const { browser, marker } = await launch(mode);
const results = [];
let renderer = "";

for (const [type, nStr] of plan) {
  const n = Number(nStr);
  const file = `data/${type}-${n}.nwk`;
  if (!existsSync(join(root, file))) {
    console.error(`缺少 ${file}`);
    continue;
  }
  const url = `${base}/${file}`;
  const row = { type, tips: n };
  const big = n >= 500000;
  const frames = big ? 100 : 200;

  for (const worker of [false, true]) {
    const runs = [];
    const stable = [];
    for (let r = 0; r < (big ? Math.min(reps, 2) : reps); r++) {
      const { page } = await newPage(browser, `${base}/index.html`);
      await page.waitForFunction(() => window.taijitree?.tree);
      stable.push(await page.evaluate(([u, w, l]) => window.ttBench.initStable(u, { worker: w, layout: l }), [url, worker, layout]));
      runs.push(await page.evaluate(() => window.taijitree.timings));
      await page.close();
    }
    const out = {};
    for (const k of ["parse", "layout", "geometry", "index", "upload", "firstRender", "init"]) {
      out[k] = stats(runs.map((x) => x[k] ?? 0)).median;
    }
    out.toStable = stats(stable).median;
    row[worker ? "initWorker" : "initMain"] = out;
  }

  const { page, errors } = await newPage(browser, `${base}/index.html`);
  await page.waitForFunction(() => window.taijitree?.tree);
  renderer = await page.evaluate(() => window.ttBench.rendererInfo());
  if (!MODES[mode].expect.test(renderer)) throw new Error(`渲染器 ${renderer} 与模式 ${mode} 不符`);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");

  const before = pssByRole(marker);
  const sampler = startSampler(marker);
  await page.evaluate(([u, l]) => window.ttBench.loadUrl(u, { layout: l }), [url, layout]);
  await page.waitForTimeout(500);
  const heap = (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "JSHeapUsedSize").value / 1048576;
  row.memory = {
    baselinePssMB: before,
    typedArraysMB: await page.evaluate(() => window.ttBench.memoryMB()),
    jsHeapMB: heap,
  };

  row.frames = {};
  for (const [name, opts] of Object.entries(CONFIGS)) {
    await page.evaluate(([o]) => window.ttBench.syncFrames(10, o), [opts]);
    const r = await page.evaluate(([f, o]) => window.ttBench.syncFrames(f, o), [frames, opts]);
    row.frames[name] = {
      cpuSubmitMs: stats(r.cpu),
      completionMs: stats(r.total),
      gpuMs: stats(r.gpu),
      segments: r.segments,
      glError: r.glError,
    };
  }

  row.paced = {};
  for (const name of ["none", "cull_lod"]) {
    const r = await page.evaluate(([f, o]) => window.ttBench.pacedFrames(f, o), [frames, CONFIGS[name]]);
    row.paced[name] = { intervalMs: fpsOf(r.intervals), longTasks: r.longTasks.length, longTaskMaxMs: Math.max(0, ...r.longTasks), glError: r.glError };
  }

  await page.evaluate(() => {
    window.taijitree.opts = { cull: true, lod: true };
    window.taijitree.fit();
  });
  await page.addStyleTag({ content: "#props { display: none !important }" });
  let box = await page.locator("#gl").boundingBox();
  const phases = [];
  for (let i = 0; i < 40; i++) {
    box = await page.locator("#gl").boundingBox();
    await page.mouse.click(box.x + 80 + ((i * 197) % (box.width - 160)), box.y + 60 + ((i * 131) % (box.height - 120)));
    phases.push(await page.evaluate(() => window.ttBench.clickPhases()));
  }
  row.click = {
    totalMs: stats(phases.map((p) => p.total)),
    pickMs: stats(phases.map((p) => p.pick)),
    highlightMs: stats(phases.map((p) => p.highlight)),
    renderMs: stats(phases.map((p) => p.render)),
    maxSubtreeTipsClicked: Math.max(...phases.map((p) => p.subtreeTips)),
  };
  row.selectWorst = await page.evaluate(() => {
    const b = window.ttBench;
    const t = window.taijitree.tree;
    const big = b.selectTimed(t.firstChild[t.root]);
    const deep = b.selectTimed(b.deepestTip());
    window.taijitree.select(-1);
    return { rootChild: big, deepestTip: deep };
  });
  row.collapse = await page.evaluate(() => {
    const t = window.taijitree.tree;
    const v = t.firstChild[t.root];
    return v >= t.n ? window.ttBench.collapseTimed(v) : null;
  });

  await page.evaluate(() => window.taijitree.fit());
  const summarize = (r) => ({ intervalMs: fpsOf(r.intervals), longTasks: r.longTasks.length, longTaskMaxMs: Math.max(0, ...r.longTasks) });
  row.inputDriven = {
    wheel: summarize(await inputDriven(page, { x: 700, y: 450, ctrl: true })),
    scroll: summarize(await inputDriven(page, { x: 700, y: 450 })),
    drag: summarize(await dragDriven(page, { x: 700, y: 450 })),
  };

  const peak = sampler.stop();
  row.memory.peakPssMB = peak;
  row.errors = errors.slice(0, 3);
  await page.close();
  results.push(row);
  console.error(`${mode} ${type}-${n} 完成`);
}

const version = await browser.version();
await browser.close();
server.close();

mkdirSync(join(root, "bench", "reports"), { recursive: true });
const out = { env: environment(mode, renderer, version), reps, results };
writeFileSync(join(root, "bench", "reports", `${mode}-taijitree${layout === "rectangular" ? "" : "-" + layout}.json`), JSON.stringify(out, null, 2));
console.log(`写入 bench/reports/${mode}-taijitree${layout === "rectangular" ? "" : "-" + layout}.json`);
