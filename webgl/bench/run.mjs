import { measureClicks } from "./clicks.mjs";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { root, stats, fpsOf, serve, launch, newPage, startSampler, pssByRole, environment, inputDriven, dragDriven, MODES } from "./common.mjs";

const mode = process.env.MODE || "swiftshader";
const reps = Number(process.env.REPS || 3);
const layout = process.env.LAYOUT || "rectangular";
const plan = (process.env.CASES || "random:10000,random:50000,random:100000,random:500000,random:1000000,balanced:10000,balanced:100000,balanced:500000,balanced:1000000,polytomy:10000,polytomy:100000,polytomy:500000,polytomy:1000000,caterpillar:10000,caterpillar:100000,caterpillar:500000,caterpillar:1000000")
  .split(",")
  .map((c) => c.split(":"));
const CONFIGS = {
  none: { cull: false, lod: false },
  cull: { cull: true, lod: false },
  lod: { cull: false, lod: true },
  cull_lod: { cull: true, lod: true },
};

if (!Number.isSafeInteger(reps) || reps < 1) throw new Error("Invalid REPS");
const missing = plan.filter(([type, n]) => !existsSync(join(root, "data", `${type}-${n}.nwk`)));
if (missing.length) throw new Error("Missing input: " + missing.join("; "));
const { server, port } = await serve([root]);
const base = `http://127.0.0.1:${port}`;
const { browser, marker } = await launch(mode);
const results = [];
let renderer = "";

for (const [type, nStr] of plan) {
  const n = Number(nStr);
  const file = `data/${type}-${n}.nwk`;
  if (!existsSync(join(root, file))) {
    throw new Error(`Missing ${file}`);
  }
  const url = `${base}/${file}`;
  const row = { type, tips: n, layout, viewport: [1400, 900], warmupFrames: 10 };
  const big = n >= 500000;
  const frames = big ? 100 : 200;

  for (const worker of [false, true]) {
    const runs = [];
    const stable = [];
    for (let r = 0; r < reps; r++) {
      const { page } = await newPage(browser, `${base}/index.html`);
      await page.waitForFunction(() => window.taijitree?.tree);
      stable.push(await page.evaluate(([u, w, l]) => window.ttBench.initStable(u, { worker: w, layout: l }), [url, worker, layout]));
      runs.push(await page.evaluate(() => window.taijitree.timings));
      await page.close();
    }
    const out = { runs, stable };
    for (const k of ["parse", "layout", "geometry", "index", "upload", "firstRender", "init"]) {
      out[k] = stats(runs.map((x) => x[k]))?.median ?? null;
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
  row.identity = await page.evaluate((n) => {
    const a = window.taijitree, t = a.tree;
    const labels = [0, Math.floor(n / 2), n - 1].map(i => t.labelText.slice(t.labelOff[i], t.labelOff[i + 1]));
    if (t.n !== n || t.tipCount[t.root] !== n || labels.some((v, i) => v !== "t" + [1, Math.floor(n / 2) + 1, n][i])) throw Error("Tree mismatch");
    return { labels, nodes: t.N, layers: a.layers.filter(l => l.visible).map(l => l.type) };
  }, n);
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
      samples: r,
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
    row.paced[name] = { intervals: r.intervals, intervalMs: fpsOf(r.intervals), longTasks: r.longTasks.length, longTaskMaxMs: Math.max(0, ...r.longTasks), glError: r.glError };
  }

  await page.evaluate(() => {
    window.taijitree.opts = { cull: true, lod: true };
    window.taijitree.fit();
  });
  await page.addStyleTag({ content: "#props { display: none !important }" });
  row.click = await measureClicks(page, type, layout);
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
    let v = t.firstChild[t.root];
    while (v >= 0 && v < t.n) v = t.nextSibling[v];
    if (v < 0) throw Error("Missing clade");
    const result = window.ttBench.collapseTimed(v);
    if (result.hiddenTips !== t.tipCount[v] || window.taijitree.lay.hidden.some(Boolean) || window.taijitree.lay.rows !== t.n || window.taijitree.collapsed[v]) throw Error("Collapse mismatch");
    return { ...result, members: t.tipCount[v], restored: window.taijitree.lay.rows };
  });

  await page.evaluate(() => window.taijitree.fit());
  const summarize = (r) => ({ intervals: r.intervals, intervalMs: fpsOf(r.intervals), longTasks: r.longTasks.length, longTaskMaxMs: Math.max(0, ...r.longTasks) });
  row.inputDriven = {
    wheel: summarize(await inputDriven(page, { x: 700, y: 450, ctrl: true })),
    scroll: summarize(await inputDriven(page, { x: 700, y: 450 })),
    drag: summarize(await dragDriven(page, { x: 700, y: 450 })),
  };

  const peak = sampler.stop();
  row.memory.peakPssMB = peak;
  row.errors = errors.slice(0, 3);
  await page.close();
  if (errors.length || [...Object.values(row.frames), ...Object.values(row.paced)].some(x => x.glError)) process.exitCode = 1;
  results.push(row);
  console.error(`${mode} ${type}-${n} 完成`);
}

const version = await browser.version();
await browser.close();
server.close();

const reportDir = process.env.REPORT_DIR || join(root, "bench", "reports");
mkdirSync(reportDir, { recursive: true });
const out = { env: environment(mode, renderer, version), reps, results };
writeFileSync(join(reportDir, `${mode}-taijitree${layout === "rectangular" ? "" : "-" + layout}.json`), JSON.stringify(out, null, 2));
console.log(`写入 ${reportDir}/${mode}-taijitree${layout === "rectangular" ? "" : "-" + layout}.json`);
