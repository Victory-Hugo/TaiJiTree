import { idOf } from "./model.js";
import { MAX_PAGES, fullPdfBlob, planPdf, writeFullPdfFile } from "./fullpdf.js";
import { makeLayer } from "./layers.js";
import { collectFullTree, collectVector, svgBlob, toPDF, toSVG, writeSvgFile } from "./vector.js";
import { loadFont } from "./pdffont.js";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

function pose(app, base, p) {
  const v = app.view;
  const m = 1 + 63 * Math.sin(Math.PI * p) ** 2;
  if (app.scene.iso) {
    const [x0, y0, x1, y1] = app.geom.box;
    v.sx = v.sy = base.sx * m;
    v.cx = base.cx + 0.35 * (x1 - x0) * Math.sin(2 * Math.PI * 3 * p);
    v.cy = base.cy + 0.35 * (y1 - y0) * Math.cos(2 * Math.PI * 3 * p);
    return;
  }
  v.sx = base.sx * Math.sqrt(m);
  v.sy = base.sy * m;
  v.cx = base.cx;
  v.cy = app.lay.rows * (0.5 + 0.35 * Math.sin(2 * Math.PI * 3 * p));
}

function basePose(app) {
  app.fit();
  const v = app.view;
  return { sx: v.sx, sy: v.sy, cx: v.cx, cy: v.cy };
}

export function installBench(app) {
  const api = {
    async loadUrl(url, opts) {
      const text = await (await fetch(url)).text();
      if (opts?.layout) app.setLayout(opts.layout);
      return app.load(text, opts);
    },

    async initStable(url, opts) {
      const text = await (await fetch(url)).text();
      if (opts?.layout) app.setLayout(opts.layout);
      const t0 = performance.now();
      await app.load(text, opts);
      await nextFrame();
      await nextFrame();
      return performance.now() - t0;
    },

    // Replaces the point layers ([[type, params], ...]) and returns the time to rebuild their GPU data.
    setMarkLayers(list) {
      app.layers = [...app.layers.filter((l) => l.type === "tree" || l.type === "tip_labels"), ...list.map(([type, params]) => makeLayer(type, params))];
      const t0 = performance.now();
      app.refreshLayers();
      return performance.now() - t0;
    },

    markCount() {
      return app.layers.reduce((s, l) => s + (l.visible ? (app.built.get(l.id)?.group?.count ?? 0) : 0), 0);
    },

    syncFrames(n, opts) {
      app.opts = opts;
      const base = basePose(app);
      const cpu = [];
      const total = [];
      app.renderer.setTimed(true);
      for (let i = 0; i < n; i++) {
        pose(app, base, i / n);
        const t0 = performance.now();
        app.renderer.draw(app.view, opts);
        const t1 = performance.now();
        app.renderer.finish();
        const t2 = performance.now();
        cpu.push(t1 - t0);
        total.push(t2 - t0);
      }
      const stats = { ...app.renderer.stats };
      return app.renderer.collectGpuMs().then((gpu) => {
        app.renderer.setTimed(false);
        app.fit();
        return { cpu, total, gpu, segments: stats.segments, calls: stats.calls, glError: app.renderer.glError() };
      });
    },

    async pacedFrames(n, opts) {
      app.opts = opts;
      const base = basePose(app);
      const rec = window.__rec;
      await nextFrame();
      rec.start();
      for (let i = 0; i < n; i++) {
        await nextFrame();
        pose(app, base, i / n);
        app.renderer.draw(app.view, opts);
      }
      await nextFrame();
      const out = rec.stop();
      app.fit();
      return { ...out, glError: app.renderer.glError() };
    },

    deepestTip() {
      const t = app.tree;
      let best = 0;
      for (let v = 1; v < t.n; v++) if (t.x[v] > t.x[best]) best = v;
      return best;
    },

    selectTimed(v) {
      const t0 = performance.now();
      app.selected = v;
      app.refreshHighlight();
      const t1 = performance.now();
      app.renderNow(true);
      return { highlight: t1 - t0, render: performance.now() - t1, tips: app.tree.tipCount[v] };
    },

    collapseTimed(v) {
      const t0 = performance.now();
      app.collapsed[v] ^= 1;
      app.rebuild();
      const t1 = performance.now();
      app.renderNow(true);
      const out = { rebuild: t1 - t0, render: performance.now() - t1, rows: app.lay.rows };
      out.hiddenTips = app.lay.hidden.subarray(0, app.tree.n).reduce((a, b) => a + b, 0);
      app.expandAll();
      return out;
    },

    async caterpillarTarget(i, blank) {
      const { tree: t, view, scene, canvas } = app;
      const tip = Math.floor((Math.floor(i / 2) + 0.5) * t.n / 20);
      const v = blank ? t.root : i % 2 ? t.parent[tip] : tip;
      if (app.lay.hidden[v] || (!blank && (v < t.n) !== (i % 2 === 0))) throw Error("Invalid click target");
      const [wx, wy] = scene.point(v);
      // Resolve adjacent rows and short branches before projecting to the live canvas.
      view.sx = 400;
      view.sy = 48;
      view.cx = wx + (i % 3 - 1) * 0.25;
      view.cy = wy + (i % 5 - 2);
      app.renderNow(true);
      await nextFrame();
      await nextFrame();
      const px = view.screenX(wx - (blank ? 0.2 : 0)), py = view.screenY(wy);
      const box = canvas.getBoundingClientRect();
      const x = box.left + px, y = box.top + py;
      if (document.elementFromPoint(x, y) !== canvas) throw Error("Click outside the visible canvas");
      const c = scene.coords;
      for (let u = 0; u < t.N; u++) {
        if (u === v || app.lay.hidden[u]) continue;
        const dy = view.screenY(c.y[u]) - py;
        if (Math.abs(dy) > 24) continue;
        const dx = view.screenX(c.x[u]) - px;
        if (dx * dx + dy * dy <= 24 ** 2) throw Error("Ambiguous click target");
      }
      app.clickPhases = null;
      return { x, y, expectedId: blank ? null : idOf(t, v), kind: blank ? "blank" : v < t.n ? "tip" : "internal" };
    },

    caterpillarResult() {
      if (!app.clickPhases || app.clickPhases.node !== app.selected) throw Error("Click did not update selection");
      return { ...api.clickPhases(), actualId: app.selected < 0 ? null : idOf(app.tree, app.selected) };
    },

    clickPhases() {
      return { ...app.clickPhases, total: app.lastClickMs };
    },

    memoryMB: () => app.memoryMB(),
    rendererInfo: () => app.renderer.info(),
    sleep,
  };
  api.vector = async (kind) => {
    const heap = () => performance.memory?.usedJSHeapSize ?? NaN;
    const font = await loadFont();
    window.gc?.();
    const h0 = heap();
    const t0 = performance.now();
    const ir = collectVector(app, font);
    const t1 = performance.now();
    const out = kind === "svg" ? new Blob([toSVG(ir)]) : new Blob([(await toPDF(ir)).bytes]);
    const t2 = performance.now();
    const bare = { ...ir, items: ir.items.filter((it) => it.t !== "text") };
    const t3 = performance.now();
    if (kind === "svg") toSVG(bare);
    else await toPDF(bare);
    const textMs = t2 - t1 - (performance.now() - t3);
    const h1 = heap();
    const count = (t) => ir.items.filter((it) => it.t === t);
    return {
      collectMs: t1 - t0,
      writeMs: t2 - t1,
      textMs,
      bytes: out.size,
      heapDeltaMB: (h1 - h0) / 1048576,
      segments: count("lines").reduce((s, it) => s + it.c.length / 4, 0),
      marks: count("marks").reduce((s, it) => s + it.xy.length / 2, 0),
      texts: count("text").length,
    };
  };
  // sink "blob": chunked Blob as in the download fallback; "opfs": streamed into an origin-private file through
  // the same FileSystemWritableFileStream API that the save dialog returns.
  api.fullSvg = async (policy, sink = "blob") => {
    const heap = () => performance.memory?.usedJSHeapSize ?? NaN;
    const font = await loadFont();
    api.lastOut = null;
    let file = null;
    if (sink === "opfs") {
      const dir = await navigator.storage.getDirectory();
      file = await dir.getFileHandle("bench.svg", { create: true });
    }
    window.gc?.();
    const h0 = heap();
    const t0 = performance.now();
    const ir = collectFullTree(app, font, policy);
    const t1 = performance.now();
    const of = (t) => ir.items.filter((it) => it.t === t);
    const counts = { segments: of("lines").reduce((s, it) => s + it.c.length / 4, 0), marks: of("marks").reduce((s, it) => s + it.xy.length / 2, 0), texts: of("text").length };
    const t2 = performance.now();
    if (file) {
      await writeSvgFile(ir, await file.createWritable(), { consume: true });
      api.lastOut = await file.getFile();
    } else api.lastOut = svgBlob(ir, { consume: true });
    const t3 = performance.now();
    const h1 = heap();
    return {
      collectMs: t1 - t0,
      writeMs: t3 - t2,
      blobMs: 0,
      bytes: api.lastOut.size,
      heapDeltaMB: (h1 - h0) / 1048576,
      width: ir.width,
      height: ir.height,
      branches: app.geom.seg.length / 4,
      ...counts,
      labels: ir.labels,
    };
  };
  // Same as fullSvg for the full tree PDF; maxBlockMs is the longest event-loop gap (5 ms timer) while writing.
  api.fullPdf = async (policy, options, sink = "blob") => {
    const heap = () => performance.memory?.usedJSHeapSize ?? NaN;
    const font = await loadFont();
    api.lastOut = null;
    let file = null;
    if (sink === "opfs") {
      const dir = await navigator.storage.getDirectory();
      file = await dir.getFileHandle("bench.pdf", { create: true });
    }
    window.gc?.();
    const h0 = heap();
    const t0 = performance.now();
    const ir = collectFullTree(app, font, policy);
    const t1 = performance.now();
    const plan = planPdf(ir, options, ir.labelSize);
    const of = (t) => ir.items.filter((it) => it.t === t);
    const counts = { segments: of("lines").reduce((s, it) => s + it.c.length / 4, 0), marks: of("marks").reduce((s, it) => s + it.xy.length / 2, 0), texts: of("text").length };
    const info = { collectMs: t1 - t0, pages: plan.pages, cols: plan.cols, rows: plan.rows, fontPt: plan.fontPt, labels: ir.labels, branches: app.geom.seg.length / 4, ...counts };
    if (plan.pages > MAX_PAGES) return { ...info, skipped: "pages" };
    let last = performance.now();
    let maxBlockMs = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxBlockMs = Math.max(maxBlockMs, now - last - 5);
      last = now;
    }, 5);
    const t2 = performance.now();
    const opts = { plan, consume: plan.mode === "single" };
    let result;
    if (file) {
      result = await writeFullPdfFile(ir, await file.createWritable(), opts);
      api.lastOut = await file.getFile();
    } else {
      const { blob, ...rest } = await fullPdfBlob(ir, opts);
      api.lastOut = blob;
      result = rest;
    }
    const t3 = performance.now();
    clearInterval(timer);
    maxBlockMs = Math.max(maxBlockMs, t3 - last);
    return { ...info, writeMs: t3 - t2, blobMs: 0, bytes: api.lastOut.size, heapDeltaMB: (heap() - h0) / 1048576, maxBlockMs, missing: result.missing.length };
  };
  window.ttBench = api;
}
